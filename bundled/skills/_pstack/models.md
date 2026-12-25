# Models for pstack roles

The skills name roles. They do not name models you should use: ignore any model name or effort written in a skill.
Before starting a worker or subagent, run the Boatyard model picker (the command is at the end of `~/.orca/boatyard/live/rules.md`) with the type below, and use the agent, model and effort it prints.

| Role in a skill | Picker type |
| --- | --- |
| trivial mechanical edits, lookups | `small` |
| ordinary well defined changes, swarm workers | `normal` |
| feature, refactoring, bug fix, performance, hill climb, arena runners | `complex` |
| judgment, prose, design decisions | `hard` |
| reviewers, judges, interrogate | `review`, with the author's provider and model |
| inspecting audio, video or PDF files | no picker type: an Antigravity Neon worker, as the rule in `rules.md` says |

A panel needs models from different providers: ask the picker once per seat and pass the providers already used with `--exclude`. With one provider, use different models and say the panel is from one provider.
`inherit-parent` or `auto` means the parent's own model. If the picker says nothing is available, say so and give the time it prints.
