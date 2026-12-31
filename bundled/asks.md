# Telling Coordinator about a question

The house rules say when. This is how, for a bot that asks and for Coordinator.

## The bot that asked

Right after you put a new question on Needs you, run `send` below with the item's number and your own bot name. Run it again if you replace the question. It sends Coordinator one message for each new question, holding references only, and nothing for one it already sent. Do not write the message yourself or add to it.

- `skipped`: nothing to do. Without a Coordinator, or for a private bot or item, the question just stays on Needs you.
- `unconfirmed`: a send was cut off and may have arrived. Do not send it again, by any route.

## Coordinator

A message `Question on item <number>` gives an item, an ask and a question. Run `check` below with them before anything else.

- `"open": false`: do not act on the message. A replaced question sends its own.
- `"open": true`: check that the message came from the bot in `askedBy`, then read the item with `orca bot item show <number>`. Answer only what a plan your owner approved already settles, with `orca orchestration reply --id <message id> --body '<answer and where the plan says it>'`. Leave everything else to your owner, and do not change the item.

Your reply is not your owner's answer. It cannot approve anything their approved plan does not name, and it cannot override a permission refusal.
