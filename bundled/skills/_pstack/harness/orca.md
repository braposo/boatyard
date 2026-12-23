# Orca services

For Orca commands, read `orca skills get orca-cli`. Use `--reference bots` for the topic index and `--reference automations` for waits, webhooks, and the signed-off `watch-pr` prompt. A pstack `/loop` maps to a one-time wait. Import schedules disabled with an explicit timezone.

For Orca workers and follow-up tasks for finished workers, follow `orca skills get orchestration`. Include the absolute pstack worker and skill paths in the kickoff. Never use a terminal to bypass a denied tool, sandbox, consent or runtime connection.
