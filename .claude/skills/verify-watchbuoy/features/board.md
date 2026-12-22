# Board

Every bot's open items in five lanes, plus items finished in the last 3 days.

## Sub-features

- `lanes` Planned, In progress, Waiting, Needs you, Done, each with a count.
- `cards` title, bot tag, origin, number, and a line per linked worker.
- `archive` older finished items grouped by day, 50 at a time.

## How to get to it (user POV)

Open Watchbuoy. Board is the first tab. Archive is the second.

## Driving it with panel.py and plugin shot

- Run `panel.py click "Board"`, then `orca plugin shot local.watchbuoy --panel board`. The narrow sidebar shows a lane switcher. A wide panel shows five columns.
- Correct: the header says `Updated <time> · N open · M bots`, and N equals the items in `orca bot list` plus `orca bot item list --bot <name>` for each bot.
- Check: compare the lane counts with `board.read` through `dev request`, then compare two or three items with `orca bot item list`.
- Proof: the shot and the counts. Do not paste titles into anything committed.
- Changes anything: no. The read stores one usage reading in the plugin's own storage.

## Gotchas

- Items move while agents work, so take the shot and the Orca read close together.
- A Done item without a finish time is left out and counted in a notice.
