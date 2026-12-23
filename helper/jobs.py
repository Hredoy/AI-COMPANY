r"""Guard rails for standing jobs: which folders a job may use, what is copied out of them, and where
commands run. Test with:  python helper\jobs.py --selftest

A job never sees the real folder. It gets a copy of the git-tracked files with secrets taken out, in a
container with no network. Everything that would be sent to a model goes through redact() first.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import uuid

ALLOW_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "allowed-folders.txt")
IMAGE = "company-sandbox"
MAX_FILE = 1_000_000

SECRET_NAMES = re.compile(
    r"(^|/)(\.env[^/]*|auth\.json|credentials[^/]*|secrets?\.[^/]*|id_(rsa|ed25519|ecdsa)[^/]*|\.npmrc|\.netrc|"
    r"\.git-credentials|\.pgpass|[^/]+\.(pem|key|p12|pfx|jks|keystore|kdbx|sqlite3?|db|dump|sql|bak))$", re.I)
# Best effort. The folder list and leaving .env behind are the real protection.
SECRET_TEXT = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|\Z)"
    r"|\b(AKIA|ASIA)[0-9A-Z]{16}\b|\bsk-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}"
    r"|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAIza[0-9A-Za-z_-]{30,}|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}"
    r"|base64:[A-Za-z0-9+/]{40,}={0,2}"
    r"|[a-z][a-z0-9+.-]*://[^\s/:@'\"]+:[^\s/@'\"]+@"
    r"|(?i:password|passwd|pwd|secret|token|api[_-]?key)['\"]?\s*(=>|[:=])\s*['\"][^'\"\s]{6,}['\"]"
    r"|(?m:^\s*(export\s+)?[A-Z0-9_]*(PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*=\S{6,})")


class Refused(Exception):
    pass


def allowed_folders():
    try:
        with open(ALLOW_FILE, encoding="utf-8") as f:
            return [line.strip() for line in f if line.strip() and not line.startswith("#")]
    except FileNotFoundError:
        return []


def check_folder(folder, allowed):
    """The folder's real path, if Emon listed it or a parent of it. A drive or the user folder never counts."""
    real = os.path.normcase(os.path.realpath(folder))
    home = os.path.normcase(os.path.realpath(os.path.expanduser("~")))
    for entry in allowed:
        root = os.path.normcase(os.path.realpath(entry))
        if os.path.dirname(root) == root or home == root or home.startswith(root + os.sep):
            continue
        if real == root or real.startswith(root + os.sep):
            return os.path.realpath(folder)
    raise Refused(f"{folder} is not in the allowed folders")


def known_values(folder):
    """Values found in the folder's own .env files, so a copy of one elsewhere is caught too."""
    values = set()
    for base, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in (".git", "vendor", "node_modules")]
        for name in files:
            if name.lower().startswith(".env") and "example" not in name.lower():
                with open(os.path.join(base, name), encoding="utf-8", errors="replace") as f:
                    for line in f:
                        key, sep, value = line.strip().partition("=")
                        value = value.strip().strip("'\"")
                        if sep and len(value) >= 8 and not key.startswith("#") and re.search("PASS|SECRET|TOKEN|KEY|DSN|URL", key, re.I):
                            values.add(value)
    return values


def redact(text, values=()):
    """Removes secrets from anything that leaves this PC. Returns (text, how many were removed)."""
    count = 0
    for value in sorted(values, key=len, reverse=True):
        count += text.count(value)
        text = text.replace(value, "[secret removed]")
    text, found = SECRET_TEXT.subn("[secret removed]", text)
    return text, count + found


def snapshot(folder, target):
    """Copies tracked, clean files into target. Returns what was left out, for the report."""
    listed = subprocess.run(["git", "-C", folder, "ls-files", "-z"], capture_output=True, check=False)
    if listed.returncode:
        raise Refused("the folder must be a git project")
    values, left_out = known_values(folder), []
    for path in filter(None, listed.stdout.decode("utf-8", "replace").split("\0")):
        source = os.path.join(folder, path)
        if SECRET_NAMES.search(path):
            left_out.append((path, "secret file"))
        elif os.path.islink(source) or not os.path.realpath(source).startswith(os.path.realpath(folder) + os.sep):
            left_out.append((path, "link"))
        elif not os.path.isfile(source) or os.path.getsize(source) > MAX_FILE:
            left_out.append((path, "missing or too large to check"))
        else:
            with open(source, "rb") as f:
                data = f.read()
            if b"\0" in data:
                left_out.append((path, "not text, cannot be checked"))
            elif redact(data.decode("utf-8", "replace"), values)[1]:
                left_out.append((path, "contains a secret"))
            else:
                os.makedirs(os.path.dirname(os.path.join(target, path)), exist_ok=True)
                with open(os.path.join(target, path), "wb") as f:
                    f.write(data)
    return left_out


def run_command(copy, command, values=(), timeout=300):
    """Runs a command on the copy: no network, no rights, nothing of this PC but that folder."""
    name = f"payel-job-{uuid.uuid4().hex[:12]}"
    docker = ["docker", "run", "--rm", "--name", name, "--network", "none", "--cap-drop", "ALL",
              "--security-opt", "no-new-privileges", "--pids-limit", "200", "--memory", "1g", "--read-only",
              "--tmpfs", "/tmp:size=256m", "--user", "65534:65534", "-v", f"{copy}:/work", "-w", "/work",
              IMAGE, "sh", "-c", command]
    try:
        done = subprocess.run(docker, capture_output=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        subprocess.run(["docker", "kill", name], capture_output=True, check=False)
        return 124, "stopped: the command ran too long"
    output = (done.stdout + done.stderr).decode("utf-8", "replace")
    return done.returncode, redact(output, values)[0][-20000:]


def selftest():
    work = tempfile.mkdtemp()
    project, copy = os.path.join(work, "project"), os.path.join(work, "copy")
    os.makedirs(project)
    os.makedirs(copy)
    plain, keyed, assigned = "Zx9-planted-db-pass", "sk-" + "planted" * 4, "hunter2-planted"

    def put(path, text):
        with open(os.path.join(project, path), "w", encoding="utf-8") as f:
            f.write(text)

    try:
        put(".env", f"DB_PASSWORD={plain}\n")
        put(".env.tracked", f"DB_PASSWORD={plain}\n")
        put("config.php", f"<?php return ['password' => '{assigned}'];\n")
        put("notes.md", f"the database one is {plain}\n")
        put("service.py", f"KEY = '{keyed}'\n")
        put("app.php", "<?php echo 'hello';\n")
        for args in (["init", "-q"], ["add", ".env.tracked", "config.php", "notes.md", "service.py", "app.php"]):
            subprocess.run(["git", "-C", project, *args], check=True, capture_output=True)

        for folder, allowed in ((project, []), (work, [project]), (os.path.expanduser("~"), [os.path.expanduser("~")])):
            try:
                check_folder(folder, allowed)
                raise AssertionError(f"{folder} should be refused")
            except Refused:
                pass
        assert check_folder(project, [work])

        left_out = dict(snapshot(project, copy))
        assert sorted(left_out) == [".env.tracked", "config.php", "notes.md", "service.py"], left_out
        assert os.listdir(copy) == ["app.php"], os.listdir(copy)

        values = known_values(project)
        assert plain in values
        text, count = redact(f"{plain} {keyed} mysql://me:{assigned}@db/x", values)
        assert count == 3 and "planted" not in text, text

        if "--no-docker" not in sys.argv:
            code, output = run_command(copy, "ls -A; cat app.php; env; cat /work/.env /work/../project/.env 2>&1; "
                                             "python3 -c \"import socket;socket.create_connection(('1.1.1.1',443),3)\"", values)
            assert "hello" in output, output
            assert "planted" not in output, "a secret reached the job"
            assert "Network is unreachable" in output, output
            code, output = run_command(copy, f"echo {plain}; echo {keyed}", values)
            assert "planted" not in output and "[secret removed]" in output, output
            assert run_command(copy, "sleep 30", timeout=8)[0] == 124
        print("jobs self-test ok")
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
    elif sys.argv[1:2] == ["--allow"] and len(sys.argv) == 3:
        folder = os.path.realpath(sys.argv[2])
        if not os.path.isdir(folder):
            sys.exit("No such folder.")
        check_folder(folder, [folder])  # refuses a drive or the whole user folder
        with open(ALLOW_FILE, "a", encoding="utf-8") as f:
            f.write(folder + "\n")
        print("Payel may now use", folder)
    else:
        print("Allowed folders:", *(allowed_folders() or ["(none yet)"]), sep="\n  ")
