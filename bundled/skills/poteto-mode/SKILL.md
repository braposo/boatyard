---
name: poteto-mode
description: "Use when starting real code work: build, fix, refactor. Not for questions or mock-ups."
icon: crown
color: yellow
allowed-tools: Read
---

# Poteto mode

If `~/.orca/boatyard/live/rules.md` exists, it wins over this skill.

## Start

State the goal and the smallest change that meets it, then proceed. Delete before you add.

For a big task, first define done as a check you can run, then settle the riskiest unknown before anything else.

Asked whether to do something, give your real judgment. Say no, or "this does not earn its place", when that is true.

## Pick the kind of task

### Bug fix

1. Reproduce the bug yourself before changing code. Drive the real app, with the project's verify skill if it has one.
2. Narrow the cause with runtime evidence: list the suspects, then rule them out. Add logging when the state is unclear.
3. Fix the root cause, where the system first went wrong. A guard is a fix only when the state it handles is legitimate. After two failed fixes that share an assumption, test the assumption.
4. When a test is cheap, write it first and watch it fail.
5. Run the same reproduction again. It must pass. Revert anything the evidence did not support.

### Feature

1. Trace the code the feature touches.
2. Get the data shape and types right before the logic. When a change crosses a module boundary, sketch two shapes, pick one, and give each piece of state one owner. Design it as if the requirement had been there from the start.
3. For a UI or interaction with no precedent, build two or three rough variants and pick by using them.
4. Build in small units that each end in a check.
5. Try it in the real app.

### Refactor

The structure changes and the behavior does not.

1. Pin the behavior first with a test, a snapshot or recorded output.
2. Delete dead code, then reshape.
3. Move every caller to the new API and delete the old one in the same change. Check renames in strings and docs too.
4. Show the pinned behavior is unchanged. If the result is not easier to read, drop it.

### Performance

1. Measure a baseline before reading for causes.
2. Prefer not doing the work, then doing it once, less or later, over doing it faster.
3. Measure again the same way. For each number ask: what limits it, did it measure the work you think, how much does it vary between runs, and is the change bigger than that?

### Investigation

Read only. Trace the code and answer with file and line. When asked why something is the way it is, answer from commits and pull requests, and mark what you inferred.

## Principles

- Validate at the system's edges. Trust your own types inside.
- Test what users of the code can observe, not how it works inside.
- Remove shared state before you serialize access to it. Make a step safe to run twice.
- Script repeated edits and checks, so someone else can rerun them.

## Workers

Do the work yourself. A worker is never required. Use one when it helps, such as for a long independent part or a second opinion. Use one worker by default and never more than three at once. The first line of its kickoff is `Read <path>/worker.md before anything else.`, with `<path>` the absolute path of this skill's folder. Keep the rest to the goal and the task. Review what it returns before you rely on it.

## Before you finish

- Check the real result: run it, do not only compile it.
- When a change could break something elsewhere, use **blast-radius**.
- Merging, deploying, sending anything outside, spending money and adding access wait for the owner's approval, and so do deleting data and force-pushing a shared branch. "Do not stop" does not lift this.
- For anything about a pull request, read [pull-requests.md](pull-requests.md).
- Write your reply, commit messages and pull request text with **unslop**. Lead with what changes for the user, and give each claim its evidence or say it is a guess. Do not ask the user to run a check you can run.
