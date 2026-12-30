---
name: review-screen
description: Reviews a mock-up, or a finished screen, after its look has been chosen, or when someone asks to measure or clean a screen that already has a chosen look. Measures edges, gaps and corners, deletes what is not needed, and checks hierarchy and behavior. Stay quiet while options are being drawn. Not for inventing the look (frontend-design), not for prose (unslop), and not for motion (animate and review-animations).
license: MIT. Complete terms in LICENSE
---

# Review screen

Review a mock-up, or a finished screen, whose look has already been chosen. While options are still being drawn, stay quiet.

The checks are copied from [una/unslop-ui](https://github.com/una/unslop-ui) at `c8b18b58`, by Una Kravets, under the MIT licence in `LICENSE`. They keep their original numbers, so the gaps in the numbering are deliberate. The other checks were left out because Designer already has them. Check 51 and the Scale heading in the report are Boatyard's own and are not part of that MIT extract.

**The chosen look wins.** If a check conflicts with it, keep the look and mention the conflict. Never remove information or a feature to look cleaner. If a fix would, propose it instead.

## How to run it

1. **Check that a look has been chosen.** If not, stop and say so.
2. **Open the chosen mock-up** at the widths people use, in light and dark, and in the states that exist: empty, loading, error, one item, a very long name. Put the main screens side by side: some faults only show between screens. For a finished screen, run the real one with made-up data, at the same widths and in the same states, and compare it with the approved drawing. For each finding, say whether the drawing has the same thing.
3. **Measure, don't eyeball.** Read element positions from the page (`getBoundingClientRect`). List left edges, right edges, the gaps between neighbours, and corner radii.
4. **Apply only the checks below, in order.** Delete before aligning, so you don't align something you are about to remove. If you were asked only to review, change nothing: list each finding as Found.
5. **Take a second pass that only deletes.** Ask of each remaining element: would anyone miss it? If you were asked only to review, list these as Found too.
6. **Check again** at the same widths and in the same states, if you changed the screen. Removing text must not remove a control's accessible name.
7. **Report** in the format at the end.

## 1. Decoration

| # | The tell | Do this | Leave it when |
| --- | --- | --- | --- |
| 1 | A colored stripe down the left of rows or cards | Drop it. Separate with space or a quiet fill | The color is a real key, like a calendar's own colors |
| 3 | Emoji standing in for icons | One set of line icons, same size and stroke | The person typed the emoji |
| 4 | A sparkle icon on anything a model does | Name the action in words, no icon | Never |
| 5 | Pulsing "live" dots on things that aren't live | Show one only on what is happening right now | It reflects real state that updates |
| 6 | Different colors for icons, tags or subtitles just for variety | Neutral by default. Color means one thing: selected, urgent, wrong | The color itself is the data |
| 8 | Illustrated or generated stand-ins where a photo belongs | A real photo, or a plain empty space that offers to add one | Never invent a picture of a real thing |
| 10 | Grid lines or dots behind a page or a hero | A plain background | The grid is a tool, as on a drawing canvas or a chart |
| 13 | The font and icons every generator starts with, unchanged (often Inter and Lucide) | A typeface that suits the subject, and icons as heavy as its strokes | The app should feel native to its platform, so it uses the system font |

## 2. Words

| # | The tell | Do this | Leave it when |
| --- | --- | --- | --- |
| 14 | A helper line under every title and field that repeats the label | Delete it | It answers something people really get wrong |
| 20 | Stats nobody measured ("6,836+ happy customers") | Show real content, or nothing | The number comes from data you can point to |
| 21 | The same kind of value written several ways: dates, money, units | One format for each kind, everywhere | The original wording is a quote |
| 24 | "Good morning, Sam!" and a line about what is happening today | Start with the content, under a heading that says what is there: "3 orders to pack" | Never |

## 3. Hierarchy

| # | The tell | Do this | Leave it when |
| --- | --- | --- | --- |
| 25 | Several filled buttons competing in one view | One filled button for the main action. The rest quiet | - |
| 26 | A status badge on every row | Badge only the exceptions. Normal needs no label | People scan for that status all day |
| 27 | A new font size for every element | Three or four sizes. Use weight and color for the rest | Inputs on phones stay at 16px or more, or iOS zooms in |
| 28 | Stats, filters and metadata nobody asked for | Second pass: delete until the main content comes first | The filter is how people find things |
| 29 | One setting is a switch, the next a checkbox, the next a menu | One component for one kind of job | The choices really differ |
| 30 | Placement that ignores how good apps do it, like a total far from the pay button | Look at three real apps that do this job, then follow what they share | - |
| 31 | A page of evenly sized text, with nothing to look at first | One strong anchor made from real content: a photo, a map, a chart, the number people came for | Lists, settings and forms, where people scan for one row |
| 32 | A "Quick actions" box far from the things it changes | Put each control on the row it changes | It acts on the whole page, or on several chosen items |
| 33 | A long list of famous brands by name, each with its own Connect button | A grid of their official logos, where each logo is the button. Keep the name for screen readers and on hover | The logo isn't widely known. Then show the name too |

## 4. Alignment

| # | The tell | Do this | Leave it when |
| --- | --- | --- | --- |
| 34 | Left edges, field widths and buttons that are 1 to 8px apart | One left edge and one right edge per column. Zero difference, measured | - |
| 35 | Content that gets wider or narrower from page to page | The same width and side margins on every page and tab | - |
| 36 | Gaps that vary for no reason | Pick a short scale (4, 8, 12, 16, 24, 32). Same relationship, same gap | - |
| 37 | Screens that look like different apps: one title centered and the next not, other button shapes, other row heights | Same title size and place, same rows, same button shape and place, same use of capitals | - |
| 38 | Numbers in a column that start at the left, so the decimal points wander | Align right, same number of decimals, `font-variant-numeric: tabular-nums` | The number is a name, like a phone or order number |
| 39 | A rounded card holding pictures and buttons with unrelated corners | Inner radius = outer radius minus the gap between them, the same for everything at that level | The gap is wider than the outer radius. Then use one small radius |
| 40 | Facts strung on one line with dots, bars or slashes | Give each fact its own column or line. Put the one people compare, like the price, at the right edge | Breadcrumbs, dates and fractions |
| 41 | Text wrapped into a narrow strip because a wide control sits beside it | Give the text the width. Use a smaller control, such as a menu, or move it below | - |
| 42 | The same gap everywhere, so a label is as close to the field above as to its own | Three distances: small inside a pair, medium between items, large between groups, such as 8, 16 and 32 | - |

Watch for the usual causes: an empty wrapper that still takes part in a flex or grid `gap`, a `min-height` kept for something hidden, paddings from two parents adding up, and optical extras such as a 2px inset on text under a picture.

## 5. Behavior

Motion stays with animate and review-animations.

| # | The tell | Do this | Leave it when |
| --- | --- | --- | --- |
| 43 | Only a small "View" link or the picture is clickable | The whole row or card opens it, with other controls inside still working on their own | - |
| 44 | Rows that give no sign they can be clicked | A quiet fill under the pointer, across the full row. Only for devices that hover | - |
| 45 | A dialog that opens another dialog | Do the step in place, inside the first one. For risky actions use undo or hold, not "Are you sure?" | - |
| 46 | Things that move when a picture, button or message arrives | Reserve the final size when it is sure to come. When it may never come, take no space at all | - |
| 47 | A spinner, then blocks, then bars, then content. Or "Nothing here" shown before loading ends | One placeholder in the shape of the real content, then the content. Show the empty state only after loading | - |
| 48 | A "Success!" message for something people just saw happen | Nothing. The switch that moved is the message | The result is out of sight, can be undone, or failed |
| 50 | Filters, search and tabs that are lost on reload and can't be shared | Keep them in the address, read them back on load, and make Back work | There is no address, as in a native app: remember the last view instead. Never put private text in an address |
| 51 | A control allows an action that cannot succeed, a destructive action is the filled button, or a control's place, direction or label does not match what it changes | Make the action that cannot succeed unavailable. Keep the dangerous action quiet. Put the control with its effect, and make its direction and label match that effect | The person has to try before the rule can be known, and the error then says what to fix. Check 32 already puts an action on its row. A control for the whole page stays with the page. The chosen look already fixed the position |

## Quick searches

Starting points, not proof. Check each hit on the screen.

| Looking for | Search for |
| --- | --- |
| Stripes | `border-left:`, `border-inline-start`, `border-l-` |
| Grid backgrounds | `background-size` next to a gradient with `1px, transparent 1px` |
| Too many sizes | every distinct `font-size`, then count them |
| Unrelated corners | every distinct `border-radius`, `rounded-`, then compare parent and child |
| Characters as icons | `✓ ✕ × ★ → ✨ •` inside markup or strings |
| Separators | `·`, `•` or a spaced `\|` or `/` in strings, `.join(' · ')` |
| Greetings | `Good morning`, `Welcome back` |
| Needless messages | `toast.success(`, `Success!`, `successfully` |
| Loose numbers | amounts in tables without `tabular-nums` and right alignment |
| Stacked dialogs | every place that opens a dialog, and what may already be open there |
| Missing hover | clickable elements with no `:hover` rule inside `@media (hover: hover)` |
| Lost filters | filter state that never reaches `URLSearchParams`, `history.replaceState` or the router |
| Mixed units | `yd` and `yards`, `min` and `minutes`, `toLocaleDateString` options that differ |

## Report format

List findings most useful first, whether they are Found or Fixed. Then give these entries:

- **Found:** (a review-only run, or any finding you did not change) screen, what was wrong in a few words. For a finished screen, say whether the approved drawing has the same thing.
- **Fixed:** (a run that is allowed to change the screen) screen, what was wrong in a few words, what it is now. For a finished screen, say whether the approved drawing has the same thing.
- **Left alone:** what, and why (it is part of the chosen look, or it carries meaning).
- **Scale:** the spacing steps this screen uses, the type sizes, weights and line-heights, and the icon size and stroke. Record what is there. Do not invent a new scale or override the chosen look.
- **Not checked:** real devices, or widths and states you could not reach.
