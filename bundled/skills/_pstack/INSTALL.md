# pstack-orca skills bundled with Boatyard

- Source: https://github.com/posaune0423/pstack-orca at commit 9ac4d83cc82c9ee13b793c83dbbd06aab3d52485 (v0.1.6).
- Authors: pstack by Lauren Tan, Orca packaging by Asuma Yamada, both MIT (see LICENSE here).
- No auto-update.

## Files left out

- `poteto-mode/scripts/bootstrap.ts`: installs software (bun install)
- `poteto-mode/scripts/package.json`: only for the bun pull request watcher
- `poteto-mode/scripts/bun.lock`: only for the bun pull request watcher
- `poteto-mode/scripts/watch-pr/`: bun pull request watcher, not used (not read, not installed)
- `poteto-mode/playbooks/worktree-cleanup.md`: deletes files outside its own folder (worktrees, simulators, caches)
- `poteto-mode/scripts/worktree-audit.sh`: only serves the left out worktree cleanup playbook
- `poteto-mode/scripts/resolve-models.ts`, `setup-pstack/model-defaults.json`: fixed model choices, replaced by the Boatyard picker.
- `teach`, `correct`, `setup-pstack`: not useful or redundant here.

## Changes to the originals

- Links that left the skill folders point at copies in `_pstack/`.
- Model roles, in poteto-mode, arena, swarm and the harness adapters, point at the Boatyard model picker (`_pstack/models.md`) instead of fixed models.
- The adapter tells every skill to read and follow the Boatyard house rules.
- Install, update and formal verification sections that need files left out were removed.
- Skills in Boatyard's core and role packs, or in a bot template's own list, are shown to the model: `disable-model-invocation` was removed and their descriptions now say when to use them. Every other skill stays hidden.
- `poteto-mode/agents/openai.yaml` allows implicit use, so Codex shows it.
- Where a skill or playbook let an agent merge, deploy, send something outside, spend or add access on its own, it now waits for the owner's approval, and agents started at once are capped at one by default and three at most.
- `reflect` edits skills in the bot's own `skills/` folder, not `.claude/skills`.

## Not from pstack

`../frontend-design` is Anthropic's frontend-design skill, Apache License 2.0 (see `../frontend-design/LICENSE.txt`). Only its description was changed.
