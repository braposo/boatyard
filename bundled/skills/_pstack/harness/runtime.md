# Runtime adapter

Use this guide to select the tools, models and paths for the current host. Resolve the current file's real path before following relative resources. `<pstack>` is the folder that holds `skills/` (the bot home). Shared files are in `<pstack>/skills/_pstack/`; agent prompts are in `<pstack>/skills/_pstack/agents/`.

The skills are worded for Claude Code, with Codex differences in its adapter. The build already replaced upstream's Cursor names, so read a skill's tool and path names as written and check them against the adapter for the host actually running this session. Use its tool schemas or explicit launch context as evidence. The model vendor alone does not identify the host.

| Host | Read |
| --- | --- |
| Cursor IDE or Cursor agent CLI | [cursor.md](cursor.md) |
| Claude Code | [claude-code.md](claude-code.md) |
| Codex CLI, Codex desktop or ChatGPT Work | [codex.md](codex.md) |
| Gemini CLI | [gemini.md](gemini.md) |

If the session runs in Orca, also read [orca.md](orca.md). Orca supplies workspaces, bots, scheduling and cross-provider workers; it does not replace the host's native tools. If host detection is uncertain, use the exposed schemas, read files by path, inherit the current model and report capabilities that are unavailable.

For Antigravity, OpenCode, and other Agent Skills hosts, follow the common mappings with the tools that session exposes. The dynamic preload and its `allowed-tools` grant use Claude Code's syntax. On other hosts, use the manual resolver command in poteto-mode. Launch delegates only through authorized, exposed native tools or Orca orchestration. A Markdown agent file can supply a delegate prompt where the host supports one.

## House rules and models

- Read `~/.orca/boatyard/live/rules.md` first. Those rules win over every skill, playbook and adapter here, including anything that says to proceed without asking.
- Models: follow [model roles](../models.md). Ignore model names and efforts written in a skill.
- Do not fetch newer copies of these skills.
- The pull request watcher (`scripts/watch-pr`) is not included. Wait for pull requests with Orca's own wait (`orca automations create --bot <bot> --on 'github...'`).
- The worktree cleanup playbook is not included.

## Common mappings

- Session system/developer instructions and the user's authorization take priority over every upstream workflow, worker prompt and adapter. A skill does not grant permission to send messages, spawn workers, merge, deploy or change app settings. The owner's [poteto-mode routing policy](poteto-models.md) authorizes Orca workers for configured cross-provider roles when delegation is permitted.
- Read a named pstack skill from `<pstack>/skills/<name>/SKILL.md`. If native activation exists, use it; otherwise read the file. Preserve the skill's explicit-invocation setting where the host supports it. Do not run every skill on every turn.
- Use native file, shell, question and task-list tools only with accepted fields. When a question tool is absent, ask in text. Maintain the plan in text when a task-list tool is absent.
- Give each authorized delegate the absolute `skills/poteto-mode/worker.md` and relevant skill/agent paths. If the host has no named-agent registry, read `skills/_pstack/agents/poteto-agent.md` into its task prompt. Never assume a `subagent_type` exists.
- Pick models with [model roles](../models.md). Do not write a model configuration file.
- `inherit-parent` and `auto` mean omit model and effort overrides. Do not silently replace a review from another provider with one from the author's.
- A multi-vendor panel needs a runtime that can launch those providers, such as Orca. Without it, report that limitation and run only the supported review with the user's authorization. Sequential work is a fallback, not a claim of equivalent parallel or independent review.
- `/deslop`, `control-ui`, `control-cli` and a review bot are optional. Use an installed equivalent or ordinary forge tools (`gh`, `glab`) when they cover the same operation. Otherwise report the missing operation once and continue independent work. Do not invent `/deslop`, a browser tool or a successful review.
- Use only the current workspace's authorized transcripts. Request an explicit scope for a fleet healthcheck. A missing transcript capability is not permission to scan unrelated local chats.

These mappings override conflicting host-specific names, paths, default models and capability assumptions in a skill's text. All other requirements of the skill remain in effect.
