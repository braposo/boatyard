# Boatyard

**The control center for building products in Orca.**

Boatyard is a management system for your Orca bots. In one place, you set up the team and its rules, follow the work, see which decisions wait for you and check the results. It's an open source plugin that runs on your computer. [Install it](#quick-start) in three steps.

<a href="https://orca.dev/plugins/braposo/boatyard"><img src="docs/images/install-button.png" width="240" alt="Install to Orca"></a>

The button opens Boatyard's page on orca.dev. To go straight to it in Orca, paste this link into your browser:

```
orca://plugins/braposo.boatyard?catalog=community
```

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/tour-phone-dark.gif">
  <source media="(max-width: 600px)" srcset="docs/images/tour-phone-light.gif">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/tour-dark.gif">
  <img src="docs/images/tour-light.gif" alt="Animated tour of Boatyard in five steps. Track work and decisions: usage meters and a board where an item moves to Needs you. Run your team: a card for each bot. Set the rules: the house rules, each with an Edit link. Choose the models: one for each type of work. Watch and stop workers: blocked, running and finished workers.">
</picture>

<sub>The screens on this page are the real Boatyard screens, cropped, with made-up data. The captions and the pointer are added.</sub>

## What you can do with it

- **[Set up your team](#which-team-should-i-start-with)** from a ready-made setup, or design a bot for any role you need.
- **[Set the rules and models](#how-do-i-set-the-rules-and-models)** by writing the house rules your bots read and choosing which models they try first.
- **[Track work and decisions](#what-needs-me)** for all your bots on one board, with an alert when something needs you.
- **[Watch and stop workers](#what-is-running-right-now)**, read their output or jump to their terminal.
- **[Watch your limits](#will-my-limits-last)** and see whether a provider will run out before it resets.
- **[Check the proof](#is-it-really-done)** by reading what each worker reported, and spot finished work that has no report.
- **[Improve over time](#how-does-it-get-better)** with suggestions based on how your bots are doing, which you approve or turn down.

## Why I built it

I'm an engineer, and Boatyard is part of how I'm reinventing the way I work with AI.

I started out working on workspaces directly. I use Orca because it gives me the possibility of using multiple agents and providers, and I want to manage them with minimal token usage on the cheaper subscription plans. But having all those agents available doesn't tell you how to work with them. AI development can be really confusing and frustrating if it doesn't have a good structure. It can be really challenging even for engineers, and most people are still trying to figure out how they can work with it.

So I moved from working on workspaces myself to handling development through bots. Now I tell a bot what I want, it runs the workers that write the code, and I follow the work and answer its questions through items, which are the main channel between the bots and me. Boatyard began as a simple board that showed the items of one bot, and it has grown into a whole management system where I set up the team, give it rules, choose the models, keep an eye on the limits and check what was done.

That's the structure Boatyard puts in place, with a focus on performance and shipping consistently. The house rules tell the bots to ask me before they merge, deploy or spend money, and to prove their code in the real app before they call it done. Before a bot starts a worker, the model picker looks at the kind of work and at what's left of my limits, so a small job can go to a lighter model. I've also brought in rules and skills from pstack by Lauren Tan (poteto), and I'm adding my own flavour to them.

Where I want to take this is a true control center for building products in Orca, one that is reliable and keeps improving and adapting to its owner. Parts of that already work. The [Janitor](docs/janitor.md) is a bot that reviews how the others are doing and suggests changes, and nothing changes until I say yes. You can also rewrite the rules and reshape the team until they fit the way you work. This is my way of making building more accessible to anyone, and I tell more of the story in [How I work with Boatyard](docs/how-we-work.md).

## Quick start

You need Orca 1.4.291 or newer.

1. Run this in a terminal:

   ```sh
   orca plugin install braposo/boatyard
   ```

   Nothing is installed yet. Orca lists the access Boatyard asks for and prints the same command with `--approve <fingerprint>` added. [Read what each permission is for](docs/privacy.md), then run that command.
2. Open **Boatyard** in Orca's right sidebar. Press **Full view** to see all four lanes side by side.
3. No bots yet? Press **Get Shipwright** on the board. Shipwright is a bot that designs your other bots. If you already have bots, you can set it up from the **Bots** tab.

## Which team should I start with?

The right team depends on what you want to do, so Shipwright offers two setups. You accept each bot on its own card, so nothing is created without your yes.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/setups-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/setups-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/setups-dark.png">
  <img src="docs/images/setups-light.png" alt="Two org charts. Just Shipwright: you ask Shipwright, which designs your own bots. Software factory: you talk to Coordinator, which passes requests to Engineering Lead. Below it are Verifier, in the starter set, and Bug Fixer and Gardener, to add when you need them. Janitor and Shipwright sit beside the team.">
</picture>

With **Just Shipwright**, you add one bot at a time, and Shipwright first checks whether a skill or a bot you already have is enough. **Software factory** is a whole team for writing code. You talk to Coordinator, Engineering Lead runs the work and Verifier checks it in the real app, while Janitor reports on how the bots are doing. You can add Bug Fixer and Gardener later.

You can change the chart to fit how you work. [How I work with Boatyard](docs/how-we-work.md) explains each role and follows a request from start to finish.

## Which bot should I add?

Start from a template such as Bug Fixer, Coordinator or Docs keeper, or write your own. Boatyard writes the request for you to paste into Shipwright's chat, and Orca creates the bot once you accept its card.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/templates-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/templates-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/templates-dark.png">
  <img src="docs/images/templates-light.png" alt="Bot templates, including Bug Fixer, Coordinator and Docs keeper. Each says what the bot does and has a Use in Create bot button.">
</picture>

## How do I set the rules and models?

You'll find both under **Bots**, then **Defaults**. The house rules are what your bots read before they start work, and you can edit any of them or add your own. They are instructions, so Boatyard can't force a bot to follow them, but they are where you say things like "ask me before you deploy".

For models, each type of work has its own order to try, and the model picker takes the first one that is installed and has room left. You can also choose which skills new bots start with, and turn skills on and off on each bot's own page without ever deleting them. Boatyard saves only what you change, so an update keeps your version.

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

## What needs me?

The **Board** shows every bot's open items in four lanes, from Planned to Needs you, with finished work listed below. Items that wait for your decision move to **Needs you**, and the count shows in Orca's status bar. Open one to read the question and its choices. **Open chat** takes you to the chat that asked, and you answer there.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/question-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/question-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/question-dark.png">
  <img src="docs/images/question-light.png" alt="The item Cache the ferry timetable. Its question asks how fresh timetables must be, with three choices. The choice 5 minutes is marked Recommended. An Open chat button is below.">
</picture>

## What is running right now?

**Workers** lists your running agents, with blocked and waiting ones first. You can read the last 20 lines of a terminal without leaving the page, or go straight to it. Stop and Close ask you to confirm.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/workers-phone-dark.gif">
  <source media="(max-width: 600px)" srcset="docs/images/workers-phone-light.gif">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/workers-dark.gif">
  <img src="docs/images/workers-light.gif" alt="Animation: a list of running workers. Pressing Output shows the last lines of one terminal. Pressing Stop asks for confirmation, and the worker is then stopped.">
</picture>

## Will my limits last?

Each provider has a meter for its session and its week. Boatyard compares your recent pace with the reset time and tells you if you will run out first.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/usage-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/usage-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/usage-dark.png">
  <img src="docs/images/usage-light.png" alt="Usage cards for Claude and Codex, showing how much of each session and week is left and when it resets. Codex has 19% of its week left and a warning that it runs out in 1 day 17 hours, before the reset.">
</picture>

## Is it really done?

An item's page keeps what each worker reported when it finished, with links to pull requests. Boatyard shows these reports and does not check them. A done item with no worker report is marked **No proof**.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/proof-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/proof-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/proof-dark.png">
  <img src="docs/images/proof-light.png" alt="The Proof section of an item, with two worker reports. One says webhook retries work in the running app. The other repeated the check and found no blockers.">
</picture>

## How does it get better?

The [Janitor](docs/janitor.md) is a bot that reviews how the others are doing. When you ask for its daily report, it posts a short message in its chat with the health of the system, the decisions waiting for you and a table of bots. The full record goes on a closed item that the message links to. It can also suggest up to three changes a day, which wait for you in Needs you, and it changes nothing without your yes. Your other bots have a part in this too, because the house rules tell them to keep their memory and the shared project notes tidy.

If you'd rather look for yourself, each bot's page shows how much it finished and how long its work waits, for you or for something else. Older finished work stays in the Archive, where you can filter it by bot or project.

## What it can touch

- Boatyard runs on your computer and makes no network requests of its own.
- It never types into a terminal, and it can't answer a question for you.
- It shows you any change to a bot, its skills or your defaults first, and saves it only when you press **Confirm**.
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

- Shipwright's idea and the `pstack` skills come from Lauren Tan, packaged for Orca by Asuma Yamada in [pstack-orca](https://github.com/posaune0423/pstack-orca) (MIT, pinned at `9ac4d83cc82c9ee13b793c83dbbd06aab3d52485`, v0.1.6). See [bundled/skills/_pstack/LICENSE](bundled/skills/_pstack/LICENSE) and [bundled/skills/_pstack/INSTALL.md](bundled/skills/_pstack/INSTALL.md) for the license notice and changes. `house-rules`, `model-picker`, and `sync-memory` are Boatyard's own skills.
- `bundled/skills/frontend-design` is Anthropic's `frontend-design` skill under the [Apache License 2.0](bundled/skills/frontend-design/LICENSE.txt), with a shortened description in its front matter and a change notice added.
