# Codex

Invoke `$poteto-mode` or select the skill in the host's skill picker. If plugin installation adds a namespace, use the name displayed by that host. Resolve symlink targets before relative reads.

The skills are worded for Claude Code. Where Codex differs:

| In a skill | Codex |
| --- | --- |
| "subagent", "spawn a subagent" | `spawn_agent` only when exposed and authorized; otherwise sequential work |
| `subagent_type: "..."` | An accepted `agent_type`, or a general agent with the named agent file in its prompt |
| `run_in_background` | Omit; native subagents already report asynchronously |
| A read-only subagent, `subagent_type: "Explore"` | Supported sandbox/agent settings, or a no-edit prompt and a diff check |
| `isolation: "worktree"` | A Git worktree you create for the delegate, or an Orca worker |
| The question tool | The exposed request-user-input tool; otherwise text |
| `.claude/skills/`, `~/.claude/skills/` | `.agents/skills/`, `~/.agents/skills/` |
| `.claude/rules/`, `CLAUDE.md` | `AGENTS.md` |
| `~/.claude/projects/<slug>/` transcripts | The session history this Codex host exposes for the workspace. Do not guess a path. |
| A role value such as `opus xhigh` | A Claude model name does not exist here. Inherit the current model unless the configuration names a Codex model. |

Some Codex hosts permit model overrides only on fresh agents and forbid them with inherited conversation history. Follow the current host's exact schema and policy. Do not assume `model`, `reasoning_effort`, `fork_turns` or filesystem isolation fields exist in every host.

These Markdown agent files are prompt resources; this package does not claim Codex auto-registers `agents/*.md`. Read them into a supported delegate's task. For provider-diverse workers use the Orca adapter, not a fabricated Codex model ID.

ChatGPT Work's managed personal-skill operations have their own storage rules. This repository install targets external project/local CLI discovery; it does not claim to install a personal skill in the ChatGPT skill directory.
