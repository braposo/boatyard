# Model picker

`~/.orca/boatyard/live/pick <type>`, outside the panel.

## Sub-features

- `small`, `normal`, `complex`, `hard`, `review`.

## How to get to it (user POV)

Any bot's terminal, as the house rules say.

## Driving it with panel.py and plugin shot

- Run it for each type and compare with `orca agent models` and `orca account list`.
- Correct: a listed model, and a reason with percentages that match. No email or id anywhere in the output.
- Changes anything: no.

## Gotchas

- Never save the output of `orca account list`: it holds account emails.
