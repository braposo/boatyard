# Watchbuoy

Local Orca plugin: a read-only board of every bot's open items. A narrow sidebar panel with a lane switcher, and the same board as columns in a wide editor tab (open any `*.watchbuoy.json` file; its content is ignored).

## Data

Read-only Orca CLI commands with fixed arguments, nothing else (no transcripts, chats, comments, descriptions, files or network):

| Card field | Source |
| --- | --- |
| Items, status, origin, linked workers | `orca bot list --json`, then `orca bot item list --bot <name> --limit 100 --json` for each bot, followed through `nextCursor` (at most 10 pages per bot, 20 bots) |
| Owner bot | the bot whose list the item came from |
| Action | an explicit question held on a Needs you item (only its presence is read). Orca has no field for "review", so nothing is ever shown as Review; everything else is "Type unknown" |
| Worker model, workspace | `orca orchestration worker-show --dispatch <id> --json` for each linked worker (workspace reduced to its last path segment). If that gives only an internal id, the bot's `orca bot work list --bot <name> --json` name is used |
| Quota | `orca account list --json`: session and weekly percent used and reset time of the provider each worker ran on (claude, codex, antigravity) |
| Tokens, cost | Orca does not record these per worker or item: always `unknown` |

Anything missing shows `unknown`. Nothing is guessed or mocked. Account emails, ids and spend are never read onward. Each screen shows the scope, when it was last read, and a manual Refresh. There is no polling, storage, logging or write.

## Execution

- Profile `trusted-worker` with no capabilities. The plugin host has no sandboxed way to run the CLI, so `worker.mjs` runs fixed `execFile` calls (no shell, scrubbed environment, 20 s timeout) in `board/read.mjs`. The only variable arguments come from the CLI's own answers and are checked against strict patterns: a bot name, a pagination cursor, a dispatch id.
- Loading or enabling it needs `--approve <fingerprint>` from the owner. It is not installed, loaded or published.

## Checks

`orca plugin validate .`, `orca plugin inspect .`, `orca plugin test .` (synthetic data only), `orca plugin check .`.

## License

MIT, see [LICENSE](LICENSE).
