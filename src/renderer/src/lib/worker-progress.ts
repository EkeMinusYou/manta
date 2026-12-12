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
