# Boatyard guide

Boatyard is a control center for building products in Orca. This guide covers everything each screen does. New here? Start with the [README](../README.md).

To open the wide board without **Full view**, open any `*.boatyard.json` file in Orca, such as `samples/demo.boatyard.json`. To run Boatyard from a local checkout, use `orca plugin dev load .` in its folder. Orca asks for approval there too.

The header switches between **Board**, **Bots**, **Workers**, and **Archive**.

## Board and Archive

- **Four lanes:** Planned, In progress, Waiting and Needs you. A private bot, or a bot you have paused, is left out of the lanes, the Done list, the Archive and the filters. That bot stays on the Bots tab, and its page still opens from there. An item in Needs you still shows, so a question waiting on you is not hidden. The Status page also leaves them out, through their chats and workers.
- **Done:** items finished or cancelled in the last 3 days, in their own panel under the lanes that folds from its heading, grouped by day, newest first. It shows 10 rows (5 in the sidebar), then **Show 10 more**.
- **Cards:** title, bot, project, number and the AI provider of the item’s workers, or of its chat when it has none. Open one to see its chat and workers.
- **Project names:** a title that starts with `[Project]` belongs to that project, shown beside the bot instead of the tag. An item without a tag shows the projects its workers ran in, the same ones the filter uses. To count several spellings as one, add them to `~/.orca/boatyard/settings.json`, as in `"projects": { "Acme": ["acme-web"] }`. Boatyard shows the first name, reads an older `acme-web: ...` title the same way, and asks bots to title new items `[Acme] ...`, with no tag for upkeep or unrelated work. It never renames an item.
- **Filter:** pick one or several bots and projects from the **Bot** and **Project** menus to narrow the lanes and the Archive. Each choice shows as a tag that removes it. The board says how many items are hidden, marks a hidden Needs you item on its lane, and **Clear filter** brings everything back. An item's project comes from its title, or else from the workers Orca links to it. An item with no title tag and no worker, only folder-workspace workers, a project removed from Orca, or a worker Orca no longer lists is under **No known project**. The choice lasts until the panel reloads. The status bar, notifications, Bots tab and Status page are not filtered.
- **Archive:** older finished items grouped by day, 50 rows at a time, with outcome and completion time.
- **Item detail:** click any card or archive row to read its facts (assignee, chat, model, workers, links, done means), Waiting note, activity with whole comments, question choices, and worker reports under **Proof**. Activity starts with the newest entry; the button above it flips the order. A run of status, link and wake-up events between comments folds into one line that opens. Done items without a completion report from a worker are marked **No proof**.
- **Usage** (on the Status page): one part of a strip for each provider Orca reports, showing how much of the session and week is used and how long until each resets. Hover a time for the date. A used-up limit reads 100% with a full red bar. It warns only when a limit is used up, or when your recent pace will run out before it resets (this needs at least 3 snapshots spanning 20 minutes for session or 3 hours for weekly). Click it, or Tab to it and press Enter, for its history charts and pace.
- **Open in Orca:** an item page's **Open in Orca** button opens that item in Orca's own item view, which takes Boatyard's place in the sidebar. Make changes there. Boatyard hands Orca's `orca://bot/<bot>?botItem=<number>` link to your operating system and cannot tell whether Orca showed it. Checked against Orca 1.4.317's link handling.
- **No direct item edits:** Boatyard itself does not comment on items, change status, or answer questions as you. On a Needs you item with a held question, **Open chat** jumps straight to the chat that asked.
- **Full view and app rail:** pressing **Full view** writes `<home>/.orca/boatyard/Boatyard/Board.boatyard.json` once (never overwritten) and opens it in Boatyard's wide editor tab. Orca's app rail currently uses a fixed built-in list of entries, so plugins cannot add an icon there.

## Bots, Shipwright, and Defaults

The **Bots** tab has four sections:

- **Overview:** one card per bot with open counts, a five-state breakdown (Needs you, In progress, Waiting, Planned, Done), overdue alerts (Waiting >3d, Failed worker; a worker is not counted if its chat was closed in Orca, or once another worker on the same item has retried it; a later worker that is not a retry changes nothing), **Open chat**, and a clickable bot name that opens that bot's page.
- **Bot page:** click a bot's name on Overview to open its three tabs:
  - **Work:** the bot's open items grouped by status, plus a **Finished** filter loaded on demand.
  - **Stats:** open and finished counts, median time from creation to close, chat count and last activity time (no message text), median time items spent In progress, Waiting, and Needs you (up to 150 items), and each automation's runs, tokens, and Orca cost estimate.
  - **Setup:** skill switches (turning a skill off moves it to `skills-disabled/` inside that bot's folder and never deletes it; **Add a skill from library** copies one in) and the bot's default agent, model, and effort (changeable via `orca bot set` after Confirm), and the **Switch model by usage** switch.
- **Create bot:** build a bot from Orca's built-in templates, Boatyard's five cross-project role examples (**Coordinator**, **Engineering Lead**, **Bug Fixer**, **Verifier**, **Gardener**), your own saved templates, or from scratch. Boatyard keeps every card within Orca's field limits (putting overflow notes or skill lists into fingerprinted files under `live/cards/` and `live/lists/`) and builds the exact `orca bot create --offer ...` request text for Shipwright's chat. Orca creates nothing until you accept the offer card.
- **Templates:** browse bundled and saved templates, or follow links to community templates from [pstack-orca](https://github.com/posaune0423/pstack-orca). External links open in your browser through Orca's confirmation prompt.
- **Switch model by usage** (bot page, Setup; off until you turn it on): Boatyard changes that bot's model, effort and sometimes provider without asking, using your list for the bot's type of work under Defaults. The type follows the role (Engineering Lead, Bug Fixer and Shipwright: complex; others: normal), and you can change it. It changes provider only when the current one is at its limit, has 70% or more of its 5-hour limit used or is signed out, or another has 20 points more of its week left. A provider chosen outside Boatyard is kept until it is nearly full. If one of the bot's task chats, or a worker Orca does not say it will continue, stops at a usage limit, Boatyard stops or closes it, confirms that, and starts a new chat of the bot on a provider with room. A chat it cannot safely move is woken after the reset. A worker Orca says it will continue is in practice never moved, and you are not told ([details](privacy.md#work-stopped-at-a-usage-limit)). A newer model alone changes nothing, and neither does missing usage data. A new model reaches every open chat on that provider, also ones where you chose a model. A new provider reaches only the Home Chat and new chats. The page shows the model, since when, why and the last changes. To undo, turn it off and choose **Put back** with the old provider and model. Orca does not report a saved effort, so choose that too. **Turn off for every bot** stops them all, and changing a bot's model by hand on its page turns it off. It overwrites a model you set for the same provider in Orca's own settings. Private bots and the Janitor are never offered it.
- **Defaults:** edit Boatyard's house rules (including putting important questions and owner approvals on a Needs you item, and keeping Home Chat for questions, routing, and status while giving each piece of work its own short chat, and forwarding requests to new chats with a check after 5 minutes that they were picked up), your own custom rules (`ownRules`, local only, followed by every bot), setup org charts (for example **Software factory**, which preselects Coordinator, Engineering Lead, Verifier and Janitor while leaving Bug Fixer and Gardener optional; clear a chart to turn that setup off), skill packs (core, coding, design, review, research and writing), model picker order per task type (`small`, `normal`, `complex`, `hard`, `review`), private bots, and rate-limit wait threshold. Only your changes are saved, in `<home>/.orca/boatyard/settings.json`, after you click **Confirm**.

On startup, Boatyard publishes its house rules, setups, Coordinator guide (`live/coordinator.md`), handoff check commands (`live/handoffs.md`), model picker (`live/pick`), skill installer (`live/add-skills`), and bundled skills (including `sync-memory` for keeping `MEMORY.md` and shared project notes under `<home>/.orca/boatyard/projects/` compact) into `<home>/.orca/boatyard/live/` so bots can use them without extra setup. The model picker runs on Orca's built-in Node runtime and skips signed-out agents or providers waiting over 45 minutes on a limit, preferring a different provider and maker for reviews when available. A provider far ahead of the clock is saved for later; when every usable one is, a provider with at least 20 points more of its week left goes first (reviews keep their order). Inspecting audio, video or PDF files is the exception: a house rule sends it to an Antigravity Neon worker. When Neon cannot be used, a PDF may go to the picker's `normal` choice, and audio and video wait. Change or clear the rule under Defaults. (Tested on Windows; macOS and Linux testing has not been run yet.)

### Outside your setup

**Bots**, then **Outside**, lists what reaches your bots, or would reach a worker, from your own setup rather than from Boatyard: skills, plugins, rule files, connectors and hooks. Each row says where it comes from, why it might interfere and which bots it reaches. It comes from your folders and from each bot's newest chat, so a bot with no chat yet shows as unknown. **Unknown**, at the end, lists what could not be checked; an empty list above it means none found, not none.

- **Keep it** stops Boatyard raising that item again. You are told once about an item, and again only about new ones.
- **Switch off for bots** shows the exact file and change, and writes it after **Confirm**, in the bots' own folders. Your own sessions and workers keep the item. Start a new chat and check again to confirm it took.
- **Turn off everywhere** appears where no per-bot switch exists. It also affects your own sessions and workers.
- **Undo**, under the changes, reverses one.

Hooks and organisation policy have no button. A rule file you switch off is no longer read at all by that bot, so copy what it still needs, such as your commit rules, into the house rules first.

## Status page and Needs you alerts

- **Needs attention:** chats and workers waiting for your answer or permission, workers that failed in the last day, working ones with no activity for 15 minutes (Orca has no "stalled" state, so a long command can show here), and usage that is used up or will run out before it resets.
- **Running now:** one row for each running chat and worker, grouped by **Bot**, **Project** or **AI provider**. Press a row, or Tab to its title and press Enter, to go to its workspace. A bot's chat opens the chat instead, and also has **Open chat**. A worker shows **Stop** (after Confirm), **Keep open** and its pull request on the row, each only when it applies, and has **Output** (last 20 lines, on click, kept in memory only) and **Go to terminal** under **More**. Only a bot, project or AI provider with something running is listed. Idle chats are only counted, under a listed group.
- **Finished workers:** closed until you press it. **Close** (after Confirm) closes a terminal that is still open. The 40 newest are listed.
- **Private and paused bots** are left out, including their workers and the chats those started. A running chat that nothing ties to a bot is also only counted, with how many are waiting for you in Orca. Orca names no bot on some old workers. While any bot is private or paused, those are only counted, and their terminals cannot be closed from Boatyard. The page shows nothing if your private bot list or the bot list cannot be read.
- **Status bar and notifications:** a status bar count and desktop alerts tell you when an item newly enters Needs you or an agent moves to blocked or waiting. Updates are driven by Orca's workspace and agent-status events (throttled to at most once every 5 seconds). The one timer is the five-minute usage check for Switch model by usage.

## Test an install as a new user

`node scripts/fresh-orca.mjs` opens a separate, empty copy of your installed Orca on Windows. See [A fresh Orca for install tests](fresh-orca.md).

## Checks

Run from the repository root (no install step required):

```sh
orca plugin validate .
orca plugin check .
orca plugin test .
orca plugin inspect .
```
