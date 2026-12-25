# Boatyard

**See what every Orca bot is working on, and which one needs you.**

Boatyard is an open source plugin for Orca. It puts the work of all your bots on one board, so you don't have to open each chat to find the one that is stuck. You get a desktop alert when an item starts to need you.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/board-phone-dark.gif">
  <source media="(max-width: 600px)" srcset="docs/images/board-phone-light.gif">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.gif">
  <img src="docs/images/board-light.gif" alt="Animation: the board has five lanes, Planned, In progress, Waiting, Needs you and Done. The item Cache the ferry timetable moves from In progress to Needs you, and the count goes from 1 to 2.">
</picture>

<sub>All the pictures on this page show the real Boatyard screens, cropped, with made-up data.</sub>

## Quick start

You need Orca 1.4.291 or newer.

1. Run this in a terminal:

   ```sh
   orca plugin install braposo/boatyard
   ```

   Nothing is installed yet. Orca lists the access Boatyard asks for and prints the same command with `--approve <fingerprint>` added. [Read what each permission is for](docs/privacy.md), then run that command.
2. Open **Boatyard** in Orca's right sidebar. Press **Full view** to see all five lanes side by side.
3. No bots yet? Press **Get Shipwright** on the board. Shipwright is a bot that designs your other bots. If you already have bots, you can set it up from the **Bots** tab.

## What needs me?

Items that wait for your decision move to **Needs you**, and the count shows in Orca's status bar. Open one to read the question and its choices. **Open chat** takes you to the chat that asked, and you answer there.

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

## Which bot should I add?

Start from a template such as Bug Fixer, Coordinator or Docs keeper, or write your own. Boatyard writes the request and you paste it into Shipwright's chat. Orca creates the bot only after you accept its card.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/templates-phone-dark.png">
  <source media="(max-width: 600px)" srcset="docs/images/templates-phone-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/templates-dark.png">
  <img src="docs/images/templates-light.png" alt="Bot templates, including Bug Fixer, Coordinator and Docs keeper. Each says what the bot does and has a Use in Create bot button.">
</picture>

You can also:

- Set house rules that all your bots follow, and choose which models they try first.
- Turn a bot's skills on and off. Turning one off never deletes it.
- Filter the board by bot or project, and look up older work in the Archive.
- Add the [Janitor](docs/janitor.md), a bot that reports on how the others are doing and suggests up to three changes a day.

## What it can touch

- Boatyard runs on your computer and makes no network requests of its own.
- It never types into a terminal, and it cannot answer a question for you.
- It shows you any change to a bot, its skills or your defaults first, and saves it only when you press **Confirm**.
- When it starts, it writes its house rules, bundled skills and helper scripts to `~/.orca/boatyard/live/` for your bots to read.
- It runs as a trusted worker, outside Orca's panel sandbox, because it needs the `orca` command. [Permissions and privacy](docs/privacy.md) lists each permission and every file it reads or writes.

Parts of Boatyard, such as the model picker, have been tested only on Windows so far.

## More

- [Guide](docs/guide.md) to every screen, upgrading from `watchbuoy`, and the checks to run before you change the code
- [Janitor](docs/janitor.md) and its report and cleanup scripts
- [Permissions and privacy](docs/privacy.md)
- [Changelog](CHANGELOG.md)

## Credits and license

MIT License, see [LICENSE](LICENSE).

- Shipwright's idea and the `pstack` skills come from Lauren Tan, packaged for Orca by Asuma Yamada in [pstack-orca](https://github.com/posaune0423/pstack-orca) (MIT, pinned at `9ac4d83cc82c9ee13b793c83dbbd06aab3d52485`, v0.1.6). See [bundled/skills/_pstack/LICENSE](bundled/skills/_pstack/LICENSE) and [bundled/skills/_pstack/INSTALL.md](bundled/skills/_pstack/INSTALL.md) for the license notice and changes. `house-rules`, `model-picker`, and `sync-memory` are Boatyard's own skills.
- `bundled/skills/frontend-design` is Anthropic's `frontend-design` skill under the [Apache License 2.0](bundled/skills/frontend-design/LICENSE.txt), with a shortened description in its front matter and a change notice added.
