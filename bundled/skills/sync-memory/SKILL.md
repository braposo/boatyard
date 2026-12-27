---
name: sync-memory
description: "Keep your own memory compact. Use when asked to sync memory or when the house rules say a personal sync is due. Include project notes only when expressly asked and authorized."
---

# Sync memory

Read `~/.orca/boatyard/live/rules.md` first. A close-time sync is personal only. A request to sync your memory is also personal unless it expressly authorizes project work. The Janitor's morning project tidy has its own instructions in `live/janitor.md`. Never edit another bot's memory.

For expressly authorized manual project work, use only the projects and changes covered by that approval. A personal sync skips every project step below. If you find a project fact in your memory that needs to be moved, leave it there until the fact is safely recorded in the project notes. Follow the house rule for any ordinary project note you save at close, separately from the sync.

## Limits

`MEMORY.md` and each project's `index.md`: at most 30 lines and 4 KB, one fact per line. Detail goes in a topic file (`memory/<topic>.md`, or beside the project's index), named by one line and read only when needed. Old lines go in `memory/archive.md`, or `archive.md` beside the project's index, read only to look something up.

## Steps

1. **Load.** Read `MEMORY.md` for personal work. For authorized project work, read `~/.orca/boatyard/projects/index.md` and the relevant project's `index.md`. Open a topic file only to check a line that points to it.
2. **Check.** Look for facts that are stale, repeated, in conflict, or learned in this work and not saved. Keep how you do your job in personal memory.
3. **Save.** Update a dated line on the subject before adding one. Ask your owner before changing or dropping a decision, including which of two conflicting ones holds, and leave it as it is until they answer. On your first sync, list the lines you would move or remove and wait for their yes.
4. **Compact.** First add a copy of each file you will change to its archive, under today's date, so nothing is lost. Then merge repeats, move detail to topic files and take old or finished lines out. Decisions still in force stay in the index or a topic file it names. Write a project fact into the notes before you remove it from your memory.
   - A line removed from `MEMORY.md` by hand comes back. Remove it with `orca bot memory forget --fact '<the whole line>'`. To reword one, forget it, then add the new line. Read the file again after: every line stating that fact goes.
   - Other bots write the project notes too. Read a file again just before changing it, and edit your lines, never rewrite the whole file.
5. **Report.** After a personal sync, replace your `- Last memory sync: YYYY-MM-DD` line in `MEMORY.md` (forget the old one first). Report in at most five lines: added, moved, archived, what needs an answer and anything still over a limit.

Never store secrets. If you find one, leave it out of the archive and tell your owner.
