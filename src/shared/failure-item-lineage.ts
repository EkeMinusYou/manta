/**
 * Whether a failed dispatch's linked bot items (案件) are all
 * closed (#133): a failure whose item is done or canceled is
 * history, not a resume candidate — but only the item LEDGER's
 * explicit `dispatch:` links count, never a `#number` mentioned
 * in the brief text.
 *
 * The link is traced through the legitimate retry lineage: the
 * candidate task itself, then its ancestors via `retryOf` (a
 * --retry-of successor on a NEW worker usually carries no item
 * link of its own — the original task does) and via the reverse
 * `continuedByTaskId` stamp a predecessor carries. Every hop is
 * validated the way the dock and the lineage view validate a
 * successor (same bot when both records name one, same project,
 * same dispatch conversation, child not older than parent); a
 * hop that fails validation stops the walk, so the failure stays
 * visible instead of being silently dropped.
 *
 * Evidence is fail-closed: `unknown` (the ledger could not be
 * read) and `open` (any linked item still planned / working /
 * waiting / needs_you, or with a question waiting) both read as
 * "keep the failure". Only `closed` — at least one linked item
 * and every linked item done or canceled with no question
 * waiting — excludes the failure from the dock count and from
 * resume candidates. The failure RECORD itself is never touched:
 * history stays exactly as it was.
 */
import {
  encodeDispatchChat,
  isDispatchChat,
  type DispatchChat
} from './dispatch-chat'

/** The dispatch facts a lineage hop needs (both record shapes fit). */
export interface FailureLineageTaskFact {
  id: string
  workerId?: string
  botId?: string
  projectPath?: string
  chat?: DispatchChat
  createdAt?: string
  retryOf?: string
  continuedByTaskId?: string
}

/** One ledger row as the resolver needs it (items.ts / BotItemView fit). */
export interface FailureItemFact {
  status: string
  /** A parked question; any non-null value counts as waiting. */
  question?: unknown
  links: readonly { kind: string; ref: string }[]
}

export type FailureItemEvidence = 'closed' | 'open' | 'none' | 'unknown'

/**
 * Whether `parent` -> `child` is a legitimate explicit lineage
 * hop: the two records name the same bot (when both do), the same
 * project (when both do), the same dispatch conversation, and
 * the child is not older than the parent. A record missing the
 * conversation that decides the hop cannot prove it.
 */
export function isLineageLink(
  parent: FailureLineageTaskFact,
  child: FailureLineageTaskFact
): boolean {
  if (parent.id === child.id) return false
  if (parent.botId && child.botId && parent.botId !== child.botId) return false
  if (parent.projectPath && child.projectPath &&
      parent.projectPath !== child.projectPath) return false
  if (!isDispatchChat(parent.chat) || !isDispatchChat(child.chat) ||
      encodeDispatchChat(parent.chat) !== encodeDispatchChat(child.chat)) return false
  if (parent.createdAt && child.createdAt && child.createdAt < parent.createdAt) return false
  return true
}

/** The by-id map and the reverse `continuedByTaskId` index over one task set. */
export interface FailureLineageIndex {
  byId: Map<string, FailureLineageTaskFact>
  /** child task id -> the predecessor task naming it in `continuedByTaskId`. */
  predecessorOf: Map<string, FailureLineageTaskFact>
}

export function failureLineageIndex(
  tasks: readonly FailureLineageTaskFact[]
): FailureLineageIndex {
  const byId = new Map<string, FailureLineageTaskFact>()
  const predecessorOf = new Map<string, FailureLineageTaskFact>()
  for (const task of tasks) {
    if (!byId.has(task.id)) byId.set(task.id, task)
    if (task.continuedByTaskId && !predecessorOf.has(task.continuedByTaskId)) {
      predecessorOf.set(task.continuedByTaskId, task)
    }
  }
  return { byId, predecessorOf }
}

/**
 * The dispatch refs a candidate failure's item links may name:
 * its own task/worker ids plus every validated ancestor's. The
 * walk is upward only (retryOf / continuedByTaskId predecessors),
 * cycle-safe, and stops at the first hop that cannot be proven.
 */
export function failureLineageRefs(
  candidate: FailureLineageTaskFact,
  index: FailureLineageIndex
): Set<string> {
  const refs = new Set<string>()
  const seen = new Set<string>()
  const stack: FailureLineageTaskFact[] = [candidate]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (seen.has(current.id)) continue
    seen.add(current.id)
    refs.add(current.id)
    if (current.workerId) refs.add(current.workerId)
    const parents: FailureLineageTaskFact[] = []
    if (current.retryOf) {
      const parent = index.byId.get(current.retryOf)
      if (parent) parents.push(parent)
    }
    const predecessor = index.predecessorOf.get(current.id)
    if (predecessor && predecessor.id !== current.retryOf) {
      parents.push(predecessor)
    }
    for (const parent of parents) {
      if (!seen.has(parent.id) && isLineageLink(parent, current)) {
        stack.push(parent)
      }
    }
  }
  return refs
}

/**
 * Resolve a candidate failure's linked-item evidence. `items`
 * null means the ledger could not be read (`unknown` — keep the
 * failure); an empty list is a readable ledger with no links
 * (`none` — also keep it, this helper only ever proves `closed`).
 */
export function failureItemEvidence(
  candidate: FailureLineageTaskFact,
  index: FailureLineageIndex,
  items: readonly FailureItemFact[] | null
): FailureItemEvidence {
  if (items === null) return 'unknown'
  const refs = failureLineageRefs(candidate, index)
  const linked = items.filter((item) =>
    item.links.some((link) => link.kind === 'dispatch' && refs.has(link.ref)))
  if (linked.length === 0) return 'none'
  const open = (item: FailureItemFact): boolean =>
    item.question != null || (item.status !== 'done' && item.status !== 'canceled')
  return linked.some(open) ? 'open' : 'closed'
}

/** True exactly when every item linked through the lineage is closed (#133). */
export function failureClosedByItem(
  candidate: FailureLineageTaskFact,
  index: FailureLineageIndex,
  items: readonly FailureItemFact[] | null
): boolean {
  return failureItemEvidence(candidate, index, items) === 'closed'
}
