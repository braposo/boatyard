# Changelog

## 0.38.0

No new permissions.

### Added

- A title that starts with a project and a version, such as `[Acme] [1.2.0]`, shows the version as its own tag and leaves it out of the shown title. The stored title is unchanged.
- A house rule, **Remind Coordinator**: a bot with a new question on Needs you is told to send an eligible Coordinator a message whose words are only “Check Needs you”. Orca can still show with it who sent it, whom they were working for and where the request came from, so the bot skips it when that is private or uncertain. Coordinator checks its own authorized Needs you list and the plan you approved, and answers only what that plan settles. It is a reminder with no promise it is sent or read, and it is skipped for private bots and items and in group chats. It reaches bots you already have; your `settings.json` and your own rules are not changed. Turn it off under **Bots**, **Defaults**.

### Changed

- The **Status** tab is now called **Work**. The page is the same.
- **Archive** is no longer a tab. Its button is in the **Done** heading on the Board, which shows even before you have a bot, and the **Board** tab takes you back.

## 0.37.0

No new permissions.

### Changed

- The house rules tell bots to follow up on Planned and Waiting items they own or coordinate, check stalled work, and put decisions and approvals on a Needs you item.

## 0.36.0

No new permissions.

### Added

- The sidebar panel opens where you left it. Move to another panel and back, and it is as it was: Orca now keeps the page loaded while it is hidden. When Orca has closed the page anyway (after 30 minutes hidden, on a Settings, Tasks or Plugins page, or at a restart), Boatyard opens your tab, open item, bot page, filters, search, order, opened sections and scroll position again. Unsent text, half-filled forms, confirm boxes, terminal output and a Status row’s **More** come back only while the page is kept: a terminal is read only when you click **Output**.
- Coming back to an open item reads it again, so an answer you gave in Orca shows.

### Changed

- Boatyard stores one more value in its own plugin storage: your place in the panel, which includes the words in the search box. It stores no item text and nothing you typed in a form. While the panel is hidden it reads nothing for the screen.
- An item’s activity now starts with the oldest entry, as in Orca’s own item view. The button above it still shows the newest first.
- **Proof** on an item is now a panel that starts closed. Its header gives the latest worker report’s result, or **No proof**. Reports are formatted like comments, so web and email links in them are now live, not only GitHub links.

### Fixed

- The `poteto-mode` skill now merges a pull request with your own commit address and only at the commit that was checked. Bots you already have keep the skill copy they have.

## 0.35.0

No new permissions.

### Added

- A house rule, **Keep items current**: a bot closes or updates its item when what it waits for is finished, tells the bot whose item waits on its work, closes its own duplicates without asking, and handed-off work has one item, on the bot doing it. It reaches bots you already have, and your own changes to other rules stay.
- **Bots**, **Defaults**, **Item check** (off until you turn it on): the Janitor's daily run finds open items waiting for a merged or closed pull request, a closed item, a published release or a wake-up that is gone, and linked items that are the same work, and asks each bot once to check its own. It asks you nothing and closes nothing itself. It uses GitHub read-only, and no model when it finds nothing.

### Changed

- If you changed a house rule and Boatyard’s wording differs from yours, you are now told: one desktop notification, and both texts under **Bots**, **Defaults** with **Keep mine** or **Put back the default**. Your text stays until you choose. For a rule changed before this version, Boatyard cannot tell whether its wording is new, so it says only that the two differ.
- The Coordinator guide, the handoff commands and the Home Chat cleanup skill say that handed-off work has no second item. Bots keep the skill copies they already have, and Boatyard never overwrites them.
- A new Janitor card's standing yes also covers the item check. An existing Janitor reads it from its guide.

## 0.34.0

No new permissions.

### Changed

- On the Board, a card’s bot tag carries the bot’s picture and a question waiting for you is marked with an icon. **Done** holds the last 24 hours; older items are in the Archive.
- The header no longer shows the Boatyard name and boat.
- **Close all** on Status is now on each column’s idle chats line, and closes only that column’s idle chats after **Confirm**. A group with only idle chats has a column too.
- A running chat has a speech-bubble mark and a worker keeps its circle. The mark says **Chat** or **Worker** and what it is doing, on hover and to screen readers.
- Usage has its own **Usage** tab beside Status. It holds the provider cards, their warning count and **Weekly limits**; Status keeps the chats and workers.
- Each card shows both histories without a click: **Last 24 hours** of the session limit and **Last 14 days** of the week, with window resets, gaps where nothing was read, the highest reading and how many hours or days have one. A provider with no session window, such as Grok, says so.

### Fixed

- Usage history now lasts the 14 days it says. Steady use could keep only a few days, because Orca caps what a plugin stores; older readings are now thinned, keeping each reset and the highest readings.
- Usage that Orca has not fetched again is no longer recorded as a new reading, and a history that cannot be read is no longer saved over.

## 0.33.0

No new permissions.

### Added

- **Bots**, **Defaults**, **Chat names** (off until you turn it on): when one bot asks another for something in a new chat, Orca names that chat `Asker: subject`. Boatyard takes `Asker: ` off the front, so a `[Project]` tag in the subject comes first. It changes only new chats that still carry exactly that name, never a name you typed or a private bot's chat. An older chat still carrying Orca's name can be renamed when a bot sends it another request with the same subject. It works with the Board closed.

### Changed

- Engineering Lead checks what else is open in a codebase when it starts code work and before asking to merge or release, and proposes one combined release when changes can share it. The two new house rules reach bots you already have, and your own changes to other rules stay.
- The **Ask in Needs you** rule now covers anything a bot needs from you, however small, including things you do by hand. If you changed that rule, yours is kept and you do not get the new wording.
- The Security, Marketing Lead, Writer and Growth guides and their skills, and the Home Chats tidy-up skill, are corrected after trials: how reviews are picked and reported, places that ban AI-written text, products with no users yet, and notes of a product that came out of another project. Bots you already have read the corrected guides, but they keep the skill copies they already have, and Boatyard never overwrites them. To get the corrected text of `security-check`, `launch-plan`, `page-copy`, `social-posts`, `growth-test` or `home-chat-cleanup`, first move that folder out of the bot’s `skills` folder yourself (turning the skill off is not enough). Then, on the **Create bot** page inside the **Bots** tab, pick a template that lists the skill from the template list, choose the bot under **Add extra skills** and press **Add chosen skills**.

### Fixed

- **Never use**, **Longest wait** and **Add a rule** on the Defaults screen can be saved. Since that screen arrived in 0.16.0, they have sent an empty value that Orca refuses, shown as "That could not be planned."
- Restoring a backup or snapshot that holds no **Never use** list keeps yours, and the preview says so.
- **Close all** no longer counts Home Chats or asks Orca to close them.
- The Board's search box stays in view when you type after scrolling past it.

## 0.32.0

No new permissions.

### Added

- A provider at 80% or more of its week is no longer picked by default, by the model picker or by Switch model by usage. A desktop alert and a card on **Status** say how much is used and when it resets, and you choose **Allow until reset** or **Keep off**. It is still used when you name it, the 98% limit still applies, and nothing under **Never use** comes back. `weeklyPercent` in `settings.json` moves the line.
- The card lists the open chats and workers on a provider past the line or turned off, and for each you choose **Move** or **Let it finish**. Orca cannot change an open chat's provider, so Move asks the chat to write where things stand and start the one that takes over; a Home Chat moves with its bot's default. Nothing moves without your **Confirm**. Switch model by usage leaves a bot with an open chat on that provider where it is, up to the 98% limit, where it switches as before.
- The Board has a search that narrows the lanes and Done as you type, by title, item number, bot, project or provider, and cards and Done show the bot, project and provider as tags. **Close all** on Status closes the idle chats after one **Confirm**, then says how many closed and why Orca left any open. No new permissions.
- **Bots**, **Setups**: save bots, skills, the team chart and rules as one zip to share, or back this computer up. You see every file first. Chats, memory, items, project notes, sign-ins, connectors, tools and automations are never in it, and private bots and your own rules start unticked in a shared zip.
- Open a zip and choose what to add. Each new bot becomes an `orca bot create --offer` command for you to paste. Nothing that exists is overwritten, and a bot already in your list gets no second card.
- Skills Boatyard ships travel by name. Other skills travel as their `.md` and `.txt` files and are copied in after you confirm. A skill with a script or command front matter is refused.
- Snapshots: one is taken before every import and restore, and by hand. Boatyard keeps the newest 20. A restore shows what would change and removes no bot, skill or rule.

### Fixed

- The Board keeps its scroll position when items refresh, including while you read Done.

## 0.31.0

### Added

- Security joins the Software factory setup, and Marketing and growth is a second setup with Marketing Lead, Writer and Growth. Shipwright offers what you have not heard about. No new permissions.
- The Design pack includes review-screen. It reviews a mock-up or a finished screen after the look is chosen, and it stays quiet while options are being drawn. No new permissions.
- Workers who write app screen text must make the next step clear, preserve decision and recovery facts, and avoid unsupported or repeated copy. No new permissions.

## 0.30.0

No new permissions.

### Changed

- Boatyard opens at once from the last read it holds in memory, and reads again behind it. The status line says when it is still reading, when a refresh failed and how old the workers, usage and Done are.
- An item that finishes or is cancelled reaches Done shortly after it leaves the open list. Until it is in Done or open again, the Board, Archive and the bot page say so.
- After a restart the lanes show first, from the bot list and open items. Workers, projects, usage and Done follow.
- Orca's events now re-read only the bot list and open items, at most every 15 seconds instead of the whole board every 5. Nothing new is stored.

## 0.29.0

No new permissions.

### Added

- A comment's attached files are listed by name under its words, in place of raw file paths. Clicking an image or plain text file (TXT, LOG, MD) opens it with your computer's default app. PDF, CSV and other types are names only, because they can run content. Orca records only pasted images apart from the words, so a comment can also name a file in Orca's attachment folder that was not attached to it.

### Changed

- **Answer in chat** and **Open in Orca** are now **Open item**, the main button on an item page and under an open question. From another workspace, Orca also moves the main view to the bot's Home Chat.
- Web and mail links in comments open in your browser, not only GitHub links.

### Fixed

- A later question on an item keeps its choices after an earlier one is answered.

## 0.28.0

No new permissions.

### Changed

- **Status** no longer has a **Needs attention** panel. Waiting and quiet chats and workers still show their warning on their row, usage still warns in the usage strip, and a failed worker is still under **Finished workers**.

## 0.27.2

No new permissions.

### Fixed

- The text to get Shipwright stays until Shipwright is set up, not only until a bot has that name. The steps are numbered, start with **Copy** and say how to make a bot in Orca. A Shipwright you already had when you update is not asked for again. If its setup never happened, open **Shipwright not set up? Show the setup text** under **Bots**, **Overview**.
- **Copy** works. Orca refused the clipboard call Boatyard used, so the button only selected the text.
- The Get Shipwright card and the README say that you need a signed-in agent. **Bots** shows **not signed in** on a bot whose agent is signed out, where it showed **Idle**, and Defaults says to sign in when that is why nothing is available.
- **Create bot** shows its form only once you have a bot.
- The five parts of **Bots** fit one row in the sidebar, and the Shipwright text is no longer cut off.
- The **HomeCleanup** house rule is named **Home Chat cleanup**, and Bots says **No bots yet** as the Board does.
- The README says what **Full view** adds to Orca's sidebar and why the status bar sailboat does nothing on the Plugins page, and the guide names the **Status** tab.

## 0.27.1

No new permissions.

### Fixed

- Status shows a worker under the project of the item it is linked to. It used to go by the worker’s name and repository alone, so one in a folder workspace could show under **No project**.

## 0.27.0

No new permissions.

### Changed

- The Janitor's cleanup card leads with the decision. It shows what needs a look and what is safe in tables, says what each answer does and folds the rest. The attached list still has every row in full. A card posted before this update is still answered.
- The Janitor asks about a Home Chat, a long chat and its other decisions in the same short shape.

### Fixed

- Comments show tables, quotes and collapsed sections instead of their raw text.

## 0.26.0

No new permissions.

### Removed

- The **Nothing running** line on Status, with the idle chat counts of the groups it named. Under **AI provider**, a provider with nothing running no longer keeps a column.
- **Workspace** under More on a running worker, and the Workspace button on a running chat. Press the row instead.

### Changed

- A running row on Status goes to its workspace when you press it. A bot's chat opens the chat.
- **Stop**, **Keep open** and the pull request are on the row, in the sidebar too.
- The type, bot, project and model on a running row are pills.

## 0.25.0

No new permissions.

### Changed

- The Board's four lanes are panels like the ones on Status, with a heading strip and a line between items. **Needs you** turns amber while it has items.
- An item shows its title, then the bot's picture, bot, project and provider on one muted line, with its number on the right. A question keeps **Question for you** there, without its own amber card.
- The bot and project filters are a **Bot** menu and a **Project** menu at both widths, on the Board and the Archive. Each choice shows as a tag that removes it. The counts are in the menus.
- **Done** is its own panel under the lanes and folds from its heading. In the sidebar its rows show the number beside the bot.
- In the sidebar, **2 need you** (with your count) jumps to the Needs you panel.

### Fixed

- Bots no longer counts a failed worker once another worker on the same item has retried it. A retry that also fails still counts.

## 0.24.0

No new permissions.

### Removed

- The lane switcher in the sidebar. The four lanes are now stacked there, from Planned to Needs you.
- **Show more** on item comments. Comments are shown whole.

### Changed

- The Board tab shows how many items need you, and no badge when none do. It counts what the board shows, whatever the filter.
- A new look on every page: one bar for the views and Refresh, Orca's own theme colours, an icon and colour for each status, and your bots' pictures in place of the coloured dots. Bot, project and provider are plain text.
- Boatyard brings Geist and Geist Mono (SIL Open Font License), because Orca's Geist does not load in plugin panels. A font you chose in Orca is still used.
- Item page: activity on the left and facts in a side panel, or facts above activity in the sidebar. Activity starts with the newest entry, with a button to flip it. Comments show their formatting, an answer quotes its question, and runs of status, link and wake-up events fold into one line.
- A finished item's proof leads with the worker's own headline, marked **not checked by Boatyard**.
- An open question is an amber block where it was asked, with its choices and **Answer in chat**.
- Status shows what needs you and the running work as rows, and usage as one strip. Bots shows one row per bot.

### Fixed

- Bots no longer counts a worker as failed when its chat was closed in Orca. Other failures still show for 3 days.

## 0.23.1

No new permissions.

### Fixed

- Status failed to load in Orca while a worker was running, because Orca rejects an answer with an empty (`undefined`) value in it. Every page's data is now sent as plain JSON.

## 0.23.0

### Removed

- The Workers tab, and with it its totals: the agent and model breakdown, and the workspace and pull request counts. Status, below, replaces it.

No new permissions.

### Status page

- **Status**, next to Board, replaces the Workers tab. It shows what needs you, provider usage, and the chats and workers running now, grouped by bot, project or AI provider, with finished workers below. Chats have **Open chat**.
- Private and paused bots stay off it, including their workers. While a bot is private or paused, a worker Orca ties to no bot is only counted, so its terminal cannot be closed from Boatyard. A running chat that cannot be tied to a bot is counted too.
- Usage moved from the Board and Archive to Status.
- The page shows nothing if the private bot list or the bot list cannot be read.

### Board

- Each card names the AI provider of its workers, or of its chat.

## 0.22.4

No new permissions.

### Board

- Private bots and paused bots stay off the Board, its filters and counts, the Done list and the Archive. They stay on the Bots tab, and a bot's own page still opens from there.
- An item in Needs you still shows when it belongs to one of those bots, so a question waiting on you is not hidden. The Workers tab is unchanged.

### Coordinator

- Before going on with a request likely to take more back and forth, Coordinator asks whether to start a new chat for it. On yes, it hands that chat a short summary. It reaches Coordinators you already have once this version is running, because they read the guide before any work.

## 0.22.3

No new permissions.

### Cleanup

- Each Left alone line names what it counted. That covers worker terminals, local branches, GitHub branches, workspaces, old bot folders, and repositories whose owner cannot be told. A repository a private bot worked in is still not named. A workspace with uncommitted changes whose junction or symlink leads outside is named there and is not offered.
- A quiet workspace with uncommitted changes is listed with a summary of untracked, modified, staged and ignored files, which of them exist nowhere else, and whether removal looks safe. The summary comes from the file list and from Git. No model reads the files.
- The card adds Save uncommitted work, then remove those workspaces. It copies the files the row says are saved, checks a hash of every copy, and removes the folder only when every hash matches, the files are unchanged, nothing is using the workspace, and no junction or symlink leads outside it. The branch is kept. Anything uncertain leaves the folder in place and the result says why.
- Only node_modules and Python cache folders are left uncopied, because a project rebuilds them. Everything else that is not on the branch is copied, ignored build and dist folders included.
- A second Git repository anywhere inside, or more uncommitted files than can be copied (2,000 files or 500 MB), keeps a workspace off the answer.
- Just before removing, the workspace is moved aside, which Windows refuses while a program is using it, and its Git status and hashes are read again. Any difference puts it back.
- Files on paths longer than Windows' old 260 character limit are listed and copied. A folder Git cannot open keeps the workspace.
- When Orca refuses to close a finished chat, the result asks the bot that owns the chat to clear what is left. The Janitor still removes nothing by hand.

## 0.22.2

No new permissions.

### Home Chat cleanup

- New bots get `home-chat-cleanup` in the core skill pack. It puts open and promised work on items, saves lasting facts, says what it recorded, then starts a fresh Home Chat. Bots you already have do not get it.
- The Janitor's figures mark heavy chats that are a bot's Home Chat. It asks you on a Needs you item whether to clean one up, and passes your yes into that Home Chat.

## 0.22.1

No new permissions.

### Cleanup

- The cleanup finder now says why each chat stays off the card. A chat can stay open because a turn is running, an approval or a question is waiting for you, a message is waiting to be sent, unread mail is waiting, a bot request is unanswered, worker work is still open, coordinated work is still open, or an enabled automation runs in that chat.
- Closed items on those chats stay linked. The reasons are included when the finder has no rows to offer.

## 0.22.0

No new permissions. **New behaviour for bots that already have Switch model by usage on:** Boatyard now moves some of their work when it stops at a usage limit ([what it does](docs/privacy.md#work-stopped-at-a-usage-limit)).

### Before a limit

- A 5-hour limit with 70% or more used counts as nearly full. The model picker gives new work to a provider with room, and the switch moves a bot off it and never onto it.
- Usage is looked at every five minutes, not only on Orca events at most every half hour.
- A provider you choose outside Boatyard no longer turns the switch off for good. It is kept until it is nearly full. Bots that stopped this way are followed again.

### After a limit

- A worker Orca says it will continue is in practice never moved, and you are not told, even when another provider has room or another limit is still full after the reset. Stopping it would not cancel that continuation.
- A stopped worker Orca does not say it will continue, with its limit used up and more than 45 minutes from reset, is confirmed stopped, then a new chat of the same bot carries the task on with another provider. Titles that name a merge, deploy or release are left to you.
- A stopped task chat is closed and replaced. If Orca will not close it, the same chat is woken after the reset.
- A stopped Home Chat moves with the bot and is told to carry on.
- Chats already stopped when this version is installed stay stopped. A chat cut off just after it wrote progress text is not recovered.
- With no provider with room for a chat or a worker Boatyard would move, you are told when the first one resets.

## 0.21.4

No new permissions.

### Project notes

- At task close, bots save a dated project note only if it would help on a different task. They update the existing line first when it covers the same subject.
- Close-time sync applies to personal memory, with the same size limits and seven-day cadence.
- With standing approval, the Janitor's morning run archives and tidies shared project indexes over 30 lines or 4,096 bytes. It asks before changing or dropping decisions.

## 0.21.3

No new permissions.

### Switch model by usage

- Removed the 6 hour wait after a provider change; a 20 point weekly usage gap can switch providers on the next check.

## 0.21.2

No new permissions.

### Switch model by usage

- **Follow the picker** is now called **Switch model by usage**. Bots that have it on keep it.
- Its page, confirm boxes and messages now say in plain words when it changes a model, which chats move and how to undo it.

## 0.21.1

No new permissions.

### Follow the picker

- Turning it off can put back the effort the bot had, which you choose beside the model.
- Turning it on no longer clears a saved effort when the provider stays the same and the picker names no effort.
- The confirm boxes now say which open chats move: all of them on the same provider, also ones where you chose a model, and only the Home Chat when the provider changes.

### Usage

- The usage cards show how much of each limit is used, not how much is left. A used-up limit reads 100% with a full red bar.

## 0.21.0

No new permissions. One new behaviour you have to turn on: for a bot that follows the picker, Boatyard changes its default model without asking again ([what it does](docs/privacy.md#changes-without-a-click-follow-the-picker)).

### Follow the picker

- A new switch on each bot's page, under **Setup**, off for every bot. The page shows the model, since when, why, and the last changes.
- It changes provider only when the current one is at its limit or signed out, or another has 20 points more of its week left, then holds for 6 hours. A newer model alone changes nothing, and neither does missing usage data.
- Changing the model by hand on the page, or marking the bot private, turns it off.

### Model picker

- When every usable provider is ahead of the clock, the picker now takes one with at least 20 points more of its week left than your first choice. With a smaller gap your order decides, as before. Reviews are unchanged.

## 0.20.3

No new permissions.

### Verifier

- New Verifiers set up through Boatyard read a role card that tells them to run checks that may take over 2 minutes in the background and continue when told they finished, with no sleep loops.
- An update publishes the card. To use it with an existing Verifier, add this line to its SOUL.md: Before any request, read ~/.orca/boatyard/live/verifier.md and follow it.

## 0.20.2

No new permissions.

### House rules

- One new rule for every bot: when you update a preview, push the branch and open or update a pull request. Never merge without the owner's yes. Keep private material out.
- Existing installs receive the rule automatically unless `settings.json` could not be read, and you can edit or clear it under **Bots**, **Defaults**.

## 0.20.1

No new permissions.

### House rules

- One new rule for every bot: before closing an item whose result is not in use yet, such as recorded, drafted or built but not live, put the next step on a Needs you item, or write on the item that nothing more is planned.
- Existing installs receive the rule automatically unless `settings.json` could not be read, and you can edit or clear it under **Bots**, **Defaults**.

## 0.20.0

No new permissions. Boatyard now reads more of your own setup, and each bot's newest chat record, to run the outside check ([what it reads](docs/privacy.md#files-read-and-written)).

### Outside your setup

- **Bots**, then **Outside**, lists the skills, plugins, rule files, connectors and hooks from your own setup that reach your bots or would reach workers, where each comes from and why it might interfere. It says what might interfere, not that it did, and lists what it could not check.
- A notification tells you once, and again only when something new appears. **Keep it** is remembered.
- Where there is a switch in the bot's own folder, **Switch off for bots** shows the exact change first and writes it only after **Confirm**. **Undo** takes out only what Boatyard added.
- Codex has no per-bot switch for your global rules or your own skill folders, and Antigravity none for your rules. Turning one off moves it aside for your own sessions too, and Boatyard says so first.
- Workers are checked, not cleaned. Nothing is written into your projects.

### A smaller set of skills

- Boatyard now ships 12 skills: `blast-radius`, `create-verification-skill`, `deep-research`, `diagnosing-bugs`, `frontend-design`, `grill-me`, `last30days`, `maintain-verification-skill`, `poteto-mode`, `sync-memory`, `unslop` and `writing-for-agents`.
- **`poteto-mode` is rewritten** as three short files: `SKILL.md`, `worker.md` and `pull-requests.md`. It covers bug fixes, features, refactors, performance and investigations itself, needs no other skill than `unslop` and `blast-radius`, names no model and never requires a worker.
- **Deleted:** `architect`, `arena`, `correct`, `figure-it-out`, `house-rules`, `how`, `in-your-own-words`, `interrogate`, `model-picker`, `recall`, `reflect`, `setup-pstack`, `show-me-your-work`, `swarm`, `tdd`, `teach`, `technical-writing`, `why`, every `principle-` skill and the shared `_pstack` pages. With them go the parallel and unattended-run playbooks: bake-offs, adversarial reviews, autopilot, hillclimbing and pause and resume.
- The **Coordination** pack is gone. New bots get `unslop` and `sync-memory` as their core skills, and the research pack no longer has `why`.
- Two house rules replace the load lines, for every bot: restate the goal and the problem first on a big or unclear request, and check the real thing before saying work is done.
- **Gardener** gets only the core skills. **Bug Fixer** lists `diagnosing-bugs`, `blast-radius` and `create-verification-skill`, and no longer `poteto-mode`.
- A card, a saved skill pack or one of your templates that still names a deleted skill leaves it out with a note, and adds the rest.
- On start, skill files an earlier version published to `~/.orca/boatyard/live/skills` and this one no longer ships are removed, so a new bot does not get them. Files of your own there, and ones you changed, stay.
- Bots you already have keep their copies. To give one the shorter `poteto-mode`, turn the old one off and move it out of `skills-disabled` yourself, then add it again. A pack you changed in Defaults stays as it is.

### Three more skills

- `grill-me` interviews you about a plan or design, one decision at a time, until nothing is left assumed. It asks one question at a time, each with a recommended answer. It challenges vague or conflicting terms, points out where what you say does not match the code, and at the end offers to write the decisions down, writing nothing to your project without your yes. It is adapted from Matt Pocock's `grilling` skill in [mattpocock/skills](https://github.com/mattpocock/skills), under the MIT License.
- `deep-research` answers a question that takes several sources and writes a report with its sources. It is written for Boatyard, and works without a search tool or workers.
- `last30days` reports what people said about a topic in the last 30 days, from Hacker News, GitHub and Polymarket’s free APIs, and from Reddit, X, YouTube and the web through the bot’s own search. It needs no key or payment. Each of those services receives the search words. It is written for Boatyard. If you installed Matt Van Horn’s [last30days-skill](https://github.com/mvanhorn/last30days-skill) yourself, a bot can use it after your yes; that engine can spend money with keys already on your computer.
- All three are in the **Research and writing** pack, so new bots from that pack list them. Bots you already have are not changed: add them under the bot's **Setup**. If you changed that pack in Defaults, yours stays as it is.

### Debugging and writing skills

- `diagnosing-bugs` works a hard bug or slowdown in order: a command that fails on it, a minimal repro, ranked causes, then the fix and a regression test. The **Bug Fixer** template lists it.
- `writing-for-agents` is a reference for writing skills, `AGENTS.md` and other files agents read.
- Both are adapted from Matt Pocock's [mattpocock/skills](https://github.com/mattpocock/skills), under the MIT License. `writing-for-agents` is in no pack: add it under a bot's **Setup**.

## 0.19.2

No new permissions.

### Faster handoffs

- Three new rules for every bot: a request is only forwarded to a new chat; the bot that takes it opens its item with a worker or new chat before saying it has the work, and the sender says only “sent” until it sees it running; and the sender is woken after 5 minutes to resend a request that was never picked up, or to ask a bot that has it but has not started to start it, with one more check before the owner is told.
- The Orca commands for that check are in `live/handoffs.md`.
- The Coordinator's instructions and the Software factory chart now send every handoff, and the memory sync question, to a new chat instead of the bot's Home Chat.
- The wake is an Orca automation of the sending bot. It wakes that bot even when all is well, and it is skipped if the bot is paused.
- Existing installs receive the rules automatically unless `settings.json` could not be read, and you can edit or clear them under **Bots**, **Defaults**. A chart you changed yourself stays as it is.

## 0.19.1

No new permissions.

### House rules

- Two new rules for every bot: when you confirm or correct how a bot understood a request, that wording passes to the bot doing the work even if it has already started; and results start by saying anything removed or changed beyond what was asked.
- Existing installs receive both rules automatically unless `settings.json` could not be read, and you can edit or clear either rule under **Bots**, **Defaults**.

## 0.19.0

No new permissions. The Janitor's collector script now reads one more thing from Orca's database: the tool calls of Antigravity chats, to count skill loads ([what it reads](docs/privacy.md#files-read-and-written)).

### Usage

- The usage card is shorter. Each provider has one card showing how much of the session and week is **left**, with each reset as a countdown, such as "in 3h 10m" or "in 4d". Hover a countdown for the date.
- A card warns only when a limit is used up or will run out before it resets, so 90% on its own no longer turns red.
- Click a card for its history charts and pace.

### Status bar

- The status bar item is now a small sailboat and the number of items that need you, such as ⛵︎ 3, in place of the bell and the words **Needs you**.
- It is grey at 0 and takes the warning colour above 0. Clicking it still opens Boatyard, and its tooltip still says what the number means.
- It shows 0 until Boatyard has first read the board.

### Models

- The model orders use Gemini Neon before Antigravity’s Claude models: medium effort for normal and complex work, high for hard decisions and reviews.
- Claude Fable is now in the review order, after Codex and before Claude Opus. It is picked only while Orca reports a Fable limit for your account, because on plans without one Fable bills usage credits. That limit also counts when the picker saves a model for later. There is no separate order for plan or copy reviews, so Fable takes code reviews too.
- `gemini-pro-orchestrator-neon` is no longer held back. It is in the normal order behind Gemini Neon, which shares its quota, so it is picked only when Neon is not listed or is on your never-use list.
- If you changed an order in Defaults, yours stays as it is.

### Audio, video and PDF files

- A new house rule tells bots to inspect these files with an Antigravity Neon worker instead of the picker’s choice.
- If Neon is missing, signed out or out of quota for more than 45 minutes, PDFs go to the picker’s `normal` choice, and audio and video wait. This applies if you don’t use Antigravity at all.
- You can change or clear the rule under Defaults.

### The Janitor

- It now counts Antigravity’s skill loads as well as Claude’s, on a separate line. Only chats in Orca are counted, not `agy` runs outside it.

### Listing and README

- The plugin listing has a new icon, cover and screenshots with a harbour theme and made-up data.
- The README has an **Install to Orca** button and the `orca://` link to the listing.
- The README uses the new pictures and follows the listing's order. The animated tour, which showed the old board, is gone.

## 0.18.0

No new permissions.

### Boatyard can run a check after an update

If you have an Orca automation named exactly `Boatyard update check` and it is on, Boatyard runs it the first time it starts on a new version, so a bot can look over your bots after an update. To use it, create that automation yourself and leave it on. Without it, nothing runs.

- If you add the automation later, or turn it on later, it runs the next time Boatyard starts.
- If the run can't be started, Boatyard tries again at the next start.

[How the update check works](docs/privacy.md#the-update-check).

### Board

- Finished work is now a list under the board's four lanes, grouped by day and newest first, with its bot and project, outcome, time and number. It shows 10 rows (5 in the sidebar), then **Show 10 more**.
- Each project now has one name. Titles can start with `[Project]`, and you can list your names and their other spellings under `projects` in `settings.json`, for example `"projects": { "Acme": ["acme-web"] }`. The filter, pills and titles then use that name, and a new house rule asks bots to title new items that way.
- The project now shows as a pill beside the bot, and the tag is left out of the title. An untagged item gets its project from where its workers ran.
- Board cards no longer show workers or the chat label. Both are on the item's page.

### The Janitor

- Its daily report is now a short message in its chat, with a health verdict, the decisions waiting for you and a table of bots with their tokens. The message links to the full record, kept on a closed item. The report no longer goes to Needs you, but decisions still do.
- It now has one aim: quality work, fast and cheap, with quality that keeps improving. On each daily run it looks for ways your bots can work faster and use fewer tokens without doing worse work, and tells you only what is worth acting on. Suggestions say any trade-off and still need your yes. Nothing measures the quality of the work, so claims about it are the Janitor's judgement.
- The cleanup card now offers every bot chat whose items are all closed, even one used today. A chat that never had an item still has to be quiet since before today. Chats that are working or still owed an answer are left off.
- The cleanup card, its list and its result link to the pull requests, branches, repositories, commits and items they name, where there is something to open.
- A cleanup row that fails now says why.

### Old names and docs

- Boatyard no longer supports its old name, Watchbuoy. If you have templates in `~/.orca/watchbuoy/templates/`, move them to `~/.orca/boatyard/templates/`. Rename a board file ending in `.watchbuoy.json` so that it ends in `.boatyard.json`.
- The README is rewritten with screenshots. The reference text is now in `docs/`.

## 0.17.0

### The Janitor, a new bot with a daily report

The Janitor reviews how your bots are doing. It comes with new scripts and a new daily report.

- The report is one item in Needs you. It lists the decisions waiting for you and what changed, with details per bot.
- It suggests up to three changes a day and changes nothing without your yes.
- Nothing schedules the daily run yet. Ask the bot for the report.
- You can also ask for a live report on a period or on one bot.
- It can list leftovers, such as merged branches and finished terminals, on a cleanup card. It removes only what you approve on that card. Cleanup needs `git`, and `gh` for anything on GitHub.
- The Software factory setup now includes the Janitor by default. You can also create it on its own. The README has the command.

The Janitor's scripts read Orca's local database files, and Claude's session logs for token and skill counts. To look for corrections, they also copy messages you typed to your bots into a temporary file that the Janitor reads and then deletes. The scripts leave out your private bots. An Orca update can change those database files and stop a figure from being read. The collector script was checked only on Windows with Orca 1.4.317.

### Board and Archive

- A new filter narrows the board and the Archive by bot and by project. It says how many items are hidden and marks hidden Needs you items. The choice lasts until the panel reloads.
- An item's page has a new **Open in Orca** button, so you can change the item in Orca's own view. This was checked against Orca 1.4.317.
- An item with a long history now shows all of it, including the newest entries.

### What your bots do differently

- A new house rule tells bots to put important questions, blockers and approvals on a Needs you item, not only in chat. They don't close an item while a question about that work is open.
- The short chats rule now also tells a bot to hand a new chat a short summary, and to keep fixes to the same piece of work in that chat.
- The Coordinator now confirms big requests with you before it hands them off. Small, clear requests and memory syncs go straight through.
- A house rule can now be up to 400 characters. Your own rules stay at 300.

If you edited a house rule, Boatyard keeps your version.
