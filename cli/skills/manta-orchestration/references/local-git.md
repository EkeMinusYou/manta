# Host-managed local Git

Two commit paths exist for a host-created dedicated worktree; choose exactly one per task. (1) Host commit: only when explicitly requested and eligible, use the current task's exact host marker on the final line instead of committing yourself. Never reuse an old marker. The host checks eligible changes after successful completion. Report the request as pending until the receipt. (2) Self commit/push: a worker may commit on its dedicated branch itself, and push that branch, only when the task explicitly asks for it, under its permission mode (tool approvals still apply in ask modes) — never force-push, never push tags or other refs, never switch branches, create worktrees or merge. Report the commit SHA. A push is never implied by a commit request. If the worker committed itself, it must not also use the host marker: the host refuses a second commit once the branch head has moved past the task start. Never initialize a plain folder.

## Local integration (normal request flow)

When the owner explicitly asks in Home for a direct worker's completed host commit to be integrated into local main — in any wording of that request — delegate once per commit with the exact full SHA from the receipt:

```sh
manta orchestration send --to worker:<id> --body "/integrate-local main <full-SHA>"
```

The host verifies from its own records (the live coordinator, the owner's standalone message explicitly requesting integration, the one direct dispatch it started, and that task's recorded commit) and proceeds without asking again when the request and the chain both hold; the approval is consumed once, bound to that exact worker, task and SHA, and expires after five minutes. Otherwise — no chain, an ambiguous or changed target — it asks the owner once through the normal worker approval card naming the exact target; claim success only on the `Manta local fast-forward main` receipt. Before the update the host secret-scans the committed blobs and runs the built-in catalog/TypeScript checks (or the configured signature verification); a failed check refuses the integration. Delegate each commit separately with its own SHA. The owner can also send the same one line directly in the worker's conversation. Helper workers never delegate integration, and no gate, typed token or fixed phrase is involved.

## Verified diff handoff between workers

To hand one verified host commit from one worker of this bot to another worker in the same bound project, with the exact full SHA from the source worker's `Manta local commit` receipt:

```sh
manta orchestration diff-handoff --from <source-worker-id> --to <target-worker-id> --sha <full-SHA>
```

The host reads the receipt from its own record on the source worker (never from the caller), re-verifies the commit objects (single parent = receipt base, host author, file list, blob hashes, sizes, secret scan, valid paths, the target's owner restriction), and transplants the diff as one new commit on the target's dedicated branch only when the target's HEAD is exactly the receipt base and the target tree has no unsaved changes at the affected paths. A different bot or project, a moved source branch, a base mismatch, a conflict, a tampered or protected path, or a secret refuses the whole handoff and writes nothing; no merge or rebase is attempted, and the source worktree is never opened. The owner can also send `/diff-handoff <source-worker-id> <full SHA>` directly in the target worker's conversation. Only the verified Home coordinator or the owner may delegate it — helpers never do. Claim success only on the `Manta diff handoff` receipt line in the target task's result; the follow-up work then continues on the target's new commit.
