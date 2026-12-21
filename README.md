# Watchbuoy

Local Orca plugin: a read-only board of the Portfolio Coordinator's open items. A narrow sidebar panel with a lane switcher, and the same board as columns in a wide editor tab (open any `*.watchbuoy.json` file; its content is ignored).

## Data

- Source: `orca bot item list --bot "Portfolio Coordinator" --limit 100 --json`, followed through `nextCursor` (at most 10 pages). Nothing else is read: no other bot, transcripts, chats, comments, descriptions, files, network or Orca state.
- Strict allowlist (`board/normalize.mjs`): item id and number, exact title, native status, origin category (home chat or chat), and linked worker dispatches (id, state, agent). Everything else is dropped before it leaves the worker.
- No native action/review field, per-worker model or quota/token/cost figure exists in that output, so those show `unknown`. Nothing is guessed or mocked.
- Each screen shows the scope (bot and computer), when it was last read, and a manual Refresh. There is no polling, storage, logging or write.

## Execution

- Profile `trusted-worker` with no capabilities. The plugin host has no sandboxed way to run the CLI, so `worker.mjs` runs one fixed `execFile` (no shell, scrubbed environment, 20 s timeout) in `board/read.mjs`. The only variable argument is the pagination cursor from the CLI's own previous answer, checked against a strict pattern.
- Loading or enabling it needs `--approve <fingerprint>` from the owner. It is not installed, loaded or published.

## Checks

`orca plugin validate .`, `orca plugin inspect .`, `orca plugin test .` (synthetic data only), `orca plugin check .`.

## License

MIT, see [LICENSE](LICENSE).
