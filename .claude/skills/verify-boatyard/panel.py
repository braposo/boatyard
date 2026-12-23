"""Read or click the Boatyard sidebar panel through `orca computer` element actions.

usage: python -I panel.py front                 is Orca in front, with no input since the run started? (exit 0 yes, 3 no)
       python -I panel.py find <text>           print tree lines that contain <text>
       python -I panel.py click <exact name> [word ...]   click the one button or toggle with that name, only if Orca is
                                          in front; with words, only if it sits in a row card holding them all
Set PANEL_INPUT_TICK (printed by `state()`) to refuse every click after any mouse or keyboard input.
Never uses --restore-window, never moves the pointer.
"""
import ctypes, json, os, re, shutil, subprocess, sys, time
from ctypes import wintypes

ORCA = shutil.which("orca")
USER, KERNEL = ctypes.windll.user32, ctypes.windll.kernel32
USER.GetForegroundWindow.restype = wintypes.HWND
USER.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
KERNEL.OpenProcess.restype = wintypes.HANDLE
KERNEL.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
KERNEL.CloseHandle.argtypes = [wintypes.HANDLE]
KERNEL.GetTickCount.restype = wintypes.DWORD


class LastInput(ctypes.Structure):
    _fields_ = [("size", wintypes.UINT), ("time", wintypes.DWORD)]


def state():
    """(front process name, tick of the last mouse or keyboard input, idle seconds). In process, so it takes no time."""
    pid, size, last = wintypes.DWORD(), wintypes.DWORD(1024), LastInput(ctypes.sizeof(LastInput), 0)
    USER.GetWindowThreadProcessId(USER.GetForegroundWindow(), ctypes.byref(pid))
    name, path = "unknown", ctypes.create_unicode_buffer(1024)
    handle = KERNEL.OpenProcess(0x1000, False, pid.value)
    if handle:
        if KERNEL.QueryFullProcessImageNameW(handle, 0, path, ctypes.byref(size)):
            name = os.path.splitext(os.path.basename(path.value))[0]
        KERNEL.CloseHandle(handle)
    USER.GetLastInputInfo(ctypes.byref(last))
    return name, str(last.time), ((KERNEL.GetTickCount() - last.time) & 0xFFFFFFFF) // 1000


def orca(*args):
    out = subprocess.run([ORCA, "computer", *args, "--json"], capture_output=True, encoding="utf-8", errors="replace").stdout
    return json.loads(out)


def tree():
    snap = orca("get-app-state", "--app", "Orca", "--no-screenshot")["result"]["snapshot"]
    if snap["truncation"]["truncated"]:
        print("note: tree truncated")
    return snap["treeText"].splitlines()


def blocked():
    """Why a click is not allowed now, or None. PANEL_INPUT_TICK holds clicks off once anyone types or moves the mouse."""
    name, tick, _ = state()
    if name.lower() != "orca":
        return f"front window is {name}"
    if os.environ.get("PANEL_INPUT_TICK") not in (None, tick):
        return "mouse or keyboard input since the run started"
    return None


def card(lines, i, words):
    """The lines of the one row card holding line i and every word, or None. Climbs to the smallest such subtree."""
    depth = lambda line: len(line) - len(line.lstrip())
    j = i
    while True:
        d = depth(lines[j])
        j = next((k for k in range(j - 1, -1, -1) if depth(lines[k]) < d), None)
        if j is None:
            return None
        end = next((k for k in range(j + 1, len(lines)) if depth(lines[k]) <= depth(lines[j])), len(lines))
        sub = "\n".join(lines[j:end])
        if all(w in sub for w in words):
            return lines[j:end] if sub.count("button Open the workspace of ") == 1 else None


cmd = sys.argv[1]
if cmd == "front":
    name, _, idle = state()
    print(time.strftime("%H:%M:%S"), "front window:", name, "idle:", idle, "s", blocked() or "")
    sys.exit(3 if blocked() else 0)
if cmd == "find":
    for line in tree():
        if sys.argv[2].lower() in line.lower():
            print(line.strip()[:400])
if cmd == "click":
    name = sys.argv[2]
    pat = re.compile(r"\s*(\d+) (?:(?:toggle )?button|switch) " + re.escape(name) + r"(?:, (?:Value|Secondary Actions).*)?$")
    lines = tree()
    hits = [(i, m.group(1)) for i, m in enumerate(pat.match(line) for line in lines) if m]
    if len(hits) != 1:
        sys.exit(f"not clicked: {len(hits)} elements named {name!r}")
    i, index = hits[0]
    words = sys.argv[3:]
    if words and not card(lines, i, words):
        sys.exit(f"not clicked: {name!r} is not inside one row holding {words}")
    why = blocked()
    if why:
        print(time.strftime("%H:%M:%S"), f"not clicked: {why}")
        sys.exit(3)
    r = orca("click", "--app", "Orca", "--element-index", index, "--no-screenshot")
    action = r.get("result", {}).get("action", {})
    print(time.strftime("%H:%M:%S"), f"click {name!r} element {index} in row {words} ok={r.get('ok')} delivery={action.get('delivery')}",
          r.get("error", {}).get("message", "")[:160])
    sys.exit(0 if r.get("ok") else 1)
