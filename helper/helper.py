r"""Windows helper: does a task one step at a time, each step approved with a key on this PC.

Run from the repository folder:  python helper\helper.py      (test the rules: --selftest)
Uses only Python's standard library. F9 approve, F10 refuse, F12 stop.
"""
import base64
import ctypes
import json
import os
import queue
import struct
import sys
import threading
import time
import urllib.error
import urllib.request
import zlib
from ctypes import wintypes

APP = "http://127.0.0.1:18080/helper"
MAX_WIDTH = 1280

# ---- rules ---------------------------------------------------------------------------------
# Best effort. The real guard is that nothing happens without your key press.
BLOCKED_PROGRAMS = {
    "cmd.exe", "powershell.exe", "pwsh.exe", "windowsterminal.exe", "conhost.exe", "openconsole.exe", "wsl.exe",
    "bash.exe", "mintty.exe", "regedit.exe", "mmc.exe", "consent.exe", "keepass.exe", "keepassxc.exe",
    "bitwarden.exe", "1password.exe", "lastpass.exe", "claude.exe",
}
# "company os" is this app: the helper must never be able to press its approval buttons.
BLOCKED_TITLES = (
    "password", "bitwarden", "1password", "keepass", "lastpass", "bank", "bkash", "nagad", "paypal", "payoneer",
    "payment", "checkout", "wallet", "recycle bin", "windows security", "company os", "terminal", "powershell",
    "command prompt",
)
PROGRAMS = {"notepad", "calc", "mspaint", "explorer", "chrome", "msedge", "code"}
KEYS = {
    "ctrl": 0x11, "shift": 0x10, "alt": 0x12, "enter": 0x0D, "tab": 0x09, "esc": 0x1B, "space": 0x20,
    "backspace": 0x08, "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "home": 0x24, "end": 0x23,
    "pageup": 0x21, "pagedown": 0x22, "f2": 0x71, "f5": 0x74,
    **{chr(c): c - 32 for c in range(ord("a"), ord("z") + 1)},
    **{str(n): 0x30 + n for n in range(10)},
}


NO_WINDOW = "(no window is chosen or open yet: only the open action is possible)"


def one_line(text, limit):
    text = " ".join(str(text).split())
    return text if len(text) <= limit else text[:limit] + "…"


def describe_step(number, title, step, explanation):
    """What you approve comes first and in full; the model's own words come after it and are cut short."""
    lines = [f"Step {number} in “{one_line(title, 40)}”", f"DO: {step['action']}"]
    # Only what will really happen is shown as fact: a click has a place and no text.
    if step["action"] in ("click", "double_click", "right_click"):
        lines.append("AT: the red ring")
    else:
        lines.append(f"EXACTLY: “{step.get('text') or ''}”")
    lines += [f"Model says: {one_line(explanation, 200)}", "", "F9 do it   F10 refuse   F12 stop"]
    return "\n".join(lines)


def blocked_window(title, program):
    if program.lower() in BLOCKED_PROGRAMS:
        return f"{program} is off limits"
    low = title.lower()
    return next((f"a window about '{word}' is off limits" for word in BLOCKED_TITLES if word in low), None)


def blocked_step(step, width, height):
    """Why this step must not be performed, or None."""
    action, text = step.get("action"), step.get("text") or ""
    if action in ("click", "double_click", "right_click", "scroll"):
        x, y = step.get("x"), step.get("y")
        if not (isinstance(x, int) and isinstance(y, int) and 0 <= x < width and 0 <= y < height):
            return "the spot is outside the window"
        if action != "scroll":
            return "a click cannot carry text" if text else None
        return None if text in ("up", "down") else "scroll needs up or down"
    if action == "type":
        if not 0 < len(text) <= 500:
            return "nothing, or too much, to type"
        # Enter and Tab must be their own approved key step, and nothing invisible may hide in the text.
        # U+200C and U+200D are the joiners Bangla spelling needs.
        return None if text.replace("\u200c", "").replace("\u200d", "").isprintable() else "the text has line breaks or hidden characters"
    if action == "key":
        parts = text.lower().split("+")
        if not parts or any(p not in KEYS for p in parts):
            return f"the key '{text}' is not allowed"  # delete and the Windows key are not in the list
        return None
    if action == "open":
        return None if text in PROGRAMS else f"'{text}' is not a program it may open"
    return "unknown action"


# ---- screen, input -------------------------------------------------------------------------
def png(width, height, bgra):
    rgb = bytearray(width * height * 3)
    rgb[0::3], rgb[1::3], rgb[2::3] = bgra[2::4], bgra[1::4], bgra[0::4]
    row = width * 3
    raw = b"".join(b"\0" + bytes(rgb[y * row:(y + 1) * row]) for y in range(height))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wintypes.DWORD), ("biWidth", ctypes.c_long), ("biHeight", ctypes.c_long),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", ctypes.c_long),
                ("biYPelsPerMeter", ctypes.c_long), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", ctypes.c_long), ("dy", ctypes.c_long), ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class INPUTUNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", INPUTUNION)]


class Windows:
    def __init__(self):
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
        self.user, self.gdi, self.kernel = ctypes.windll.user32, ctypes.windll.gdi32, ctypes.windll.kernel32
        for fn in (self.user.GetForegroundWindow, self.user.GetDC, self.gdi.CreateCompatibleDC,
                   self.gdi.CreateDIBSection, self.gdi.SelectObject, self.kernel.OpenProcess):
            fn.restype = ctypes.c_void_p

    def foreground(self):
        return self.user.GetForegroundWindow()

    def describe(self, hwnd):
        handle = ctypes.c_void_p(hwnd)
        title = ctypes.create_unicode_buffer(512)
        self.user.GetWindowTextW(handle, title, 512)
        pid = wintypes.DWORD()
        self.user.GetWindowThreadProcessId(handle, ctypes.byref(pid))
        program = ""
        process = self.kernel.OpenProcess(0x1000, False, pid.value)
        if process:
            path, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
            if self.kernel.QueryFullProcessImageNameW(ctypes.c_void_p(process), 0, path, ctypes.byref(size)):
                program = os.path.basename(path.value)
            self.kernel.CloseHandle(ctypes.c_void_p(process))
        rect = wintypes.RECT()
        self.user.GetWindowRect(handle, ctypes.byref(rect))
        return title.value, program, (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top)

    def capture(self, rect):
        left, top, width, height = rect
        scale = min(1.0, MAX_WIDTH / width)
        w, h = max(1, int(width * scale)), max(1, int(height * scale))
        screen = ctypes.c_void_p(self.user.GetDC(None))
        memory = ctypes.c_void_p(self.gdi.CreateCompatibleDC(screen))
        info = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
        bits = ctypes.c_void_p()
        bitmap = ctypes.c_void_p(self.gdi.CreateDIBSection(memory, ctypes.byref(info), 0, ctypes.byref(bits), None, 0))
        self.gdi.SelectObject(memory, bitmap)
        self.gdi.SetStretchBltMode(memory, 4)
        self.gdi.StretchBlt(memory, 0, 0, w, h, screen, left, top, width, height, 0x00CC0020)
        data = ctypes.string_at(bits, w * h * 4)
        self.gdi.DeleteObject(bitmap)
        self.gdi.DeleteDC(memory)
        self.user.ReleaseDC(None, screen)
        return w, h, png(w, h, data)

    def send(self, *inputs):
        array = (INPUT * len(inputs))(*inputs)
        if self.user.SendInput(len(inputs), array, ctypes.sizeof(INPUT)) != len(inputs):
            raise RuntimeError("Windows refused the input")

    def mouse(self, flags, data=0):
        return INPUT(0, INPUTUNION(mi=MOUSEINPUT(0, 0, data & 0xFFFFFFFF, flags, 0, 0)))

    def keyboard(self, vk=0, scan=0, flags=0):
        return INPUT(1, INPUTUNION(ki=KEYBDINPUT(vk, scan, flags, 0, 0)))

    def perform(self, step, spot):
        action, text = step["action"], step.get("text") or ""
        if action in ("click", "double_click", "right_click", "scroll"):
            self.user.SetCursorPos(*spot)
            time.sleep(0.1)
            if action == "scroll":
                self.send(self.mouse(0x0800, 360 if text == "up" else -360))
            else:
                down, up = (0x0008, 0x0010) if action == "right_click" else (0x0002, 0x0004)
                for _ in range(2 if action == "double_click" else 1):
                    self.send(self.mouse(down), self.mouse(up))
        elif action == "type":
            units = struct.unpack(f"<{len(text.encode('utf-16-le')) // 2}H", text.encode("utf-16-le"))
            for unit in units:
                self.send(self.keyboard(scan=unit, flags=4), self.keyboard(scan=unit, flags=6))
                time.sleep(0.005)
        elif action == "key":
            codes = [KEYS[p] for p in text.lower().split("+")]
            self.send(*[self.keyboard(c) for c in codes], *[self.keyboard(c, flags=2) for c in reversed(codes)])
        elif action == "open":
            os.startfile(text)


class KeyWatch:
    """Low-level keyboard hook. Keys made by software, this helper's own included, never count."""

    # Windows keeps calling the callback for as long as the hook exists. If Python frees it, the
    # next key press crashes the process, so every watcher is kept for the life of the program.
    installed = []

    def __init__(self, windows, on_key):
        KeyWatch.installed.append(self)
        hook_type = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)
        call_next = windows.user.CallNextHookEx
        call_next.argtypes = [ctypes.c_void_p, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM]
        call_next.restype = ctypes.c_ssize_t

        def hook(code, wparam, lparam):
            if code == 0 and wparam in (0x0100, 0x0104):
                vk, _, flags = struct.unpack("III", ctypes.string_at(lparam, 12))
                name = {0x78: "approve", 0x79: "refuse", 0x7B: "stop"}.get(vk)
                if name and not flags & 0x10 and on_key(name):
                    return 1
            return call_next(None, code, wparam, lparam)

        self.callback = hook_type(hook)
        windows.user.SetWindowsHookExW.argtypes = [ctypes.c_int, hook_type, ctypes.c_void_p, wintypes.DWORD]
        windows.user.SetWindowsHookExW.restype = ctypes.c_void_p
        windows.kernel.GetModuleHandleW.restype = ctypes.c_void_p
        if not windows.user.SetWindowsHookExW(13, self.callback, windows.kernel.GetModuleHandleW(None), 0):
            raise RuntimeError("could not watch the keyboard")


# ---- talking to the app --------------------------------------------------------------------
class Stopped(Exception):
    pass


def token():
    with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"), encoding="utf-8") as f:
        for line in f:
            if line.startswith("CO_HELPER_TOKEN="):
                return line.split("=", 1)[1].strip()
    sys.exit("No CO_HELPER_TOKEN in .env. Run: bash docker/setup-env.sh, then docker compose up -d")


def call(secret, path, body=None):
    request = urllib.request.Request(
        f"{APP}/{path}", data=None if body is None else json.dumps(body).encode(), method="GET" if body is None else "POST",
        headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read() or b"null")


# ---- the helper ----------------------------------------------------------------------------
def main():
    import tkinter

    windows, secret = Windows(), token()
    root = tkinter.Tk()
    root.title("Payel helper")
    root.attributes("-topmost", True)
    label = tkinter.Label(root, wraplength=355, justify="left", anchor="nw", font=("Segoe UI", 11))
    label.pack(fill="both", expand=True, padx=10, pady=8)

    def fit():
        root.update_idletasks()
        height = max(190, root.winfo_reqheight())
        root.geometry(f"380x{height}+{root.winfo_screenwidth() - 400}+{max(0, root.winfo_screenheight() - height - 80)}")

    marker = tkinter.Toplevel(root)
    marker.overrideredirect(True)
    marker.attributes("-topmost", True)
    marker.attributes("-transparentcolor", "white")
    ring = tkinter.Canvas(marker, width=44, height=44, bg="white", highlightthickness=0)
    ring.create_oval(4, 4, 40, 40, outline="#ff2d2d", width=4)
    ring.create_oval(20, 20, 24, 24, fill="#ff2d2d", outline="")
    ring.pack()
    marker.withdraw()

    # Neither window takes the focus away from the one being worked in.
    root.update()
    for window in (root, marker):
        handle = windows.user.GetParent(window.winfo_id()) or window.winfo_id()
        style = windows.user.GetWindowLongW(handle, -20)
        windows.user.SetWindowLongW(handle, -20, style | 0x08000000 | 0x00000080)

    ui, keys, waiting, stop = queue.Queue(), queue.Queue(), threading.Event(), threading.Event()

    def on_key(name):
        if name == "stop":
            stop.set()
            keys.put("stop")
            return waiting.is_set()
        if waiting.is_set():
            keys.put(name)
            return True
        return False

    KeyWatch(windows, on_key)
    tkinter.Button(root, text="Stop (F12)", command=lambda: on_key("stop")).pack(pady=(0, 8))

    def show(text, spot=None):
        def apply():
            label.config(text=text)
            fit()
            if spot:
                marker.geometry(f"44x44+{spot[0] - 22}+{spot[1] - 22}")
                marker.deiconify()
            else:
                marker.withdraw()
        ui.put(apply)

    def decide():
        while not keys.empty():
            keys.get()
        if stop.is_set():
            raise Stopped
        waiting.set()
        answer = keys.get()
        waiting.clear()
        if answer == "stop":
            raise Stopped
        return answer == "approve"

    def run_task(task):
        base = f"w/{task['workspace']}"
        end = lambda status, note: call(secret, f"{base}/tasks/{task['id']}/end", {"status": status, "note": note[:2000]})
        show(f"Task: {task['goal'][:300]}\n\nTo work inside a window, click it first. Then press F9 to start, F10 to decline.")
        if not decide():
            return end("stopped", "Declined on the PC.")
        target = windows.foreground()
        title, program, _ = windows.describe(target)
        if blocked_window(title, program):
            target = None  # this window is never looked at; a program can still be opened
        for number in range(1, 26):
            if stop.is_set():
                raise Stopped
            if target is None:
                title, rect = NO_WINDOW, None
                width, height, image = 64, 64, png(64, 64, bytes([255]) * (64 * 64 * 4))
            else:
                title, program, rect = windows.describe(target)
                reason = blocked_window(title, program)
                if reason or rect[2] < 50 or rect[3] < 50:
                    return end("failed", reason or "The window is gone or minimised.")
                show(f"Step {number}: looking…")
                time.sleep(0.4)  # let the marker disappear before the screenshot
                if windows.foreground() != target:
                    show(f"Step {number}: click the window you chose, then press F9.")
                    if not decide() or windows.foreground() != target:
                        return end("stopped", "The chosen window was not in front.")
                width, height, image = windows.capture(rect)
            run = call(secret, f"{base}/tasks/{task['id']}/step", {
                "window": title, "width": width, "height": height, "image": base64.b64encode(image).decode()})["run"]
            show(f"Step {number}: thinking…")
            waited = time.time()
            while True:
                if stop.is_set():
                    raise Stopped
                answer = call(secret, f"{base}/steps/{run}")
                if answer["killed"] or answer["status"] == "stopped":
                    raise Stopped
                if answer["status"] == "done":
                    break
                if answer["status"] == "failed" or time.time() - waited > 180:
                    return end("failed", answer.get("error") or "No answer from the model.")
                time.sleep(1)
            step = answer["proposal"] or {}
            explanation = str(step.get("explanation", ""))
            result = lambda outcome, note="": call(secret, f"{base}/steps/{run}/result", {"outcome": outcome, "note": note[:500]})
            if step.get("action") in ("done", "ask"):
                return end("done" if step["action"] == "done" else "needs_info", explanation)
            reason = blocked_step(step, width, height)
            if not reason and target is None and step["action"] != "open":
                reason = "no window is open yet, so only opening a program is possible"
            if reason:
                result("blocked", reason)
                show(f"Step {number} blocked: {reason}.")
                time.sleep(2)
                continue
            spot = None
            if step["action"] in ("click", "double_click", "right_click", "scroll"):
                spot = (rect[0] + step["x"] * rect[2] // width, rect[1] + step["y"] * rect[3] // height)
            show(describe_step(number, title, step, explanation), spot)
            if not decide():
                result("rejected")
                continue
            show(f"Step {number}: doing it…")
            time.sleep(0.2)
            # Look again: the window may have changed while you were reading. Opening needs no window.
            if step["action"] != "open":
                now_title, now_program, now_rect = windows.describe(target)
                if windows.foreground() != target or now_rect != rect or blocked_window(now_title, now_program):
                    result("failed", "the window changed before the step")
                    continue
            try:
                windows.perform(step, spot)
                result("done")
            except Exception as error:  # reported, and the next screenshot shows what happened
                result("failed", str(error))
            time.sleep(1.5)
            if step["action"] == "open":
                # Work in the new window only if it really came to the front.
                target = windows.foreground()
                title, program, _ = windows.describe(target)
                if blocked_window(title, program):
                    target = None
        end("failed", "The 25 step limit was reached.")

    def worker():
        while True:
            try:
                task = call(secret, "claim", {})
                if not task:
                    show("Waiting for a task.\nSend one from the Computer screen, or ask Payel.")
                    time.sleep(3)
                    continue
                stop.clear()
                try:
                    run_task(task)
                    show("Task finished. See the Computer screen.")
                except Stopped:
                    call(secret, f"w/{task['workspace']}/tasks/{task['id']}/end", {"status": "stopped", "note": "Stopped on the PC."})
                    show("Stopped.")
                except Exception as error:
                    call(secret, f"w/{task['workspace']}/tasks/{task['id']}/end", {"status": "failed", "note": str(error)[:500]})
                    show(f"Failed: {error}")
                waiting.clear()
                time.sleep(2)
            except (urllib.error.URLError, OSError) as error:
                show(f"Cannot reach the app: {error}")
                time.sleep(5)

    def pump():
        while not ui.empty():
            ui.get()()
        root.after(50, pump)

    # Says "I am here" while idle, and also while waiting for your key press.
    def heartbeat():
        while True:
            try:
                call(secret, "ping", {})
            except (urllib.error.URLError, OSError):
                pass  # the worker shows the problem
            time.sleep(5)

    threading.Thread(target=heartbeat, daemon=True).start()
    threading.Thread(target=worker, daemon=True).start()
    pump()
    root.mainloop()


def selftest():
    def click(x, y):
        return {"action": "click", "x": x, "y": y, "text": None}

    def key(text):
        return {"action": "key", "text": text}

    assert blocked_window("Untitled - Notepad", "notepad.exe") is None
    assert blocked_window("Administrator: x", "cmd.exe")
    assert blocked_window("My Bank - Google Chrome", "chrome.exe")
    assert blocked_window("JARVIS · Company OS - Google Chrome", "chrome.exe")
    assert blocked_window("Payel · Company OS", "msedge.exe")
    assert blocked_step(click(10, 10), 100, 100) is None
    assert blocked_step(click(100, 10), 100, 100)
    assert blocked_step(click(None, 1), 100, 100)
    assert blocked_step(key("ctrl+s"), 1, 1) is None
    for bad in ("delete", "shift+delete", "win+r", "f9", "f12", ""):
        assert blocked_step(key(bad), 1, 1), bad
    assert blocked_step({"action": "open", "text": "cmd"}, 1, 1)
    assert blocked_step({"action": "open", "text": "notepad"}, 1, 1) is None
    assert blocked_step({"action": "format_disk"}, 1, 1)

    def typed(text):
        return blocked_step({"action": "type", "text": text}, 1, 1)

    assert typed("hello") is None and typed("হৃদয়\u200d") is None
    for hidden in ("send\n", "a\tb", "a\u202eb", "a\u200bb", "x\r", "a\x00"):
        assert typed(hidden), repr(hidden)
    shown = describe_step(1, "T\n" * 50, {"action": "type", "text": "y" * 500}, "line\n" * 500)
    assert blocked_step({"action": "click", "x": 1, "y": 1, "text": "Cancel"}, 9, 9)
    clicked = describe_step(1, "T", {"action": "click", "text": "Cancel"}, "m")
    assert "AT: the red ring" in clicked and "Cancel" not in clicked
    assert "y" * 500 in shown and len(shown.splitlines()) == 6 and shown.index("y" * 500) < shown.index("Model says")
    image = png(2, 1, bytes([1, 2, 3, 0, 4, 5, 6, 0]))
    assert image.startswith(b"\x89PNG") and zlib.decompress(image[41:-16]) == bytes([0, 3, 2, 1, 6, 5, 4])
    if sys.platform == "win32":
        assert ctypes.sizeof(INPUT) == (40 if ctypes.sizeof(ctypes.c_void_p) == 8 else 28)
        windows = Windows()
        w, h, shot = windows.capture((0, 0, 40, 20))
        assert (w, h) == (40, 20) and shot.startswith(b"\x89PNG")
        KeyWatch(windows, lambda name: False)
        import gc
        gc.collect()
        assert KeyWatch.installed and KeyWatch.installed[-1].callback, "the key watcher must stay alive"
        # A key nothing reacts to (F24): the hook must survive being called.
        windows.send(windows.keyboard(0x87), windows.keyboard(0x87, flags=2))
        message = wintypes.MSG()
        for _ in range(20):
            windows.user.PeekMessageW(ctypes.byref(message), None, 0, 0, 1)
            time.sleep(0.01)
    print("helper self-test ok")


if __name__ == "__main__":
    selftest() if "--selftest" in sys.argv else main()
