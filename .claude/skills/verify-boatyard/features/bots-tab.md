# Bots tab

One card per bot with counts for each state (Needs you, In progress, Waiting, Planned, Done), alerts and Open chat. The bot's name opens its page (Work, Stats, Setup with skills).

## Sub-features

- `overview` cards, pills and counts. `create` the builder. `templates` the list.

## How to get to it (user POV)

Click Bots.

## Driving it with panel.py and plugin shot

- `panel.py click "Bots"`, then a shot.
- Correct: one card for each bot in `orca bot list`, with counts matching the Board.
- Proof: the shot and `orca bot list`.
- Changes anything: no. Open chat opens a real chat, so leave it unless the bot is a throwaway.

## Gotchas

- The segment buttons carry counts in their names, so use `panel.py find` before clicking one.
