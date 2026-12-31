# Proof on finished items

What the workers reported, in the item detail, and a **No proof** mark on done items nobody reported completing.

## Sub-features

- `section` the Proof panel: closed at first, the result on its header; open it for who, when, subject, formatted text, Show more.
- `not-proof` failed, unfinished and silent workers, shown apart.
- `mark` No proof in the Done list and Archive. Cancelled items are never marked.
- `attached` names of images and files on the item.

## How to get to it (user POV)

Click a row in the Done list, or a row in Archive.

## Driving it with panel.py and plugin shot

- Open a done item, take a shot, then `panel.py click "← Back to Board"` or `"← Back to Archive"`.
- Correct: `orca bot item show <uid> --json` has a `dispatch` link with `state: completed` and a `report` for each entry headed Worker report. A done item without one says No proof, in the detail and on its row.
- `orca bot item list --bot <name> --status done,canceled --json` carries the same links, so the marks need no other read.
- Proof: a shot of one item with a report, one without, and the Archive.
- Changes anything: no.

## Gotchas

- Report text is private. Keep it out of tests, samples and commits, and keep the shots outside Git.
- Open the panel and Show more only change the page. Links inside a report open a browser: do not click them.
- Attached files are names only: Orca has no way for a plugin to open them.
