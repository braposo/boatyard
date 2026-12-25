---
name: model-picker
description: "Choose the agent, model and effort for a worker from what this computer has installed and has left. Run before starting any worker or reviewer."
---

# Model picker

Run it just before you start a worker. In a POSIX shell:

```sh
~/.orca/boatyard/live/pick <type>
```

On Windows, in PowerShell or cmd, use the line for your shell in `~/.orca/boatyard/live/rules.md`: it names Orca's program on this computer.

One exception: to inspect audio, video or PDF files, do not use the picker's choice. Follow the audio, video and PDF rule in `~/.orca/boatyard/live/rules.md`, which sends them to an Antigravity Neon worker (`--agent antigravity --model gemini-4-neon`, or the newest Gemini Neon that `orca agent models --agent antigravity` lists). Its limit is in `orca account list --json`, not in the plain output: `result.rateLimits.antigravity`, where the `Gemini Models` buckets give `usedPercent` and `resetsAt`, and a `usageMetadata.failureKind` of `missing-credentials` means signed out.

`<type>` is one of `small`, `normal`, `complex`, `hard` (a hard decision) or `review`. For a review add `--author-provider <agent> --author-model <id>`. For a task already running add `--current <agent>`, and `--switched` if it has changed provider once.

It prints the agent, model, effort and why. Pass them to `orca orchestration worker-start --agent <agent> --model <model> --effort <effort>`, leaving out `--effort` when it says `default`. If it says nothing is available, do not start the worker: say why and when.

If the command cannot run, apply the same order by hand: take the list for the type from `~/.orca/boatyard/live/defaults.json` (and the owner's changes in `~/.orca/boatyard/settings.json`), skip agents that `orca agent models` does not list, and take the newest listed model of the first family that is left. Say that you did not check usage.
