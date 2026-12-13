import { itemChatReference } from '../../../shared/item-comment'
import type { ChatItem } from './chat-item'
import type { BotItemDetail, BotItemView, DispatchSummary } from '../types'

type Event = BotItemDetail['events'][number]
type Activity = { id: string; at: number } & (
  | { kind: 'event'; event: Event }
  | { kind: 'chat'; owner: boolean; text: string }
  | { kind: 'started' | 'finished'; task: DispatchSummary }
)

/** The prompt fields an item's worker-approval lookup needs (#61). */
export interface ItemWorkerApprovalAsk {
  taskId?: string
  workerId?: string
  /** Absent on a single-bot panel's asks; scopes merged (group) boards. */
  botName?: string
}

/**
 * The pending worker-approval asks that belong to an item (#61): the
 * prompt's task or worker is named by the item's dispatch links, or is
 * a related task record (a link naming the worker reaches its tasks).
 * An ask naming another bot never matches a merged board's item.
 */
export function itemWorkerApprovals<T extends ItemWorkerApprovalAsk>(
  item: BotItemView,
  tasks: DispatchSummary[],
  asks: readonly T[],
  ownerName?: string
): T[] {
  const refs = new Set(
    item.links.filter((link) => link.kind === 'dispatch').map((link) => link.ref)
  )
  for (const task of relatedTasks(item, tasks)) {
    refs.add(task.id)
    if (task.workerId) refs.add(task.workerId)
  }
  return asks.filter(
    (ask) =>
      (!ownerName || !ask.botName || ask.botName === ownerName) &&
      ((ask.taskId !== undefined && refs.has(ask.taskId)) ||
        (ask.workerId !== undefined && refs.has(ask.workerId)))
  )
}

// Link targets can name either a task or a persistent worker. One task can
// be reachable by both. Never associate other bots' tasks by title.
export function relatedTasks(item: BotItemView, tasks: DispatchSummary[]) {
  const refs = new Set(item.links.filter((link) => link.kind === 'dispatch').map((link) => link.ref))
  return tasks.filter(
    (task) => !task.discarded && (refs.has(task.id) || (task.workerId && refs.has(task.workerId)))
  )
}

// Project the two existing journals and the dispatch records at read time.
// In particular, an item wake is a delivery receipt, never a second comment.
export function itemActivity(
  item: BotItemView,
  events: Event[],
  tasks: DispatchSummary[],
  messages: ChatItem[]
): Activity[] {
  const rows = new Map<string, Activity>()
  const add = (row: Activity): void => {
    if (Number.isFinite(row.at)) rows.set(row.id, row)
  }
  const comments = new Map<string, number[]>()
  for (const event of events) {
    const link = event.data.link as { kind?: string; ref?: string } | undefined
    if (
      event.kind === 'linked' &&
      link?.kind === 'dispatch' &&
      tasks.some((task) => task.id === link.ref || task.workerId === link.ref)
    )
      continue
    if (event.kind === 'commented' && typeof event.data.text === 'string') {
      const text = event.data.text.trim()
      const quoted = text.match(/^You said in chat:\s*(.+)$/s)
      const key = quoted ? 'owner:' + quoted[1] : (event.actor.kind === 'owner' ? 'owner:' : 'bot:') + text
      const times = comments.get(key) ?? []
      times.push(event.at)
      comments.set(key, times)
    }
    add({ kind: 'event', event, id: event.id, at: event.at })
  }
  for (const task of tasks) {
    add({ kind: 'started', task, id: 'start:' + task.id, at: Date.parse(task.createdAt) })
    if (task.finishedAt && task.status !== 'running') {
      add({ kind: 'finished', task, id: 'end:' + task.id, at: Date.parse(task.finishedAt) })
    }
  }
  let replying = false
  for (const [index, message] of messages.entries()) {
    if (message.kind !== 'message') continue
    const { notice, text, role } = message
    if (notice || message.hostTurn || message.turnRecord || message.scheduleResult) {
      replying =
        notice?.kind === 'item' && (notice.uid ? notice.uid === item.uid : notice.number === item.number)
      continue
    }
    if (role === 'system') continue
    const at = Date.parse(message.at ?? '')
    const owner = role === 'user'
    // Only an explicit leading item reference, never a PR number in prose.
    const ref = itemChatReference(text)
    if (owner || ref !== null) replying = ref === item.number
    if (!replying || at < item.createdAt || !text.trim()) continue
    const key = (owner ? 'owner:' : 'bot:') + text.trim()
    // Consume only one matching echo. Repeating the same words later is a new message.
    const times = comments.get(key)
    const echo = times?.findIndex((time) => Math.abs(time - at) < 60_000) ?? -1
    if (times && echo >= 0) {
      times.splice(echo, 1)
      continue
    }
    add({ kind: 'chat', owner, text, at, id: 'chat:' + at + ':' + index })
  }
  return [...rows.values()].sort((a, b) => a.at - b.at)
}
