# Usage history

Session and weekly meters per provider, with a small trend and a plain run-out estimate.

## Sub-features

- `meters`, `trend`, `estimate`.

## How to get to it (user POV)

The Usage strip at the top of the Board.

## Driving it with panel.py and plugin shot

- Take a Board shot and read `orca account list --json` at the same time.
- Correct: percentages and reset times match. An estimate appears only with 3 readings spanning 20 minutes (session) or 3 hours (weekly), else it says Not enough data yet.
- Proof: the shot and the percentages only. Never save account names, emails or plans.
- Changes anything: no beyond the one reading the Board read stores.

## Gotchas

- History builds up from full board reads, and from events at most every 5 minutes, so a fresh install shows no trend.
