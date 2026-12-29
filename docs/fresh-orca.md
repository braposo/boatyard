# A fresh Orca for install tests

Opens a second, separate copy of your installed Orca, so you can install Boatyard as a new user would. Windows only. It needs Node.js 22 or newer and runs from the repository root:

```sh
node scripts/fresh-orca.mjs
```

Each run makes a new, empty folder in `C:\boatyard-fresh` and starts Orca in it. Your running Orca is not closed or restarted. Sign in again inside the copy to whatever you need; nothing is copied from your setup.

To install Boatyard, run this in a terminal **inside the copy**, then run the `--approve` command it prints:

```sh
orca plugin install braposo/boatyard
```

The **Install to Orca** button and `orca://` links open your real Orca, not the copy.

| Option | What it does |
| --- | --- |
| `--install-boatyard` | Runs the install step above for you. It stops at the access approval, which stays yours. |
| `--no-agent-clis` | Leaves Claude Code and Codex out of the copy. |
| `--base <folder>` | Puts test folders somewhere else. It must be outside your user folder. |
| `--orca <Orca.exe>` | Copies an Orca installed somewhere else. |
| `--cleanup` | Deletes closed test folders, and stops the terminal host each one left running, with whatever it started. A process that only mentions a test folder is left alone. Open copies are kept. Links and junctions are removed without being followed. Nothing is ever deleted unless you pass this. |

## What is separate

- The copy has its own user, app data, temporary and Orca data folders, so its `.orca`, `.claude` and `.codex` are new.
- Its environment is built from a short list of Windows variables. `ORCA_*`, `CLAUDE_*`, `CODEX_*`, API keys and tokens are not passed on.
- Its `PATH` has the machine entries outside your user folder, plus Orca's CLI. Claude Code and Codex are reached through a small script each; your other user-installed tools are not there.
- Its `orca` CLI, terminal host and pipes belong to the copy.
- Git sign-ins go to files in the test folder instead of Windows Credential Manager, and git over SSH does not use your keys or SSH config. To use SSH in the copy, make a key at `home\.ssh\id_ed25519` in the test folder.
- `gh` is turned off, because it reads your GitHub token from Windows Credential Manager wherever it runs.
- Orca updates cannot download. An update would install over the Orca you both use. The copy still shows that one is available.
- The copy's main process is stopped from changing your user `PATH`, protocol links and startup entries. Blocked commands are listed in `blocked.log` in the test folder.
- If Orca restarts itself, the copy comes back on the same folder with the same separation.

## What is not separate

This redirects folders. It is not a sandbox: programs in the copy run as you and can open any file you can by its full path.

- **The installed Orca** and the programs on the machine `PATH` (git, Node.js, PowerShell) are shared. The copy writes compiled-code cache files inside the Orca install folder.
- **Windows Credential Manager** and the registry are shared. A program that asks Windows for them directly still sees yours. That includes the GitHub CLI run by its full path (it is given a token that does not work) and other agent CLIs such as Antigravity and Copilot, if you add them.
- **Windows asks for your real profile folder** when a program uses that API instead of the environment. `ssh` typed in a terminal does this and uses your keys and SSH agent.
- **The network** is shared, including local ports. Anything in the copy can reach services on `localhost`.
- **WSL** distributions, if you use one in the copy, are your real ones.
- **Agent CLIs** are your installed programs with new settings folders. Updating one from inside the copy may update the program you use.

## How it works

Orca is paused before its first line, its folders are pointed into the test folder, and it starts only if Electron reports the new folders. This depends on Orca internals that an update can change. If a launch fails with `The guard failed`, no copy is left running.

Run the tests with `node --test scripts/fresh-orca.test.mjs`.
