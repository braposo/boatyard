"""Read or click the Watchbuoy sidebar panel through `orca computer` element actions.

usage: python -I panel.py front                 is Orca the front window? (exit 0 yes, 3 no)
       python -I panel.py find <text>           print tree lines that contain <text>
       python -I panel.py click <exact name>    click the one button or toggle with that name, only if Orca is in front
Never uses --restore-window, never moves the pointer.
"""
import json, re, shutil, subprocess, sys, time

ORCA = shutil.which("orca")
PS = ("Add-Type -Namespace W -Name U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr "
      "GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, "
      "out uint p);'; $p=[uint32]0; [void][W.U]::GetWindowThreadProcessId([W.U]::GetForegroundWindow(), [ref]$p); "
      "(Get-Process -Id $p).ProcessName")


def front():
    return subprocess.run(["powershell", "-NoProfile", "-Command", PS], capture_output=True, text=True).stdout.strip()


def orca(*args):
    out = subprocess.run([ORCA, "computer", *args, "--json"], capture_output=True, encoding="utf-8", errors="replace").stdout
    return json.loads(out)


def tree():
    snap = orca("get-app-state", "--app", "Orca", "--no-screenshot")["result"]["snapshot"]
    if snap["truncation"]["truncated"]:
        print("note: tree truncated")
    return snap["treeText"].splitlines()


cmd = sys.argv[1]
if cmd == "front":
    name = front()
    print(time.strftime("%H:%M:%S"), "front window:", name)
    sys.exit(0 if name.lower() == "orca" else 3)
if cmd == "find":
    for line in tree():
        if sys.argv[2].lower() in line.lower():
            print(line.strip()[:400])
if cmd == "click":
    name = sys.argv[2]
    pat = re.compile(r"\s*(\d+) (?:toggle )?button " + re.escape(name) + r"(?:, (?:Value|Secondary Actions).*)?$")
    hits = [m.group(1) for m in (pat.match(line) for line in tree()) if m]
    if len(hits) != 1:
        sys.exit(f"not clicked: {len(hits)} elements named {name!r}")
    who = front()
    if who.lower() != "orca":
        print(time.strftime("%H:%M:%S"), f"not clicked: front window is {who}")
        sys.exit(3)
    r = orca("click", "--app", "Orca", "--element-index", hits[0], "--no-screenshot")
    action = r.get("result", {}).get("action", {})
    print(time.strftime("%H:%M:%S"), f"click {name!r} element {hits[0]} front={who} ok={r.get('ok')} delivery={action.get('delivery')}",
          r.get("error", {}).get("message", "")[:160])
    sys.exit(0 if r.get("ok") else 1)
