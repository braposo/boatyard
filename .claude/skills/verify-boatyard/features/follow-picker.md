# Switch model by usage

One switch per bot that lets Boatyard change the bot's default model by itself.

## Sub-features

- `turn on`, `change type`, `recent changes`, `turn off` (keep, or put back the earlier agent), `turn off for every bot`, stopped after an outside change.

## How to get to it (user POV)

Bots tab, a bot's name, Setup.

## Driving it with panel.py and plugin shot

- Read check: `orca plugin dev request local.boatyard bot.follow --data '{"bot":"<throwaway>"}' --json`. A private bot answers only `offered: false`.
- Panel check: open a bot's Setup tab and shot it. Every bot is off until the owner turns it on.
- Write check: ask the owner first, and use a throwaway bot only. Turn on, read the confirm box, Confirm. Compare `orca bot list --json`, `~/.orca/boatyard/follow.json` and the page's reason. Then start a chat by handoff, by hand and by automation and check each chat's model in Orca. Leave one older work chat and one hand-picked chat open: both move when only the model changes, neither when the provider changes. Turn off and check no later change.
- Changes anything: yes, after Confirm, and again later by itself.

## Gotchas

- Boatyard cannot make a provider run low, so a second change may not happen during a check. `board/follow.test.ts` covers the rules.
- It looks at most every half hour, and only when Orca sends an event.
