# Watchbuoy

Local Orca plugin: a read-only board of every bot's items. A narrow sidebar panel with a lane switcher, and the same board as five columns in a wide editor tab (open any `*.watchbuoy.json` file; its content is ignored). A Board / Archive / Bots switch sits in both, in one header row with the scope, last update and Refresh.

- **Lanes:** Planned, In progress, Waiting, Needs you, Done.
- **Done:** items finished (done or cancelled) in the last 3 days, by Orca's own completion time (`closedAt`), newest first. The cutoff is the `DONE_DAYS` constant in `board/render.js`.
- **Archive:** older finished items as an aligned list (number, title, bot, outcome, time), grouped by day, newest first, 50 rows at a time.
- **Cards:** the title first, then one meta line (bot tag, origin, number). The lane already gives the status, so cards do not repeat it. A worker is one line with its state dot, agent, model, state and workspace. A question held for you is marked and outlined; finished cards are quieter.
- **Usage:** a compact strip above the board with one block per provider Orca reports: small session and weekly meters (percent used, reset time). Not tied to any item. A meter turns red at 90% or more.
- **Item detail:** click a card or an archive row (Enter or Space on the focused title or row) to open that item inside Watchbuoy; **Back** or Escape returns. The top is a summary: number, status, bot tag, title, created and last activity times, and where it stands in one line (the Waiting note, or the question held for you). Below it, key facts: done means, the question's options, workers (agent, model, state, workspace, and a **Show workspace** button), links as chips (pull requests and other https links), and the description. The activity is a timeline, newest first, grouped by day: comments carry the bot's real name or "You" for the owner (owner entries are set apart), status changes are one compact line with from and to, and long text is held to a few lines with **Show more**. In a wide tab the timeline is on the left and the facts on the right; in the sidebar the facts come first, then the timeline. Inside text, `github.com` links and `owner/repo#12` open in your browser on a click through Orca's own `shell.openExternal`, and `item 28`, `item:28` or `[label](item:28)` open that item in Watchbuoy when the board lists it (Back returns to the previous item). Other URLs stay plain text. A worker whose workspace matches a real Orca workspace by path gets **Show workspace** (`workspace.open`). Orca has no API to open an item itself, so that is not offered.

- **Bots tab:** three sections, nothing automatic.
  - **Checkup:** per bot, from the open items already read: counts by status, Needs you, the oldest open item (click to open it), items in Waiting or Needs you with no activity for more than 3 days (`CHECKUP_DAYS` in `board/checkup.mjs`), and workers that failed in the last 3 days (only a worker with a real settled time counts; an unknown time is never guessed). A bot with no open items still shows.
  - **Design a bot:** a form with four fields (name, purpose, who it works for, what it must never do). **Review the offer** checks the input (all four required; at most 40, 200, 80 and 200 characters; no quotes, `$`, backticks, backslashes, shell symbols, line breaks or a leading dash) and shows the exact `orca bot create --offer ...` command. Watchbuoy runs nothing: Orca's `bot create --offer` only works from inside a bot's chat ("Run this from a bot's chat"), so you copy the text into any bot's chat, the bot runs the command, and Orca shows an offer card that creates nothing until you accept. The fields map to `--name`, `--purpose`, `--reports "Reports to ..."` and `--does "Never: ..."`.
  - **Templates:** a short, hand-picked list of bot templates from pstack-orca (Engineering Lead). Each shows its name, a one-line description in our own words and two buttons: **Add to Orca** opens Orca's own add link and **View source on GitHub** opens the template upstream (pinned to a commit), both through `shell.openExternal` on a click, for those exact address shapes only; you confirm in Orca. No upstream text is copied here.

A field Orca does not provide is not shown (no placeholders).

## Data

Read-only Orca CLI commands with fixed arguments, nothing else (no transcripts, chats, files or network). Descriptions and comments are read only for the single item you open:

| Shown | Source |
| --- | --- |
| Open items, status, origin, linked workers | `orca bot list --json`, then `orca bot item list --bot <name> --limit 100 --json` for each bot, followed through `nextCursor` (at most 10 pages per bot, 20 bots) |
| Done lane and Archive | the same list with `--status done,canceled`, paged the same way; number, title, outcome and `closedAt` only. An item without `closedAt` is never dated by guess: it is left out and counted in a notice |
| Owner bot | the bot whose list the item came from |
| Question | an explicit question held on a Needs you item (only its presence is read). Orca has no field for "review", so nothing is shown as Review |
| Item detail (on click only) | `orca bot item show <uid> --json` for the one opened item, then `worker-show` for its linked workers. Text is bounded (newest 40 events); the Waiting note, the question and its option labels, and https links attached to the item are read. A bot is named only when the item itself names it (owner or assignee); automation links, reports and images are not kept |
| Worker model, workspace | `orca orchestration worker-show --dispatch <id> --json` for each linked worker of an open item (workspace reduced to its last path segment). If that gives only an internal id, the bot's `orca bot work list --bot <name> --json` name is used |
| Bots checkup | the same open-item list: `createdAt`, `lastActivityAt` or the wait time, and each worker's `settledAt` and state. No new command |
| Usage | `orca account list --json`: session and weekly percent used and reset time of each provider reported as ok |

Account emails, ids, plans and spend are never read onward. Orca does not record tokens or cost per worker or item, so they are not shown. Each screen shows the scope, when it was last read, and a manual Refresh. There is no polling, storage, logging or write.

## Execution

- Profile `trusted-worker` with two capabilities: `workspace:read` (`workspace.list`, only to match a worker's workspace path to its id) and `workspace:write` (`workspace.open`, only on a click on Show workspace; Orca names this one for opening a workspace). The plugin host has no sandboxed way to run the CLI, so `worker.mjs` runs fixed `execFile` calls (no shell, scrubbed environment, 20 s timeout) in `board/read.mjs`. The only variable arguments come from the CLI's own answers and are checked against strict patterns: a bot name, a pagination cursor, a dispatch id.
- Access is unchanged in 0.7.0: the same two capabilities and the same fixed read commands. The Bots tab adds no command, no process, no file or network access and no capability; the offer form is a pure check in the worker (`offer.build`), and the template buttons use the host's own `shell.openExternal` consent flow like pull request links.
- Loading or enabling it needs `--approve <fingerprint>` from the owner. It is not installed, loaded or published.

## Checks

`orca plugin validate .`, `orca plugin inspect .`, `orca plugin test .` (synthetic data only), `orca plugin check .`.

## Credits

The Templates list points at bots published by [pstack-orca](https://github.com/posaune0423/pstack-orca) (MIT): pstack by Lauren Tan, Orca packaging by Asuma Yamada. Watchbuoy only links to them; none of their bot or skill text is included in this repository. Watchbuoy is not affiliated with pstack-orca.

## License

MIT, see [LICENSE](LICENSE).
