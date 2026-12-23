r"""Direct tools: open a project or terminal, run a command, read and write files, only inside the folders
in helper\allowed-folders.txt. Test with:  python helper\tools.py --selftest
"""
import glob
import os
import re
import shutil
import subprocess
import sys
import tempfile

import jobs

ACTIONS = ("open_project", "open_terminal", "run", "read_file", "write_file", "open_url")
# Runs without F9. Anything with other characters, or not listed, waits for the key.
SAFE = re.compile(
    r"git (status( --short| -s)?|log --oneline( -\d{1,3})?|diff( --stat)?|branch( -a)?)"
    r"|php artisan (test( --filter=[\w\\]{1,80})?|route:list|migrate:status|about)"
    r"|docker compose (ps|up -d|logs --tail \d{1,4})|composer (install|outdated)|npm (test|run (build|test|lint))")
# Never run, key or no key.
NEVER = re.compile(
    r"(?<![\w-])(rm|rmdir|rd|del|erase|format|mkfs|shutdown|diskpart|cipher|remove-item|ri|clear-content)(?![\w-])"
    r"|reset\s+--hard|\bclean\s+-\w*f|push\s+.*(--force|-f\b)|\.env|allowed-folders|auth\.json|-encodedcommand", re.I)
MAX_WRITE = 1500  # the whole text is shown before F9, so it has to fit the window


def projects():
    """name -> folder, for the folders Emon listed."""
    return {os.path.basename(os.path.normpath(f)): f for f in jobs.allowed_folders() if os.path.isdir(f)}


def folder_of(step, listed):
    folder = listed.get(step.get("project") or "")
    if not folder:
        raise jobs.Refused(f"'{step.get('project')}' is not one of the allowed projects")
    return jobs.check_folder(folder, list(listed.values()))


def file_of(step, folder):
    path = (step.get("path") or "").replace("\\", "/")
    full = os.path.realpath(os.path.join(folder, path))
    if not path or not full.startswith(os.path.realpath(folder) + os.sep):
        raise jobs.Refused("that file is outside the project")
    inside = os.path.relpath(full, os.path.realpath(folder)).replace("\\", "/")
    if jobs.SECRET_NAMES.search(inside) or inside.split("/")[0].lower() in (".git", "helper") or ":" in inside:
        raise jobs.Refused(f"{inside} is off limits")
    return full


def blocked(step, listed):
    """Why the step must not happen, or None."""
    action, text = step.get("action"), step.get("text") or ""
    try:
        if action == "open_url":
            return None if re.fullmatch(r"https?://[^\s]{1,300}", text) else "only a normal web address"
        folder = folder_of(step, listed)
        if action == "run":
            if not text or len(text) > 300 or "\n" in text or "\r" in text:
                return "a command is one short line"
            return "this command is never run by Payel" if NEVER.search(text) else None
        if action in ("read_file", "write_file"):
            file_of(step, folder)
        if action == "write_file" and not (0 < len(text) <= MAX_WRITE):
            return f"a file Payel writes is at most {MAX_WRITE} characters"
        return None
    except jobs.Refused as reason:
        return str(reason)


def needs_key(step, wrote):
    """wrote: whether this task already changed a file, after which even a safe command could run new code."""
    if step["action"] in ("write_file", "open_url"):
        return True
    return step["action"] == "run" and (wrote or not SAFE.fullmatch(step["text"]))


def phpstorm():
    found = shutil.which("phpstorm64") or shutil.which("phpstorm")
    places = [os.path.join(os.environ.get(v, ""), p) for v, p in (
        ("LOCALAPPDATA", r"Programs\PhpStorm*\bin\phpstorm64.exe"), ("ProgramFiles", r"JetBrains\PhpStorm*\bin\phpstorm64.exe"),
        ("LOCALAPPDATA", r"JetBrains\Toolbox\apps\PhpStorm\ch-0\*\bin\phpstorm64.exe"))]
    found = found or next(iter(sorted((f for p in places for f in glob.glob(p)), reverse=True)), None)
    if not found:
        raise jobs.Refused("PhpStorm was not found on this PC")
    return found


def perform(step, listed):
    """Does an allowed step and returns what the model may be told, with secrets removed."""
    action, text = step["action"], step.get("text") or ""
    if action == "open_url":
        os.startfile(text)
        return "opened"
    folder = folder_of(step, listed)
    if action == "open_project":
        subprocess.Popen([phpstorm(), folder])
        return "opened in PhpStorm"
    if action == "open_terminal":
        if shutil.which("wt"):
            subprocess.Popen(["wt", "-d", folder])
        else:
            subprocess.Popen(["powershell", "-NoExit"], cwd=folder, creationflags=subprocess.CREATE_NEW_CONSOLE)
        return "terminal opened"
    values = jobs.known_values(folder)
    if action == "read_file":
        with open(file_of(step, folder), encoding="utf-8", errors="replace") as f:
            return jobs.redact(f.read(100_000), values)[0][:3500]
    if action == "write_file":
        full = file_of(step, folder)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        return "written"
    # A safe command is run directly; one approved with F9 goes through the shell as shown.
    if SAFE.fullmatch(text):
        parts = text.split()
        command = [shutil.which(parts[0]) or parts[0], *parts[1:]]
    else:
        command = ["powershell", "-NoProfile", "-NonInteractive", "-Command", text]
    try:
        done = subprocess.run(command, cwd=folder, capture_output=True, timeout=600, check=False, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        return "stopped after 10 minutes"
    output = (done.stdout + done.stderr).decode("utf-8", "replace")
    return f"exit {done.returncode}\n" + jobs.redact(output, values)[0][-3500:]


def selftest():
    work = tempfile.mkdtemp()
    try:
        shop = os.path.join(work, "shop")
        os.makedirs(os.path.join(shop, "app"))
        with open(os.path.join(shop, ".env"), "w") as f:
            f.write("DB_PASSWORD=Zx9-planted-db-pass\n")
        with open(os.path.join(shop, "notes.txt"), "w") as f:
            f.write("pass is Zx9-planted-db-pass\n")
        subprocess.run(["git", "-C", shop, "init", "-q"], check=True, capture_output=True)
        listed = {"shop": shop}

        def step(action, text=None, path=None, project="shop"):
            return {"action": action, "text": text, "path": path, "project": project}

        assert blocked(step("run", "git status", project="other"), listed)
        for bad in ("rm -rf .", "Remove-Item x", "git push --force", "type .env", "git reset --hard", "a\nb"):
            assert blocked(step("run", bad), listed), bad
        for bad in (".env", "../x", "app/../../x", ".git/config", "key.pem", "helper/helper.py"):
            assert blocked(step("read_file", path=bad), listed), bad
        assert blocked(step("write_file", "x" * 1501, "a.php"), listed)
        assert not blocked(step("write_file", "<?php", "app/a.php"), listed)
        assert not needs_key(step("run", "git status"), False) and needs_key(step("run", "git status"), True)
        for command in ("git push", "git status; whoami", "php artisan migrate", "git diff && calc"):
            assert needs_key(step("run", command), False), command
        assert needs_key(step("write_file", "x", "a"), False) and needs_key(step("open_url", "https://a.test"), False)
        assert "planted" not in perform(step("read_file", path="notes.txt"), listed)
        assert "exit 0" in perform(step("run", "git status"), listed)
        assert perform(step("write_file", "hello", "app/a.txt"), listed) == "written"
        assert "hello" in perform(step("read_file", path="app/a.txt"), listed)
        assert "planted" not in perform(step("run", "Get-Content notes.txt"), listed)
        print("tools self-test ok")
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    selftest() if "--selftest" in sys.argv else print(projects())
