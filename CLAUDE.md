# Watchbuoy

Run these from the repo root. There is no package.json or install step.

- Tests (all `board/*.test.ts`): `orca plugin test .`
- Manifest and files: `orca plugin validate .`
- Panel and editor check: `orca plugin check .`

Plain `node --test` fails because the tests import `orca/testing`, which only the Orca runner resolves. `test` and `check` run the plugin's code unsandboxed with your user's access.

To inspect in Orca, `orca plugin list` shows whether `local.watchbuoy` is running and `orca plugin logs local.watchbuoy` shows worker errors. The running copy is a development plugin that may be loaded from another checkout, so edits here might not show in it. To view this checkout, ask the owner first, then run `orca plugin dev load .`, `orca plugin open local.watchbuoy`, and `orca plugin shot local.watchbuoy --panel board`.

The owner approves plugin access, so do not pass `--approve` yourself. A change to capabilities or commands needs a new approval.

The live plugin reads real bots, workers and terminals, and its Stop, Close and skill controls change them. Use synthetic data in tests and leave those controls to the owner.
