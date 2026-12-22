# Template picker

Pick a template or design a bot, see the exact create command, and get the request text. Watchbuoy never creates a bot.

## Sub-features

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

- Add to Orca and View source open a browser on the owner's screen. Do not click them.
