# Boatyard

**The control center for building products in Orca.**

Boatyard is a management system for your Orca bots. In one place, you set up the team and its rules, follow the work, see which decisions wait for you and check the results. It's an open source plugin that runs on your computer. [Install it](#quick-start) in three steps.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/tour-phone-dark.gif">
  <source media="(max-width: 600px)" srcset="docs/images/tour-phone-light.gif">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/tour-dark.gif">
  <img src="docs/images/tour-light.gif" alt="Animated tour of Boatyard in five steps. Track work and decisions: usage meters and a board where an item moves to Needs you. Run your team: a card for each bot. Set the rules: the house rules, each with an Edit link. Choose the models: one for each type of work. Watch and stop workers: blocked, running and finished workers.">
</picture>

<sub>The screens on this page are the real Boatyard screens, cropped, with made-up data. The captions and the pointer are added.</sub>

## What you can do with it

- **[Set up your team](#which-team-should-i-start-with).** Start with a ready-made team, or design a bot for any role.
- **[Set the rules and models](#how-do-i-set-the-rules-and-models).** Write the house rules your bots read, and choose which models they try first.
- **[Track work and decisions](#what-needs-me).** See the work of all your bots on one board, and get an alert when something needs you.
- **[Watch and stop workers](#what-is-running-right-now).** Read a worker's output, go to its terminal or stop it.
- **[Watch your limits](#will-my-limits-last).** See if a provider will run out before it resets.
- **[Check the proof](#is-it-really-done).** Read what each worker reported, and see which finished work has no report.
- **[Improve over time](#how-does-it-get-better).** Get suggestions based on how your bots are doing, and approve the ones you want.

## Why I built it

I'm an engineer, and I'm reinventing the way I work with AI. I used to work on workspaces directly. Now I handle development through bots.

Boatyard is much more than a board that shows what each bot is doing. It's a whole management system, a control center for building products in Orca.

I use Orca because it lets me use multiple agents and providers. I want to manage them with minimal token usage, on cheaper subscription plans. So before a bot starts a worker, Boatyard's model picker looks at the type of work and at what is left of your limits.

AI development can be really confusing and frustrating if it doesn't have a good structure. Even for engineers it can be really challenging, and most people are still trying to figure out how to work with it.

Boatyard puts that structure in place, with a focus on performance and shipping consistently:

- **House rules** tell your bots to ask you before they merge, deploy or spend money.
- **Proof** comes before done. The rules ask for code to be proven in the real app, and the board marks finished items that have no worker report.
- **Shared notes** keep what bots learn about a project where your other bots can read it.

Many of the skills come from pstack by Lauren Tan (poteto), and I'm adding my own flavour. I want a system that is reliable, keeps improving and adapts to its owner. Today the [Janitor](docs/janitor.md) suggests changes and waits for your yes, bots tidy their own memory, and you can change the rules to fit you.

This is my way of making building more accessible to anyone. [Read the longer version](docs/how-we-work.md).

## Quick start

You need Orca 1.4.291 or newer.

1. Run this in a terminal:

   ```sh
   orca plugin install braposo/boatyard
   ```

   Nothing is installed yet. Orca lists the access Boatyard asks for and prints the same command with `--approve <fingerprint>` added. [Read what each permission is for](docs/privacy.md), then run that command.
2. Open **Boatyard** in Orca's right sidebar. Press **Full view** to see all five lanes side by side.
3. No bots yet? Press **Get Shipwright** on the board. Shipwright is a bot that designs your other bots. If you already have bots, you can set it up from the **Bots** tab.

## Which team should I start with?

The right team depends on what you want to do, so Shipwright offers two setups. You accept each bot on its own card, so nothing is created without your yes.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/setups-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/setups-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/setups-dark.png">
  <img src="docs/images/setups-light.png" alt="Two org charts. Just Shipwright: you ask Shipwright, which designs your own bots. Software factory: you talk to Coordinator, which passes requests to Engineering Lead. Below it are Verifier, in the starter set, and Bug Fixer and Gardener, to add when you need them. Janitor and Shipwright sit beside the team.">
</picture>

- **Just Shipwright.** You add one bot at a time. Shipwright first checks whether a skill or a bot you already have is enough.
- **Software factory.** A team for writing code. You talk to Coordinator, Engineering Lead runs the work, and Verifier checks it in the real app. It starts with four bots, and you can add two more later.

You can change the chart to fit how you work. [How I work with Boatyard](docs/how-we-work.md) explains each role and follows a request from start to finish.

## Which bot should I add?

Start from a template such as Bug Fixer, Coordinator or Docs keeper, or write your own. Boatyard writes the request and you paste it into Shipwright's chat. Orca creates the bot only after you accept its card.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/templates-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/templates-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/templates-dark.png">
  <img src="docs/images/templates-light.png" alt="Bot templates, including Bug Fixer, Coordinator and Docs keeper. Each says what the bot does and has a Use in Create bot button.">
</picture>

## How do I set the rules and models?

Under **Bots**, then **Defaults**, you can edit:

- **House rules.** Your bots read them before they start work, for example to ask you before they merge or deploy. They are instructions, so Boatyard cannot force a bot to follow them.
- **Your own rules.** Add rules of your own. They stay on your computer.
- **Models.** Each type of work has an order of models to try. The model picker takes the first one that is installed and has room left.
- **Skills.** Choose the skills new bots start with. On a bot's own page you can turn its skills on and off. Turning one off never deletes it.

Boatyard saves only what you change, so an update keeps your version.

## How bots and you stay in step

Bots track their work as **items**, and I use items as the main channel between bots and me. An item says where the work stands, and your other bots can read it.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/items-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/items-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/items-dark.png">
  <img src="docs/images/items-light.png" alt="Diagram. An item called Cache the ferry timetable holds a status, links, results and a question. One bot puts progress and results on it. The question goes to you, and your answer goes back to the bot through the item. Another bot reads the item to follow along. Handoffs and questions between the two bots are direct messages and are not on the item.">
</picture>

- **On the item.** Status, links to workers and pull requests, results, and any decision that waits for you.
- **Not on the item.** Bots hand work to each other and ask each other questions by direct message. The conversation about the work stays in the bot's chat.

Orca provides the bots, the items and the messages. Boatyard adds the board across all your bots, the alerts, and the house rules that tell bots what to put on an item.

## What needs me?

The **Board** shows every bot's items in five lanes, from Planned to Done. Items that wait for your decision move to **Needs you**, and the count shows in Orca's status bar. Open one to read the question and its choices. **Open chat** takes you to the chat that asked, and you answer there.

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
  <img src="docs/images/usage-light.png" alt="Usage for Claude and Codex. The Codex weekly meter is at 81% and the text says it runs out on Sunday, before it resets on Monday.">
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

- **The [Janitor](docs/janitor.md)** is a bot that reviews how the others are doing. When you ask for its report, it can suggest up to three changes a day. It changes nothing without your yes.
- **Memory sync.** The house rules tell bots to tidy their memory and the shared project notes.
- **Bot stats.** Each bot's page shows how much it finished and how long its work waits, for you or for something else.
- **Archive.** Older finished work stays there to look up, and you can filter it by bot or project.

## What it can touch

- Boatyard runs on your computer and makes no network requests of its own.
- It never types into a terminal, and it cannot answer a question for you.
- It shows you any change to a bot, its skills or your defaults first, and saves it only when you press **Confirm**.
- When it starts, it writes its house rules, bundled skills and helper scripts to `~/.orca/boatyard/live/` for your bots to read.
- It runs as a trusted worker, outside Orca's panel sandbox, because it needs the `orca` command. [Permissions and privacy](docs/privacy.md) lists each permission and every file it reads or writes.

Parts of Boatyard, such as the model picker, have been tested only on Windows so far.

## More

- [How I work with Boatyard](docs/how-we-work.md), with my story, the setups and what goes on an item
- [Guide](docs/guide.md) to every screen, upgrading from `watchbuoy`, and the checks to run before you change the code
- [Janitor](docs/janitor.md) and its report and cleanup scripts
- [Permissions and privacy](docs/privacy.md)
- [Changelog](CHANGELOG.md)

## Credits and license

MIT License, see [LICENSE](LICENSE).

- Shipwright's idea and the `pstack` skills come from Lauren Tan, packaged for Orca by Asuma Yamada in [pstack-orca](https://github.com/posaune0423/pstack-orca) (MIT, pinned at `9ac4d83cc82c9ee13b793c83dbbd06aab3d52485`, v0.1.6). See [bundled/skills/_pstack/LICENSE](bundled/skills/_pstack/LICENSE) and [bundled/skills/_pstack/INSTALL.md](bundled/skills/_pstack/INSTALL.md) for the license notice and changes. `house-rules`, `model-picker`, and `sync-memory` are Boatyard's own skills.
- `bundled/skills/frontend-design` is Anthropic's `frontend-design` skill under the [Apache License 2.0](bundled/skills/frontend-design/LICENSE.txt), with a shortened description in its front matter and a change notice added.
