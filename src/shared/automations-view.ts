// The top-level Automations view's list logic (batch AV; sweep
// SW-14): Orca's automation list filter/search (automation-list-view
// / automation-list-search) reduced to Manta's schedule store, plus
// the cross-bot run-history merge behind the 実行 tab. Structural
// types only: the renderer's BotScheduleListing /
// BotScheduleRunListing satisfy them without imports from the main
// process (the panel-automations convention).

/** The schedule fields the list filter and search read. */
export interface AutomationScheduleLike {
  id: string
  name: string
  prompt: string
  enabled: boolean
  lastRunStatus: string | null
  nextRunAt: string | null
  createdAt: string
}

export interface AutomationListingLike {
  botName: string
  schedule: AutomationScheduleLike
}

/** Orca's AutomationListFilter, minus hosts/external rows. */
export type AutomationStatusFilter = 'all' | 'enabled' | 'paused'
export type AutomationLastRunFilter = 'all' | 'failed' | 'succeeded' | 'never'

export interface AutomationListFilterState {
  /** The one bot to show; null shows every bot. */
  botName: string | null
  status: AutomationStatusFilter
  lastRun: AutomationLastRunFilter
}

export const EMPTY_AUTOMATION_FILTER: AutomationListFilterState = {
  botName: null,
  status: 'all',
  lastRun: 'all'
}

/** How many filter dimensions are off their default (the button's badge). */
export function automationFilterCount(filter: AutomationListFilterState): number {
  return (
    (filter.botName !== null ? 1 : 0) +
    (filter.status !== 'all' ? 1 : 0) +
    (filter.lastRun !== 'all' ? 1 : 0)
  )
}

function lastRunMatches(filter: AutomationLastRunFilter, status: string | null): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'failed':
      return status === 'failed'
    case 'succeeded':
      return status === 'done'
    case 'never':
      return status === null
  }
}

/**
 * Orca's search fields at Manta's scale: the name, the owning bot,
 * and the prompt's first 2,048 characters (Orca's documented cap —
 * a prompt is one turn's instruction, and the tail is not indexed).
 */
export const AUTOMATION_SEARCH_PROMPT_CAP = 2048

export function automationMatchesQuery(
  listing: AutomationListingLike,
  normalizedQuery: string
): boolean {
  if (!normalizedQuery) return true
  const { schedule } = listing
  return (
    schedule.name.toLowerCase().includes(normalizedQuery) ||
    listing.botName.toLowerCase().includes(normalizedQuery) ||
    schedule.prompt.slice(0, AUTOMATION_SEARCH_PROMPT_CAP).toLowerCase().includes(normalizedQuery)
  )
}

/**
 * The 自動化 tab's rows: the bot filter, then Orca's status/last-run
 * filter, then the search query; display order is next firing first
 * (paused and never-armed rows last), stable by creation inside a
 * group — the order the old per-bot page's groups implied, flattened.
 */
export function filterAutomationRows<T extends AutomationListingLike>(
  rows: readonly T[],
  filter: AutomationListFilterState,
  query: string
): T[] {
  const normalized = query.trim().toLowerCase()
  const kept = rows.filter(
    (row) =>
      (filter.botName === null || row.botName === filter.botName) &&
      (filter.status === 'all' ||
        (filter.status === 'enabled') === row.schedule.enabled) &&
      lastRunMatches(filter.lastRun, row.schedule.lastRunStatus) &&
      automationMatchesQuery(row, normalized)
  )
  return kept.sort((a, b) => {
    const rank = (row: T): number => {
      if (row.schedule.enabled && row.schedule.nextRunAt) return 0
      if (row.schedule.enabled) return 1
      return 2
    }
    const byRank = rank(a) - rank(b)
    if (byRank !== 0) return byRank
    const aNext = a.schedule.nextRunAt ?? ''
    const bNext = b.schedule.nextRunAt ?? ''
    if (aNext !== bNext) return aNext < bNext ? -1 : 1
    if (a.schedule.createdAt !== b.schedule.createdAt) {
      return a.schedule.createdAt < b.schedule.createdAt ? -1 : 1
    }
    return 0
  })
}

/** The run fields the 実行 tab renders. */
export interface AutomationRunLike {
  scheduleId: string
  name: string
  firedAt: string
  finishedAt?: string
  status: string
  detail?: string
  threadId?: string
  restartContinuation?: boolean
  continuedFromFiredAt?: string
}

export interface AutomationRunListingLike {
  botName: string
  runs: AutomationRunLike[]
}

export interface CrossBotRun {
  botName: string
  run: AutomationRunLike
}

/**
 * The 実行 tab's merge: every bot's finished/skipped firings in one
 * newest-first list. The 'corrupt' load marker is a per-file fact,
 * not a firing (its firedAt is empty), so it leaves the list and is
 * returned as a per-bot notice, the way the per-bot history surface
 * treats it.
 */
export function mergeScheduleRuns(
  listings: readonly AutomationRunListingLike[]
): { runs: CrossBotRun[]; corruptNotices: { botName: string; detail: string }[] } {
  const runs: CrossBotRun[] = []
  const corruptNotices: { botName: string; detail: string }[] = []
  for (const listing of listings) {
    for (const run of listing.runs) {
      if (run.status === 'corrupt') {
        corruptNotices.push({ botName: listing.botName, detail: run.detail ?? '' })
      } else {
        runs.push({ botName: listing.botName, run })
      }
    }
  }
  runs.sort((a, b) => {
    if (a.run.firedAt !== b.run.firedAt) return a.run.firedAt < b.run.firedAt ? 1 : -1
    if (a.botName !== b.botName) return a.botName < b.botName ? -1 : 1
    return 0
  })
  return { runs, corruptNotices }
}
