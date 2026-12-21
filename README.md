# Watchbuoy

Local Orca plugin: a read-only board of every bot's items. A narrow sidebar panel with a lane switcher, and the same board as five columns in a wide editor tab (open any `*.watchbuoy.json` file; its content is ignored). A Board / Archive switch sits in both, in one header row with the scope, last update and Refresh.

- **Lanes:** Planned, In progress, Waiting, Needs you, Done.
- **Done:** items finished (done or cancelled) in the last 3 days, by Orca's own completion time (`closedAt`), newest first. The cutoff is the `DONE_DAYS` constant in `board/render.js`.
- **Archive:** older finished items as an aligned list (number, title, bot, outcome, time), grouped by day, newest first, 50 rows at a time.
- **Cards:** the title first, then one meta line (bot tag, origin, number). The lane already gives the status, so cards do not repeat it. A worker is one line with its state dot, agent, model, state and workspace. A question held for you is marked and outlined; finished cards are quieter.
- **Usage:** a compact strip above the board with one block per provider Orca reports: small session and weekly meters (percent used, reset time). Not tied to any item. A meter turns red at 90% or more.
- **Item detail:** click a card or an archive row (Enter or Space on the focused title or row) to open that item inside Watchbuoy; **Back** or Escape returns. It shows title, number, bot, status, done means, description, linked workers (agent, model, state, workspace), the newest 10 comments and status changes, and its actions (pull request links and Show workspace) together under the title. A pull request link opens in your browser through Orca's own `shell.openExternal` on a click, `github.com` pull request URLs only. A worker whose workspace matches a real Orca workspace by path also gets a **Show workspace** button (`workspace.open`). Orca has no API to open an item itself, so that is not offered.

A field Orca does not provide is not shown (no placeholders).

## Data

Read-only Orca CLI commands with fixed arguments, nothing else (no transcripts, chats, files or network). Descriptions and comments are read only for the single item you open:

| Shown | Source |
| --- | --- |
| Open items, status, origin, linked workers | `orca bot list --json`, then `orca bot item list --bot <name> --limit 100 --json` for each bot, followed through `nextCursor` (at most 10 pages per bot, 20 bots) |
| Done lane and Archive | the same list with `--status done,canceled`, paged the same way; number, title, outcome and `closedAt` only. An item without `closedAt` is never dated by guess: it is left out and counted in a notice |
| Owner bot | the bot whose list the item came from |
| Question | an explicit question held on a Needs you item (only its presence is read). Orca has no field for "review", so nothing is shown as Review |
| Item detail (on click only) | `orca bot item show <uid> --json` for the one opened item, then `worker-show` for its linked workers. Text is bounded; automation links, reports, images and question options are not kept |
| Worker model, workspace | `orca orchestration worker-show --dispatch <id> --json` for each linked worker of an open item (workspace reduced to its last path segment). If that gives only an internal id, the bot's `orca bot work list --bot <name> --json` name is used |
| Usage | `orca account list --json`: session and weekly percent used and reset time of each provider reported as ok |

Account emails, ids, plans and spend are never read onward. Orca does not record tokens or cost per worker or item, so they are not shown. Each screen shows the scope, when it was last read, and a manual Refresh. There is no polling, storage, logging or write.

## Execution

- Profile `trusted-worker` with two capabilities: `workspace:read` (`workspace.list`, only to match a worker's workspace path to its id) and `workspace:write` (`workspace.open`, only on a click on Show workspace; Orca names this one for opening a workspace). The plugin host has no sandboxed way to run the CLI, so `worker.mjs` runs fixed `execFile` calls (no shell, scrubbed environment, 20 s timeout) in `board/read.mjs`. The only variable arguments come from the CLI's own answers and are checked against strict patterns: a bot name, a pagination cursor, a dispatch id.
- Loading or enabling it needs `--approve <fingerprint>` from the owner. It is not installed, loaded or published.

## Checks

`orca plugin validate .`, `orca plugin inspect .`, `orca plugin test .` (synthetic data only), `orca plugin check .`.

## License

MIT, see [LICENSE](LICENSE).
