/**
 * Idle-item note for Home turns (#115): an In progress item nothing
 * runs for gets one short host note in the bot's next Home turn,
 * saying which items those are and what can be done about them.
 *
 * Ported from Orca's `bot-active-work.ts` (`nothingRuns` +
 * `botIdleItemsNote`, MIT; see THIRD-PARTY-NOTICES.md), adapted to
 * Manta's records:
 *
 * - Orca reads live state off the item's dressed links. Manta's
 *   links are bare `{kind, ref}` rows, so coverage is resolved here
 *   from the same records the link views use (dispatch rows,
 *   worker instances, parked prompts, gates and enabled
 *   schedules) — never from silence or elapsed time.
 * - A link naming a task (`dispatch:<task id>`) is covered only by
 *   that task's own lineage: the task running, a continuation or
 *   retry of it running (restart recovery and manual resume name
 *   their source; the lineage is followed transitively, with a
 *   cycle guard), a prompt parked on a lineage task, a pending
 *   gate naming a lineage task, or briefs queued behind the
 *   lineage task on its worker. A worker later reused for another
 *   item's task — running it, parked on its approval, holding its
 *   queued briefs — never covers this item again: item A's failed
 *   task stays idle even while its old worker runs item B.
 * - A link naming a worker itself (`dispatch:<worker id>`) is
 *   covered at worker level (running, a parked prompt, queued
 *   briefs, a pending gate incl. a held first task), because the
 *   worker is the linked entity. Any one link covering the item
 *   is enough, and an active automation link covers as in Orca.
 *   A running worker with no link to the item never covers it —
 *   the note says to link it if it is doing this work, which is
 *   Orca's handover hint in Manta's vocabulary.
 * - The note is derived fresh at every Home turn opening from the
 *   latest records (a long-lived session hears of changes without
 *   restarting; nothing polls between turns, and a bot with no
 *   In-progress candidate skips the execution reads entirely),
 *   but said once per item state: the memo remembers each item's
 *   last-said key (its newest event plus its lineage signature —
 *   the lineage tasks and their outcomes, an active automation;
 *   never worker-wide fields another item's work would move),
 *   recorded only once the note was handed
 *   to the session (`given()`), and only for the items the note
 *   actually named — items past the display cap stay unsaid and
 *   are named next turn. An item that leaves the idle set (its
 *   worker ran again) is forgotten, so returning to idle is said
 *   again even at the same key. A delivery the provider refuses
 *   (`retract()`, the Codex restore path) un-records the note so
 *   the restored delivery says it again, once. A batched delivery
 *   is one turn, so one note.
 * - This is a note only: it never writes the item, starts or stops
 *   a worker, or judges by how long something has been quiet.
 *   Snoozed items and items assigned to the owner are left alone
 *   (snoozing is the owner's "not now"; an owner-assigned item is
 *   the owner's to run). When execution state cannot be read at
 *   all, the provider stays silent rather than risk a false alarm
 *   (Orca's `unknown` worker counts as live for the same reason).
 */
import type { BotDefinition } from './bots'
import { botItemAssignee, isBotItemSnoozed, type BotItem } from './items'

/** The dispatch facts coverage needs (DispatchSummary subset). */
export interface IdleDispatchFact {
  id: string
  workerId?: string
  status: 'running' | 'done' | 'failed'
  discarded?: boolean
  finishedAt?: string
  createdAt?: string
  failure?: { kind: string }
  interruptedByRestart?: boolean
  continuedByTaskId?: string
  retryOf?: string
}

/** The worker-instance facts coverage needs (WorkerSummary subset). */
export interface IdleWorkerFact {
  id: string
  status: string
  stopped?: boolean
  queuedBriefs?: readonly unknown[]
  latestTaskId?: string
  resumableTaskId?: string
}

/** A parked worker prompt (approval or question waiting on the owner). */
export interface IdlePromptFact {
  taskId: string
  workerId: string
}

/** A decision gate fact: pending gates hold their worker's next task. */
export interface IdleGateFact {
  workerId: string
  status: string
  /** The task the gate was parked on, when it names one. */
  taskId?: string
  /** A gate holding a first task not yet begun, when it carries one. */
  pendingTask?: unknown
}

/** Everything coverage is judged from, read fresh for one turn. */
export interface IdleFacts {
  dispatches: readonly IdleDispatchFact[]
  workers: readonly IdleWorkerFact[]
  prompts: readonly IdlePromptFact[]
  gates: readonly IdleGateFact[]
  /** Ids of automations that still exist and are on (Orca's link.active). */
  activeAutomations: ReadonlySet<string>
}

/** Why nothing covers the item, in the words the note uses. */
export type IdleReason =
  | 'unlinked'
  | 'missing'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'interrupted'
  | 'usage-limit'

const IDLE_REASON_TEXT: Record<IdleReason, string> = {
  unlinked: 'no worker is linked to it',
  missing: 'its linked worker record is gone',
  completed: 'its last worker finished',
  failed: 'its last worker failed',
  stopped: 'its last worker was stopped',
  interrupted: 'its last worker was interrupted by a restart',
  'usage-limit': 'its last worker stopped on a usage limit'
}

/** An In progress item nothing runs for, with the key its note is deduped by. */
export interface BotIdleItem {
  number: number
  key: string
  reason: IdleReason
}

/**
 * A note for a turn, and what to record once the turn has it. `given`
 * records the note as delivered (only the items it named);
 * `retract`, when present, undoes that recording — delivery paths
 * that can refuse after `given` (the Codex restore refusal) call it
 * so the restored delivery says the note again, once.
 */
export interface BotTurnNote {
  text: string
  given: () => void
  retract?: () => void
}

const IDLE_MEMO_MAX = 500
/** How many idle items one note names before "and N more". */
const IDLE_NOTE_MAX_ITEMS = 12

interface Coverage {
  covered: boolean
  reason: IdleReason
  /** The linked-execution signature folded into the item's dedup key. */
  signature: string
}

function workerById(facts: IdleFacts, id: string | undefined): IdleWorkerFact | undefined {
  return id === undefined ? undefined : facts.workers.find((worker) => worker.id === id)
}

/**
 * A task link's lineage: the seeded tasks plus, transitively, every
 * continuation (`continuedByTaskId`) and retry/resume
 * (`retryOf` — restart continuations, manual resumes and decision
 * continuations all name their source there). Expansion runs even
 * for a seed whose record is gone (a retry may still name it), and
 * the visited set keeps a corrupt cycle finite.
 */
function lineageOf(
  byId: ReadonlyMap<string, IdleDispatchFact>,
  retriesOf: ReadonlyMap<string, readonly IdleDispatchFact[]>,
  seeds: Iterable<string>
): Map<string, IdleDispatchFact> {
  const seen = new Set<string>()
  const queue = [...seeds]
  const lineage = new Map<string, IdleDispatchFact>()
  while (queue.length > 0) {
    const id = queue.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    const row = byId.get(id)
    if (row) {
      lineage.set(id, row)
      if (row.continuedByTaskId && !seen.has(row.continuedByTaskId)) {
        queue.push(row.continuedByTaskId)
      }
    }
    for (const retry of retriesOf.get(id) ?? []) {
      if (!seen.has(retry.id)) queue.push(retry.id)
    }
  }
  return lineage
}

function latestOf(rows: readonly IdleDispatchFact[]): IdleDispatchFact | undefined {
  return [...rows].sort(
    (a, b) =>
      (b.finishedAt ?? b.createdAt ?? '').localeCompare(a.finishedAt ?? a.createdAt ?? '') ||
      (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
  )[0]
}

function taskStateText(dispatch: IdleDispatchFact): string {
  return (
    `${dispatch.id}:${dispatch.status}${dispatch.discarded ? ':discarded' : ''}` +
    `${dispatch.failure ? `:${dispatch.failure.kind}` : ''}` +
    `${dispatch.interruptedByRestart ? ':interrupted' : ''}` +
    `@${dispatch.finishedAt ?? dispatch.createdAt ?? ''}`
  )
}

/** Whether anything live covers this item, and (when not) why it went idle. */
function coverageOf(item: BotItem, facts: IdleFacts): Coverage {
  const byId = new Map(facts.dispatches.map((dispatch) => [dispatch.id, dispatch]))
  const retriesOf = new Map<string, IdleDispatchFact[]>()
  for (const dispatch of facts.dispatches) {
    if (!dispatch.retryOf) continue
    const rows = retriesOf.get(dispatch.retryOf) ?? []
    rows.push(dispatch)
    retriesOf.set(dispatch.retryOf, rows)
  }
  const dispatchLinks = item.links.filter((link) => link.kind === 'dispatch')
  const automationLinks = item.links.filter((link) => link.kind === 'automation')

  // Task links and worker links are different claims: a task link
  // pins the item to that task's lineage, a worker link pins it to
  // the worker itself. A ref is a task link when its record exists
  // OR when other records still name it as a task — a retry's
  // `retryOf`, a parked prompt's or a gate's `taskId` — even if the
  // task's own record is gone: the lineage walk starts from the
  // seed either way, so a running retry of a missing record (or a
  // prompt still parked on it) covers instead of false-warning.
  // Only a ref nothing names at all is dangling.
  const referencedTaskIds = new Set<string>()
  for (const dispatch of facts.dispatches) {
    if (dispatch.retryOf) referencedTaskIds.add(dispatch.retryOf)
  }
  for (const prompt of facts.prompts) referencedTaskIds.add(prompt.taskId)
  for (const gate of facts.gates) {
    if (gate.taskId) referencedTaskIds.add(gate.taskId)
  }
  const taskSeeds = new Set<string>()
  const workerLinkIds = new Set<string>()
  let dangling = 0
  for (const link of dispatchLinks) {
    if (byId.has(link.ref) || referencedTaskIds.has(link.ref)) {
      taskSeeds.add(link.ref)
    } else if (
      facts.workers.some((worker) => worker.id === link.ref) ||
      facts.dispatches.some((dispatch) => dispatch.workerId === link.ref)
    ) {
      workerLinkIds.add(link.ref)
    } else {
      dangling += 1
    }
  }

  const lineage = lineageOf(byId, retriesOf, taskSeeds)
  const lineageIds = new Set([...taskSeeds, ...lineage.keys()])
  const lineageRows = [...lineage.values()]
  const lineageWorkerIds = new Set<string>()
  for (const row of lineageRows) if (row.workerId) lineageWorkerIds.add(row.workerId)
  const linkedWorkers = [...workerLinkIds]
    .map((id) => workerById(facts, id))
    .filter((worker): worker is IdleWorkerFact => worker !== undefined)

  const coveredByTaskLineage =
    lineageRows.some(
      (dispatch) =>
        !dispatch.discarded &&
        (dispatch.status === 'running' ||
          facts.prompts.some((prompt) => prompt.taskId === dispatch.id))
    ) ||
    // A parked prompt naming a lineage task whose record is gone
    // still proves the task is waiting, not idle.
    facts.prompts.some((prompt) => lineageIds.has(prompt.taskId)) ||
    facts.gates.some(
      (gate) =>
        gate.status === 'pending' && gate.taskId !== undefined && lineageIds.has(gate.taskId)
    ) ||
    // Briefs queued behind a lineage task (it is the worker's
    // latest task) are this item's reservation; briefs queued
    // behind another item's task are not.
    facts.workers.some(
      (worker) =>
        lineageWorkerIds.has(worker.id) &&
        !worker.stopped &&
        worker.status !== 'discarded' &&
        worker.latestTaskId !== undefined &&
        lineageIds.has(worker.latestTaskId) &&
        (worker.queuedBriefs?.length ?? 0) > 0
    )

  const coveredByWorkerLink =
    linkedWorkers.some(
      (worker) =>
        !worker.stopped &&
        worker.status !== 'discarded' &&
        (worker.status === 'running' ||
          facts.prompts.some((prompt) => prompt.workerId === worker.id) ||
          (worker.queuedBriefs?.length ?? 0) > 0 ||
          facts.gates.some((gate) => gate.workerId === worker.id && gate.status === 'pending'))
    ) ||
    // The instance record is gone but a run on that worker is live.
    facts.dispatches.some(
      (dispatch) =>
        dispatch.workerId !== undefined &&
        workerLinkIds.has(dispatch.workerId) &&
        !dispatch.discarded &&
        dispatch.status === 'running'
    )

  const covered =
    coveredByTaskLineage ||
    coveredByWorkerLink ||
    automationLinks.some((link) => facts.activeAutomations.has(link.ref))

  // Tasks attributable to this item: its lineage, plus (for worker
  // links) the linked workers' tasks. Another item's task on a
  // formerly linked worker is never attributable through a task
  // link, so it moves neither the reason nor the signature.
  const attributable = new Map<string, IdleDispatchFact>()
  for (const row of lineageRows) attributable.set(row.id, row)
  for (const dispatch of facts.dispatches) {
    if (dispatch.workerId && workerLinkIds.has(dispatch.workerId)) {
      attributable.set(dispatch.id, dispatch)
    }
  }
  const attributableRows = [...attributable.values()]
  const latest = latestOf(attributableRows)

  // A stop counts against this item only when it stopped the
  // worker whose latest task is attributable here — a later stop
  // of the same worker under another item is not this item's stop.
  const stoppedApplies = (worker: IdleWorkerFact | undefined, taskId?: string): boolean =>
    worker !== undefined &&
    worker.stopped === true &&
    (worker.latestTaskId === undefined || taskId === undefined || worker.latestTaskId === taskId)

  // The dedup signature: what the attributable execution looked
  // like when last said. For task links it is the lineage tasks
  // alone — worker-wide fields (a resumable pointer, a stopped
  // flag) flip whenever the shared worker is reused for another
  // item, and must never re-say this item; a stop that matters
  // settles the lineage task itself, which is in the signature.
  // Unrelated work never enters it; elapsed quiet never does
  // either. (Worker links keep their worker fields: the worker is
  // the linked entity there, and the memo forgets the item while
  // it is covered in any case.)
  const signature = JSON.stringify({
    tasks: lineageRows.map(taskStateText).sort(),
    seeds: [...taskSeeds].sort(),
    dangling,
    workers: linkedWorkers
      .map(
        (worker) =>
          `${worker.id}:${worker.status}${worker.stopped ? ':stopped' : ''}` +
          `@${worker.latestTaskId ?? ''}:${latestOf(attributableRows.filter((d) => d.workerId === worker.id))?.id ?? ''}`
      )
      .sort(),
    automation: automationLinks
      .map((link) => `${link.ref}:${facts.activeAutomations.has(link.ref) ? 'active' : 'off'}`)
      .sort()
  })

  if (covered) return { covered, reason: 'failed', signature }
  let reason: IdleReason
  if (dispatchLinks.length === 0) {
    reason = 'unlinked'
  } else if (attributableRows.length === 0 && linkedWorkers.length === 0) {
    reason = 'missing'
  } else {
    const latestWorker = latest
      ? workerById(facts, latest.workerId)
      : linkedWorkers.find((worker) => worker.stopped)
    if (stoppedApplies(latestWorker, latest?.id)) {
      reason = 'stopped'
    } else if (!latest) {
      // A linked worker with no attributable task at all.
      reason = 'completed'
    } else if (latest.discarded) {
      reason = 'missing'
    } else if (latest.status === 'failed' && latest.interruptedByRestart) {
      reason = 'interrupted'
    } else if (latest.status === 'failed' && latest.failure?.kind === 'usage_limit') {
      reason = 'usage-limit'
    } else if (latest.status === 'failed') {
      reason = 'failed'
    } else {
      reason = 'completed'
    }
  }
  return { covered, reason, signature }
}

/**
 * The In progress items nothing runs for, each with its dedup key:
 * the item's newest event plus its attributable-execution
 * signature, so the item moving or its lineage settling again
 * re-says it, and nothing else does.
 */
export function botIdleItems(
  items: readonly BotItem[],
  facts: IdleFacts,
  now: number
): BotIdleItem[] {
  const idle: BotIdleItem[] = []
  for (const item of [...items].sort((a, b) => a.number - b.number)) {
    if (item.status !== 'working') continue
    if (isBotItemSnoozed(item, now)) continue
    if (botItemAssignee(item).kind === 'owner') continue
    const coverage = coverageOf(item, facts)
    if (coverage.covered) continue
    idle.push({
      number: item.number,
      reason: coverage.reason,
      key: JSON.stringify([item.lastEventId, item.status, coverage.signature])
    })
  }
  return idle
}

/**
 * The note for the idle items this bot hasn't heard of in their
 * current state; null when none. Items no longer idle are forgotten
 * as they are read, so an item whose worker ran again and came back
 * idle is said again even at the same key. `given()` records only
 * the items this note named (past the display cap, the rest are
 * named next turn); `retract()` un-records exactly those.
 */
export function botIdleItemsNote(
  memo: Map<string, Map<number, string>>,
  botKey: string,
  idle: readonly BotIdleItem[]
): BotTurnNote | null {
  const said = memo.get(botKey) ?? new Map<number, string>()
  const idleNumbers = new Set(idle.map((item) => item.number))
  for (const number of [...said.keys()]) {
    if (!idleNumbers.has(number)) said.delete(number)
  }
  if (memo.has(botKey) || said.size > 0) memo.set(botKey, said)
  const fresh = idle.filter((item) => said.get(item.number) !== item.key)
  if (fresh.length === 0) return null
  const shown = fresh.slice(0, IDLE_NOTE_MAX_ITEMS)
  const more = fresh.length - shown.length
  const itemArg = fresh.length === 1 ? String(fresh[0]!.number) : '<n>'
  const fix =
    `start the work with a worker (or follow up with its worker), set Waiting with what wakes you, ` +
    `or set Needs you. If a worker is already running this work unlinked, link it with ` +
    `\`manta orchestration item-link --item ${itemArg} dispatch:<id>\` so it counts.`
  const clause = (item: BotIdleItem): string =>
    `#${item.number} (${IDLE_REASON_TEXT[item.reason]})`
  const text =
    fresh.length === 1
      ? `[Manta: Item ${fresh[0]!.number} is In progress but nothing is running for it (${IDLE_REASON_TEXT[fresh[0]!.reason]}): ${fix}]`
      : `[Manta: Items ${shown.map(clause).join(', ')}${more > 0 ? `, and ${more} more` : ''} ` +
        `are In progress but nothing is running for them: ${fix}]`
  const given = (): void => {
    const record = new Map(said)
    for (const item of shown) record.set(item.number, item.key)
    memo.delete(botKey)
    memo.set(botKey, record)
    if (memo.size > IDLE_MEMO_MAX) {
      memo.delete(memo.keys().next().value ?? '')
    }
  }
  const retract = (): void => {
    const record = memo.get(botKey)
    if (!record) return
    for (const item of shown) {
      if (record.get(item.number) === item.key) record.delete(item.number)
    }
  }
  return { text, given, retract }
}

export interface ItemIdleNoteDeps {
  items: (bot: BotDefinition) => readonly BotItem[]
  dispatches: (botName: string) => readonly IdleDispatchFact[]
  workers: (botName: string) => readonly IdleWorkerFact[]
  prompts: (botName: string) => readonly IdlePromptFact[]
  gates: (botName: string) => readonly IdleGateFact[]
  activeAutomations: (botName: string) => ReadonlySet<string>
  now?: () => number
}

/**
 * The host's per-bot idle-note provider, lent to the session
 * manager's Home deliveries (index.ts). Reads happen only when a
 * Home turn opens (no polling), and only the execution reads are
 * skipped when no item could be idle this turn; the memo is the
 * only state, and it records a note only once `given()` fires
 * (the session accepted the text). A read that throws yields no
 * note this turn — unreadable execution state is never evidence
 * that nothing runs.
 */
export class ItemIdleNotes {
  private memo = new Map<string, Map<number, string>>()
  private readonly nowFn: () => number

  constructor(private readonly deps: ItemIdleNoteDeps) {
    this.nowFn = deps.now ?? (() => Date.now())
  }

  noteFor(bot: BotDefinition): BotTurnNote | null {
    try {
      const now = this.nowFn()
      const botKey = bot.id || bot.name
      const items = this.deps.items(bot)
      const hasCandidate = items.some(
        (item) =>
          item.status === 'working' &&
          !isBotItemSnoozed(item, now) &&
          botItemAssignee(item).kind !== 'owner'
      )
      if (!hasCandidate) {
        // Still reconcile the memo (an item that ran again is
        // forgotten), but skip every execution read.
        return botIdleItemsNote(this.memo, botKey, [])
      }
      const facts: IdleFacts = {
        dispatches: this.deps.dispatches(bot.name),
        workers: this.deps.workers(bot.name),
        prompts: this.deps.prompts(bot.name),
        gates: this.deps.gates(bot.name),
        activeAutomations: this.deps.activeAutomations(bot.name)
      }
      const idle = botIdleItems(items, facts, now)
      return botIdleItemsNote(this.memo, botKey, idle)
    } catch {
      return null
    }
  }
}
