# Worker and bot controls

Open workspace, Stop, Close, Keep open and Open chat.

## Sub-features

- `open-workspace` shows the workspace. `keep-open` cancels automatic release, with no confirm.
- `stop` ends a supervised worker, after Confirm. `close` closes a finished worker's terminal, after Confirm.
- `open-chat` opens a bot's Home chat.

## How to get to it (user POV)

Workers tab rows, and Open chat on a bot card.

## Driving it with panel.py and plugin shot

Start one throwaway at a time, in a scratch folder that is not a real project, with a title no other task has:

```
orca orchestration worker-start --from <your session id> --worktree path:<scratch folder> --agent claude --model claude-haiku-5-5 --task-title "THROWAWAY-<random> <what>" --spec "<trivial task>"
```

A worker that belongs to no bot shows as **Supervised worker**, not by its title, because Orca's worker list gives no title. So before every click:

1. `orca orchestration worker-list --json`: the only dispatches that are not released and are still in progress must be your throwaway and ones whose rows show another name. Note the throwaway's dispatch id and terminal state.
2. Exactly one panel row may carry the name you are about to click (`Supervised worker`, its model and your scratch folder). `panel.py click` refuses when two buttons share a name. Stop if you cannot tie the row to your dispatch id.
3. `worker-show --dispatch <id> --json` and a shot: the before proof.

Then, by name, where `<name>` is the row's name:

- Keep open: `click "Keep <name> open"`. Correct: the row shows Kept open, and `worker-show` or `worker-list` says the terminal is `retained`.
- Stop: `click "Stop <name>"`, read the box with `find "<name>"`, check the text names your title, then `click "Confirm stopping <name>"`. Correct: the flash says Stopped, the row moves to Finished, and `worker-show` says stopped.
- Close: on the finished row, `click "Close the terminal of <name>"`, read the box, then `click "Confirm closing <name>"`. Correct: the row says Terminal closed and the terminal state is `released`.

- Proof: shots before, at the confirm box and after, and `worker-show` before and after.
- Changes anything: yes. Throwaway workers only. Open workspace and Open chat only change what Orca shows.

## Gotchas

- Click only the row you tied to your throwaway. The list also holds your own session.
- Orca releases a finished worker's terminal at once unless it was kept open. Press Keep open while it still runs, and give the task enough time, for example `sleep 600`, so a busy foreground window does not cost you the run.
- A confirm token works once and expires after 5 minutes.
