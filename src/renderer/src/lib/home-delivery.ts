import type { ChatItem } from '../App'
import type { JournalMessage } from '../types'

export type DeliveryNotice =
  | { kind: 'worker'; names: string[] }
  | { kind: 'item'; number?: number; title?: string }
  | { kind: 'schedule'; name: string }
  | { kind: 'continue' }

type Delivery = Omit<JournalMessage, 'role' | 'at'> & { at?: string }

// The provider receives all of these as inputs. Only the owner gets a
// user bubble. In particular, never infer the sender from pasted prose.
function deliveryNotice(input: Delivery): DeliveryNotice | undefined {
  const worker = input.workerWakeName || input.workerWakeId
  if (worker) return { kind: 'worker', names: [worker] }
  if (input.itemWakeUid || input.itemWakeNumber !== undefined) {
    return { kind: 'item', number: input.itemWakeNumber, title: input.itemWakeTitle }
  }
  const schedule = input.scheduleName || input.scheduleId
  if (schedule) return { kind: 'schedule', name: schedule }
  if (input.autoContinue) return { kind: 'continue' }
  return undefined
}

/** Append to a fresh history array or a shallow copy of live rows. Main
 * records each worker separately even when they share one provider turn.
 * Keep one expandable row and one streaming target for that batch. */
export function appendDelivery(rows: ChatItem[], input: Delivery, live: boolean): void {
  const notice = deliveryNotice(input)
  if (notice?.kind === 'worker' && input.turnId) {
    const index = rows.length - (live ? 2 : 1)
    const previous = rows[index]
    const tail = rows.at(-1)
    if (
      previous?.kind === 'message' &&
      previous.notice?.kind === 'worker' &&
      previous.turnId === input.turnId &&
      (!live || (tail?.kind === 'message' && tail.role === 'assistant' && tail.text === ''))
    ) {
      rows[index] = {
        ...previous,
        text: previous.text + '\n' + input.text,
        notice: { kind: 'worker', names: [...previous.notice.names, ...notice.names] }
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
  if (live) rows.push({ kind: 'message', role: 'assistant', text: '' })
}
