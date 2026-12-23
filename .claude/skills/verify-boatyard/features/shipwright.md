# Shipwright and card contents

The start box while there is no Shipwright, Shipwright as the default handler, and what each card carries.

## Sub-features

- `start` the box on Overview and Create bot. `handler` the default choice. `card` rules, proof and model suggestion.

## How to get to it (user POV)

Bots tab, Overview or Create bot.

## Driving it with panel.py and plugin shot

- With no bot called Shipwright: the start box shows, with a `bot create --offer --name Shipwright` command.
- `dev request local.watchbuoy create.build` with a made up form and `"coding": true`: the command names `live/rules.md`, the proof line, `--agent` and `--model`, and with `skills` in the form, the `live/add-skills` command listing them by name.
- Never send a card to check it. Accepting one is the owner's step.
- Changes anything: no.

## Gotchas

- With a built-in template and an empty "What it does", the proof line goes in the reports text, so the template keeps its own job text.
