import type { DispatchSummary } from '../types'
import { summarizeResultText } from '../../../shared/worker-result-summary'

/**
 * #156: a list payload's summarized copy of a result must never
 * overwrite the full body already fetched for that same result
 * (a live event, a detail read, an opened worker conversation).
 * "Same result" is proved, not assumed: the incoming summary must
 * be exactly the head-summary of the held full text. When it
 * matches, the incoming row wins for everything else — status,
 * follow-up lineage, discarded/worktree facts — and only the
 * result fields (`resultText`, `result`, `resultTruncated`) are
 * restored from the held copy, with the summary flag cleared. A
 * summarized copy whose head does not match the held text is a
 * different body and wins whole, as before.
 */
export function preserveFullResult(
  previous: DispatchSummary,
  incoming: DispatchSummary
): DispatchSummary {
  if (previous.id !== incoming.id) return incoming
  if (!incoming.resultSummarized || previous.resultSummarized) return incoming
  const heldText = previous.resultText
  if (!heldText || summarizeResultText(heldText) !== incoming.resultText) return incoming
  const merged: DispatchSummary = {
    ...incoming,
    resultText: heldText,
    resultFile: incoming.resultFile ?? previous.resultFile,
    resultTruncated: previous.resultTruncated
  }
  delete merged.resultSummarized
  if (
    typeof previous.result === 'string' &&
    summarizeResultText(previous.result) === incoming.result
  ) {
    merged.result = previous.result
  }
  return merged
}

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
    byId.set(task.id, old ? preserveFullResult(old, task) : task)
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
