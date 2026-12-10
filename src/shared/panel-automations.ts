// The Bot panel's Upcoming rows (batch AR): the tidy-up built-in, the
// look-around built-in (batch BG), the bot's automations as
// actionable cards, and waits — Orca's BotUpcomingSection model
// (bot-automation-card.ts) reduced to Manta's schedule store.
// Structural types only: the renderer's ScheduleSummary and the
// upkeep view satisfy them without imports from the main process.

/** How many automation rows the panel shows before its footer. */
export const PANEL_AUTOMATION_CAP = 5

export interface PanelScheduleLike {
  id: string
  enabled: boolean
  lastRunStatus: string | null
  nextRunAt: string | null
  trigger: { kind: string }
  createdAt: string
}

export type PanelAutomationRow<S extends PanelScheduleLike> =
  | { kind: 'tidy-up'; key: 'tidy-up'; on: boolean }
  | { kind: 'look-around'; key: 'look-around'; on: boolean }
  | { kind: 'automation'; key: string; schedule: S; nextAt: number | null }
  | { kind: 'wait'; key: string; schedule: S; nextAt: number }

function rankOf<S extends PanelScheduleLike>(schedule: S): number {
  if (schedule.lastRunStatus === 'failed') return 0
  if (schedule.lastRunStatus === 'running') return 1
  if (schedule.enabled && schedule.nextRunAt) return 2
  if (schedule.enabled) return 3
  return 4
}

/**
 * The panel's automation rows in display order: the tidy-up built-in
 * first (when the bot has the upkeep model), the look-around built-in
 * next (when the bot's agent can look around), then automations ranked
 * trouble → running → next fire → on without a next → off (stable by
 * creation inside a rank), then waits by their moment. A `once`
 * schedule still ahead of its moment is a wait, not an automation.
 */
export function panelAutomationRows<S extends PanelScheduleLike>(
  schedules: readonly S[],
  upkeepOn: boolean | null,
  now: number,
  lookAroundOn: boolean | null = null
): PanelAutomationRow<S>[] {
  const waits: { schedule: S; nextAt: number }[] = []
  const automations: S[] = []
  for (const schedule of schedules) {
    const nextAt = schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : NaN
    if (
      schedule.trigger.kind === 'once' &&
      schedule.enabled &&
      schedule.lastRunStatus !== 'running' &&
      !Number.isNaN(nextAt) &&
      nextAt > now
    ) {
      waits.push({ schedule, nextAt })
    } else {
      automations.push(schedule)
    }
  }
  const ordered = [...automations].sort((a, b) => {
    const rank = rankOf(a) - rankOf(b)
    if (rank !== 0) return rank
    if (rankOf(a) === 2) {
      return Date.parse(a.nextRunAt!) - Date.parse(b.nextRunAt!)
    }
    return a.createdAt.localeCompare(b.createdAt)
  })
  const rows: PanelAutomationRow<S>[] = []
  if (upkeepOn !== null) rows.push({ kind: 'tidy-up', key: 'tidy-up', on: upkeepOn })
  if (lookAroundOn !== null) rows.push({ kind: 'look-around', key: 'look-around', on: lookAroundOn })
  for (const schedule of ordered) {
    rows.push({
      kind: 'automation',
      key: schedule.id,
      schedule,
      nextAt: schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : null
    })
  }
  waits.sort((a, b) => a.nextAt - b.nextAt)
  for (const wait of waits) {
    rows.push({ kind: 'wait', key: wait.schedule.id, schedule: wait.schedule, nextAt: wait.nextAt })
  }
  return rows
}

/**
 * The rows the panel renders: built-ins and waits always show; only
 * automation rows fold past the cap. Returns the visible rows and how
 * many automations the section holds in total (the footer's count).
 */
export function visiblePanelAutomationRows<S extends PanelScheduleLike>(
  rows: readonly PanelAutomationRow<S>[]
): {
  visible: PanelAutomationRow<S>[]
  automationTotal: number
  pausedCount: number
  folds: boolean
} {
  const automationRows = rows.filter((row) => row.kind === 'automation')
  const automationTotal = automationRows.length
  const pausedCount = automationRows.filter((row) => !row.schedule.enabled).length
  if (automationTotal <= PANEL_AUTOMATION_CAP) {
    return { visible: [...rows], automationTotal, pausedCount, folds: false }
  }
  let kept = 0
  const visible = rows.filter((row) => {
    if (row.kind !== 'automation') return true
    kept += 1
    return kept <= PANEL_AUTOMATION_CAP
  })
  return { visible, automationTotal, pausedCount, folds: true }
}

const MINUTE_MS = 60_000

function daysAhead(at: number, now: number): number {
  const from = new Date(now)
  from.setHours(0, 0, 0, 0)
  const to = new Date(at)
  to.setHours(0, 0, 0, 0)
  return Math.round((to.getTime() - from.getTime()) / 86_400_000)
}

/**
 * A panel automation row's next run in Orca's short form: a narrow
 * relative time under an hour, an hour-only or clock time today, a
 * weekday plus time tomorrow, a weekday within the week, then a date.
 */
export function upcomingShort(at: number, now = Date.now(), locale = 'ja-JP'): string {
  const ahead = at - now
  if (ahead < 60 * MINUTE_MS) {
    return new Intl.RelativeTimeFormat(locale, {
      numeric: 'always',
      style: 'narrow'
    }).format(Math.min(59, Math.max(1, Math.ceil(ahead / MINUTE_MS))), 'minute')
  }
  const onTheHour = new Date(at).getMinutes() === 0
  const days = daysAhead(at, now)
  const options: Intl.DateTimeFormatOptions =
    days === 0
      ? onTheHour
        ? { hour: 'numeric' }
        : { hour: 'numeric', minute: '2-digit' }
      : days === 1
        ? onTheHour
          ? { weekday: 'short', hour: 'numeric' }
          : { weekday: 'short', hour: 'numeric', minute: '2-digit' }
        : days <= 6
          ? { weekday: 'short' }
          : { month: 'short', day: 'numeric' }
  return new Intl.DateTimeFormat(locale, options).format(at)
}
