# Item detail

One item opened inside Watchbuoy: summary, facts and activity timeline.

## Sub-features

- `open` from a card title or an archive row. `back` with the Back button or Escape.
- `workspace` a Show workspace button on a worker whose workspace Orca lists.
- `links` pull request chips and `item N` links.

## How to get to it (user POV)

Click a card title on the Board, or a row in Archive.

## Driving it with panel.py and plugin shot

- Find the title button with `panel.py find "button"`, click it by its exact name, take a shot.
- Correct: number, status, bot, title and times match `orca bot item show <uid> --json`, and the activity is newest first.
- Then `panel.py click "← Back to Board"` and check the Board returns.
- Proof: a shot of the detail and one of the Board after Back.
- Changes anything: no. Show workspace only changes what Orca shows, so skip it unless asked.

## Gotchas

- Only items the last board read listed can be opened.
- A title with quotes or unusual characters may not match by name. Pick another item.
