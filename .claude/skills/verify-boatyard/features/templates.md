# Template picker

Pick a template or design a bot, see the exact create command, and get the request text. Boatyard never creates a bot.

## Sub-features

- `roles` Bug Fixer, Verifier and Gardener: each shows the core pack, then Verifier its review pack and Bug Fixer its own skills (Gardener has no more); Bug Fixer and Gardener start with This bot writes code ticked.
- `step2` no bot is chosen, and Add chosen skills is off until you pick one.
- `builtin` Orca's template ids. `examples` bundled and your own. `custom` four fields. `links` Add to Orca and View source.

## How to get to it (user POV)

Bots tab, then Create bot or Templates.

## Driving it with panel.py and plugin shot

- Click Create bot, pick a template, and read Step 1.
- Correct: the command preview is one `orca bot create --offer` line and nothing has run. `orca bot list` is unchanged.
- Refusals: `dev request ... offer.build` with a missing field returns `ok: false` and names the field.
- Proof: a shot of the preview and `orca bot list` before and after.
- Changes anything: no. Save as my template writes a file and Add chosen skills copies skills, so only use them for a throwaway.

## Gotchas

- The create-request list is a plain select. `orca computer set-value` does not change it, and its open options are not in the accessibility tree: that is how the browser exposes it, not a Boatyard fault. Use `dev request ... handler.set --data` and say so.
- Add to Orca and View source open a browser on the owner's screen. Do not click them.
