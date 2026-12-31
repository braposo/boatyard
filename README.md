# Boatyard

<img src="images/cover.png" alt="Boatyard, the control center for building products in Orca. Your bots, their work and the decisions that wait for you.">

Boatyard is a management system for your Orca bots. In one place, you set up the team and its rules, follow the work, see which decisions wait for you and check the results. It's an open source plugin that runs on your computer. [Install it](#quick-start) in three steps.

<a href="https://orca.dev/plugins/braposo/boatyard"><img src="docs/images/install-button.png" width="240" alt="Install to Orca"></a>

The button opens Boatyard's page on orca.dev. To go straight to it in Orca, paste this link into your browser:

```
orca://plugins/braposo.boatyard?catalog=community
```

<sub>The pictures use made-up data. They show Boatyard's screens, some cropped or framed with artwork. The Janitor's chat report and the status bar item are drawn to match what the code writes, because Orca draws those itself.</sub>

## Demo

See Boatyard's board, bot setup and decision workflow in a 1:31 walkthrough with captions.

https://github.com/user-attachments/assets/10054d33-1fd5-4f38-b6ee-2ac2afaef6d2

## What you can do with it

- **[See every bot's work on one board](#every-bots-work-on-one-board)**, with an alert when something needs you.
- **[Look back at what got done](#what-got-done)**, read what each worker reported, and spot finished work that has no report.
- **[Make the decisions](#what-needs-me)** your bots are waiting on, with their choices in front of you.
- **[Set up your team](#who-is-on-the-team)** from a ready-made setup, or design a bot for any role you need, then write the rules it reads and choose its models.
- **[See what is running](#what-is-running-right-now)**: open a chat, stop a worker, read its output or jump to its terminal.
- **[Watch your limits](#will-my-limits-last)** and see whether a provider will run out before it resets.
- **[Improve over time](#how-does-it-get-better)** with suggestions based on how your bots are doing, which you approve or turn down.

## Why I built it

I'm an engineer, and Boatyard is part of how I'm reinventing the way I work with AI.

I started out working on workspaces directly. I use Orca because it gives me the possibility of using multiple agents and providers, and I want to manage them with minimal token usage on the cheaper subscription plans. But having all those agents available doesn't tell you how to work with them. AI development can be really confusing and frustrating if it doesn't have a good structure. It can be really challenging even for engineers, and most people are still trying to figure out how they can work with it.

So I moved from working on workspaces myself to handling development through bots. Now I tell a bot what I want, it runs the workers that write the code, and I follow the work and answer its questions through items, which are the main channel between the bots and me. Boatyard began as a simple board that showed the items of one bot, and it has grown into a whole management system where I set up the team, give it rules, choose the models, keep an eye on the limits and check what was done.

That's the structure Boatyard puts in place, with a focus on performance and shipping consistently. The house rules tell the bots to ask me before they merge, deploy or spend money, and to prove their code in the real app before they call it done. Before a bot starts a worker, the model picker looks at the kind of work and at what's left of my limits, so a small job can go to a lighter model. I've also brought in rules and skills from pstack by Lauren Tan (poteto), and I'm adding my own flavour to them.

Where I want to take this is a true control center for building products in Orca, one that is reliable and keeps improving and adapting to its owner. Parts of that already work. The [Janitor](docs/janitor.md) is a bot that reviews how the others are doing and suggests changes, and nothing changes until I say yes. You can also rewrite the rules and reshape the team until they fit the way you work. This is my way of making building more accessible to anyone, and I tell more of the story in [How I work with Boatyard](docs/how-we-work.md).

## Quick start

You need Orca 1.4.291 or newer, and an agent signed in to Orca, such as Claude Code or Codex. Without a sign-in Orca can make a bot, but the bot cannot finish setting up or answer.

1. Run this in a terminal:

   ```sh
   orca plugin install braposo/boatyard
   ```

   Nothing is installed yet. Orca lists the access Boatyard asks for and prints the same command with `--approve <fingerprint>` added. [Read what each permission is for](docs/privacy.md), then run that command.
2. Open **Boatyard** in Orca's right sidebar. Press **Full view** to see all four lanes side by side. The first time, this also adds **Boatyard** under Projects in Orca's left sidebar, a folder that holds the one file the wide view opens. The sailboat in the status bar opens the sidebar too, but not while a full page such as Orca's **Plugins** or **Settings** is showing: leave that page first, or press **Open panel** on Boatyard's plugin page.
3. No bots yet? Press **Get Shipwright** on the board and follow the steps there: copy its text, press **New bot** in Orca's left sidebar, name the bot Shipwright and paste the text as your message to it. Shipwright is a bot that designs your other bots. If you already have bots, you can set it up from the **Bots** tab.

## Every bot's work on one board

<img src="images/board.png" alt="The Boatyard board: a filter for bots and the lanes Planned, In progress, Waiting and Needs you. Each card with a worker shows its AI provider. The status bar item shows a sailboat and the number 3.">

The **Board** shows open items in four lanes, from Planned to Needs you, with finished work listed below. Private bots and paused bots stay off the board, the Done list and the Archive, and an item that needs you still shows. They stay on the Bots tab. Each card names the AI provider its workers or chat use. You can filter the board by bot or project. Start an item's title with `[Project]` and the card shows the project beside the bot. The house rules ask bots to title new items that way.

## What got done?

<img src="images/done.png" alt="The Done list, newest first and grouped by day. Each row has the item, its bot and project, the time and its number. Two rows are marked No proof and one Cancelled.">

**Done**, under the lanes, lists what was finished or cancelled in the last 24 hours, and the **Archive** keeps older work. An item's page keeps what each worker reported when it finished, in a **Proof** panel you open, with links to pull requests. Boatyard shows these reports and does not check them. A done item with no worker report is marked **No proof**.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/proof-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/proof-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/proof-dark.png">
  <img src="docs/images/proof-light.png" alt="The Proof panel of an item, opened, with two worker reports. One says webhook retries work in the running app. The other repeated the check and found no blockers.">
</picture>

## What needs me?

<img src="images/item.png" alt="The item Cache the ferry timetable. Its question asks how fresh timetables must be, with three choices. The choice 5 minutes is marked Recommended. An Open chat button is below.">

Items that wait for your decision move to **Needs you**, and Orca's status bar shows how many there are beside a small sailboat. Open one to read the question and its choices. **Open chat** takes you to the chat that asked, and you answer there.

## How bots and you stay in step

Bots track their work as **items**, and I use items as the main channel between the bots and me. An item says where a piece of work stands, and your other bots can read it too.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/items-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/items-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/items-dark.png">
  <img src="docs/images/items-light.png" alt="Diagram. An item called Cache the ferry timetable holds a status, links, results and a question. One bot puts progress and results on it. The question goes to you, and your answer goes back to the bot through the item. Another bot reads the item to follow along. Handoffs and questions between the two bots are direct messages and are not on the item.">
</picture>

The item holds the status, the links to workers and pull requests, the results, and any decision that waits for you. Not everything goes there. Bots hand work to each other and ask each other questions by direct message, and the conversation about the work stays in the bot's chat.

The bots, the items and the messages all come from Orca. Boatyard adds the board across all your bots, the alerts, and the house rules that tell bots what to put on an item.

## Who is on the team?

<img src="images/bots.png" alt="The Bots tab, Overview: a card for each bot with its open items counted by Needs you, In progress, Waiting, Planned and Done, and an Open chat button.">

**Bots**, then **Overview**, shows what each bot has on. Click a bot's name to see its work and stats.

### Which team should I start with?

The right team depends on what you want to do, so Shipwright offers two setups. You accept each bot on its own card, so nothing is created without your yes.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/setups-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/setups-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/setups-dark.png">
  <img src="docs/images/setups-light.png" alt="Two org charts. Just Shipwright: you ask Shipwright, which designs your own bots. Software factory: you talk to Coordinator, which passes requests to Engineering Lead. Below it are Verifier, in the starter set, and Bug Fixer and Gardener, to add when you need them. Janitor and Shipwright sit beside the team.">
</picture>

With **Just Shipwright**, you add one bot at a time, and Shipwright first checks whether a skill or a bot you already have is enough. **Software factory** is a whole team for writing code. You talk to Coordinator, Engineering Lead runs the work, Verifier checks it in the real app and Security checks risky changes, while Janitor reports on how the bots are doing. You can add Bug Fixer and Gardener later. **Marketing and growth** is a second team for launches, words and growth: Marketing Lead, Writer and Growth, sharing your Coordinator and Janitor.

You can change the chart to fit how you work. [How I work with Boatyard](docs/how-we-work.md) explains each role and follows a request from start to finish.

### Which bot should I add?

Start from a template such as Bug Fixer, Coordinator or Docs keeper, or write your own. Boatyard writes the request for you to paste into Shipwright's chat, and Orca creates the bot once you accept its card.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/templates-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/templates-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/templates-dark.png">
  <img src="docs/images/templates-light.png" alt="Bot templates, including Bug Fixer, Coordinator and Docs keeper. Each says what the bot does and has a Use in Create bot button.">
</picture>

### How do I set the rules and models?

You'll find both under **Bots**, then **Defaults**. The house rules are what your bots read before they start work, and you can edit any of them or add your own. They are instructions, so Boatyard can't force a bot to follow them, but they are where you say things like "ask me before you deploy".

For models, each type of work has its own order to try, and the model picker takes the first one that is installed and has room left. A provider with 80% or more of its week used is left out until you allow it. Audio, video and PDF files are the exception: a house rule sends them to an Antigravity Neon worker, and if Neon can't be used, PDFs go to the normal choice while audio and video wait. You can also choose which skills new bots start with, and turn skills on and off on each bot's own page without ever deleting them. Boatyard saves only what you change, so an update keeps your version.

## What is running right now?

**Status** shows every chat and worker running now, grouped by bot, project or AI provider. One that waits for you, or has had no activity for 15 minutes, is marked in amber. Close a group's idle chats with **Close all**, open a chat, or stop a worker, read the last 20 lines of its terminal or go to it. Finished workers are at the bottom. Stop and Close ask you to confirm. Private and paused bots stay off this page.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/status-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/status-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/status-dark.png">
  <img src="docs/images/status-light.png" alt="The Status page: running chats and workers grouped by bot, with a Close all button on a bot's idle chats.">
</picture>

## Will my limits last?

Each provider has a card on the **Usage** tab showing how much of its session and week is used and how long until each resets. Boatyard compares your recent pace with the reset time and warns you if you will run out first. Under that, each card shows how full the limits were over the last 24 hours and 14 days.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/usage-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/usage-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/usage-dark.png">
  <img src="docs/images/usage-light.png" alt="Usage cards for Claude and Codex, showing how much of each session and week is used, when it resets, and its last 24 hours and 14 days. Codex has used 81% of its week, with a warning that it runs out in 1 day 17 hours, before the reset.">
</picture>

## How does it get better?

<img src="images/janitor.png" alt="The Janitor's short daily report in its chat: the system is mostly healthy, one decision needs you, and a table of bots with what each finished, what waits on you and its tokens.">

The [Janitor](docs/janitor.md) is a bot that reviews how the others are doing. When you ask for its daily report, it posts a short message in its chat with the health of the system, the decisions waiting for you and a table of bots. The full record goes on a closed item that the message links to. It can also suggest up to three changes a day, which wait for you in Needs you, and it changes nothing without your yes. With **Item check** on, which is off until you turn it on, its daily run also asks bots to close or update their own out-of-date items. It can also list leftovers, such as merged branches and finished terminals, on a cleanup card, and removes only what you approve there. A workspace with uncommitted changes is copied and checked before that folder is removed. Your other bots have a part in this too, because the house rules tell them to keep their memory and the shared project notes tidy.

If you'd rather look for yourself, each bot's page shows how much it finished and how long its work waits, for you or for something else. The bot and project filters work in the Archive too.

## What it can touch

- Boatyard runs on your computer and makes no network requests of its own.
- It never types into a terminal, and it can't answer a question for you. It sends a message to a chat only when you choose **Move** for it and press **Confirm**.
- It shows you any change to a bot, its skills or your defaults first, and saves it only when you press **Confirm**. The one exception is **Switch model by usage**, which you turn on per bot: Boatyard then changes that bot's model, and sometimes its provider, by itself and shows why, and moves its work when it stops at a usage limit. **Chat names**, under **Defaults**, is off until you turn it on: Boatyard then takes the asking bot's name off the front of new chat names by itself.
- When it starts, it writes its house rules, bundled skills and helper scripts to `~/.orca/boatyard/live/` for your bots to read.
- After an update, it runs your `Boatyard update check` automation, only if you have made one and it is on. [How that works](docs/privacy.md#the-update-check).
- It runs as a trusted worker, outside Orca's panel sandbox, because it needs the `orca` command. [Permissions and privacy](docs/privacy.md) lists each permission and every file it reads or writes.

Parts of Boatyard, such as the model picker, have been tested only on Windows so far.

## More

- [How I work with Boatyard](docs/how-we-work.md), with my story, the setups and what goes on an item
- [Guide](docs/guide.md) to every screen, and the checks to run before you change the code
- [Janitor](docs/janitor.md) and its report and cleanup scripts
- [Permissions and privacy](docs/privacy.md)
- [Changelog](CHANGELOG.md)

## Credits and license

MIT License, see [LICENSE](LICENSE).

- Shipwright's idea and the `pstack` skills come from Lauren Tan, packaged for Orca by Asuma Yamada in [pstack-orca](https://github.com/posaune0423/pstack-orca) (MIT, pinned at `9ac4d83cc82c9ee13b793c83dbbd06aab3d52485`, v0.1.6). `poteto-mode`, `blast-radius`, `unslop`, `create-verification-skill` and `maintain-verification-skill` come from it, shortened and changed by Boatyard, and each keeps the [license notice](bundled/skills/poteto-mode/LICENSE.txt) in its folder. `sync-memory` is Boatyard's own skill.
- `bundled/skills/grill-me` is adapted from Matt Pocock's `grilling` skill in [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, from `688f28b`), changed to ask one question per turn, with its [license notice](bundled/skills/grill-me/LICENSE.txt). `deep-research` and `last30days` are Boatyard's own skills. `last30days` can use Matt Van Horn's [last30days-skill](https://github.com/mvanhorn/last30days-skill) if you installed it, and includes none of its code.
- `bundled/skills/diagnosing-bugs` and `writing-for-agents` are also adapted from [mattpocock/skills](https://github.com/mattpocock/skills) (MIT, from `688f28b`), changed to work on Claude, Codex and Antigravity, each with its license notice.
- `board/fonts` holds Geist and Geist Mono under the [SIL Open Font License](board/fonts/OFL.txt).
- `bundled/skills/frontend-design` is Anthropic's `frontend-design` skill under the [Apache License 2.0](bundled/skills/frontend-design/LICENSE.txt), with a shortened description in its front matter and a change notice added.
