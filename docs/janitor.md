# Janitor

A bot that reviews how your bots are doing. Each daily run posts a short report in the Janitor's chat (health, the decisions waiting for you and a table of bots), keeps the full record on a closed item that the report links to, and puts up to three suggested changes in Needs you. You can also ask it for a live report. With your standing approval, the daily run also tidies shared project indexes over 30 lines or 4,096 bytes. With **Item check** on, it also asks bots about their out-of-date items (below).

Its ultimate aim is the best system: quality work, fast and cheap, with quality that keeps improving. On every daily run it asks itself how your bots can work faster, use fewer tokens, and do both while doing better work. You only hear what is worth acting on, as one of the suggested changes, which says any trade-off plainly. The full record notes the three answers in a collapsed section.

Speed comes from turn times. Tokens are measured for Claude only. Nothing measures the quality of the work, so a claim about it is the Janitor's judgement, resting on the corrections and repeated asks it can see in your messages and on failed workers and automation runs.

Its instructions are `bundled/janitor.md`, published with this computer's commands to `~/.orca/boatyard/live/janitor.md`. To create it, ask a bot to run this and accept the card:

```sh
orca bot create --offer --name Janitor --purpose 'Aims to make my bots the best system: quality work, fast and cheap. Reviews how they are doing and suggests changes' --agent claude --model claude-sonnet-5-6 --effort medium --watches 'Bot items, runs, usage and the messages I type to active items' --does 'Before any work, reads ~/.orca/boatyard/live/janitor.md and follows it. My standing yes can cover only the morning project notes tidy and, when turned on in Boatyard, the item check in that guide. Ask before any other change. Reads ~/.orca/boatyard/live/rules.md before starting any work, and follows it. Add these skills once, before other work (core): ~/.orca/boatyard/live/add-skills unslop sync-memory home-chat-cleanup' --reports 'One daily report and at most three action items a day'
```

It is also preselected in the Software factory setup, so Shipwright offers it with that team. Nothing schedules the daily run yet, so ask the bot for it. It keeps a ledger of patterns in `~/.orca/boatyard/janitor/`, run through `live/janitor-ledger`: the script dates and counts them, holds the limits on suggestions, and refuses text that names a private bot, looks like a secret or copies six words in a row from your messages. It also keeps internal daily, weekly, monthly, quarterly and yearly summaries there, at most 4 KB each, run through `live/janitor-memory`: the script sets the period to cover after missed runs, says which summaries are due, and applies the same checks (plus the 20,000-character item description limit on reports) to every summary and report. They are never shown to you.

## Updating an existing installation

Boatyard republishes the guide, house rules and shared skill on startup. An existing Janitor that already reads the guide and needs your yes for changes can use your standing approval for the tidy. Make sure its morning instruction points to `live/janitor.md` and tells it where to find your approval. If you added a read-only instruction that forbids the tidy, narrow it to allow the approved morning step. Keep the daily schedule you already use.

Your edited or disabled house rules survive an update. In Bots, Defaults, check your memory and sync rules and any own rules for older close-time directions. Restore the new defaults or carry the new wording into your custom rules. Copied skills in a bot's own folder keep their old text. The close rule points to the current shared skill and governs close-time sync. If a bot uses an older installed copy for manual syncs, refresh that copy with the current skill while preserving any local changes.

## Collector script

`board/collectread.mjs` prints a small summary of what your bots did in a period. The plugin copies it to `~/.orca/boatyard/live/janitor/` for the Janitor, which runs it as `live/janitor-collect`; the plugin itself never runs it. You can also run it by hand. It uses no model and saves nothing.

```sh
ELECTRON_RUN_AS_NODE=1 "<path to Orca.exe or the Orca app program>" board/collectread.mjs --since 24h
```

- **Options:** `--since` and `--until` take `24h`, `7d`, `today`, a date or a date and time (at most 30 days back). `--bot <name>` reports on one bot. `--self <name>` leaves that bot's items out of the stuck list, and in the digest its chats. `--json` prints the machine form, at most 16 KB.
- **It reports**, per bot: items done and opened, how often it needed you, working time (turns, with overlaps counted once and workers included), Claude tokens and workers. It gives the typical (median) and slowest turn, separately for a bot's own chats and its workers. It also lists stuck items, heavy chats (marking the ones that are a bot's Home Chat), weekly limits, failed automation runs, large `MEMORY.md` files and workspaces ready to clean up. Unless you ask for one bot, it ends with the table for the short report: each bot's finished items, what is waiting on you and its Claude tokens. It counts skill loads per bot, on one line for Claude (the Skill tool, reads of an installed `SKILL.md`, and skills loaded by a slash command) and one for Antigravity (reads of an installed `SKILL.md`, by its read tool or a shell command, which is also how its slash commands load a skill; its subagents included). It names the skills loaded 5 times or more with both together, and lists skills a bot has had for 2 weeks and not been seen to load in up to 4. A shell read it cannot follow (a loop, a variable, a wildcard, a relative path after `cd`) is not counted, and the skills it may have read are left off that list. Skill files read from a private bot's folder are never named. Open items, limits and clean-up are as of now, whatever the period.
- **Turn times** run from a turn's start to its end, less the time an approval or a question inside it waited for you. Failed and stopped turns are left out and counted. Long commands and tools stay in, because Orca does not time them all; the median is little affected, the slowest turn can be. "Longer" or "shorter" compares the median with the period of the same length just before: a move of at least 25% of the earlier figure and 10 seconds, with at least 10 finished turns in both.
- **Private bots** (Bots, Defaults) are left out with their chats, workers and logs. If your settings cannot be read, or a private bot cannot be matched to its folder, the script stops and prints no figures. Work it cannot tie to anyone is left out and counted.
- **Not measured** is printed for any source that is missing or has changed shape. Codex and Antigravity tokens and Codex skill loads are never measured. Antigravity's skill loads come from Orca's record of each chat, so an `agy` run outside an Orca chat is not counted; if that record changes shape, the line says not measured.
- Orca must be open. The script reads Orca's own database files, which an Orca update can change. Checked on Windows with Orca 1.4.317 only.

## Message digest script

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

## Item check

With **Item check** on (**Bots**, **Defaults**; off until you turn it on), the daily run runs `live/janitor-items` once. Turning it on is your standing yes for what the script sends; there is nothing else to approve.

The script, not a model, looks at open Waiting, In progress and Planned items. It takes what the item's last status note names: pull requests, items and releases. When every one it names is finished (a pull request merged or closed, an item closed, that release or a later one published), or a Waiting item's wake-up is gone or has already run, it counts as out of date. So does a second item: two linked items (one names the other, or they share a pull request or page) whose titles are mostly the same words. When two bots hold such a pair and both would be asked, only the bot with the newer item is, so they cannot both close theirs. Anything it cannot check, such as a deployment or a number with no known repository, counts as not finished.

It sends each bot at most one message, in a new chat, listing that bot's items and what was seen, and asks it to close or update them itself. It asks once, and again only when something new has finished. It skips private and paused bots, the Janitor's own items, snoozed items, Needs you items and items with a worker running, and never changes an item. The daily report gets one line: what was closed since the last check, and how much was asked. What it asked is kept in `~/.orca/boatyard/janitor/items.json`.

It reads Orca's item and worker databases read-only, `orca automations list`, and, with `gh`, the state of pull requests and releases of repositories your items link. It does not see work that is finished but named nowhere.

## Cleanup scripts

The Janitor can put leftovers on one card a day, apart from its report. Nothing is removed without your yes on that card.

`board/cleanfind.mjs` finds the rows and removes nothing. `board/cleanapply.mjs` reads your reply from Orca's own records, not from what the bot says, and acts only on the rows of that card. It uses a reply only when the last thing written before it is the card, with its title, text, attached list and question unchanged. It looks at each row again just before and skips any that changed.

```sh
ELECTRON_RUN_AS_NODE=1 "<path to Orca.exe or the Orca app program>" board/cleanfind.mjs --self "<bot name>" --preview
```

The card says what to decide first, then tables: what needs a look, what is safe (chats collapsed per bot), what each answer does, and what was left alone. The attached list has every row in full. A long card first names long groups as ranges, then drops why each chat is listed, and only then holds rows for a later card. The Janitor's other Needs you comments follow the same short-then-details shape, set out in its guide.

`--preview` shows the card and saves nothing. The scripts need `git`, and `gh` for anything on GitHub.

- **Proven safe:** a bot chat whose items are all closed, or a quiet one that never had an item (each with its title, and none that is working or still owed an answer by you, a bot or a worker); the record of a workspace folder that is gone; a local branch in the default branch or merged by a pull request at the same commit; a branch on GitHub merged the same way by your own pull request; the terminal of a finished worker; a quiet workspace that is clean, merged, and has no ignored files besides `node_modules` and Python caches, and no open terminal.
- **Needs your eye:** other quiet, clean workspaces; a quiet workspace with uncommitted changes (the row says what would be saved, what exists nowhere else, and whether removal looks safe); stuck items; automations that fail, never ran or lost their bot (yes turns them off); your pull requests not updated for 3 days (yes closes them).
- **Uncommitted files:** untracked, modified and staged files are copied, and so are ignored files that are not rebuilt, such as `.env`. Their contents are not written on the card. New and ignored folders are listed file by file. Only `node_modules` and Python cache folders are not copied, and the row says they would be lost. `build`, `dist` and `coverage` are copied. A file deleted in the workspace stays on the branch and is not copied. The summary comes from the file list and from Git. No model reads the files.
- **Save, then remove:** that answer copies the files the row says are saved and checks a hash of every copy. Only `node_modules` and Python cache folders are left uncopied. It then moves the folder aside (to `<folder>.removing`), which Windows refuses while a program has a file or folder open inside, reads Git status and every hash again, and removes it only when they match the card, no chat, worker or Orca terminal is using the workspace, and no junction or symlink leads outside it. The branch stays. `Yes, everything listed` does the same for those rows. Anything uncertain leaves the folder in place, and the result says why. If a run is cut off during removal, what is left stays in `<folder>.removing`. Removal never follows a link out of the workspace.
- **Links:** the card, its list and its result link pull requests, branches, repositories and commits on GitHub, and items in Orca. What is only on this computer has no link, and neither has a chat, which Orca cannot link to.
- **Replies:** the five buttons, `yes except 3, 7`, `everything except 3`, `only 2 and 5`, `save uncommitted work, then remove those workspaces`, and `keep 4 always`, alone or added to another answer. Anything else does nothing, and the bot asks again. No hides the rows for 14 days. Not now brings them back with the next card. A new card replaces an unanswered one, and an old card's answer then does nothing.
- **Left alone:** each line names what it counted. A repository a private bot worked in is not named. A stash is not named either.
- **Never offered:** branches not proven merged, stashes, a tracked file Git was told not to check, a submodule, an unfinished merge or commits on no branch, a clean workspace with a link or junction anywhere inside (also in `node_modules`), a workspace with uncommitted changes whose junction or symlink leads outside, that holds a second Git repository, that has an open terminal, or that has more than 2,000 files or 500 MB to copy, records of missing folders that hold anything of the kind, branches that are another name for a second one, other terminals, proof folders, chat attachments, and folders of bots that no longer exist.
- **Private bots:** a repository where a private bot worked, or work whose owner Orca's records do not show, is left out whole. The records do not show a bot that changes into another repository from its own folder in every case. A repository whose owner cannot be told may be named. One a private bot worked in is not.
- **Repositories that push to another address than they are read from** are left out for branches and pull requests: a branch would be checked in one place and deleted in another.
- **Bots' items and chats:** Orca lets only the owning bot close an item, so a yes makes the Janitor ask that bot. When Orca refuses to close a finished chat, the result asks the bot that owns the chat to clear what is left. The Janitor does not close it.
- Nothing is forced: no `--force`, no force-push, no reset, no clean and no dropped stash. A branch's commit id is kept in the result so it can be brought back. Your repositories' own Git hooks still run.
