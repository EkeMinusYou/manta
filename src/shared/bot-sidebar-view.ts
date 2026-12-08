/**
 * Batch AK: the Bots section's sort/filter view, ported from Orca's
 * shared/bots/bot-sidebar-view.ts (the sidebar audit against the
 * owner's Orca screenshots). Orca's host-filter and hide-shared
 * choices ride its multi-host relay and are not part of the port —
 * Manta is single-host with no shared bots (BENCHMARK §36).
 */

export const BOT_SIDEBAR_SORT_CHOICES = [
  { value: 'manual', labelKey: '手動' },
  { value: 'smart', labelKey: 'エージェントのアクティビティ' },
  { value: 'recent', labelKey: '最近' },
  { value: 'name', labelKey: '名前' }
] as const

export type BotSidebarSort = (typeof BOT_SIDEBAR_SORT_CHOICES)[number]['value']

export type BotSidebarView = {
  sortBy: BotSidebarSort
  hidePausedBots: boolean
  hideSleepingBots: boolean
  hideSleepingWorkers: boolean
}

export const DEFAULT_BOT_SIDEBAR_VIEW: BotSidebarView = {
  sortBy: 'manual',
  hidePausedBots: false,
  hideSleepingBots: false,
  hideSleepingWorkers: false
}

const BOT_SIDEBAR_SORT_VALUES: readonly string[] = BOT_SIDEBAR_SORT_CHOICES.map(
  (choice) => choice.value
)

export function normalizeBotSidebarView(value: unknown): BotSidebarView {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_BOT_SIDEBAR_VIEW }
  }
  const record = value as Record<string, unknown>
  return {
    sortBy:
      typeof record.sortBy === 'string' && BOT_SIDEBAR_SORT_VALUES.includes(record.sortBy)
        ? (record.sortBy as BotSidebarSort)
        : DEFAULT_BOT_SIDEBAR_VIEW.sortBy,
    hidePausedBots: record.hidePausedBots === true,
    hideSleepingBots: record.hideSleepingBots === true,
    hideSleepingWorkers: record.hideSleepingWorkers === true
  }
}

export function countActiveBotSidebarFilters(view: BotSidebarView): number {
  let count = 0
  if (view.hidePausedBots) count += 1
  if (view.hideSleepingBots) count += 1
  if (view.hideSleepingWorkers) count += 1
  return count
}

/** The signals Orca's arrangement reads off each bot's home state. */
export type BotSidebarSignals = {
  /** The bot needs the owner (approval, question, auth, failure…). */
  attention: boolean
  unread: boolean
  /** A turn is running somewhere in the bot. */
  working: boolean
  /** Paused, or no live session and no recent activity. */
  asleep: boolean
  paused: boolean
  /** The bot the owner is looking at — never hidden by the filters. */
  open: boolean
  /** The bot's last activity, for the recent sort (0 = never). */
  lastActivityAt: number
  /** The bot's manual (stored) order. */
  manualIndex: number
}

function sidebarPriority(entry: BotSidebarSignals): number {
  if (entry.attention) return 0
  if (entry.unread) return 1
  if (entry.working) return 2
  return 3
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Orca's arrangeBotSidebarEntries: the hide filters drop rows (the
 * open bot always stays), then the chosen sort orders what is left.
 * `smart` groups by signal priority, then by recency inside a group;
 * ties everywhere fall back to the manual order, so the list never
 * reshuffles under the owner's hand.
 */
export function arrangeBotSidebarEntries<T extends { name: string }>(
  bots: readonly T[],
  signals: ReadonlyMap<string, BotSidebarSignals>,
  view: BotSidebarView
): T[] {
  const visible = bots.filter((bot) => {
    const signal = signals.get(bot.name)
    if (!signal || signal.open) {
      return true
    }
    if (view.hidePausedBots && signal.paused) {
      return false
    }
    if (view.hideSleepingBots && signal.asleep) {
      return false
    }
    return true
  })
  const decorated = visible.map((bot, index) => ({
    bot,
    signal: signals.get(bot.name),
    index
  }))
  const manualOf = (entry: (typeof decorated)[number]): number =>
    entry.signal?.manualIndex ?? entry.index
  decorated.sort((a, b) => {
    if (view.sortBy === 'name') {
      return compareText(a.bot.name, b.bot.name) || manualOf(a) - manualOf(b)
    }
    if (view.sortBy === 'recent') {
      return (
        (b.signal?.lastActivityAt ?? 0) - (a.signal?.lastActivityAt ?? 0) ||
        manualOf(a) - manualOf(b)
      )
    }
    if (view.sortBy === 'smart') {
      const priority =
        sidebarPriority(a.signal ?? FALLBACK_SIGNAL) - sidebarPriority(b.signal ?? FALLBACK_SIGNAL)
      if (priority !== 0) {
        return priority
      }
      return (
        (b.signal?.lastActivityAt ?? 0) - (a.signal?.lastActivityAt ?? 0) ||
        manualOf(a) - manualOf(b)
      )
    }
    return manualOf(a) - manualOf(b)
  })
  return decorated.map((entry) => entry.bot)
}

const FALLBACK_SIGNAL: BotSidebarSignals = {
  attention: false,
  unread: false,
  working: false,
  asleep: false,
  paused: false,
  open: false,
  lastActivityAt: 0,
  manualIndex: 0
}

/**
 * Batch AK: the chat tree's worker paging, Orca's shape
 * (CHAT_TREE_CAPS in its bot-sidebar-chats-tree-model): running
 * workers always show; finished workers show 2 at first; each
 * "show more" step raises the limit by 8, and a step that would
 * leave a single worker hidden shows that one too. The label
 * counts what the next step actually adds — never the whole
 * hidden remainder (Manta previously labelled it with the total).
 */
export const BOT_TREE_WORKER_CAPS = { finishedShown: 2, step: 8 } as const

export type BotTreeWorkerWindow<T> = {
  shown: T[]
  hiddenCount: number
  /** How many the next "show more" step adds (0 when nothing hides). */
  nextStepCount: number
}

export function botTreeWorkerWindow<T>(
  workers: readonly T[],
  isRunning: (worker: T) => boolean,
  extraSteps: number
): BotTreeWorkerWindow<T> {
  const liveCount = workers.filter(isRunning).length
  const limitFor = (steps: number): number => {
    let limit =
      liveCount + BOT_TREE_WORKER_CAPS.finishedShown + Math.max(0, steps) * BOT_TREE_WORKER_CAPS.step
    // A step that would leave exactly one worker hidden shows it too.
    if (workers.length - limit === 1) {
      limit = workers.length
    }
    return Math.min(limit, workers.length)
  }
  const shown = workers.slice(0, limitFor(extraSteps))
  const hiddenCount = workers.length - shown.length
  const nextStepCount =
    hiddenCount > 0 ? limitFor(extraSteps + 1) - shown.length : 0
  return { shown, hiddenCount, nextStepCount }
}
