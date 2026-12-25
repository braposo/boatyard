# How I work with Boatyard

The longer version of [Why I built it](../README.md#why-i-built-it).

## My story

I'm an engineer, and I'm reinventing the way I work with AI.

I used to work on workspaces directly. Now I handle development through bots. I tell a bot what I want, it runs the workers, and it comes back when it needs a decision or has a result. The code is still written in workspaces, and I can open one from the board at any time.

AI development can be really confusing and frustrating if it doesn't have a good structure. Even for engineers it can be really challenging, and most people are still trying to figure out how to work with it. Boatyard puts that structure in place. It's much more than a board that shows what each bot is doing. It's a whole management system, a control center for building products in Orca. This is my way of making building more accessible to anyone.

## Why Orca

I use Orca because it lets me use multiple agents and providers. I want to manage them with minimal token usage, on cheaper subscription plans.

Boatyard has a few parts for that:

- **A model picker.** Before a bot starts a worker, it runs the picker with the type of work: small, normal, complex, a hard decision or a review. Each type has its own order of models. For small work, the lighter models come first. You can change every order.
- **Limits.** The picker skips a provider that is at its limit, unless the limit resets within 45 minutes. If you are using a weekly limit faster than the week is passing, it tries the other providers first. It tells bots never to use paid overage.
- **Pacing on the board.** Each provider has a meter, and Boatyard says if your recent pace will run out before the reset.
- **Fewer workers.** The house rules say one worker by default and three at most.

Usage figures come from Orca. When there is no current figure, the picker chooses on fit and says so.

## The structure

The focus is on performance and shipping consistently. These are the parts:

- **House rules.** Every bot made with Boatyard is told to read them. Bots ask before they merge, deploy, send anything outside, spend money or add access. They settle small things that are easy to undo without asking.
- **Proof.** The rules say coding work is done only once it is proven in the real app, with a note of what was not checked. On the board, a done item with no worker report is marked No proof.
- **Items.** Work and decisions are tracked in one place. [What goes on an item](#what-goes-on-an-item) has the details.
- **Shared notes.** What bots learn about a project goes in notes that your other bots read too. A bot's own memory holds only how it does its job.
- **Roles.** A bot has a role, such as Engineering Lead or Verifier, and works across projects.

House rules are instructions. Boatyard does not enforce them, so a bot can still get one wrong.

## What I brought from pstack

Many of the skills in Boatyard come from [pstack](https://github.com/posaune0423/pstack-orca) by Lauren Tan (poteto), packaged for Orca by Asuma Yamada. They hold working principles, such as "prove it works" and "fix root causes", and ways to plan, build and review code. The idea for Shipwright comes from Lauren too.

I'm adding my own flavour on top:

- The skills use Boatyard's model picker instead of fixed models.
- They follow the house rules. Where a skill let an agent merge, deploy or spend on its own, it now waits for your yes.
- New bots get a small set of skills for their role, and you can change the sets.
- I added skills for the house rules, the model picker and keeping memory tidy.

The full list of changes is in [INSTALL.md](../bundled/skills/_pstack/INSTALL.md).

## A system that keeps improving

I want a system that is reliable, keeps improving and adapts to its owner. That is the goal, and I'm still building it. This is what works towards it today:

- **The Janitor** reports on how your bots are doing, including slower replies, token use and corrections you keep having to make. It suggests up to three changes a day and changes nothing without your yes. It measures tokens for Claude only. You ask it for the report, because nothing schedules it yet. [More about the Janitor](janitor.md)
- **Memory sync.** The rules tell a bot to tidy its memory and the project notes when they get long, or after 7 days. It keeps a copy of what it takes out, and asks before it changes one of your decisions.
- **Reflect.** When you ask, a bot looks back at a chat, proposes changes to its own skills and waits for your yes.
- **Your own defaults.** You can change the rules, model order, skill sets and team chart, and add rules of your own. Boatyard saves only what you changed, so an update doesn't overwrite it.

## What goes on an item

An item is Orca's record of one piece of work. It has a status, a description, what counts as done, links and a history. I use items as the main channel between bots and me.

| What | Where it goes |
| --- | --- |
| Where the work stands | The item's status and comments. When a bot sends a status update to another bot on the same computer, Orca records it on an item and does not interrupt that bot. |
| A decision for you | The item, as a question with choices. It moves to Needs you. Your answer goes back to the bot and the item returns to In progress. |
| Workers, pull requests, files | Linked to the item. |
| What a worker says it finished | On the item's page in Boatyard, under Proof. |
| Handing work to another bot, or asking it something | A direct message between the bots. Boatyard does not show these. |
| The conversation about the work | The bot's chat. |
| Facts and decisions that last | The project's shared notes, in `~/.orca/boatyard/projects/`. |
| Code | Git. |

## What is Orca and what is Boatyard

| Orca provides | Boatyard adds |
| --- | --- |
| Bots, their chats and their items | One board with the items of all your bots, plus filters and an archive |
| Questions on items, and where you answer them | A Needs you count in the status bar and a desktop alert |
| Messages between bots | House rules that say what belongs on an item |
| Workers, terminals and workspaces | One list of what is running, and a No proof mark on finished items with no worker report |
| Usage figures for each provider | Pacing on the board, and a model picker that reads the limits |
| The card you accept to create a bot | Shipwright, role templates, setups and skill packs |

## The setups

The right team depends on what you want to do, so Shipwright comes first and offers these in its first reply. Each bot gets its own card for you to accept.

### Just Shipwright

You have one bot, and it designs the others when you ask. Before it offers a bot, it checks whether a skill, an automation or a bot you already have is enough.

### Software factory

A team for writing code, with one role per bot. I kept the starter set small, with four bots.

| Bot | What it does | What it leaves to others |
| --- | --- | --- |
| **Coordinator** | It is the bot you talk to. It sends each request to the right bot, says what each bot is doing and brings you their questions. | It never does the work. The rules, the team chart and the project notes are kept outside it, so you can replace it or have several. |
| **Engineering Lead** | Plans code work, runs the workers and brings the result back ready to review. | It sends finished work to be checked, and merges or deploys only with your yes. |
| **Verifier** | Tries finished work in the real app and saves the proof. | It changes no code. |
| **Janitor** | Reports on how the bots are doing and suggests changes. | It sits beside the team and changes nothing without your yes. |

You can add two more at any time:

| Bot | What it does |
| --- | --- |
| **Bug Fixer** | Takes one bug, reproduces it, fixes the cause and proves the fix. |
| **Gardener** | Does small upkeep, such as stale docs, dead code and failing checks. It starts only when you ask. |

While a role has no bot, Engineering Lead covers it with a worker.

### How a request moves

1. You ask Coordinator. If the request is large, it first tells you what it understood and waits for your yes.
2. Coordinator passes it on in your words. Code goes to Engineering Lead. Bugs go to Bug Fixer if you have one.
3. Engineering Lead runs the workers. If it needs a decision, the question goes on an item in Needs you.
4. Verifier checks the finished work in the real app and reports back to Engineering Lead.
5. Coordinator tells you the result. Merging waits for your yes.

### Make it your own

You can edit the chart under **Bots**, then **Defaults**. The bots in the setup read it, so a change reaches them too. To turn the setup off, clear the chart. For a role it doesn't have, ask Shipwright or start from a [template](guide.md#bots-shipwright-and-defaults).
