# Needs you alert and answering

A status bar count and a desktop notification when an item starts to need you. Boatyard cannot answer.

## Sub-features

- `count` status bar item showing the Needs you number (highlighted above zero, with a tooltip explaining it).
- `open` clicking it opens the panel.
- `notify` one notification when an item newly enters Needs you, or an agent becomes blocked or waiting.

## How to get to it (user POV)

Look at the Orca status bar. The Needs you lane on the Board lists the items.

## Driving it with panel.py and plugin shot

- Run `orca plugin shot local.boatyard --status-bar --out <proof>/status.png`.
- Correct: the number equals the Needs you lane count on the Board.
- Proof: the status bar shot and a Board shot taken together.
- Changes anything: no.
- Answering: never tried on a real item. An item with a held question shows it, and you answer in Orca's own item view, which is the owner's job.
- Notifications: not checked by a run, because a test event would notify the owner. The unit tests cover it.

## Gotchas

- The first read after the worker starts sets a baseline and notifies nothing.
- The status bar shot covers the whole bar. Keep it outside Git.
