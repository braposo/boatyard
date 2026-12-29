# Status page

Provider usage, the chats and workers running now, and finished workers.

## Sub-features

- `warnings` on each running row: waiting, or no activity for 15 minutes. Usage shows used up or running out in the usage strip. There is no Needs attention panel.
- `running` one card per chat and worker, grouped by Bot, Project or AI provider.
- `finished` closed until pressed, with Close or Workspace.
- `row` pressing a running row (or Enter on its title) opens its workspace, a bot's chat its chat. Stop, Keep open and the PR sit on the row.
- `output` last 20 lines, only on Output (under More).

## How to get to it (user POV)

Click Status.

## Driving it with panel.py and plugin shot

- `panel.py click "Status"`, then a shot.
- Correct: each running chat in `orca agent list --json` and each live worker in `orca orchestration worker-list --json` appears once.
- A private or paused bot appears nowhere, including through its workers. Usage still counts it.
- Check the card of a throwaway worker: bot, project and model.
- Proof: the shot and `worker-show` for the throwaway.
- Changes anything: no. Output is only for a throwaway row.

## Gotchas

- Most bot workers are chat sessions with no terminal pane, so they have no Output or Go to terminal.
- Only 40 finished rows are shown.
- While a bot is private or paused, a worker Orca ties to no bot is only counted.
