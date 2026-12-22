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

The confirm box says only the row's name, `Stop "Supervised worker"?`, with no dispatch or terminal id, and the panel is given no id. So the tie is by counting, repeated with the box open:

- exactly one dispatch in your scratch folder is not released, and it is yours;
- exactly one `workers.read` row has that folder, your throwaway's model and the action.

If either count is not one, or the box is not inside that row, press `Cancel, keep <name>` and stop.

Then, by name, where `<name>` is the row's name, adding the model, folder and name after each click so it stays inside that row:

- Keep open: `click "Keep <name> open"`. Correct: `worker-show` says the terminal is `retained` at once and still `retained` after the worker finishes, and the row shows Kept open.
- Stop: `click "Stop <name>"`, wait for `button Confirm stopping <name>`, read the box, count again, then click it. Correct: the panel says Stopped, the row leaves Running, and `worker-show` says stopped and released.
- Close: on the finished row, `click "Close the terminal of <name>"`, wait for `button Confirm closing <name>`, read the box, count again, then click it. Correct: `worker-show` says the terminal is `released`.
- After each action, compare `worker-list` with a copy from before it: no other worker may have changed.

- Proof: shots before, at the confirm box and after, and `worker-show` before and after.
- Changes anything: yes. Throwaway workers only. Open workspace and Open chat only change what Orca shows.

## Gotchas

- Click only the row you tied to your throwaway. The list also holds your own session.
- See SKILL.md: a press can report ok and do nothing, and a new button can need Refresh.
- Orca releases a finished worker's terminal at once unless it was kept open. Press Keep open while it still runs, and give the task enough time, for example `sleep 600`, so a busy foreground window does not cost you the run.
- A confirm token works once and expires after 5 minutes.
