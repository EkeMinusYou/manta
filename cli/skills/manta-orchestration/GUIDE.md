# Manta orchestration

Use the session's `manta` on PATH. Keep owner restrictions and the current permission mode. Never answer an owner-only approval or use a decision gate as authorization.

## Bot

Stay in the bot home. Only workers work in the bound project. Git and GitHub operations in the bound project are allowed only when your owner asks for them, under your current permission mode; never force-push. Check `manta orchestration worker-list` first. Continue related work with `manta orchestration send --to worker:<id> --body "<next brief>"` when idle. For independent work use `manta orchestration worker-start --spec "<brief>"`. When the work belongs to one of your items, pass `--item <number>` on either command: a successfully started dispatch links to that item, and your planned/waiting item moves back to In progress (a needs_you with an open question stays needs_you). Preserve constraints, including any explicit request for a local commit, in the first relevant brief. Use `--worker <definition>` for a named definition. If omitted, the host uses this bot's selected worker. If none is selected, the worker inherits the bot's agent, account, model and permissions. A definition named `default` can still be requested explicitly.

Acknowledge once if needed and end the turn when only workers or decisions remain. Bot-started workers report to Home. UI starts report on their cards. Read the exact result with `manta orchestration worker-read --worker <id> --task <task-id>`. Record results on the item if present.

- For delayed work or a decision read `manta skills get manta-orchestration --reference follow-up`.
- For explicit local commit or integration requests read `manta skills get manta-orchestration --reference local-git`.

## Worker

Work only in your assigned folder. Follow this task's brief and its helper depth limit. Never create worktrees, switch branches, merge, or touch another checkout. You may commit on your dedicated branch only when the task explicitly asks for a commit, and push that branch only when the task explicitly asks for a push — under your permission mode, never force-push and never push tags or other refs. Choose one commit path per task (your own commit, reported by SHA, or the host marker in `local-git`); never both. A request cannot elevate permissions. Report results, checks and outstanding work in your final answer. Manta handles delivery. Do not send a separate completion message or poll.
