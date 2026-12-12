import type { ChatItem } from '../App'
import type { JournalMessage } from '../types'

export type DeliveryNotice =
  | { kind: 'worker'; names: string[]; dispatchId?: string }
  | { kind: 'item'; uid?: string; number?: number; title?: string }
  | { kind: 'schedule'; name: string }
  | { kind: 'continue' }

type Delivery = Omit<JournalMessage, 'role' | 'at'> & { at?: string }

// The provider receives all of these as inputs. Only the owner gets a
// user bubble. In particular, never infer the sender from pasted prose.
function deliveryNotice(input: Delivery): DeliveryNotice | undefined {
  const worker = input.workerWakeName || input.workerWakeId
  if (worker) return {
    kind: 'worker', names: [worker],
    ...(input.workerWakeTaskId ? { dispatchId: input.workerWakeTaskId } : {})
  }
  if (input.itemWakeUid || input.itemWakeNumber !== undefined) {
    return { kind: 'item', uid: input.itemWakeUid, number: input.itemWakeNumber, title: input.itemWakeTitle }
  }
  const schedule = input.scheduleName || input.scheduleId
  if (schedule) return { kind: 'schedule', name: schedule }
  if (input.autoContinue) return { kind: 'continue' }
  return undefined
}

/** Append to a fresh history array or a shallow copy of live rows. Main
 * records each worker separately even when they share one provider turn.
 * The first actual text delta creates the assistant row. */
export function appendDelivery(rows: ChatItem[], input: Delivery): void {
  const notice = deliveryNotice(input)
  if (notice?.kind === 'worker' && input.turnId) {
    const index = rows.length - 1
    const previous = rows[index]
    if (
      previous?.kind === 'message' &&
      previous.notice?.kind === 'worker' &&
      previous.turnId === input.turnId
    ) {
      rows[index] = {
        ...previous,
        text: previous.text + '\n' + input.text,
        notice: {
          kind: 'worker',
          names: [...previous.notice.names, ...notice.names],
          ...(notice.dispatchId && previous.notice.dispatchId === notice.dispatchId
            ? { dispatchId: notice.dispatchId } : {})
        }
      }
      return
    }
  }

  rows.push({
    kind: 'message',
    role: notice || input.hostTurn ? 'system' : 'user',
    text: input.text,
    at: input.at ?? new Date().toISOString(),
    ...(notice ? { notice } : {}),
    ...(input.turnId ? { turnId: input.turnId } : {}),
    ...(input.hostTurn ? { hostTurn: input.hostTurn } : {}),
    ...(input.steered && !notice && !input.hostTurn ? { steered: true } : {}),
    ...(input.attachments ? { attachments: input.attachments } : {})
  })
}

// Orca's event plan, limited to consecutive rows carrying one exact dispatch.
// Keep row indices stable for turn boundaries, unread markers and search.
type EventRow = ChatItem | { kind: 'toolrun' }
export function workerEventPlan(rows: readonly EventRow[], dispatches: ReadonlyMap<string, unknown>) {
  const hidden = new Set<number>()
  const merged = new Map<number, { dispatchId: string; reports: string[] }>()
  let previous: { index: number; dispatchId: string; reports: string[] } | undefined
  rows.forEach((row, index) => {
    const dispatchId = row.kind === 'worker' ? row.dispatchId
      : row.kind === 'message' && row.notice?.kind === 'worker' ? row.notice.dispatchId : undefined
    if (!dispatchId || !dispatches.has(dispatchId)) {
      previous = undefined
      return
    }
    const reports = previous?.dispatchId === dispatchId ? previous.reports : []
    if (row.kind === 'message') reports.push(row.text)
    if (previous?.dispatchId === dispatchId) {
      hidden.add(previous.index)
      merged.delete(previous.index)
      merged.set(index, { dispatchId, reports })
    }
    previous = { index, dispatchId, reports }
  })
  return { hidden, merged }
}
