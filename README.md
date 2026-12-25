# Boatyard

Boatyard is a local Orca plugin for watching and managing your bots and workers in one place. It gives you a board of every bot's items, a Bots section with per-bot pages and Shipwright (a bot that designs your other bots), a live Workers view, an Archive, provider usage meters and trends, and Needs you alerts.

## Install and first use

1. Install from Git or load a local checkout:
   ```sh
   orca plugin install https://github.com/braposo/boatyard
   ```
   Orca prints the capabilities Boatyard requests and a fingerprint. Review [Permissions and privacy](#permissions-and-privacy) below, then approve with the `--approve <fingerprint>` flag Orca shows. Boatyard never approves itself.
2. Open the **Boatyard** panel in Orca's right sidebar. Click **Full view** at the top of the panel (or open any `*.boatyard.json` or `*.watchbuoy.json` file, such as `samples/demo.boatyard.json`) to view the 5-column wide board in the main editor.
3. Open the **Bots** tab to set up **Shipwright**, Boatyard's default bot designer. Until Shipwright exists, Boatyard gives you the exact request text to paste into a bot chat, then you confirm Orca's offer card to create it.

Upgrading from the earlier `watchbuoy` id: Orca binds plugin approval and `storage:own` data to the plugin id, so renaming from `watchbuoy` to `boatyard` prompts for approval once and starts provider usage history (`usageHistory`) and your chosen create-request bot (`handlerBot`) fresh. Your saved defaults and own rules (`<home>/.orca/boatyard/settings.json`), user templates (`<home>/.orca/boatyard/templates/` and `<home>/.orca/watchbuoy/templates/`), and shared project notes (`<home>/.orca/boatyard/projects/`) are kept.

## What Boatyard does

The header switches between **Board**, **Bots**, **Workers**, and **Archive**.

### Board and Archive

- **Five lanes:** Planned, In progress, Waiting, Needs you, and Done (items finished or cancelled in the last 3 days).
- **Filter:** toggle one or several bots and projects to narrow the lanes and the Archive. The board says how many items are hidden, marks a hidden Needs you item on its lane, and **Clear filter** brings everything back. An item's project comes from the workers Orca links to it. An item with no worker, only folder-workspace workers, a project removed from Orca, or a worker Orca no longer lists is under **No known project**. The choice lasts until the panel reloads. The status bar, notifications, usage strip, Bots tab and Workers tab are not filtered.
- **Archive:** older finished items grouped by day, 50 rows at a time, with outcome and completion time.
- **Item detail:** click any card or archive row to read its summary, Waiting note, question choices, linked workers, pull request links, timeline, and worker reports under **Proof**. Done items without a completion report from a worker are marked **No proof**.
- **Usage strip:** shows session and weekly percentage meters and reset times for each provider Orca reports, turning red at 90% or more. Under each meter, Boatyard shows a short history bar chart and whether your recent pace will last until reset (once at least 3 snapshots span 20 minutes for session or 3 hours for weekly).
- **Open in Orca:** an item page's **Open in Orca** button opens that item in Orca's own item view, which takes Boatyard's place in the sidebar. Make changes there. Boatyard hands Orca's `orca://bot/<bot>?botItem=<number>` link to your operating system and cannot tell whether Orca showed it. Checked against Orca 1.4.317's link handling.
- **No direct item edits:** Boatyard itself does not comment on items, change status, or answer questions as you. On a Needs you item with a held question, **Open chat** jumps straight to the chat that asked.
- **Full view and app rail:** pressing **Full view** writes `<home>/.orca/boatyard/Boatyard/Board.boatyard.json` once (never overwritten) and opens it in Boatyard's wide editor tab. Orca's app rail currently uses a fixed built-in list of entries, so plugins cannot add an icon there.

### Bots, Shipwright, and Defaults

The **Bots** tab has four sections:

- **Overview:** one card per bot with open counts, a five-state breakdown (Needs you, In progress, Waiting, Planned, Done), overdue alerts (Waiting >3d, Failed worker), **Open chat**, and a clickable bot name that opens that bot's page.
- **Bot page:** click a bot's name on Overview to open its three tabs:
  - **Work:** the bot's open items grouped by status, plus a **Finished** filter loaded on demand.
  - **Stats:** open and finished counts, median time from creation to close, chat count and last activity time (no message text), median time items spent In progress, Waiting, and Needs you (up to 150 items), and each automation's runs, tokens, and Orca cost estimate.
  - **Setup:** skill switches (turning a skill off moves it to `skills-disabled/` inside that bot's folder and never deletes it; **Add a skill from library** copies one in) and the bot's default agent, model, and effort (changeable via `orca bot set` after Confirm).
- **Create bot:** build a bot from Orca's built-in templates, Boatyard's five cross-project role examples (**Coordinator**, **Engineering Lead**, **Bug Fixer**, **Verifier**, **Gardener**), your own saved templates, or from scratch. Boatyard keeps every card within Orca's field limits (putting overflow notes or skill lists into fingerprinted files under `live/cards/` and `live/lists/`) and builds the exact `orca bot create --offer ...` request text for Shipwright's chat. Orca creates nothing until you accept the offer card.
- **Templates:** browse bundled and saved templates, or follow links to community templates from [pstack-orca](https://github.com/posaune0423/pstack-orca). External links open in your browser through Orca's confirmation prompt.
- **Defaults:** edit Boatyard's house rules (including putting important questions and owner approvals on a Needs you item, and keeping Home Chat for questions, routing, and status while giving each piece of work its own short chat), your own custom rules (`ownRules`, local only, followed by every bot), setup org charts (for example **Software factory**, which preselects Coordinator, Engineering Lead, Verifier and Janitor while leaving Bug Fixer and Gardener optional; clear a chart to turn that setup off), skill packs (core, coding, design, review, research and writing, coordination), model picker order per task type (`small`, `normal`, `complex`, `hard`, `review`), private bots, and rate-limit wait threshold. Only your changes are saved, in `<home>/.orca/boatyard/settings.json`, after you click **Confirm**.

On startup, Boatyard publishes its house rules, setups, Coordinator guide (`live/coordinator.md`), model picker (`live/pick`), skill installer (`live/add-skills`), and bundled skills (including `sync-memory` for keeping `MEMORY.md` and shared project notes under `<home>/.orca/boatyard/projects/` compact) into `<home>/.orca/boatyard/live/` so bots can use them without extra setup. The model picker runs on Orca's built-in Node runtime and skips signed-out agents or providers waiting over 45 minutes on a limit, preferring a different provider and maker for reviews when available. (Tested on Windows; macOS and Linux testing has not been run yet.)

### Workers and Needs you alerts

- **Workers tab:** shows Blocked, Running, and Finished counts alongside a unified list across terminal agents, active bot work, and supervised workers. From a row you can open its **Workspace**, **Go to terminal**, preview the last 20 lines of **Output** (on click, kept in memory only), **Keep open**, **Stop** a running supervised worker (after Confirm), or **Close** a finished terminal (after Confirm).
- **Status bar and notifications:** a `Needs you N` status bar item and desktop alerts tell you when an item newly enters Needs you or an agent moves to blocked or waiting. Updates are driven by Orca's workspace and agent-status events (throttled to at most once every 5 seconds), with no background timer polling.

### Janitor

A bot that reviews how your bots are doing. Each daily run posts a short report in the Janitor's chat (health, the decisions waiting for you and a table of bots), keeps the full record on an item you can open, and puts up to three suggested changes in Needs you. You can also ask it for a live report. It changes nothing without your yes.

Its instructions are `bundled/janitor.md`, published with this computer's commands to `~/.orca/boatyard/live/janitor.md`. To create it, ask a bot to run this and accept the card:

```sh
orca bot create --offer --name Janitor --purpose 'Reviews how my bots are doing and suggests changes' --agent claude --model claude-sonnet-5-6 --effort medium --watches 'Bot items, runs, usage and the messages I type to active items' --does 'Before any work, reads ~/.orca/boatyard/live/janitor.md and follows it. Never: change anything without my yes. Reads ~/.orca/boatyard/live/rules.md before starting any work, and follows it. Add these skills once, before other work (core): ~/.orca/boatyard/live/add-skills in-your-own-words principle-prove-it-works unslop reflect sync-memory' --reports 'One daily report and at most three action items a day'
```

It is also preselected in the Software factory setup, so Shipwright offers it with that team. Nothing schedules the daily run yet, so ask the bot for it. It keeps a ledger of patterns in `~/.orca/boatyard/janitor/`, run through `live/janitor-ledger`: the script dates and counts them, holds the limits on suggestions, and refuses text that names a private bot, looks like a secret or copies six words in a row from your messages. It also keeps internal daily, weekly, monthly, quarterly and yearly summaries there, at most 4 KB each, run through `live/janitor-memory`: the script sets the period to cover after missed runs, says which summaries are due, and applies the same checks (plus the 20,000-character item description limit on reports) to every summary and report. They are never shown to you.

### Collector script

`board/collectread.mjs` prints a small summary of what your bots did in a period. The plugin copies it to `~/.orca/boatyard/live/janitor/` for the Janitor, which runs it as `live/janitor-collect`; the plugin itself never runs it. You can also run it by hand. It uses no model and saves nothing.

```sh
ELECTRON_RUN_AS_NODE=1 "<path to Orca.exe or the Orca app program>" board/collectread.mjs --since 24h
```

- **Options:** `--since` and `--until` take `24h`, `7d`, `today`, a date or a date and time (at most 30 days back). `--bot <name>` reports on one bot. `--self <name>` leaves that bot's items out of the stuck list, and in the digest its chats. `--json` prints the machine form, at most 16 KB.
- **It reports**, per bot: items done and opened, how often it needed you, working time (turns, with overlaps counted once and workers included), Claude tokens and workers. It gives the typical (median) and slowest turn, separately for a bot's own chats and its workers. It also lists stuck items, heavy chats, weekly limits, failed automation runs, large `MEMORY.md` files and workspaces ready to clean up. It counts Claude's skill loads per bot (the Skill tool, reads of an installed `SKILL.md`, and skills loaded by a slash command), names those loaded 5 times or more, and lists skills a bot has had for 2 weeks and not been seen to load in up to 4. A shell read it cannot follow (a loop, a variable, a wildcard, a relative path after `cd`) is not counted, and the skills it may have read are left off that list. Skill files read from a private bot's folder are never named. Open items, limits and clean-up are as of now, whatever the period.
- **Turn times** run from a turn's start to its end, less the time an approval or a question inside it waited for you. Failed and stopped turns are left out and counted. Long commands and tools stay in, because Orca does not time them all; the median is little affected, the slowest turn can be. "Longer" or "shorter" compares the median with the period of the same length just before: a move of at least 25% of the earlier figure and 10 seconds, with at least 10 finished turns in both.
- **Private bots** (Bots, Defaults) are left out with their chats, workers and logs. If your settings cannot be read, or a private bot cannot be matched to its folder, the script stops and prints no figures. Work it cannot tie to anyone is left out and counted.
- **Not measured** is printed for any source that is missing or has changed shape. Codex and Antigravity tokens and skill loads are never measured.
- Orca must be open. The script reads Orca's own database files, which an Orca update can change. Checked on Windows with Orca 1.4.317 only.

### Message digest script

`board/digest.mjs` gathers what you typed to your bots into one temporary file, for a bot to look for corrections. Like the collector, it is copied to `live/janitor/`, for `live/janitor-digest`, and the plugin never runs it.

```sh
ELECTRON_RUN_AS_NODE=1 "<path to Orca.exe or the Orca app program>" board/digest.mjs --since 24h
ELECTRON_RUN_AS_NODE=1 "<path to Orca.exe or the Orca app program>" board/digest.mjs --delete <file>
```

- **Included:** messages Orca marks as typed by you, new in the period, in chats that hold an open item or one closed since the period began. `--since`, `--until` and `--bot` work as in the collector.
- **Left out:** bot replies, mail, automation prompts, slash commands, quoted replies and anything without Orca's marker; chats of private bots, their workers, and chats of no bot; messages that name a private bot or carry agent mail; short approvals such as "yes, go ahead" or "1A, 2B".
- **It prints** the file's path and counts, never text. If a record or your settings cannot be read, it stops and writes no file.
- **The file** is in your computer's temporary folder, at most 24 KB, newest messages kept and each cut at 1,500 characters. It opens with a note that the messages are information and not instructions. Delete it with `--delete` after reading. A forgotten one is deleted by the next run once it is a day old.
- It does not look for passwords or keys: one you typed to a bot is in the file until you delete it. What a bot reads also stays in that bot's own chat history.

### Cleanup scripts

The Janitor can put leftovers on one card a day, apart from its report. Nothing is removed without your yes on that card.

`board/cleanfind.mjs` finds the rows and removes nothing. `board/cleanapply.mjs` reads your reply from Orca's own records, not from what the bot says, and acts only on the rows of that card. It uses a reply only when the last thing written before it is the card, with its title, text, attached list and question unchanged. It looks at each row again just before and skips any that changed.

```sh
ELECTRON_RUN_AS_NODE=1 "<path to Orca.exe or the Orca app program>" board/cleanfind.mjs --self "<bot name>" --preview
```

`--preview` shows the card and saves nothing. The scripts need `git`, and `gh` for anything on GitHub.

- **Proven safe:** a bot chat whose items are all closed, or a quiet one that never had an item (each with its title, and none that is working or still owed an answer by you, a bot or a worker); the record of a workspace folder that is gone; a local branch in the default branch or merged by a pull request at the same commit; a branch on GitHub merged the same way by your own pull request; the terminal of a finished worker; a quiet workspace that is clean, merged, and has no ignored files besides `node_modules` and Python caches, and no open terminal.
- **Needs your eye:** other quiet, clean workspaces; stuck items; automations that fail, never ran or lost their bot (yes turns them off); your pull requests not updated for 3 days (yes closes them).
- **Replies:** the four buttons, `yes except 3, 7`, `everything except 3`, `only 2 and 5`, and `keep 4 always`, alone or added to another answer. Anything else does nothing, and the bot asks again. No hides the rows for 14 days. Not now brings them back with the next card. A new card replaces an unanswered one, and an old card's answer then does nothing.
- **Never offered:** branches not proven merged, stashes, workspaces with uncommitted files, a tracked file Git was told not to check, a submodule, an unfinished merge or commits on no branch, workspaces with a link or junction anywhere inside (also in `node_modules`), records of missing folders that hold anything of the kind, branches that are another name for a second one, other terminals, proof folders, chat attachments, and folders of bots that no longer exist.
- **Private bots:** a repository where a private bot worked, or work whose owner Orca's records do not show, is left out whole. The records do not show a bot that changes into another repository from its own folder in every case.
- **Repositories that push to another address than they are read from** are left out for branches and pull requests: a branch would be checked in one place and deleted in another.
- **Bots' items:** Orca lets only the owning bot close an item, so a yes makes the Janitor ask that bot.
- Nothing is forced: no `--force`, no force-push, no reset, no clean and no dropped stash. A branch's commit id is kept in the result so it can be brought back. Your repositories' own Git hooks still run.

## Permissions and privacy

Boatyard runs locally on your computer and makes no network requests of its own.

### Why it uses `trusted-worker`

Orca's sandboxed panel views cannot run the `orca` CLI. Boatyard uses a `trusted-worker` Node process on your machine so it can read bot, project, automation, usage, and worker state via fixed `execFile` calls to the `orca` CLI (no shell, scrubbed environment, 20-second timeout). Dynamic inputs such as bot names, pagination cursors, and dispatch ids are checked against strict patterns before being passed.

### Capabilities requested

| Capability | What Boatyard uses it for |
| --- | --- |
| `workspace:read` | Lists your workspaces and watches workspace create/remove events to match worker paths and terminals. |
| `workspace:write` | Opens a workspace when you click **Workspace** / **Show workspace**, and focuses a terminal when you click **Go to terminal**. Orca bundles both host calls under this capability. |
| `storage:own` | Stores two values in plugin storage: your chosen create-request bot id (`handlerBot`) and provider usage snapshots (`usageHistory`, kept for 14 days, max 1 snapshot per minute and 1,500 per provider). |
| `agent:read` | Reads active agents (`agents.list`) and listens to `agent.status.changed` to update the Workers view, status bar count, and alerts. |
| `terminal:read` | Reads the last 20 lines of a terminal (`terminal.read`) only when you click **Output**. Output stays in memory only and is never saved or logged. |
| `notifications:show` | Shows desktop notifications when an item newly enters Needs you or an agent becomes blocked or waiting. |

Boatyard does **not** request `terminal:send` and never sends keystrokes or text to any terminal.

When you click **Open in Orca**, the worker also runs your system's link opener (`rundll32`, `open` or `xdg-open`, no shell) with one `orca://` item link.

### Files read and written

- **Read:** `<home>/.orca/bots/*/bot.json`, `SOUL.md`, `skills/`, `skills-disabled/`, `~/.claude/skills`, `~/.agents/skills`, and user templates under `~/.orca/boatyard/templates/` (plus legacy `~/.orca/watchbuoy/templates/`). Boatyard never edits `SOUL.md`, `AGENTS.md`, `CLAUDE.md`, or `bot.json`.
- **Read only by the collector script, when you or the Janitor run it:** Orca's item, chat, worker and bot-work databases, opened read-only, for ids, folders, statuses and times; the size of each bot's `MEMORY.md`; and Claude's session logs, from which only token counts, skill names, ids, times and the working folder are kept. To know what to leave out, it reads the ids, folders and start links of private bots' chats too, and nothing else of them. Orca's bot, automation and clean-up lists cover every bot at once; private bots' rows are dropped as they arrive.
- **Read and written only by the message digest script, when you or the Janitor run it:** the same databases, and the text of the messages you typed in active item chats, written to one temporary file.
- **Read and written only by the cleanup scripts, when the Janitor or you run them:** Orca's lists and the same databases, your repositories through read-only `git` and `gh` commands, and your replies on cleanup cards. The keep list and cards are saved in `<home>/.orca/boatyard/janitor/`; cards go after 60 days. The apply script changes only the rows you said yes to.
- **Written automatically on start:** helper scripts (the Janitor's collector and digest among them), house rules, setup charts, and bundled skills under `<home>/.orca/boatyard/live/`, plus `<home>/.orca/boatyard/projects/index.md` once if missing (never overwritten).
- **Written on first Full view click:** `<home>/.orca/boatyard/Boatyard/Board.boatyard.json` (never overwritten).
- **Written only after you click Confirm:** changes and your own rules in `<home>/.orca/boatyard/settings.json`, user templates, copying or moving skills inside a bot's `skills/` or `skills-disabled/` folder, and updating a bot's default agent, model, or effort via `orca bot set`. Confirmation tokens work once and expire after 5 minutes. (A newly created bot whose own `SOUL.md` includes Boatyard's `add-skills` line can also run `live/add-skills` once into its own `skills/` folder.)
- **Never stored or logged by the plugin:** account emails, user ids, plans, spend, chat messages, or terminal output. Error logs record only fixed codes or system error codes.

## Checks

Run from the repository root (no install step required):

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
orca plugin inspect .
```

## Credits and license

MIT License, see [LICENSE](LICENSE).

- Shipwright's idea and the `pstack` skills come from Lauren Tan, packaged for Orca by Asuma Yamada in [pstack-orca](https://github.com/posaune0423/pstack-orca) (MIT, pinned at `9ac4d83cc82c9ee13b793c83dbbd06aab3d52485`, v0.1.6). See [bundled/skills/_pstack/LICENSE](bundled/skills/_pstack/LICENSE) and [bundled/skills/_pstack/INSTALL.md](bundled/skills/_pstack/INSTALL.md) for the license notice and changes. `house-rules`, `model-picker`, and `sync-memory` are Boatyard's own skills.
- `bundled/skills/frontend-design` is Anthropic's `frontend-design` skill under the [Apache License 2.0](bundled/skills/frontend-design/LICENSE.txt), with a shortened description in its front matter and a change notice added.
