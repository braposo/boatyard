# Checking that a request was picked up

The house rules say what to do. These are the Orca commands for it, for a bot that sends another bot a request.

## Send it

```sh
orca orchestration send --to bot:<name> --type handoff --chat new --subject '<short subject>' --body '<the request>'
```

Keep the message id it prints. `Sent <id>` does not mean anyone has the request: a send to a closed chat prints it too.

The work has one item, on the bot doing it. Do not open one of your own for it: the wake below is what you keep. If you already have an item for this work alone, close it and say which bot carries it on.

## Set the wake

Right after, from the same chat. Take the time and its offset from `date`.

```sh
orca automations create --bot <you> --name 'Check <message id>' --once --by <now plus 5 minutes, as YYYY-MM-DDTHH:MM:SS±HH:MM> --prompt 'Check request <message id> "<subject>" to <name>, send 1 of 2, as ~/.orca/boatyard/live/handoffs.md says.'
```

If this fails, say that no check is set.

## When it wakes you

Look in this order.

1. **Running or done.** The bot replied that it is, or `orca bot item list --bot <name> --all` shows its item for this request as In progress, Waiting, Needs you or Done (`--json` shows the item's chat and workers). Planned is not started. Do nothing and say nothing.
2. If the wake's prompt says `asked` and there is still no work, tell the owner. Do not ask or send again.
3. Otherwise run `orca orchestration inbox --limit 100 --json` and find the row with your message id. Raise `--limit` if it is not there.
4. **Never picked up** (`"handled": false`). Send it again as above, to a new chat, and set the wake again with `send 2 of 2`. Do not tell the owner. If the second send fails, or it too was never picked up, tell the owner.
5. **Received, not started** (`"handled": true`). Ask that bot before anything else, in the chat that has the request: the row's `to`, without `orca_session_id:`.

```sh
orca orchestration send --to bot:<name> --chat <chat id> --type question --subject 'Have you started: <subject>?' --body 'I sent you this request (<message id>) and see no work on it. Have you started it? If not, start it now, or say why you cannot.'
```

Right after asking, set one more wake, with the same command and this prompt: `Check request <message id> "<subject>" to <name>, asked, as ~/.orca/boatyard/live/handoffs.md says.`
