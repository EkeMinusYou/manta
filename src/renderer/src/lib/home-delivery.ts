import type { ChatItem, DeliveryNotice } from './chat-item'
import type { JournalMessage } from '../types'

// DeliveryNotice lives with ChatItem (lib/chat-item.ts) so the chat
// row type does not depend on this module; re-exported here for the
// existing importers of either shape.
export type { DeliveryNotice }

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

/**
 * A journal stream as chat rows (the home history loader's mapping,
 * shared with side-chat threads in batch K): tool lines become tool
 * rows, a dispatch's lines fold into its card, the rest are messages
 * with their recorded tags.
 */
export function journalToChatItems(history: JournalMessage[]): ChatItem[] {
  const items: ChatItem[] = []
  const seenDispatches = new Set<string>()
  history.forEach((entry, index) => {
    if (entry.role === 'user') {
      appendDelivery(items, entry)
    } else if (entry.role === 'tool') {
      items.push({
        kind: 'tool',
        id: `history-${index}`,
        tool: entry.toolName ?? 'tool',
        summary: entry.text,
        ...((entry.toolOutput ?? entry.toolInput)
          ? { detail: entry.toolOutput ?? entry.toolInput }
          : {}),
        state: entry.failed ? 'failed' : 'completed',
        open: false
      })
    } else if (entry.role === 'worker') {
      if (entry.dispatchId) {
        if (seenDispatches.has(entry.dispatchId)) return
        seenDispatches.add(entry.dispatchId)
        items.push({ kind: 'worker', dispatchId: entry.dispatchId })
      } else {
        items.push({ kind: 'message', role: 'system', text: entry.text })
      }
    } else if (
      entry.role === 'assistant' &&
      !entry.scheduleResult &&
      items.length > 0 &&
      items[items.length - 1].kind === 'message' &&
      (items[items.length - 1] as { role?: string }).role === 'assistant' &&
      !(items[items.length - 1] as { scheduleResult?: boolean }).scheduleResult
    ) {
      // Coalesce (batch R, BUG 2): consecutive assistant records of
      // one turn — segments split by a steering boundary or an
      // interleaved flush — rebuild as the ONE message the live
      // transcript showed, never one bubble per record. The live
      // view concatenates raw, so the rebuild does the same. A
      // delivered schedule result (batch AH) is never part of a
      // coalesce, in either direction: it is another conversation's
      // output landing here, not this turn's text.
      const last = items[items.length - 1]
      if (last.kind === 'message') {
        items[items.length - 1] = { ...last, text: last.text + entry.text }
      }
    } else {
      items.push({
        kind: 'message',
        role: entry.role,
        text: entry.text,
        ...(entry.at ? { at: entry.at } : {}),
        ...(entry.scheduleName ? { scheduleName: entry.scheduleName } : {}),
        ...(entry.scheduleResult ? { scheduleResult: true } : {}),
        ...(entry.hostTurn ? { hostTurn: entry.hostTurn } : {}),
        ...(entry.kickoff ? { kickoff: true } : {}),
        ...(entry.memoryUpdated ? { memoryUpdated: entry.memoryUpdated } : {}),
        ...(entry.tidyUp ? { tidyUp: entry.tidyUp } : {}),
        ...(entry.steered ? { steered: true } : {}),
        ...(entry.attachments ? { attachments: entry.attachments } : {}),
        ...(entry.turnId ? { turnId: entry.turnId } : {}),
        ...(entry.turn ? { turnRecord: entry.turn } : {}),
        ...(entry.failureKind
          ? {
              failure: {
                kind: entry.failureKind,
                ...(entry.failureResetsAt ? { resetsAt: entry.failureResetsAt } : {})
              }
            }
          : {})
      })
    }
  })
  return items
}
