# Permissions and privacy

Boatyard runs locally on your computer and makes no network requests of its own.

## Why it uses `trusted-worker`

Orca's sandboxed panel views cannot run the `orca` CLI. Boatyard uses a `trusted-worker` Node process on your machine so it can read bot, project, automation, usage, and worker state via fixed `execFile` calls to the `orca` CLI (no shell, scrubbed environment, 20-second timeout). Dynamic inputs such as bot names, pagination cursors, and dispatch ids are checked against strict patterns before being passed.

Reading the board, it also runs `worker-show --full` for the workers of an item that has a failed worker and at least one other, to see whether one retried it. Only the retry link is used for this.

While the panel is open, the Work page reads when you open it, on Orca events (on another tab at most once a minute, only to keep the tab’s count) and every minute while you are on it: your bots, their work and chats (`orca bot list`, `bot work list`, `bot chats --all`), running agents (`orca agent list`, `orca worktree ps`), projects and workers (`orca project list`, `orchestration worker-list`, and `worker-show --full` for the rows on the page). It shows chat and task titles. It reads no message text into the page and stores none of it.

**Close all**, after **Confirm**, runs `orca bot chats close` with the ids of one Status column's idle chats, bot by bot. Orca keeps their history. The ids stay in the worker and nothing is stored.

Boatyard also reads each bot's name and picture from `~/.orca/bots`, to show the picture beside the bot's name. The picture is made smaller in memory and sent to the panel. Nothing is written.

## Capabilities requested

| Capability | What Boatyard uses it for |
| --- | --- |
| `workspace:read` | Lists your workspaces and watches workspace create/remove events to match worker paths and terminals. |
| `workspace:write` | Opens a workspace when you click **Workspace** / **Show workspace**, and focuses a terminal when you click **Go to terminal**. Orca bundles both host calls under this capability. |
| `storage:own` | Stores four values in plugin storage: your place in the sidebar panel (`place`: the tab, ids of the open items, bot and project filters, search words, what is open and the scroll position; entries on screen, opened **Show more** blocks and opened sections are found again by event ids and positions, never their text), your chosen create-request bot id (`handlerBot`), the version whose update check last ran (`updateCheckVersion`) and provider usage snapshots (`usageHistory`, kept for 14 days, max 1 snapshot per minute and 1,500 per provider; older ones are thinned to stay under Orca’s size limit, never averaged). |
| `agent:read` | Reads active agents (`agents.list`) and listens to `agent.status.changed` to update the Work page, status bar count, and alerts. |
| `terminal:read` | Reads the last 20 lines of a terminal (`terminal.read`) only when you click **Output**. Output stays in memory only and is never saved or logged. |
| `notifications:show` | Shows desktop notifications when an item newly enters Needs you, an agent becomes blocked or waiting, something new from your own setup reaches your bots, or Switch model by usage changes a bot's provider or stops for it. |

Boatyard does **not** request `terminal:send` and never sends keystrokes or text to any terminal. It sends a message to an open chat (`orca agent send`) only when you press **Move** on that chat and then **Confirm**.

When you click **Open item**, the worker also runs your system's link opener (`rundll32`, `open` or `xdg-open`, no shell) with one `orca://` item link.

When you click an attached file's name on an item, the worker runs the same opener with that file. It does so only for an image or plain text file that really sits in this computer's Orca attachment folder, after following any links in its path. The file named may have been typed into the comment rather than attached to it; Orca does not record which. The panel gets the file's name, never its path.

<a id="changes-without-a-click-follow-the-picker"></a>

## The weekly line

A provider with 80% or more of its week used (`weeklyPercent` in `settings.json`) is left out of default picks until you allow it. Boatyard looks with `orca account list` when it starts, every five minutes and on Orca's events, and shows one desktop alert for each provider and week. Your choice lasts until that week resets, or seven days when Orca reports no reset time.

**Weekly limits** on **Usage** lists the open chats and workers on a provider past the line or turned off under **Never use**, from the same lists the page already reads, leaving out private and paused bots. Reading it changes nothing. **Move** and **Confirm** send that chat one message (`orca agent send`) asking it to write where things stand and start the chat that takes over, or, for a worker, to ask its coordinator for a replacement; the chat does the rest, and Boatyard stops and closes nothing. For a bot's Home Chat, Move changes the bot's default with `orca bot set` instead; Switch model by usage stays on if it was.

Switch model by usage does not move an open chat off a provider past the line or turned off: while the bot has one, it keeps its default, so its new chats start there too until you press **Move**. At the 98% limit or on sign-out it switches as before.

## Changes without a click: switch model by usage

Every other change waits for your **Confirm**. There is one exception, which is off for every bot until you turn it on for that bot, on its page under **Setup**. With **Switch model by usage** on, Boatyard runs `orca bot set` on its own to change that bot's default agent (the provider), model and effort. It also [moves work that stopped at a usage limit](#work-stopped-at-a-usage-limit).

It looks when Boatyard starts, every five minutes, and on the Orca events it already receives. Each look runs `orca bot list`, `orca agent models` and `orca account list`, and reads the `bot.json` of your bot folders only when you have private bots. With it off for every bot, it runs nothing.

- It changes provider only when the current one is at its limit, its 5-hour limit is 70% used or more (`shortPercent` in `settings.json`), its week is past [the weekly line](#the-weekly-line) with no open chat there to move, or it is signed out, or another has at least 20 points more of its week left.
- It never moves a bot onto a provider whose 5-hour limit is that full.
- It never changes a model only because a newer one appeared.
- With no current usage data, no available model or an unreadable `settings.json` or `follow.json`, it changes nothing.
- A private bot is never offered the switch or changed. Marking a bot private turns it off.
- Changing a bot's model on its page turns it off. If the bot's agent was changed somewhere else, Boatyard keeps that choice until that provider is nearly full or signed out, and tells you.
- It overwrites a model you set for the same provider in Orca's own settings, which it cannot see.

### Work stopped at a usage limit

For bots with the switch on, and no others, each look also reads `orca orchestration inbox` for Orca's own notice that a worker hit its limit. While some provider is used up it also reads `orca agent list`, the bot's `orca bot chats` and the last entry of a stopped chat. Only the kind and author of that entry are used, and whether it is a command such as `/compact` or a status notice; none of it is stored. A chat counts only when a turn was cut off (a prompt or tool call with no answer) and it was active after Boatyard last saw that provider with room. So a chat already stopped when this version is installed stays stopped, and a chat cut off just after it wrote progress text is not recovered, because its last entry is a reply.

- **Worker Orca says it will continue:** it is not moved and you are not told. Orca's notices give the reset as the time it continues. Boatyard waits until five minutes after that time, then skips a worker whose limit has reset or resets within 45 minutes, so in practice it never stops one. This holds even when another provider has room, or another limit of the same provider is still used up after the reset. The reason to wait is that `worker-stop` closes the worker's chat but does not cancel the continuation Orca holds for it, so stopping could leave two runs.
- **Other stopped workers:** one Orca does not say it will continue is left for five minutes, so the bot can deal with it first. Then, only if the limit is still used up and resets more than 45 minutes from now, and the worker's session is idle, Boatyard runs `orca orchestration worker-stop`, checks that the process exited, then starts a one-time run of the same bot on another provider to carry the task on. Not when its title names a merge, deploy, release or similar: then it tells you.
- **Task chat:** Orca cannot change a chat's provider. Boatyard closes it, checks that it is closed, and starts a new chat of the bot. If Orca will not close it (open items, workers or unread mail), the same chat is woken when the limit resets.
- **Home Chat:** it moves with the bot's default, and is then told to carry on.
- A replacement starts only after the old one is confirmed stopped or closed. An unconfirmed step is never retried, and work is moved once.
- With no provider with room for a chat or for one of the other stopped workers, it says when the first one resets.

The one-time runs are Orca automations named **Boatyard recovery**. Reading and deciding costs no model tokens; the runs themselves use them like any chat. It never uses paid overage or a usage reset.

Orca applies a new default to open chats on their next turn. In a trial with Orca 1.4.323, a new model from the same provider reached every open chat of the bot, the Home Chat, an older work chat and a chat with a hand-picked model included. A change of provider moved only the Home Chat and chats started afterwards; the other open chats kept their provider and model.

## Clean chat names

Off until you turn it on under **Defaults**, with **Confirm**. While it is on, Boatyard runs `orca orchestration inbox` to see who asked for which new chat (the answer includes the text of the newest 200 messages from every bot on this computer, private bots included; they are read in memory only, and only the chat id, the sender's name and the subject are used), `orca bot list` and `orca bot chats` for bots that are not private (only each chat's id and title are used), and `orca chat rename` on its own. The plugin's storage keeps only when it was turned on and the ids of visible bots' chats already looked at.

## The update check

If you make an Orca automation named exactly `Boatyard update check` and leave it on, Boatyard runs it (`orca automations run`) the first time it starts on a new version, so a bot can act on an update straight away. A first install counts as a new version. Without that automation, or with it off, nothing runs and Boatyard looks again at each start. If the run fails, it tries again at the next start. Turn the automation off to stop it.

## Files read and written

- **Read:** `<home>/.orca/bots/*/bot.json`, `SOUL.md`, the `MEMORY.md` of a bot named Shipwright (only to see whether it names `shipwright.md`), `skills/`, `skills-disabled/`, `~/.claude/skills`, `~/.agents/skills`, and user templates under `~/.orca/boatyard/templates/`. Boatyard never edits `SOUL.md`, `AGENTS.md`, `CLAUDE.md`, or `bot.json`.
- **Read by the outside check** (on start, at most every half hour after that, and when you open **Bots**, **Outside**): skill, plugin and rule folders under `~/.claude`, `~/.codex`, `~/.agents`, `~/.gemini/config` and Orca's Claude account folders; rule files above your bot folders and your organisation's Claude rules file; from provider settings (`settings.json`, `.claude.json`, `config.toml`, `mcp_config.json`, `hooks.json`), only the names of plugins, MCP servers and hook events, and whether each is on. Hook commands are hashed to notice a change and are never shown or saved; environment variables and other values are not used. From each bot's newest chat record it takes the names of skills and MCP servers and the paths of instruction files, not messages. It asks Orca for each bot's tools (`orca bot tools`). Private bots' folders and chats are not opened; for Codex, the first line of recent session files is read to find each bot's.
- **Written by the outside check:** `<home>/.orca/boatyard/outside.json` (what you kept, what it already told you about, and the changes it made).
- **Read only by the collector script, when you or the Janitor run it:** Orca's item, chat, worker and bot-work databases, opened read-only, for ids, folders, statuses and times; the size of each bot's `MEMORY.md`; and Claude's session logs, from which only token counts, skill names, ids, times and the working folder are kept. From Antigravity chats in Orca's database it selects each tool call's name, path or command, folder, state and time, never what it returned, and keeps only skill names, ids and times. To know what to leave out, it reads the ids, folders and start links of private bots' chats too, and nothing else of them. Orca's bot, automation and clean-up lists cover every bot at once; private bots' rows are dropped as they arrive. For bots with a heavy chat it also reads `orca bot chats`, and keeps only which chat is the Home Chat.
- **Read and written only by the message digest script, when you or the Janitor run it:** the same databases, and the text of the messages you typed in active item chats, written to one temporary file.
- **Read only by the item check, when the Janitor or you run it and you have turned it on:** the item and worker databases, including the titles, descriptions and status notes of bots that are not private, `orca automations list`, and pull request and release state through read-only `gh` commands. It sends each bot a message about its own items with `orca orchestration send`, and saves what it asked in `<home>/.orca/boatyard/janitor/items.json`.
- **Read and written only by the cleanup scripts, when the Janitor or you run them:** Orca's lists and the same databases, your repositories through read-only `git` and `gh` commands, and your replies on cleanup cards. The keep list and cards are saved in `<home>/.orca/boatyard/janitor/`, with the title of each listed chat; cards go after 60 days. The apply script changes only the rows you said yes to. A yes on a workspace with uncommitted changes writes copies under `<home>/orca/saved-leftovers/` before that folder is removed.
- **Sent by your bots under the Remind Coordinator house rule:** Boatyard sends nothing itself. The rule tells a bot with a new question on Needs you to send the bot named Coordinator a message whose subject and text are only “Check Needs you”. Orca adds its own details: it can show the sender, the person or service they were working for, and where their request came from, such as a person, place or source link, and it can keep the request that started the sender's turn with the message. A new chat does not remove them. The rule tells the bot to skip when any of that is private or uncertain; this is the bot's own judgement, not a check. Turn the rule off under **Bots**, **Defaults**.
- **Written automatically on start:** helper scripts (the Janitor's collector and digest among them), house rules, the handoff check commands, setup charts, and bundled skills under `<home>/.orca/boatyard/live/` (a skill file an earlier version published there and this one no longer ships is removed, if its content is still what Boatyard wrote), plus `<home>/.orca/boatyard/projects/index.md` once if missing (never overwritten).
- **Written for Switch model by usage:** `<home>/.orca/boatyard/follow.json`: for each bot you turned it on for, its id and name, type of work, agent before, the agent, model and effort last set, the times, the last five changes and the reason for each (usage percentages and reset times, no account data). Written when you turn it on or off and after each look. `<home>/.orca/boatyard/recovery.json`: when each provider was last seen with room, and for each worker or chat that stopped at a limit, its id, the bot's name, what was done and when; entries go after seven days.
- **Written for the weekly line:** `<home>/.orca/boatyard/weekly.json`: your choice for each provider, which alerts were shown, and the id and choice of each open chat you dealt with, each until that week resets.
- **Written on first Full view click:** `<home>/.orca/boatyard/Boatyard/Board.boatyard.json` (never overwritten).
- **Written only after you click Confirm under Bots, Outside:** a bot's own `.claude/settings.local.json`, `.codex/config.toml` or `.agents/skills.json` and `plugins.json`; or, where there is no per-bot switch and after it says so, one of your own rule files or Codex skill folders renamed or moved aside. **Undo** reverses it.
- **Written once:** `<home>/.orca/boatyard/setup.json`, with the ids of the Shipwright bots you already had when Boatyard was updated, so it does not ask you to set them up again. It keeps their setup text closed under **Bots**, **Overview** until one names `shipwright.md`.
- **Bots, Setups, read when you press Preview or take a snapshot:** the ticked bots' `SOUL.md` and skills, your rules, setup charts and, for a backup or snapshot, your Boatyard settings, templates and imported instructions. Never `MEMORY.md`, `memory/`, chats, items, project notes or sign-ins. A shared zip leaves your settings out. A zip goes only where Orca's save dialog puts it.
- **Written by Bots, Setups, only after you click Confirm:** `<home>/.orca/boatyard/imports/` (instructions of imported bots), `staging/` (skills waiting to be copied into a bot) and `snapshots/` (the newest 20; older ones are removed; private bots are left out, but your settings and own rules are in them). A restore also writes `settings.json` and user templates.
- **Written only after you click Confirm:** changes and your own rules in `<home>/.orca/boatyard/settings.json`, user templates, copying or moving skills inside a bot's `skills/` or `skills-disabled/` folder, and updating a bot's default agent, model, or effort via `orca bot set`. Confirmation tokens work once and expire after 5 minutes. (A newly created bot whose own `SOUL.md` includes Boatyard's `add-skills` line can also run `live/add-skills` once into its own `skills/` folder.)
- **Never stored or logged by the plugin:** account emails, user ids, plans, spend, chat messages, or terminal output. Error logs record only fixed codes or system error codes.
