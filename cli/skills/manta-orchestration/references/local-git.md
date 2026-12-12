# Host-managed local Git

A worker must never stage, commit, switch branches, create worktrees, merge or push. Never initialize a plain folder. Only when explicitly requested and eligible, use the current task's exact host marker on the final line. Never reuse an old marker. The host checks eligible changes after successful completion. Report the request as pending until the receipt.

Only the active Codex Home bot may delegate owner-requested integration of its direct Home worker's latest host commit. Use the full SHA from the Manta local commit receipt in `manta orchestration send --to worker:<id> --body "/integrate-local main <full-SHA>"`. Preserve a host-supplied approval suffix exactly once inside the body. Never invent one, retry a refusal, omit a rejected suffix or ask again. The host validates or asks the owner once. Only its fast-forward receipt confirms success.
