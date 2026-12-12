import type { DispatchSummary } from '../types'

// Dispatch IDs are single-use. A late list response (or start event)
// must never move a finished task back to running.
export function mergeDispatches(
  previous: DispatchSummary[],
  incoming: DispatchSummary[]
): DispatchSummary[] {
  const byId = new Map(previous.map((task) => [task.id, task]))
  for (const task of incoming) {
    const old = byId.get(task.id)
    if (old && old.status !== 'running' && task.status === 'running') continue
    byId.set(task.id, task)
  }
  return [...byId.values()]
}

// Only repair the row we checked. A follow-up on the same worker may
// already be running, or a terminal event may have arrived meanwhile.
export function reconcileProgress(
  tasks: DispatchSummary[],
  id: string,
  result: DispatchSummary | null
): DispatchSummary[] {
  if (result && (result.id !== id || result.status === 'running')) return tasks
  if (!tasks.some((task) => task.id === id && task.status === 'running')) return tasks
  return result ? mergeDispatches(tasks, [result]) : tasks.filter((task) => task.id !== id)
}

// Presentation only. Explicit retries may use a different worker. For
// legacy follow-ups without lineage, only infer recovery for a repeated
// brief, a replaced turn, or a worker that previously failed to start.
export function recoveredDispatches(tasks: DispatchSummary[]): Set<string> {
  const recovered = new Set<string>()
  const successful = new Set<string>()
  const retried = new Set<string>()
  const nextByWorker = new Map<string, DispatchSummary>()
  const ordered = [...tasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  for (const task of ordered) {
    const next = task.workerId ? nextByWorker.get(task.workerId) : undefined
    const replaced = next && successful.has(next.id) &&
      next.projectPath === task.projectPath &&
      next.createdAt >= (task.finishedAt ?? task.createdAt) &&
      (next.task === task.task ||
        task.errorMessage === 'Interrupted by a follow-up brief.' ||
        /^Command failed: git .* worktree add /.test(task.errorMessage ?? ''))
    if (task.status === 'failed' && (
      retried.has(task.id) || replaced ||
      (task.continuedByTaskId && successful.has(task.continuedByTaskId))
    )) recovered.add(task.id)
    if (task.status === 'done' || recovered.has(task.id)) {
      successful.add(task.id)
      if (task.retryOf) retried.add(task.retryOf)
    }
    if (task.workerId) nextByWorker.set(task.workerId, task)
  }
  return recovered
}
