# Bot skills

Switches that move a bot's skill between `skills/` and `skills-disabled/`, and Add a skill from library.

## Sub-features

- `list` one switch per folder in the bot's `skills/`.
- `off` / `on` move the folder after Confirm. Nothing is deleted.
- `add` copy a library skill in after Confirm.

## How to get to it (user POV)

Bots tab, Overview, the bot's name on its card, then Setup.

## Driving it with panel.py and plugin shot

- Read check: compare `skills.read` through `dev request` with the folders in the bot's home.
- Correct: every folder is listed, with its description from `SKILL.md`.
- Write check, throwaway bot only: flip a switch, read the confirm text, confirm, then check the folder moved and flip it back.
- Proof: shots before, at the confirm box and after, plus the folder listing.
- Changes anything: yes after Confirm. Do not try it on a real bot.

## Gotchas

- A folder without `SKILL.md` is still listed, with no description.
- Turning off a folder that other skills link to breaks those links.
- A check with no throwaway bot is read only. Do not create a bot for it without the owner.
