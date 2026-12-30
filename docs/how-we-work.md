# How I work with Boatyard

The longer version of [Why I built it](../README.md#why-i-built-it).

## My story

I'm an engineer, and I'm reinventing the way I work with AI. I started out working on workspaces directly, and today I handle development through bots.

AI development can be really confusing and frustrating if it doesn't have a good structure. It can be really challenging even for engineers, and most people are still trying to figure out how they can work with it. An agent can write the code, but someone still has to decide what it works on, which model it uses, what it's allowed to do on its own and when the work is really done. When I worked on workspaces directly, that someone was me.

Handling development through bots changed my side of the work. I tell a bot what I want, it runs the workers, and it comes back when it needs a decision or has a result. The code is still written in workspaces, and I can open one whenever I want to look closer, but I follow the work through items.

Boatyard grew along with that change. It began as a read-only board that showed the items of a single bot. Then I added every other bot, the limits of each provider and the workers that were running, and after that came the parts that shape the work, such as a bot that designs other bots, house rules, a model picker and a ready-made team. That's why I think of it as much more than a board. It's a whole management system, a control center for building products in Orca.

## Why Orca

I use Orca because it gives me the possibility of using multiple agents and providers, and I want to manage them with minimal token usage on the cheaper subscription plans. Those plans come with limits, so it matters which model does which job, and that's what the model picker is for. Before a bot starts a worker, it runs the picker with the kind of work it has, which can be small, normal, complex, a hard decision or a review. Each kind has its own order of models, with the lighter ones first for small work, and you can change every order. The picker skips a provider that has reached its limit, unless it resets within 45 minutes, and if a weekly limit is being used faster than the week is passing, it tries the other providers first. The bots are also told never to use paid overage, and to start one worker by default and never more than three.

On the board, each provider has a meter that says whether your recent pace will run out before the reset. The usage figures come from Orca, and when there isn't a current one, the picker chooses on fit and says so.

## The structure I wanted

I built Boatyard with a focus on performance and shipping consistently, and most of that comes down to agreeing on a few things with the bots before they start. Every bot made with Boatyard is told to read the house rules. They ask it to check with me before it merges, deploys, sends anything outside, spends money or adds access, and to settle small things that are easy to undo without asking. They also say that coding work is only done once it's proven in the real app, with a note of what wasn't checked, and the board marks a finished item as No proof when no worker reported on it.

Work and decisions live on items, which are the main channel between the bots and me. What the bots learn about a project goes into shared notes that the other bots read too, so a bot's own memory only has to hold how it does its job. And because each bot has a role, such as Engineering Lead or Verifier, the same team can work across all my projects.

House rules are still instructions. Boatyard doesn't enforce them, so a bot can get one wrong.

## What I brought from pstack

I didn't write all of this from scratch. Some of the skills come from [pstack](https://github.com/posaune0423/pstack-orca) by Lauren Tan (poteto), packaged for Orca by Asuma Yamada. They hold ways to build and check code, such as fixing root causes and proving that something works. The idea for Shipwright, the bot that designs your other bots, comes from Lauren too.

I'm adding my own flavour on top. I cut them down to a few short ones. They follow the house rules, so where a skill used to let an agent merge, deploy or spend on its own, it now waits for your yes. New bots start with a small set of skills for their role, which you can change, and I added a skill of my own for keeping memory tidy.

## Where I want to take it

I want Boatyard to be a true control center for building products, and a system that is reliable and keeps improving and adapting to its owner. I'm still building towards that, but you can already see the beginning of it.

The [Janitor](janitor.md) is a bot that looks at how the others are doing, including slower replies, token use and the corrections you keep having to make. When you ask for its daily report, it posts a short message in its chat and keeps the full record on a closed item you can open. It can suggest up to three changes a day, which wait for you in Needs you, and it changes nothing without your yes. For now it measures tokens for Claude only, and nothing schedules the report yet. The other bots look after themselves a little too. They're told to tidy their memory and the project notes when those get long or a week has passed, keeping a copy of what they take out and asking before they change one of your decisions.

The adapting part is also in your hands. You can change the rules, the order of models, the skill sets and the team chart, and add rules of your own, and Boatyard saves only what you changed so that an update doesn't overwrite it.

All of this is my way of making building more accessible to anyone. Most people are still trying to figure out how they can work with AI, and I think a good structure makes that easier.

## What goes on an item

An item is Orca's record of one piece of work. It has a status, a description, what counts as done, links and a history, and I use items as the main channel between the bots and me. This is where each kind of information ends up:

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

You have one bot, and it designs the others when you ask. Before it offers you a new one, it checks whether a skill, an automation or a bot you already have is enough.

### Software factory

This is a team for writing code, where each bot has one role. I kept the starter set small, with five bots.

| Bot | What it does | What it leaves to others |
| --- | --- | --- |
| **Coordinator** | It is the bot you talk to. It sends each request to the right bot, says what each bot is doing and brings you their questions. | It never does the work. The rules, the team chart and the project notes are kept outside it, so you can replace it or have several. |
| **Engineering Lead** | Plans code work, runs the workers and brings the result back ready to review. | It sends finished work to be checked, and merges or deploys only with your yes. |
| **Verifier** | Tries finished work in the real app and saves the proof. | It changes no code. |
| **Security** | Checks risky changes for ways in and leaks. | It changes no code. |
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

### Marketing and growth

This is a second team, for launches, words and growth. Marketing Lead turns a goal into a plan and checks every claim, Writer writes the drafts and Growth picks what to try next. Coordinator and Janitor are the same bots as in Software factory. Nothing is published, sent or bought without your yes.

### Make it your own

You can edit the chart under **Bots**, then **Defaults**, and because the bots in the setup read it, a change reaches them too. Clearing the chart turns the setup off. If you need a role it doesn't have, ask Shipwright or start from a [template](guide.md#bots-shipwright-and-defaults).
