import { encodeDispatchChat, isDispatchChat } from '@shared/dispatch-chat'
import type { BotItemView, DispatchSummary, WorkerSummary } from '../types'
import { WORKER_DOCK_FAILURE_MS, type WorkerDockWorkerView } from '@shared/worker-dock'
import {
  failureClosedByItem, failureLineageIndex, isLineageLink, type FailureItemFact
} from '@shared/failure-item-lineage'

export const FAILURE_PREFIX = 'manta.workerDock.failure.v1:'

// One immutable storage key per settlement. Concurrent clears can only add
// acknowledgments, never overwrite another window's snapshot or a new failure.
export function failureKey(botId: string, task: DispatchSummary, worker: WorkerSummary): string {
  return FAILURE_PREFIX + JSON.stringify([
    botId, encodeDispatchChat(task.chat ?? worker.chat), worker.id, task.id,
    task.createdAt, task.finishedAt ?? null
  ])
}

// A new dispatch replaces its predecessor as soon as it exists. The
// history card separately decides whether the follow-up succeeded.
function replacedFailures(tasks: ReadonlyMap<string, DispatchSummary>): Set<string> {
  const replaced = new Set<string>()
  const link = (parent?: DispatchSummary, child?: DispatchSummary): void => {
    if (!parent || !child || parent.id === child.id || parent.status !== 'failed' ||
        parent.botId !== child.botId || parent.projectPath !== child.projectPath ||
        !isDispatchChat(parent.chat) || !isDispatchChat(child.chat) ||
        encodeDispatchChat(parent.chat) !== encodeDispatchChat(child.chat)) return
    replaced.add(parent.id)
  }
  for (const task of tasks.values()) {
    if (task.retryOf) link(tasks.get(task.retryOf), task)
    if (task.continuedByTaskId) link(task, tasks.get(task.continuedByTaskId))
  }
  return replaced
}

// Display-side twin of the host's send-time link (#148), for tasks
// already on disk without one (a normal send or queued brief that
// carried no designation when it started): Orca's dock rule drops
// a failure when a later dispatch of the SAME Task exists. Manta's
// same-work proof here is the item ledger — one item naming both
// the failed task and a later task (validated the way every other
// hop is: same bot/project/conversation, child not older) makes
// the later task that failure's successor, whatever its status.
// A shared worker alone proves nothing, and an unreadable ledger
// (items null) infers nothing: other work's failures stay.
function itemReplacedFailures(
  tasks: ReadonlyMap<string, DispatchSummary>,
  items: readonly (BotItemView | FailureItemFact)[]
): Set<string> {
  const replaced = new Set<string>()
  for (const item of items) {
    const linked = item.links
      .filter((link) => link.kind === 'dispatch')
      .map((link) => tasks.get(link.ref))
      .filter((task): task is DispatchSummary => task !== undefined)
    for (const parent of linked) {
      if (parent.status !== 'failed' || replaced.has(parent.id)) continue
      if (linked.some((child) => child.id !== parent.id && isLineageLink(parent, child))) {
        replaced.add(parent.id)
      }
    }
  }
  return replaced
}

export function dockFailures(
  botId: string, workers: readonly WorkerSummary[], history: readonly DispatchSummary[],
  acknowledged: (key: string) => boolean, now = Date.now(),
  // The bot item ledger facts (#133): a failure whose linked item
  // (through its retry lineage) is done/canceled is history, not a
  // dock failure. Null (ledger not loaded or unreadable) keeps every
  // failure — exclusion is proved, never assumed. Item views and
  // ledger rows both fit the fact shape.
  items?: readonly (BotItemView | FailureItemFact)[] | null
): Map<string, WorkerDockWorkerView[]> {
  const instances = new Map(workers.map(worker => [worker.id, worker]))
  const tasks = new Map(history.filter(task => !task.botId || task.botId === botId).map(task => [task.id, task]))
  // The list and the event feed may arrive in either order. A terminal
  // event wins over a delayed running snapshot of the same dispatch.
  for (const worker of workers) {
    const last = worker.lastTask
    if (!last || (last.botId && last.botId !== botId)) continue
    const existing = tasks.get(last.id)
    if (!existing || existing.status === 'running') tasks.set(last.id, last)
  }
  const replaced = replacedFailures(tasks)
  if (items) {
    for (const id of itemReplacedFailures(tasks, items)) replaced.add(id)
  }
  const lineage = failureLineageIndex([...tasks.values()])
  const rows = new Map<string, WorkerDockWorkerView[]>()
  for (const task of tasks.values()) {
    if (task.status !== 'failed' || task.discarded || !task.workerId || replaced.has(task.id)) continue
    // #133: a past failure of a completed/canceled item leaves the
    // dock count and the resume candidates; its record stays in
    // history untouched. Links are traced through the retry chain,
    // so a successor without its own item link still resolves to
    // the original task's closed item.
    if (items && failureClosedByItem(task, lineage, items)) continue
    const worker = instances.get(task.workerId)
    if (!worker || worker.status === 'discarded' || !isDispatchChat(worker.chat) ||
        (worker.botId && worker.botId !== botId)) continue
    if (task.chat ? encodeDispatchChat(task.chat) !== encodeDispatchChat(worker.chat)
      : worker.lastTask?.id !== task.id) continue
    const changedAt = Date.parse(task.finishedAt ?? task.createdAt)
    const expiresAt = changedAt + WORKER_DOCK_FAILURE_MS
    if (!(expiresAt > now)) continue
    const key = failureKey(botId, task, worker)
    if (acknowledged(key)) continue
    const failures = rows.get(worker.id) ?? []
    failures.push({
      id: worker.id, workerName: worker.workerName, projectName: worker.projectName,
      chat: worker.chat, status: 'idle', ask: false, queuedBriefs: 0,
      lastTaskStatus: 'failed', lastTaskText: task.task,
      failure: { key, taskId: task.id, expiresAt }, updatedAt: new Date(changedAt).toISOString()
    })
    rows.set(worker.id, failures)
  }
  return rows
}
