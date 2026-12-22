# Workers tab

Stats, running workers and finished workers, merged from terminals, bot work and supervised workers.

## Sub-features

- `stats` Needs attention, Working, Finished, Failed.
- `running` and `finished` ledgers, one row per dispatch.
- `output` last 20 lines, only on Show output.

## How to get to it (user POV)

Click Workers.

## Driving it with panel.py and plugin shot

- `panel.py click "Workers"`, then a shot.
- Correct: each live worker in `orca orchestration worker-list --json` appears once under Running, and a settled one under Finished.
- Check the row of a throwaway worker: name is its task title, with agent, model and workspace.
- Proof: the shot and `worker-show` for the throwaway.
- Changes anything: no. Show output is only for a throwaway row.

## Gotchas

- Most bot workers are chat sessions with no terminal pane, so they have no Show output or Focus.
- Only 40 finished rows are shown.
