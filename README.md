# Watchbuoy

Local Orca plugin: a read-only board of every bot's items. A narrow sidebar panel with a lane switcher, and the same board as five columns in a wide editor tab (open any `*.watchbuoy.json` file; its content is ignored). A Board / Archive switch sits in both.

- **Lanes:** Planned, In progress, Waiting, Needs you, Done.
- **Done:** items finished (done or cancelled) in the last 3 days, by Orca's own completion time (`closedAt`), newest first. The cutoff is the `DONE_DAYS` constant in `board/render.js`.
- **Archive:** a compact list of older finished items (number, title, bot, outcome, date), newest first, 50 rows at a time.
- **Usage:** one row per provider Orca reports, with session and weekly percent used and reset time. Not tied to any item.

A field Orca does not provide is not shown (no placeholders).

## Data

Read-only Orca CLI commands with fixed arguments, nothing else (no transcripts, chats, comments, descriptions, files or network):

| Shown | Source |
| --- | --- |
| Open items, status, origin, linked workers | `orca bot list --json`, then `orca bot item list --bot <name> --limit 100 --json` for each bot, followed through `nextCursor` (at most 10 pages per bot, 20 bots) |
| Done lane and Archive | the same list with `--status done,canceled`, paged the same way; number, title, outcome and `closedAt` only. An item without `closedAt` is never dated by guess: it is left out and counted in a notice |
| Owner bot | the bot whose list the item came from |
| Action | an explicit question held on a Needs you item (only its presence is read). Orca has no field for "review", so nothing is shown as Review |
| Worker model, workspace | `orca orchestration worker-show --dispatch <id> --json` for each linked worker of an open item (workspace reduced to its last path segment). If that gives only an internal id, the bot's `orca bot work list --bot <name> --json` name is used |
| Usage | `orca account list --json`: session and weekly percent used and reset time of each provider reported as ok |

Account emails, ids, plans and spend are never read onward. Orca does not record tokens or cost per worker or item, so they are not shown. Each screen shows the scope, when it was last read, and a manual Refresh. There is no polling, storage, logging or write.

## Execution

- Profile `trusted-worker` with no capabilities. The plugin host has no sandboxed way to run the CLI, so `worker.mjs` runs fixed `execFile` calls (no shell, scrubbed environment, 20 s timeout) in `board/read.mjs`. The only variable arguments come from the CLI's own answers and are checked against strict patterns: a bot name, a pagination cursor, a dispatch id.
- Loading or enabling it needs `--approve <fingerprint>` from the owner. It is not installed, loaded or published.

## Checks

`orca plugin validate .`, `orca plugin inspect .`, `orca plugin test .` (synthetic data only), `orca plugin check .`.

## License

MIT, see [LICENSE](LICENSE).
