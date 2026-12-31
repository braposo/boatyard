# Board

Every bot's open items in four lanes, then a list of items finished in the last 24 hours.

## Sub-features

- `lanes` Planned, In progress, Waiting, Needs you, each with a count.
- `done` list under the lanes: day groups, bot and project pills (a row's project pills match the project toggles that keep it), 10 rows (5 in the sidebar), then **Show 10 more**.
- `cards` title without its project tag, bot and project pills, number. No chat label or worker lines: those are on the item page.
- `archive` older finished items grouped by day, 50 at a time, then any with no completion time.
- `filter` **Bot** and **Project** menus over the lanes and Archive, with a removable tag per choice. In the sidebar, **N need you** jumps to the Needs you panel. Check that the shown and hidden counts add up, that a hidden Needs you item is marked, that the choice stays after a live update, and that **Clear filter** restores everything. A project toggle's count matches the items titled with that project (`[Name]` or `Name:`, any spelling in `settings.json`), plus untitled items whose `dispatch` refs sit, in `orca orchestration worker-list`, under a repo id of that project in `orca project list`. Toggles change nothing outside the page.

## How to get to it (user POV)

Open Boatyard. Board is the first tab. The Archive button in the Done heading opens the Archive, and the Board tab goes back.

## Driving it with panel.py and plugin shot

- Run `panel.py click "Board"`, then `orca plugin shot local.boatyard --panel board`. The narrow sidebar stacks the four panels. A wide panel shows them as columns.
- Correct: the header says `Updated <time> · N open · M bots`, and N equals the items in `orca bot list` plus `orca bot item list --bot <name>` for each bot.
- Check: compare the lane counts with `board.read` through `dev request`, then compare two or three items with `orca bot item list`.
- Proof: the shot and the counts. Do not paste titles into anything committed.
- Changes anything: no. The read stores one usage reading in the plugin's own storage.

## Gotchas

- Items move while agents work, so take the shot and the Orca read close together.
- A finished item without a completion time is in the Archive, never in Done.
