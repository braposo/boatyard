# Where you left it

The sidebar panel comes back on the same screen.

## Sub-features

- `kept` another sidebar panel and back: same page, scroll and unsent text.
- `restored` after Orca closed the page (30 minutes hidden, a Settings, Tasks or Plugins page, a restart): tab, open item, bot page, filters, search, order, opened sections and scroll.
- `reread` coming back to an open item reads it again.

## How to get to it (user POV)

Filter the Board, open an item that needs you, press **Open item**, choose an option in Orca, then pick Boatyard again.

## Driving it

Only in a separate test Orca with synthetic bots and items: it needs sidebar clicks and an answer.

- Correct: the same item page showing the answer, and **Back** returns to the Board with the filter on.
- Restart the test Orca, open Boatyard: the same screen.
- Changes anything: only the `place` value in the plugin's own storage.

## Gotchas

- A dev plugin reload closes the page, so it tests `restored`, not `kept`.
- The wide board does not remember a place.
