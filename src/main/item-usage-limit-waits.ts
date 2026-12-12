/**
 * Item usage-limit waits (batch BU, BE §G-16): an In progress item
 * whose every live worker stopped on its agent's usage limit waits
 * on the soonest reset, and goes back to In progress when the reset
 * passes.
 *
 * Ported from Orca's `bot-item-usage-limit-wait.ts`
 * (`BotItemUsageLimitWaits` + `moveItemsOnUsageLimits`), adapted to
 * Manta's architecture — the differences are structural, recorded in
 * BENCHMARK §80:
 *
 * - Orca reads its stops from the chat host's per-session status
 *   feed (`usageLimitContinue` per session, newest session of a
 *   lineage speaking). Manta has no such feed: a worker that hits
 *   its limit fails its dispatch, and the failure record
 *   (`DispatchRecord.failure`: kind `usage_limit` + `resetsAt`) IS
 *   the stop. A running dispatch blocks the wait; a failed-on-limit
 *   dispatch with a future reset is the cut; anything else (done,
 *   failed otherwise, missing, discarded) is not live work.
 * - Orca's `auto` (the host continues the session itself) is always
 *   false here: Manta has no worker auto-continue. The wait text is
 *   therefore always the reset form; the bot was already woken with
 *   the failure when the dispatch settled, and re-dispatch after the
 *   reset is its job.
 * - Orca's store is one per profile; Manta's is one per bot, so the
 *   pass scans every bot's store. The run/again/retry loop is
 *   Orca's, in synchronous form (Manta's store writes are sync file
 *   appends, so no promise serialisation is needed).
 * - The pass is gated the way Orca's is: a tick or recheck only runs
 *   while a stop is known (`hasCuts`, set when a dispatch settles
 *   on a limit and recomputed by each pass from the dispatch
 *   records) or a pass failed (`retry`). The boot pass is
 *   unconditional, like Orca's snapshot: a wait saved before a
 *   restart may outlive every stop.
 */
import type { BotDefinition } from './bots'
import { currentLocale, t } from './i18n'
import { type BotItem, ItemManager } from './items'
import {
  itemUsageLimitWaitText,
  type ItemUsageLimitCut
} from '../shared/item-usage-limit-wait'
import type { DispatchSummary } from './workers'

/** The agent's display label, mirroring the renderer's agentLabel table. */
const AGENT_LABELS = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  'opencode-go': 'OpenCode Go',
  antigravity: 'Antigravity'
} as const

export interface ItemUsageLimitWaitsDeps {
  listBots: () => BotDefinition[]
  items: ItemManager
  /** Live dispatch records for a bot (its link views' source of truth). */
  dispatches: (botName: string) => readonly DispatchSummary[]
  /** Clock, injectable for drivers. */
  now?: () => number
  /** The reader's locale for the wait text's date, injectable for drivers. */
  locale?: () => string
  /** The catalog translate, injectable for drivers. */
  translate?: (key: string, vars?: Record<string, string | number>) => string
}

/**
 * A dispatch's stop: 'blocked' while it still runs (a live worker
 * that is not stopped), a cut when it failed on its agent's usage
 * limit with a reset still ahead, null when it is no live work.
 */
function cutOfDispatch(
  dispatch: DispatchSummary,
  now: number
): ItemUsageLimitCut | 'blocked' | null {
  if (dispatch.discarded) return null
  if (dispatch.status === 'running') return 'blocked'
  if (dispatch.status !== 'failed') return null
  const failure = dispatch.failure
  if (!failure || failure.kind !== 'usage_limit' || !failure.resetsAt) return null
  const at = Date.parse(failure.resetsAt)
  if (Number.isNaN(at) || at <= now) return null
  return { agentLabel: AGENT_LABELS[dispatch.agent], at, auto: false }
}

export class ItemUsageLimitWaits {
  private hasCuts = false
  /** Retry a failed or stale pass on the next trigger, even with no stop left. */
  private retry = false
  private passing = false
  private pending = false
  private readonly nowFn: () => number
  private readonly localeFn: () => string
  private readonly translateFn: (key: string, vars?: Record<string, string | number>) => string

  constructor(private readonly deps: ItemUsageLimitWaitsDeps) {
    this.nowFn = deps.now ?? (() => Date.now())
    this.localeFn = deps.locale ?? (() => currentLocale())
    this.translateFn = deps.translate ?? t
  }

  /** A dispatch settled on its agent's usage limit: its items may wait from here. */
  noteDispatchSettled(task: DispatchSummary): void {
    if (
      task.status === 'failed' &&
      task.failure?.kind === 'usage_limit' &&
      task.failure.resetsAt
    ) {
      this.hasCuts = true
    }
  }

  /** A worker or an item changed: while any stop is known, its items are looked at again. */
  recheck(): void {
    if (!this.hasCuts && !this.retry) return
    this.run()
  }

  /** The scheduler's minute: a stop whose time has come ends even when nothing says so anew. */
  tick(now = this.nowFn()): void {
    if (!this.hasCuts && !this.retry) return
    this.run(now)
  }

  /** Boot: a wait saved before a restart may outlive every stop, so the first pass is unconditional. */
  boot(now = this.nowFn()): void {
    this.run(now)
  }

  /** One pass at a time; a trigger during one runs it again, and a failed pass is tried again at the next trigger, never in a loop. */
  private run(now = this.nowFn()): void {
    if (this.passing) {
      this.pending = true
      return
    }
    this.passing = true
    try {
      let again = true
      while (again) {
        again = false
        this.pending = false
        this.retry = false
        try {
          this.retry = this.runPass(now)
        } catch (error) {
          console.warn('[items] usage-limit wait failed', error)
          this.retry = true
        }
        again = this.pending
      }
    } finally {
      this.passing = false
    }
  }

  /**
   * Each In progress or Waiting item with workers waits or goes back
   * as its workers' stops say. Returns true when a write was stale
   * or failed, so the next trigger tries again.
   */
  private runPass(now: number): boolean {
    let stale = false
    let anyCut = false
    for (const bot of this.deps.listBots()) {
      const dispatches = this.deps.dispatches(bot.name)
      const byId = new Map(dispatches.map((dispatch) => [dispatch.id, dispatch]))
      const byWorker = new Map<string, DispatchSummary>()
      for (const dispatch of dispatches) {
        if (dispatch.workerId) byWorker.set(dispatch.workerId, dispatch)
      }
      for (const dispatch of dispatches) {
        // A real cut anywhere keeps the gate open, even on an item
        // that is not a candidate yet (a planned item whose worker
        // already stopped waits once it becomes In progress).
        const cut = cutOfDispatch(dispatch, now)
        if (cut !== null && cut !== 'blocked') anyCut = true
      }
      const candidates = new Map<string, BotItem>()
      for (const item of this.deps.items.listItems(bot)) {
        if (item.status === 'working' && item.links.some((link) => link.kind === 'dispatch')) {
          candidates.set(item.uid, item)
        }
      }
      for (const item of this.deps.items.usageLimitWaitItems(bot)) {
        candidates.set(item.uid, item)
      }
      for (const item of candidates.values()) {
        const entries: (ItemUsageLimitCut | undefined)[] = []
        for (const link of item.links) {
          if (link.kind !== 'dispatch') continue
          const dispatch = byId.get(link.ref) ?? byWorker.get(link.ref)
          if (!dispatch) continue
          const cut = cutOfDispatch(dispatch, now)
          if (cut === 'blocked') entries.push(undefined)
          else if (cut) entries.push(cut)
        }
        const text = itemUsageLimitWaitText(entries, this.translateFn, this.localeFn())
        if (
          (item.status === 'working' && text === null) ||
          (item.status === 'waiting' && text !== null && item.wait?.text === text)
        ) {
          continue
        }
        try {
          const result = this.deps.items.usageLimitWait(bot, item.uid, text, item.version)
          if (result === 'stale') stale = true
        } catch (error) {
          console.warn('[items] usage-limit wait failed', error)
          stale = true
        }
      }
    }
    this.hasCuts = anyCut
    return stale
  }
}
