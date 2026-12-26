---
name: architect
description: "Use before writing non-trivial code, to settle types and module shape."
disable-model-invocation: true
---

Before following this file, read [the runtime adapter](../_pstack/harness/runtime.md). Apply its mappings to host-specific tools, models and paths; retain the remaining workflow.

# Architect

Before writing code, trace every system the change touches, then sketch two different shapes for it (types, signatures, module boundaries) and pick the one where each piece of state has one owner, each task has one way to do it, and callers need to know least. Redesign instead of patching if workarounds repeat.

For a large or contested design, run the **arena** skill instead of sketching alone.
