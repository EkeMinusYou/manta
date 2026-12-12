# Host-managed local Git

A worker must never stage, commit, switch branches, create worktrees, merge or push. Never initialize a plain folder. Only when explicitly requested and eligible, use the current task's exact host marker on the final line. Never reuse an old marker. The host checks eligible changes after successful completion. Report the request as pending until the receipt.

## Local integration (normal request flow)

When the owner explicitly asks in Home for a direct worker's completed host commit to be integrated into local main — in any wording of that request — delegate once per commit with the exact full SHA from the receipt:

```sh
manta orchestration send --to worker:<id> --body "/integrate-local main <full-SHA>"
```

The host verifies from its own records (the live coordinator, the owner's standalone message explicitly requesting integration, the one direct dispatch it started, and that task's recorded commit) and proceeds without asking again when the request and the chain both hold; the approval is consumed once, bound to that exact worker, task and SHA, and expires after five minutes. Otherwise — no chain, an ambiguous or changed target — it asks the owner once through the normal worker approval card naming the exact target; claim success only on the `Manta local fast-forward main` receipt. Before the update the host secret-scans the committed blobs and runs the built-in catalog/TypeScript checks (or the configured signature verification); a failed check refuses the integration. Delegate each commit separately with its own SHA. The owner can also send the same one line directly in the worker's conversation. Helper workers never delegate integration, and no gate, typed token or fixed phrase is involved.
