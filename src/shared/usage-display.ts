/**
 * The used/remaining usage display mode (batch AQ; Orca's
 * shared/agent-usage/display/usage-percentage-display, ported
 * verbatim in shape). The owner's question — "使った割合かどうかは
 * 選択できるはず" — verified against Orca's source: the choice
 * EXISTS. It is a host-wide display preference, not a property of
 * any provider read: every read path yields USED percent, and this
 * module is the single place a surface turns a used percent into
 * the displayed one.
 *
 * The transform: clamp, ROUND the used percent first, then
 * complement for 'remaining' — so raw and pre-rounded inputs agree
 * (Orca #7574). Health tones never pass through here: they always
 * follow consumption (the raw used percent), whichever side the
 * owner chose to read.
 */
export type UsagePercentageDisplay = 'used' | 'remaining'

// Why: missing settings preserve the consumption-meter behavior (Orca #8167).
export const DEFAULT_USAGE_PERCENTAGE_DISPLAY: UsagePercentageDisplay = 'used'

export function normalizeUsagePercentageDisplay(value: unknown): UsagePercentageDisplay {
  return value === 'used' || value === 'remaining' ? value : DEFAULT_USAGE_PERCENTAGE_DISPLAY
}

/** Clamp/round a used percent for bars and labels; non-finite reads as 0. */
export function clampUsedPercent(usedPercent: number): number {
  if (!Number.isFinite(usedPercent)) {
    return 0
  }
  return Math.max(0, Math.min(100, Math.round(usedPercent)))
}

export function getDisplayedUsagePercentage(
  usedPercent: number,
  display: UsagePercentageDisplay
): number {
  if (!Number.isFinite(usedPercent)) {
    // Why: invalid provider data must not be presented as 100% remaining capacity.
    return 0
  }
  const boundedUsedPercent = Math.min(100, Math.max(0, usedPercent))
  // Round used before complementing so raw and pre-rounded inputs agree.
  const roundedUsedPercent = Math.round(boundedUsedPercent)
  return display === 'used' ? roundedUsedPercent : 100 - roundedUsedPercent
}

/**
 * Whether one account's reading is stale enough to offer its own
 * refresh (batch BN-5, cluster C §1; Orca's per-row refresh in the
 * usage roster): a window at its limit, or a window past the reset
 * it names while still showing consumption. An unreadable provider
 * never offers it (nothing to refresh), and an errored read keeps
 * its sign-in action instead — Orca hides the row refresh while
 * the sign-in shows.
 */
export function usageNeedsRefresh(
  usage: {
    source: string
    windows: readonly { usedPercent: number | null; resetsAt: string | null }[]
  },
  now: number
): boolean {
  if (usage.source === 'unavailable' || usage.source === 'error') return false
  return usage.windows.some((window) => {
    if (window.usedPercent === null) return false
    if (window.usedPercent >= 100) return true
    return (
      window.usedPercent > 0 &&
      window.resetsAt !== null &&
      Date.parse(window.resetsAt) <= now
    )
  })
}

// ---------------------------------------------------------------------------
// Bar fill tones (batch AY; Orca's usage-health-tone.ts, ported
// verbatim). A bar's fill is PLAIN — muted grey — everywhere except
// inside a provider's details card, the one surface that passes
// tone 'health' and colors the fill by consumption. Tone always
// follows the RAW used percent, whichever side the owner chose to
// display (the AQ rule); only the fill WIDTH follows the mode.

/** Used % at which usage turns yellow (20% or less left). */
export const USAGE_WARNING_PERCENT = 80
/** Used % at which usage turns red (10% or less left). */
export const USAGE_URGENT_PERCENT = 90

export type UsageHealthTone = 'healthy' | 'warning' | 'urgent'

export function getUsageHealthTone(usedPercent: number): UsageHealthTone {
  const used = clampUsedPercent(usedPercent)
  if (used >= USAGE_URGENT_PERCENT) return 'urgent'
  if (used >= USAGE_WARNING_PERCENT) return 'warning'
  return 'healthy'
}

const USAGE_BAR_HEALTH_CLASS: Record<UsageHealthTone, string> = {
  healthy: 'bg-emerald-600 dark:bg-emerald-500',
  // Why 600 in light: yellow-500 barely separates from the light track.
  warning: 'bg-yellow-600 dark:bg-yellow-500',
  urgent: 'bg-red-500'
}

/** Grey fill for bars outside a provider's details card, where usage stays uncolored. */
export const PLAIN_USAGE_BAR_CLASS = 'bg-muted-foreground/40'

/**
 * 'health' colors the fill green/yellow/red by consumption (provider
 * details card only); 'plain' keeps it grey everywhere else.
 * 'spend' is the details card's money-cap bar (batch BR; Orca's
 * getSpendBarTone): plain grey below the warning line — no green,
 * since the fill is money spent against a cap, not health — then
 * the same yellow/red at the same raw thresholds.
 */
export type UsageBarTone = 'health' | 'plain' | 'spend'

export function usageBarClass(usedPercent: number, tone: UsageBarTone = 'health'): string {
  if (tone === 'plain') return PLAIN_USAGE_BAR_CLASS
  const health = getUsageHealthTone(usedPercent)
  if (tone === 'spend' && health === 'healthy') return PLAIN_USAGE_BAR_CLASS
  return USAGE_BAR_HEALTH_CLASS[health]
}

// ---------------------------------------------------------------------------
// Credit counts (batch AY; Orca's credit-count-format.ts, ported
// verbatim). A credit balance is a count, never a raw decimal: the
// app-server's "61554.562883" renders as "61,555" — and only inside
// the details card's credits section.

const CREDIT_COUNT_FORMATTER = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0
})

export function formatCreditCount(count: number): string {
  const safeCount = Number.isFinite(count) ? Math.max(0, count) : 0
  return CREDIT_COUNT_FORMATTER.format(safeCount)
}

// ---------------------------------------------------------------------------
// Strip reset countdowns (batch BR; Orca's formatResetDuration in
// shared/agent-usage/rate-limits/rate-limit-reset-format.ts, MIT,
// ported verbatim). The status-bar strip labels a plain window by
// the time left until it resets, in this compact two-unit Latin
// form — "47m", "4h 23m", "1d 21h" — whatever the UI language (the
// owner's live Orca renders exactly this in a Japanese UI; the
// localized long form belongs to the roster/details captions, not
// the strip). "now" once the reset is at or past.

export function formatStripResetDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return 'now'
  }
  const totalMins = Math.floor(ms / 60_000)
  if (totalMins < 60) {
    return `${totalMins}m`
  }
  const hours = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    const remHours = hours % 24
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
}

/**
 * Orca's formatWindowLabel (shared rate-limit-window-label.ts plus
 * the renderer's localized week word): a window's length as its
 * strip short name — the label a strip segment falls back to when
 * the window names no reset. Latin literals except the week word,
 * which the renderer passes localized ('wk' in English, '週' in
 * Japanese — Orca's one localized unit).
 */
export function formatStripWindowLabel(windowMinutes: number, weekWord: string): string {
  if (windowMinutes === 10080) return weekWord
  if (windowMinutes === 300) return '5h'
  if (windowMinutes === 60) return '1h'
  if (windowMinutes < 60) return `${windowMinutes}m`
  if (windowMinutes % 10080 === 0) return `${windowMinutes / 10080}${weekWord}`
  if (windowMinutes % 1440 === 0) return `${windowMinutes / 1440}d`
  if (windowMinutes % 60 === 0) return `${windowMinutes / 60}h`
  return `${windowMinutes}m`
}

/**
 * A money amount the way Orca's formatCurrencyAmount renders it in
 * the details card's credits section ("$0.00 / $0.00"): the ISO
 * currency at the locale's narrow symbol, always two fraction
 * digits. An unrecognized currency code falls back to the code
 * itself rather than throwing.
 */
export function formatUsageCurrency(amount: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currencyCode,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(amount)
  } catch {
    return `${currencyCode} ${amount.toFixed(2)}`
  }
}
