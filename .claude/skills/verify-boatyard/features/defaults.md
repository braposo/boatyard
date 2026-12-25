# Defaults

House rules, your own rules, setup charts, skill packs, the model order for each kind of work, private bots, and the less used settings. House rules, charts, packs, orders and less used settings are each marked Default or Changed.

## Sub-features

- `rules`, `own rules`, `setups`, `skill packs`, `model order`, `private bots`, `wait`, `never use`, `broken settings` warning.

## How to get to it (user POV)

Bots tab, Defaults. Open a kind of work to see its order.

## Driving it with panel.py and plugin shot

- `panel.py click "Bots"`, `panel.py click "Defaults"`, then a shot, in light and in dark.
- Read check: `orca plugin dev request local.boatyard defaults.read --json`.
- Correct: every rule, setup and skill pack in `bundled/defaults.json` and five kinds of work, all Default on a clean setup, no rules of your own, one model per kind marked "Used now".
- Write check: change the wait, read the confirm box, Confirm, check `~/.orca/boatyard/settings.json` holds only that key, then Put back and check it is gone.
- Order check: Edit a kind of work, move a model, Save, read the confirm box, Cancel. Nothing changes.
- Changes anything: only after Confirm.

## Gotchas

- `live/` is rewritten when the view is read. That is expected.
- With a settings file that cannot be read, `live/rules.md` keeps what was last written.
