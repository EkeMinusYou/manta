import { encodeDispatchChat, isDispatchChat } from '../../../shared/dispatch-chat'
import type { DispatchSummary } from '../types'

/**
 * The latest-state view of an explicit resume lineage (#94):
 * - `resuming` — a failed task whose explicit successor (its
 *   `retryOf` child, or the task its `continuedByTaskId` names) is
 *   still running: the failure is history under a live retry, not
 *   the latest state;
 * - `superseded` — the latest explicit successor already failed
 *   too: that successor's own card is the failure to show;
 * - `indeterminate` — the lineage cannot be told apart: the boot
 *   settle flagged the record `needsConfirmation`, or it names a
 *   continuation that is not in the list and no explicit successor
 *   exists. Shown as 要確認, never silently recovered.
 * Only explicit links count, validated the way the dock validates
 * them (same bot, project and conversation); an unrelated follow-up
 * on the same worker links nothing.
 */
export function dispatchLineageStates(tasks: DispatchSummary[]): {
  resuming: Set<string>
  superseded: Set<string>
  indeterminate: Set<string>
} {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const successor = new Map<string, DispatchSummary>()
  const consider = (parent: DispatchSummary | undefined, child: DispatchSummary | undefined): void => {
    if (!parent || !child || parent.id === child.id || parent.status !== 'failed' ||
        child.createdAt < parent.createdAt) return
    if (parent.botId && child.botId && parent.botId !== child.botId) return
    if (parent.projectPath !== child.projectPath) return
    if (!isDispatchChat(parent.chat) || !isDispatchChat(child.chat) ||
        encodeDispatchChat(parent.chat) !== encodeDispatchChat(child.chat)) return
    const current = successor.get(parent.id)
    if (!current || child.createdAt > current.createdAt ||
        (child.createdAt === current.createdAt && child.id > current.id)) {
      successor.set(parent.id, child)
    }
  }
  for (const task of tasks) {
    if (task.retryOf) consider(byId.get(task.retryOf), task)
    if (task.continuedByTaskId) consider(task, byId.get(task.continuedByTaskId))
  }
  const resuming = new Set<string>()
  const superseded = new Set<string>()
  const indeterminate = new Set<string>()
  for (const task of tasks) {
    if (task.status !== 'failed') continue
    const next = successor.get(task.id)
    if (next?.status === 'running') {
      resuming.add(task.id)
    } else if (next?.status === 'failed') {
      superseded.add(task.id)
    } else if (!next && (task.needsConfirmation ||
        (task.continuedByTaskId && !byId.has(task.continuedByTaskId)))) {
      indeterminate.add(task.id)
    }
  }
  return { resuming, superseded, indeterminate }
}
