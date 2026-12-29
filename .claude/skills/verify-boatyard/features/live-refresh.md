# Live refresh

The open board, archive and Workers list update when Orca reports an agent or workspace change. There is no timer.

## Sub-features

- `events` `agent.status.changed`, `workspace.created`, `workspace.removed`, at most one read every 15 seconds. An event reads only the bot list and open items.
- `quiet` it does not redraw over an open item or a form.

## How to get to it (user POV)

Leave the panel open while agents work.

## Driving it with panel.py and plugin shot

- Take a shot, wait for a minute or more while an agent changes state, take another. Do not press Refresh.
- Correct: the Updated time or a lane count changes by itself.
- `orca plugin dev emit local.boatyard workspace.created --data '{"workspaceId":"proof","kind":"worktree","path":"/proof","branch":"proof"}'` fires a test event at the worker. `delivered.worker` must be true.
- Proof: both shots with their times.
- Changes anything: no. Do not emit `agent.status.changed`, which can notify the owner.

## Gotchas

- Real agent events arrive all the time while agents run, so a test event alone does not prove cause.
