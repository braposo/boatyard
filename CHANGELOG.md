# Changelog

## Unreleased

- If you have an automation named `Boatyard update check` and it is on, Boatyard runs it the first time it starts on a new version, once its live files are written. No permission changes.
- Finished work is now a list under the board's four lanes, grouped by day and newest first, with its bot and project, outcome, time and number. It shows 10 rows (5 in the sidebar), then **Show 10 more**.
- One name for each project. Titles can start with `[Project]`, and you can list your names and their other spellings under `projects` in `settings.json`, for example `"projects": { "Acme": ["acme-web"] }`. The filter, pills and titles then use that one name, and the house rules ask bots to title new items that way.
- Titles are shown without their tag, with the project as a pill beside the bot. The pill shows the same project the filter uses, so an untagged item gets one from where its workers ran. Board cards no longer show workers or the chat label: the item page has both.
- The Janitor now has one stated aim: quality work, fast and cheap, with quality that keeps improving. On every daily run it asks itself how your bots can work faster, use fewer tokens, and do both while doing better work, and tells you only what is worth acting on. Suggestions say any trade-off plainly, keep their limits and still need your yes. Quality of the work is not measured, and the Janitor's figures now say so.
- The Janitor's cleanup card now offers every bot chat whose items are all closed, even one used today, with links to those items. A chat that never had an item still waits until it has been quiet since yesterday. Chats that are working or still owed an answer are left off, and each row shows the chat's title (Orca has no link to a chat).
- The cleanup card, its list and its result link to the pull requests, branches, repositories, commits and items they name, where there is something on GitHub or in Orca to open. A branch that is only on this computer has no link, and the result does not link branches it may have deleted.
- A cleanup row that fails now says why. Orca leaves some chats open, such as one still waiting for another bot to answer, and the result used to drop its reason.
- The Janitor's daily report is now a short message in its chat: a health verdict, the decisions waiting for you and a table of bots with their tokens. The full record is kept on a closed item that the message links to, so the report no longer goes to Needs you. Decisions still do.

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
