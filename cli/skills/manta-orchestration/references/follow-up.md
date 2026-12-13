# Follow-up and decisions

A bot can pass a longer brief via `manta orchestration worker-start --spec-file <path>` or `manta orchestration send --to worker:<id> --body-file <path>`. CLI sends to busy workers are refused. Use `--interrupt` only for an intended stop and replacement. Owner messages sent directly through the app can queue. Never repeat a send when delivery is unclear. Check the worker's task first.

Pass `--item <number>` on worker-start or send to link the new dispatch to that item; a number inside the brief text is never guessed. Without `--item`, a follow-up (or a `--retry-of` start) inherits the link only when the worker's dispatches already link to exactly one open item — otherwise nothing is linked and item status is left alone.

When the worker's latest task failed and your brief continues that same work, make the succession explicit so the old failure leaves the dock as history instead of double-displaying: pass `--item <number>` for the item that already links the failed task, or `--continue-of <failed-task-id>` to designate the successor directly (it must name the worker's current resumable failure, or the send refuses and creates nothing). The send links itself only on those grounds (or the unique-open-item inheritance above); when the receipt says the previous failure was NOT linked, that failure stays in the dock/history untouched — do not claim it was continued.

## Reusing an existing worker (#116)

Check `manta orchestration worker-list` before starting anything new. Each row carries a `reuse:` judgement (state, reason, conditional `next`):

- **Reusable** — including a `closed` worker whose worktree was retained. `send` reopens it on the SAME worker id and workspace; prefer this for related work so context and the tree carry over.
- **Not reusable** — `discarded`, `worktree-cleaned` (closed, tree auto-cleaned, branch kept), `workdir-missing`, or `project-changed`. `send` (and `--retry-of` on such a source) refuses BEFORE creating any task and prints the reason. Nothing was sent: start a new worker only when the work itself calls for one — never as an automatic substitute for a refused send.

Provider context is planned, then proven:

- The `send` receipt says whether resuming the stored provider session is **planned** or the new task's context is **fresh**. Planned is not accepted: if the planned session is not continued, the provider runs a new conversation in the same workspace and the task records `fresh-after-expired` (a legacy value name kept for record compatibility — it shows a different session ran, not why). A planned resume with no recorded outcome on a settled task means the context is unconfirmed, not resumed.
- `manta orchestration worker-read --worker <id> --task <task-id>` prints the actual outcome per task: `resumed`, fresh, or fresh after expiry. Do not tell the owner a session was resumed from the receipt alone.

`worker-start --retry-of <task-id>` is not a send: it makes a NEW worker id in the source workspace with a FRESH provider session (the old conversation is deliberately restarted), and refuses up front when that workspace was discarded or auto-cleaned. Use `send` to continue a worker; use `--retry-of` to redo a settled dispatch from its workspace.

A worker may use `manta orchestration gate-create --worker <own-id> --question "<missing decision>"` once. If blocked, report the gate and end the turn. Its answer arrives directly or in a continuation. A gate cannot replace a tool approval. Do not duplicate pending questions.

When allowed by the current brief, delegate only independent work via `manta orchestration worker-start --spec "<brief>"`. Helper reports reach the bot in Home. Report outstanding IDs and end the turn when only helpers remain.
