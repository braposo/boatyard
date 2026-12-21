# Watchbuoy

Local Orca plugin: a read-only board of every bot's items. A narrow sidebar panel with a lane switcher, and the same board as five columns in a wide editor tab (open any `*.watchbuoy.json` file; its content is ignored). A Board / Archive / Bots / Workers switch sits in both, in one header row with the scope, last update and Refresh.

- **Lanes:** Planned, In progress, Waiting, Needs you, Done.
- **Done:** items finished (done or cancelled) in the last 3 days, by Orca's own completion time (`closedAt`), newest first. The cutoff is the `DONE_DAYS` constant in `board/render.js`.
- **Archive:** older finished items as an aligned list (number, title, bot, outcome, time), grouped by day, newest first, 50 rows at a time.
- **Cards:** the title first, then one meta line (bot tag, origin, number). The lane already gives the status, so cards do not repeat it. A worker is one line with its state dot, agent, model, state and workspace. A question held for you is marked and outlined; finished cards are quieter.
- **Usage:** a compact strip above the board with one block per provider Orca reports: small session and weekly meters (percent used, reset time). Not tied to any item. A meter turns red at 90% or more. Under each provider's meters is a small trend per window (session over the last 24 hours, weekly over the last 14 days, one bar per hour or day), the pace in percent an hour or a day, and a plain estimate: whether it runs out before it resets, lasts until it resets, or barely moves. The estimate needs at least 3 readings in the current window spanning 20 minutes (session) or 3 hours (weekly) and a known reset time; otherwise it says **Not enough data yet.** It is the recent pace carried forward, not a forecast.
- **Item detail:** click a card or an archive row (Enter or Space on the focused title or row) to open that item inside Watchbuoy; **Back** or Escape returns. The top is a summary: number, status, bot tag, title, created and last activity times, and where it stands in one line (the Waiting note, or the question held for you). Below it, key facts: done means, the question's options, workers (agent, model, state, workspace, and a **Show workspace** button), links as chips (pull requests and other https links), and the description. The activity is a timeline, newest first, grouped by day: comments carry the bot's real name or "You" for the owner (owner entries are set apart), status changes are one compact line with from and to, and long text is held to a few lines with **Show more**. In a wide tab the timeline is on the left and the facts on the right; in the sidebar the facts come first, then the timeline. Inside text, `github.com` links and `owner/repo#12` open in your browser on a click through Orca's own `shell.openExternal`, and `item 28`, `item:28` or `[label](item:28)` open that item in Watchbuoy when the board lists it (Back returns to the previous item). Other URLs stay plain text. A worker whose workspace matches a real Orca workspace by path gets **Show workspace** (`workspace.open`). Orca has no API to open an item itself, so that is not offered.

- **Bots tab:** five sections; nothing runs by itself and every write waits for your Confirm.
  - **Checkup:** per bot, from the open items already read: counts by status, Needs you, the oldest open item (click to open it), items in Waiting or Needs you with no activity for more than 3 days (`CHECKUP_DAYS` in `board/checkup.mjs`), and workers that failed in the last 3 days (only a worker with a real settled time counts; an unknown time is never guessed). A bot with no open items still shows.
  - **Design a bot:** a form with four fields (name, purpose, who it works for, what it must never do). **Review the offer** checks the input (all four required; at most 40, 200, 80 and 200 characters; no quotes, `$`, backticks, backslashes, shell symbols, line breaks or a leading dash) and shows the exact `orca bot create --offer ...` command. Watchbuoy runs nothing: Orca's `bot create --offer` only works from inside a bot's chat ("Run this from a bot's chat"), so you copy the text into any bot's chat, the bot runs the command, and Orca shows an offer card that creates nothing until you accept. The fields map to `--name`, `--purpose`, `--reports "Reports to ..."` and `--does "Never: ..."`.
  - **Templates:** a short, hand-picked list of bot templates from pstack-orca (Engineering Lead). Each shows its name, a one-line description in our own words and two buttons: **Add to Orca** opens Orca's own add link and **View source on GitHub** opens the template upstream (pinned to a commit), both through `shell.openExternal` on a click, for those exact address shapes only; you confirm in Orca. No upstream text is copied here.

  - **New bot from a template:** pick one of your own templates, an example, or one of Orca's 24 built-in template ids; edit the fields, switch the template's skills on or off (and add more from your library), and read the exact `orca bot create --offer ...` command. **Get the request text** writes a short request with that exact command; you paste it into the chat of the bot you chose to handle create requests (a plugin has no sender terminal, so Orca cannot mail it for you). That bot runs the command, Orca shows an offer card, and nothing exists until you press **Create bot**. Then choose the new bot and **Add the chosen skills** (after Confirm). **Save as my template** writes a template file (below). The handler bot is any of your bots; Watchbuoy remembers the choice, and with one bot it is used without asking.
  - **Skills:** for each bot Orca lists, its skills with on/off switches and an **Add a skill** menu fed by your library. Off moves the skill folder to `skills-disabled/` in the same bot home (never deleted); on moves it back; add copies a skill folder in. A bot whose skills folder Orca does not link is shown read-only.

- **Workers tab:** every running agent across your workspaces, read-only: its task or title (or the agent name), the bot when the board's worker list names exactly one match, agent and model (model only from that same match), workspace, status (working, blocked or waiting; finished agents are only counted) and how long it has been in that status (Orca gives the time the status began, not the session start). Nothing is read from a terminal until you press **Show output** on one agent: then its last 20 lines appear, as plain text, in this panel only. **Focus** moves Orca to that terminal. Watchbuoy never sends text to a terminal or closes one. An agent with no terminal id has no buttons.
- **Needs you alert (status bar):** a status bar item shows `Needs you N`; a click runs `orca plugin open` for this plugin's panel. It stays current without a panel because Orca keeps the worker of a plugin with a status bar item running; the worker re-reads the board only when Orca's `agent.status.changed`, `workspace.created` or `workspace.removed` events arrive, at most once every 5 seconds (`REFRESH_GAP_MS` in `board/live.mjs`), and once at start. There is no timer polling.
- **Notifications:** a desktop notification (`notifications.show`) when an item newly enters Needs you (several at once are one notification), and when an agent's status becomes blocked or waiting. Each change notifies once: the first read after the worker starts only sets a baseline, agents already waiting then are not announced, an item that stays does not repeat, and blocked to waiting is not a new change. The text is the item or agent title and stays on this computer; nothing is logged or written to disk.
- **Live board:** the open board, archive and Workers list refresh themselves when the worker reports a change (`board.changed`). The refresh is quiet: it does not redraw over an open item, the Bots forms or a field you are typing in, and a failed refresh keeps what is shown. **Refresh** still reads on demand.

A field Orca does not provide is not shown (no placeholders).

## Templates and skills

- **Built in:** Orca's own template ids (`pr-review`, `release`, `support` and the rest of the 24 `--template` accepts); Orca fills in the details.
- **Examples** ship in `templates/examples/<id>/`; **yours** live outside Git in `<your home>/.orca/watchbuoy/templates/<id>/`. Each is a `template.json` (`name`, `purpose`, optional `watches`, `does`, `reports`, a built-in `template` id, and `skills`, a list of skill names) plus optional bundled skills in `skills/<name>/SKILL.md`. A name is looked up first in the template's own `skills/`, then in your library. Extra instructions for a bot belong in a bundled skill: Watchbuoy never edits `SOUL.md`, `AGENTS.md`, `CLAUDE.md` or `bot.json`, which Orca manages.
- **Library:** the skills in each bot's `skills/` folder and in `~/.claude/skills` and `~/.agents/skills`, listed by name and the description in their `SKILL.md` front matter. Bot homes are found as `<your home>/.orca/bots/<folder>` where `bot.json` carries the id of a bot `orca bot list` reports; no names, ids or paths are built in.
- **Limits when copying:** at most 500 files and 5 MB per skill, no links inside it, `SKILL.md` required, `.git` and `node_modules` skipped, never over an existing skill.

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
| Workers tab (on open and on a change) | host calls `workspace.list` and `agents.list` for each workspace that has terminals (at most 60 workspaces, 80 agents). Terminal ids stay in the worker; the panel gets opaque row keys |
| Output preview (on a click only) | host call `terminal.read` for that one agent, last 20 lines, not stored or logged |
| Status bar and alerts | the board read above, and Orca's `agent.status.changed` / workspace events. The count and the alerts use only item titles, bot names and agent titles already on this computer |
| Usage | `orca account list --json`: session and weekly percent used and reset time of each provider reported as ok |
| Usage history | Not a new read: each time the board reads usage, one snapshot per provider (time, session and weekly percent, reset times) is stored in the plugin's own storage, at most one a minute, 14 days kept, at most 1500 per provider. Nothing else is stored with it |

Account emails, ids, plans and spend are never read onward. Orca does not record tokens or cost per worker or item, so they are not shown. Each screen shows the scope, when it was last read, and a manual Refresh. There is no timer polling and no logging; the stored values are the handler bot's id and the usage history above, and the only other writes are the confirmed ones above.

## Install and first use

1. `orca plugin install https://github.com/braposo/watchbuoy` (or `orca plugin dev load <folder>` from a clone). Orca prints the access it asks for and a fingerprint; read the list below, then approve with the `--approve <fingerprint>` it names. Watchbuoy never approves itself.
2. Open the Watchbuoy panel (or any `*.watchbuoy.json` file for the wide board) and the **Bots** tab.
3. In **New bot from a template**, pick the bot that handles create requests (skipped when you have one bot). Any bot works; it only has to run the command it is handed.
4. Pick a template, review, **Get the request text**, paste it into that bot's chat, press **Create bot** on the card Orca shows in that bot's chat, then **Add the chosen skills**.

## Execution

- Profile `trusted-worker` with two capabilities: `workspace:read` (`workspace.list`, only to match a worker's workspace path to its id) and `workspace:write` (`workspace.open`, only on a click on Show workspace; Orca names this one for opening a workspace). The plugin host has no sandboxed way to run the CLI, so `worker.mjs` runs fixed `execFile` calls (no shell, scrubbed environment, 20 s timeout) in `board/read.mjs`. The only variable arguments come from the CLI's own answers and are checked against strict patterns: a bot name, a pagination cursor, a dispatch id.
- **Access in 0.9.0** (0.8.0 plus one capability): `workspace:read`, `workspace:write` as before, and **`storage:own`**, used only to remember which bot handles create requests (one value, a bot id). The worker also (a) runs `orca bot list --json` to find bots; (b) reads `<home>/.orca/bots/*/bot.json`, the `skills/` and `skills-disabled/` folders of those bots, `~/.claude/skills`, `~/.agents/skills`, the bundled `templates/examples` and your local templates folder (names and the first 8 KB of each `SKILL.md`); (c) **only on a Confirm click** writes inside a bot home's `skills/` or `skills-disabled/` (copy or move, never delete), writes a new `template.json` in your local templates folder. It sends nothing to any bot. The profile is `trusted-worker`, so these file accesses are not separate capabilities. Every write is planned first (shown to you, nothing written) and applied only with the one-use token from that plan. Paths are never accepted from the panel: skills are named by ids the worker made, names with `..`, slashes or odd characters are refused, and a source or target that resolves outside the allowed folders is refused. No network, no polling, no third-party code is run.
- **Access in 0.10.0:** unchanged from 0.9.0. `storage:own` now also holds the usage history (one key, `usageHistory`, plain numbers and times, no account data). No new capability, command or file access.
- **Access in 0.11.0** (0.10.0 plus three capabilities): `agent:read` (the agent status event and `agents.list`), `terminal:read` (`terminal.read`, only on a Show output click) and `notifications:show` (`notifications.show`). `terminal.focus` is covered by the existing `workspace:write`. New manifest entries: `contributes.events` (`agent.status.changed`, `workspace.created`, `workspace.removed`), `contributes.commands` (`open`) and `contributes.statusBarItems` (`needs-you`, with `command: "open"`). The `open` command adds one fixed CLI call pair, `orca plugin list --json` and `orca plugin open <this plugin's key> --panel board`, run only on a click on the status bar item. `terminal.sendText` and `terminal.close` are never called, and `terminal:send` is not requested.

## Acting on items

Not built. Every `orca bot item` write (`add`, `set`, `comment`, `done`, `cancel`, `reassign`) is refused outside a bot's own chat ("Only a bot writes items, from one of its own chats ... your owner changes items in Orca"), and the CLI has no way to answer as the owner, so a plugin cannot answer a question, comment or change status as you. Answering stays in Orca's own item view.

- Earlier versions: the offer form is a pure check in the worker (`offer.build`), and the template buttons use the host's own `shell.openExternal` consent flow like pull request links.
- Loading or enabling it needs `--approve <fingerprint>` from the owner. It is not installed, loaded or published.

## Checks

`orca plugin validate .`, `orca plugin inspect .`, `orca plugin test .` (synthetic data only), `orca plugin check .`.

## Credits

The Templates list points at bots published by [pstack-orca](https://github.com/posaune0423/pstack-orca) (MIT): pstack by Lauren Tan, Orca packaging by Asuma Yamada. Watchbuoy only links to them; none of their bot or skill text is included in this repository. Watchbuoy is not affiliated with pstack-orca.

## License

MIT, see [LICENSE](LICENSE).
