# Follow-up and decisions

A bot can pass a longer brief via `manta orchestration worker-start --spec-file <path>` or `manta orchestration send --to worker:<id> --body-file <path>`. CLI sends to busy workers are refused. Use `--interrupt` only for an intended stop and replacement. Owner messages sent directly through the app can queue. Never repeat a send when delivery is unclear. Check the worker's task first.

Pass `--item <number>` on worker-start or send to link the new dispatch to that item; a number inside the brief text is never guessed. Without `--item`, a follow-up (or a `--retry-of` start) inherits the link only when the worker's dispatches already link to exactly one open item — otherwise nothing is linked and item status is left alone.

A worker may use `manta orchestration gate-create --worker <own-id> --question "<missing decision>"` once. If blocked, report the gate and end the turn. Its answer arrives directly or in a continuation. A gate cannot replace a tool approval. Do not duplicate pending questions.

When allowed by the current brief, delegate only independent work via `manta orchestration worker-start --spec "<brief>"`. Helper reports reach the bot in Home. Report outstanding IDs and end the turn when only helpers remain.
