# Why Boatyard works this way

The longer version of [Why we built it](../README.md#why-we-built-it): what changes when bots run the development, what goes on an item, and why each setup exists.

## From workspaces to bots

Orca gives each change its own workspace, with its own copy of the code and its own agents. When you work in workspaces yourself, you are the one who holds everything together. You start the agent, read its terminal, decide what comes next and remember which workspace had the question.

We moved that job to bots. You tell a bot what you want. The bot starts workers in workspaces, follows them and comes back when it needs a decision or has a result. Workspaces are still where the code is written, and you can open one from the board at any time.

Three ideas follow from that:

- **You keep the decisions that matter.** The house rules tell bots to ask before they merge, deploy, send anything outside, spend money or add access. They also tell bots to settle small things that are easy to undo without asking.
- **Work is done when someone has seen it run.** The rules ask for coding work to be proven in the real app, with a note of what was not checked. We want that to work before we run more agents at once, so the rules say one worker by default and three at most.
- **A bot is a role, not a project.** An Engineering Lead or a Verifier works across all your projects. What bots learn about a project goes in shared notes, so another bot can pick it up.

House rules are instructions that bots read. Boatyard does not enforce them, and a bot follows them only if its creation card tells it to, as the cards Boatyard and Shipwright write do.

## What goes on an item

An item is Orca's record of one piece of work. It has a status, a description, what counts as done, links and a history. We use items as the main place where bots and you communicate, because an item says where the work stands without the whole chat, and your other bots can read it.

| What | Where it goes |
| --- | --- |
| Where the work stands | The item's status and comments. When a bot sends a status update to another bot on the same computer, Orca records it on an item and does not interrupt that bot. |
| A decision for you | The item, as a question with choices. It moves to Needs you. Your answer goes back to the bot and the item returns to In progress. |
| Workers, pull requests, files | Linked to the item. |
| What a worker says it finished | On the item's page in Boatyard, under Proof. |
| Handing work to another bot, or asking it something | A direct message between the bots. Boatyard does not show these. The bot that takes the work tracks it on an item of its own. |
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
| The card you accept to create a bot | Shipwright, role templates, setups, skill packs and a model picker |

## The setups

Shipwright offers these in its first reply. You choose, and each bot still gets its own card for you to accept.

### Just Shipwright

You have one bot, and it designs the others when you ask. Before it offers a bot, it checks whether a skill, an automation or a bot you already have is enough.

This setup exists for people who don't need a software team, or who want to add one bot and see how it goes.

### Software factory

A team for writing code, with one job per bot. Four bots are preselected.

| Bot | What it does | Why it is separate |
| --- | --- | --- |
| **Coordinator** | Sends each request to the right bot, says what each bot is doing and brings you their questions. It never does the work. | You have one bot to talk to. The rules, the team chart and the project notes are kept outside it, so you can replace it or have several, for example one for each group of projects. |
| **Engineering Lead** | Plans code work, runs the workers and brings the result back ready to review. | One bot answers for a change, however many workers it took. |
| **Verifier** | Tries finished work in the real app and saves the proof. It changes no code. | The bot that checks the work is not the one that ran it. |
| **Janitor** | Reports on how the bots are doing and suggests up to three changes a day. It changes nothing without your yes. | It looks at the whole team, so it sits beside it. [More about the Janitor](janitor.md) |

You can add two more at any time:

| Bot | What it does | When to add it |
| --- | --- | --- |
| **Bug Fixer** | Takes one bug, reproduces it, fixes the cause and proves the fix. | When bugs keep interrupting the larger work. |
| **Gardener** | Does small upkeep, such as stale docs, dead code and failing checks. It starts only when you ask. | When small jobs keep being put off. |

The starter set is small on purpose, because each bot is one more to follow. While a role has no bot, Engineering Lead covers it with a worker.

### How a request moves

1. You ask Coordinator. If the request is large, it first tells you what it understood and waits for your yes.
2. Coordinator passes it on in your words. Code goes to Engineering Lead. Bugs go to Bug Fixer if you have one.
3. Engineering Lead runs the workers. If it needs a decision, the question goes on an item in Needs you.
4. Verifier checks the finished work in the real app and reports back to Engineering Lead.
5. Coordinator tells you the result. Merging waits for your yes.

### Make it your own

You can edit the chart under **Bots**, then **Defaults**. The bots in the setup read it, so a change reaches them too. To turn the setup off, clear the chart. For a role it doesn't have, ask Shipwright or start from a [template](guide.md#bots-shipwright-and-defaults).
