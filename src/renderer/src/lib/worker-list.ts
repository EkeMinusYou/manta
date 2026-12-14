import type { WorkerSummary } from '../types'
import { preserveFullResult } from './worker-progress'

/**
 * Per-bot fetch generations for the worker list (workersByBot), after
 * Orca's worker-dock-feed generation: every listWorkers read takes
 * the next generation for its bot when it STARTS, and a response is
 * applied only while its generation is still the latest for that
 * bot. A slow read sampled before a completion (or a deletion) but
 * delivered after the fresher read that followed it is therefore
 * discarded whole instead of rolling the list back. Generations are
 * keyed per bot, so a bot switch or another bot's read never
 * invalidates this bot's in-flight read, and a reload's fresh reads
 * supersede everything still in flight.
 */
export class WorkerListGenerations {
  private sequences = new Map<string, number>()

  begin(botName: string): number {
    const next = (this.sequences.get(botName) ?? 0) + 1
    this.sequences.set(botName, next)
    return next
  }

  isCurrent(botName: string, generation: number): boolean {
    return this.sequences.get(botName) === generation
  }
}

function latestTaskIdOf(worker: WorkerSummary): string | undefined {
  return worker.latestTaskId ?? worker.lastTask?.id
}

/**
 * One row of the worker list, newer-wins — the per-row analogue of
 * Orca's revision monotonicity in worker-dock-feed's publish (a
 * snapshot with a lower revision never replaces a newer one),
 * applied to the fields a worker summary carries:
 *
 * - Same-task rollback: dispatch ids are single-use, so a worker
 *   whose latest task has settled (or which is no longer running)
 *   must never be moved back to running by a row still showing that
 *   same task running. This mirrors mergeDispatches for dispatches.
 *   A DIFFERENT latest task is a legitimate new execution and wins.
 * - Discarded (deleted) workers stay discarded unless the incoming
 *   row is strictly newer — a stale row must not resurrect them.
 * - Otherwise the row with the later updatedAt (stamped by main on
 *   every instance write) wins; equal or missing timestamps accept
 *   the incoming row, which is the normally-ordered fresh read.
 */
export function mergeWorkerRow(
  previous: WorkerSummary,
  incoming: WorkerSummary
): WorkerSummary {
  if (previous.id !== incoming.id) return incoming
  const previousTaskId = latestTaskIdOf(previous)
  const sameTask =
    previousTaskId !== undefined && previousTaskId === latestTaskIdOf(incoming)
  if (
    sameTask &&
    incoming.status === 'running' &&
    previous.status !== 'running' &&
    previous.lastTask?.status !== 'running'
  ) {
    return previous
  }
  if (
    sameTask &&
    incoming.lastTask?.status === 'running' &&
    previous.lastTask !== undefined &&
    previous.lastTask.status !== 'running'
  ) {
    return previous
  }
  if (previous.status === 'discarded' && incoming.status !== 'discarded') {
    if (
      !incoming.updatedAt ||
      !previous.updatedAt ||
      incoming.updatedAt <= previous.updatedAt
    ) {
      return previous
    }
  }
  if (
    previous.updatedAt &&
    incoming.updatedAt &&
    previous.updatedAt > incoming.updatedAt
  ) {
    return previous
  }
  // #156: the winning row still carries only a summary of its last
  // task's result. When the held row's last task is that same
  // result in full, keep the body (state/reuse/approval updates
  // from the incoming row still land).
  const heldTask = previous.lastTask
  const incomingTask = incoming.lastTask
  if (heldTask && incomingTask && heldTask.id === incomingTask.id) {
    const preserved = preserveFullResult(heldTask, incomingTask)
    if (preserved !== incomingTask) return { ...incoming, lastTask: preserved }
  }
  return incoming
}

/**
 * A whole worker list, newer-wins per row. The incoming list stays
 * authoritative for membership (a worker absent from a current read
 * was deleted and drops out) and for order; rows it carries merge
 * against the previous row by mergeWorkerRow. Returns the previous
 * array reference when nothing changed, so callers can skip renders.
 */
export function mergeWorkers(
  previous: readonly WorkerSummary[],
  incoming: readonly WorkerSummary[]
): WorkerSummary[] {
  const previousById = new Map(previous.map((worker) => [worker.id, worker]))
  const merged = incoming.map((worker) => {
    const prior = previousById.get(worker.id)
    return prior ? mergeWorkerRow(prior, worker) : worker
  })
  const unchanged =
    merged.length === previous.length &&
    merged.every((worker, index) => worker === previous[index])
  return unchanged ? (previous as WorkerSummary[]) : merged
}
