---
name: verify-boatyard
description: "Prove a Boatyard feature on the real running Orca plugin: open the sidebar panel, click through it, capture screenshots and Orca's own records. Use before claiming a panel, worker or bot feature works."
---

# Verify Boatyard

The plugin id is `boatyard`, so every `orca plugin` command names `local.boatyard`.

Boatyard is an Orca plugin with an HTML sidebar panel, a wide board editor and a worker. It reads real bots, items, workers and terminals, and some buttons change them. Read **Safety** before you click anything.

Feature by feature steps are in [features/README.md](features/README.md).

## Safety

- **Switch model by usage** changes a bot again later by itself. Turn it on only for a throwaway bot, and only with the owner's yes.
- Stop, Close, Keep open and skill changes are only tried on throwaway workers and bots that you started for this check.
- Answering a Needs you question is never tried on a real item. Boatyard cannot answer items at all, so do not answer one in Orca to make a check pass.
- Do not press Output, Go to terminal or Open chat on a real row. Output and chats are private.
- Proof is saved outside Git. Screenshots show private item titles and chat names.
- Never commit item titles, chat text, email addresses, account details or personal paths.
- The owner approves plugin access. Never pass `--approve`.

## Launch

The plugin is normally already loaded as a development plugin.

```
orca plugin list                      # local.boatyard should say running, dev
orca plugin open local.boatyard --panel board
```

`open` shows the panel in the right sidebar. It does not bring Orca to the front.
The loaded folder may be a different checkout from yours, so your edits may not be running. Ask the owner before `orca plugin dev load <your checkout>`, and load the original folder again afterwards.

## Doctor

Read only. Run it first, and again after anything surprising.

```
orca plugin list
orca plugin logs local.boatyard
orca plugin dev request local.boatyard board.read --json
orca plugin shot local.boatyard --panel board --out <proof>/doctor.png --json
```

Healthy: status running, no log errors, `result.ok` is true, and the shot reports `errors: []`.

## Drive

Click the sidebar panel with element clicks through `orca computer`, using [panel.py](panel.py).

```
python -I .claude/skills/verify-boatyard/panel.py front
python -I .claude/skills/verify-boatyard/panel.py find "button Stop"
python -I .claude/skills/verify-boatyard/panel.py click "Status"
python -I .claude/skills/verify-boatyard/panel.py click "Stop <name>" "<model>" "<folder>" "<name>"   # only inside that row
```

Rules:

- **Foreground condition.** Click only while Orca is already the front window. `click` checks the front window right before it clicks and does nothing otherwise. If another app is in front, wait, and ask the owner if it stays there. Raise Orca only when the owner says you may. Never move the pointer.
- **Stop when someone is back.** `panel.state()` returns the front window, the time of the last mouse or keyboard input and the idle seconds. Set `PANEL_INPUT_TICK` to that input time before a run and every later click refuses once anyone types or moves the mouse.
- **A press can do nothing and still report ok.** Seen on Keep open, Stop and Close: up to three presses had no effect, or Orca answered `Invoke failed`, before one worked. The likely cause is the panel redrawing between the read and the press, which is not confirmed. After every click, check for its effect (the confirm box, or `worker-show`). Before pressing again, repeat your safety checks.
- **Press Refresh if a row or button is missing.** Twice the workers list did not offer a new Close or Stop button for about 30 to 40 seconds until Refresh was pressed.
- Words after the name limit the click to one row card holding all of them. Use this for every row button.
- `find` searches the whole Orca window, chat text included. Search for `button <name>`, and do not save other matching lines.
- Buttons are clicked by their full accessible name, which includes the worker's name, such as `Stop <name>`, `Confirm stopping <name>`, `Close the terminal of <name>`, `Confirm closing <name>` and `Keep <name> open`. `click` refuses when zero or several elements match.
- The accessibility tree can be empty of web content on the first reads. Read it again. The front window and input checks in `panel.py` use Windows calls and have only been run on Windows.
- Take screenshots with `orca plugin shot`, never a full window capture.
- Put the panel back on the Board tab when you finish: `panel.py click "Board"`.

### Routes that do not work

| Route | Why |
| --- | --- |
| `orca plugin shot --act` on the sidebar panel | Refused: the panel is HTML. |
| `orca computer` coordinate clicks | Refused in the background on Windows: they need the real mouse. |
| `orca plugin shot --editor <file.boatyard.json> --act` on the wide board | Clicks land, but only while Orca is minimised, and the editor reloads on every call. The tab and any confirm box are gone before the next call, so you cannot read a confirm box and then press Confirm. Do not use it for Stop or Close. |
| `orca plugin dev request` | Calls the real worker handlers. Good for read checks and refusals, but it clicks nothing and is not panel proof. |

A page rendered outside Orca with made up data is not the real app. Label it as an extra if you make one.

## Evidence

Write to a folder outside Git, for example `~/orca-boatyard-evidence/<task>/`. For each check save:

1. A panel screenshot before the action and after it.
2. The click lines `panel.py` printed, with their times.
3. Orca's own record of the result, for workers `orca orchestration worker-show --dispatch <id> --json` before and after.
4. A short report: what was checked, what happened, what failed, what was not checked.

A screenshot alone does not prove a change. Read the result back from Orca.

## Status of this skill

Proven on the real app: Launch, Doctor, the read checks, tab clicks on the sidebar, a click on the old Workers tab on the wide board, and Keep open, Close and Stop on throwaway workers through the sidebar panel. Not run: the other clicks in the feature map.

## Cleanup

- Stop or release only the workers you started, by their dispatch id.
- Leave the panel on the Board tab.
- Keep the proof folder.
- Do not remove or hide projects you did not create. A folder opened as a workspace stays listed in Orca, so report it.
