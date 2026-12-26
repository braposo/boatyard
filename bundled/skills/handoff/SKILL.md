---
name: handoff
description: "Write a handoff document: compact this conversation into a file that a fresh agent or new chat can continue from. Use when the user asks for a handoff document or note. Not for sending another bot a request, which is an Orca handoff message (`orca orchestration send --type handoff`)."
argument-hint: "What will the next session be used for?"
disable-model-invocation: true
---

Adapted for Boatyard from the `handoff` skill in [mattpocock/skills](https://github.com/mattpocock/skills) at `688f28b` (MIT, see [LICENSE.txt](LICENSE.txt)).

This writes a file and sends nothing. To give another bot a request, do not use this skill: send an Orca handoff message (`orca orchestration send --type handoff`).

Write a handoff document summarising the current conversation so a fresh agent can continue the work. Save to the temporary directory of the user's OS (`$TMPDIR`, else `/tmp`; `%TEMP%` on Windows) - not the current workspace.

Start the document with the date and time you wrote it, and tell the next agent that every claim was true then but may have moved on: check any state (branches, PRs, issues) before acting on it.

Include a "suggested skills" section in the document, naming which skills the next agent should load (with the Skill tool in Claude; by reading the skill's `SKILL.md` elsewhere).

Do not duplicate content already captured in other artifacts (specs, plans, ADRs, issues, commits, diffs). Reference them by path or URL instead.

Redact any sensitive information, such as API keys, passwords, or personally identifiable information.

If the user passed arguments, treat them as a description of what the next session will focus on and tailor the doc accordingly.
