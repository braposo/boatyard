# Changelog

## 0.18.1

No new permissions.

### A smaller status bar item

- The status bar item is now a small sailboat and the number of items that need you, such as ⛵︎ 3, in place of the bell and the words **Needs you**.
- It is grey at 0 and takes the warning colour above 0. Clicking it still opens Boatyard, and its tooltip still says what the number means.
- It shows 0 until Boatyard has first read the board.

### A new look for the listing and the README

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
