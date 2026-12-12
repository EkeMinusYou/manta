/**
 * The bottom usage strip's section anatomy (batch BK; Orca's
 * status-bar-usage-sections + StatusBarProviderSegment +
 * usage-grouped-pools, ported in shape). Batch AY/AZ ported the
 * strip's number transform and its compact percent typography, but
 * the section SELECTION still spoke Manta's older grammar: every
 * window a segment, a window's name standing in whenever it named
 * no reset. That read fine while Antigravity reported nothing —
 * once batch BD made its pools live, the strip filled with full
 * family names ("0% Claude and GPT models · Weekly · 0% Claude and
 * GPT models · Five Hour", the owner's 2026-12-10 screenshot).
 *
 * Orca's grammar, which this module encodes:
 * - A provider with pool buckets (Antigravity) renders, in the
 *   verbose density, ONLY its pools: each pool group named once,
 *   shortened ("Claude and GPT models" → "Claude/GPT"), groups
 *   split by a divider, windows shortest-first as "NN% wk" /
 *   "NN% 5h" — a reset countdown joins a window only once it is
 *   80% spent. Family names never repeat per window, and the
 *   session/weekly rollups do not render beside the pools.
 * - The headline (the mini bar's window, and the compact
 *   density's only window) prefers the PRIMARY pool: for
 *   Antigravity the tightest non-scoped window, falling back to
 *   the tightest window overall when the account has no primary
 *   pool at all (Orca's getUsageHeadlineSection agy case; a
 *   third-party-only account's buckets are not "secondary" there —
 *   isAntigravitySecondaryBucket needs a primary pool to exist).
 *   Other providers rank every window (Orca's scope 'all').
 * - The compact density shows the percent alone — UNLESS the
 *   headline is a named pool bucket, whose roster label
 *   ("Gemini wk") stands first, muted (Orca's named-bucket rule).
 *   A rollup time window's headline stays bare.
 *
 * The used/remaining transform and the bar tones stay in
 * usage-display.ts (batch AQ/AY); this module only decides WHICH
 * windows stand in the strip and what they are called.
 *
 * Manta-only addition (owner request, 2026-12-12): Orca has no
 * per-pool visibility toggle — its nearest equivalents are the
 * verbose/compact mode, the used/remaining choice, and the
 * free-form status-bar usage template. Manta lets the owner hide
 * Antigravity's Claude/GPT pool ("Claude and GPT models") from the
 * bottom strip alone (BENCHMARK §63): the Gemini pool, every other
 * provider, the popover/details listings (usageWindowSections,
 * untouched here), and the headline's rollup windows are unaffected.
 * The preference defaults to showing the pool.
 */

/** The window fields the strip reads (main/usage's UsageWindow shape). */
export interface UsageStripWindow {
  label: string
  usedPercent: number | null
  resetsAt: string | null
  status: string | null
  scoped: boolean
  /** The pool group a bucket window belongs to (Antigravity pools); null/absent for plain windows. */
  group?: string | null
  /** The bucket's window length in minutes (0/absent = the provider names no length). */
  windowMinutes?: number | null
}

/** A window's consumption as the strip ranks it: a rejection reads as spent. */
export function usageStripEffectivePercent(window: UsageStripWindow): number | null {
  if (window.status === 'rejected') return 100
  return window.usedPercent
}

function isPoolWindow(window: UsageStripWindow): boolean {
  return typeof window.group === 'string' && window.group.length > 0
}

/** The Antigravity pool group the owner can hide from the bottom strip. */
export const ANTIGRAVITY_CLAUDE_GPT_POOL_GROUP = 'Claude and GPT models'

/** The Claude/GPT pool shows unless the owner turned it off (the factory default is shown). */
export const DEFAULT_SHOW_ANTIGRAVITY_CLAUDE_GPT_POOL = true

export function normalizeShowAntigravityClaudeGptPool(value: unknown): boolean {
  return value !== false
}

/**
 * Whether a window is an Antigravity Claude/GPT pool bucket. Matched
 * on the pool group's shortened label ("Claude/GPT"), so the raw
 * group agy names ("Claude and GPT models") and any already-short
 * spelling are the same pool.
 */
export function isAntigravityClaudeGptPoolWindow(window: UsageStripWindow): boolean {
  return (
    isPoolWindow(window) &&
    shortenUsagePoolGroup(window.group as string) === 'Claude/GPT'
  )
}

/** The strip options the Claude/GPT pool visibility preference drives. */
export interface UsageStripPoolVisibility {
  /** False hides the Claude/GPT pool; anything else (incl. absent) shows it. */
  showClaudeGptPool?: boolean
}

/**
 * The strip's headline window (Orca's getUsageHeadlineSection as
 * the status bar calls it, scope 'all'): Antigravity prefers its
 * primary pool — the tightest non-scoped window — and falls back
 * to the tightest window overall; every other provider ranks all
 * windows. Percent-less windows never headline. Ties prefer a
 * pool bucket over a rollup of the same pool (Orca's section
 * order lists buckets before the weekly rollup).
 */
export function usageStripHeadline(
  provider: string,
  windows: readonly UsageStripWindow[],
  options?: UsageStripPoolVisibility
): UsageStripWindow | null {
  const pick = (pool: readonly UsageStripWindow[]): UsageStripWindow | null => {
    let best: UsageStripWindow | null = null
    let bestPercent = -1
    for (const window of pool) {
      const percent = usageStripEffectivePercent(window)
      if (percent === null) continue
      if (
        percent > bestPercent ||
        (percent === bestPercent && best !== null && !isPoolWindow(best) && isPoolWindow(window))
      ) {
        best = window
        bestPercent = percent
      }
    }
    return best
  }
  // A hidden Claude/GPT pool never headlines the strip: its buckets
  // leave the candidate set, so the mini bar / compact density fall
  // back to the remaining (rolled-up or Gemini) windows. An account
  // that has a Gemini pool already headlines there either way.
  const candidates =
    provider === 'antigravity' && options?.showClaudeGptPool === false
      ? windows.filter((window) => !isAntigravityClaudeGptPoolWindow(window))
      : windows
  if (provider === 'antigravity') {
    return pick(candidates.filter((window) => !window.scoped)) ?? pick(candidates)
  }
  return pick(candidates)
}

// ---------------------------------------------------------------------------
// Pool labels (Orca's grouped-usage-pool + usage-pool-label ports).

/** "Claude and GPT models" → "Claude/GPT" (Orca's shortenGroup). */
export function shortenUsagePoolGroup(group: string): string {
  const short = group
    .replace(/\s+models$/i, '')
    .replace(/\s+and\s+/gi, '/')
    .trim()
  return short || group
}

/**
 * A pool group's strip label (Orca's formatPoolGroupLabel): the
 * shortened name, unless another group in the same account would
 * shorten to the same text (or to the shortened text itself) —
 * then the raw group name stands, so two pools never share a
 * label.
 */
export function usagePoolGroupLabel(
  group: string,
  allGroups: readonly string[]
): string {
  const short = shortenUsagePoolGroup(group)
  if (short === group) return group
  const collides = allGroups.some(
    (other) =>
      other !== group &&
      other.length > 0 &&
      (other === short || shortenUsagePoolGroup(other) === short)
  )
  return collides ? group : short
}

/** A window length as the strip speaks it (Orca's formatWindowLabel). */
export function usageWindowShortName(windowMinutes: number): string {
  if (windowMinutes === 10080) return 'wk'
  if (windowMinutes === 300) return '5h'
  if (windowMinutes === 60) return '1h'
  if (windowMinutes < 60) return `${windowMinutes}m`
  if (windowMinutes % (60 * 24 * 7) === 0) return `${windowMinutes / (60 * 24 * 7)}wk`
  if (windowMinutes % (60 * 24) === 0) return `${windowMinutes / (60 * 24)}d`
  if (windowMinutes % 60 === 0) return `${windowMinutes / 60}h`
  return `${windowMinutes}m`
}

/**
 * A pool window's short name (Orca's formatPoolWindowName): the
 * length's short form when the provider names a length; for an
 * unmapped window, the bucket's own window name — Manta's window
 * label carries it after the group's " · " (the parse already
 * stripped agy's "… limit remaining" direction suffix).
 */
export function usagePoolWindowName(window: UsageStripWindow): string {
  if (typeof window.windowMinutes === 'number' && window.windowMinutes > 0) {
    return usageWindowShortName(window.windowMinutes)
  }
  const group = window.group ?? ''
  if (group && window.label.startsWith(`${group} · `)) {
    return window.label.slice(group.length + 3)
  }
  return window.label === group ? '' : window.label
}

/**
 * Whether a pool window carries its reset countdown in the strip
 * (Orca's formatPoolWindowLabel): only once the window is 80%
 * spent — by the RAW used percent, whichever side the display
 * reads — and a reset is actually ahead.
 */
export function usagePoolWindowHot(window: UsageStripWindow, now: number): boolean {
  if (window.usedPercent === null || window.usedPercent < 80) return false
  if (window.resetsAt === null) return false
  return Date.parse(window.resetsAt) > now
}

// ---------------------------------------------------------------------------
// Verbose sections.

export interface UsageStripPoolWindow {
  window: UsageStripWindow
  /** The short window name ("wk", "5h", or the provider's own name). */
  windowName: string
}

export interface UsageStripPool {
  /** The raw group name (the label's tooltip / full form). */
  group: string
  /** The shortened, collision-aware group label. */
  groupLabel: string
  /** Windows shortest-first; an unnamed length sorts last (Orca's compareWindows). */
  windows: UsageStripPoolWindow[]
}

export interface UsageStripVerbose {
  /** Pool groups in first-appearance order; empty when the account has no pool buckets (or all are hidden). */
  pools: UsageStripPool[]
  /**
   * The windows the classic segment form renders: every window
   * when there are no pools, NONE when pools exist (Orca's buckets
   * branch replaces the rollup sections outright).
   */
  plain: UsageStripWindow[]
  /**
   * Whether the account carries pool buckets at all — true even
   * when every pool is hidden by the Claude/GPT preference, so the
   * renderer keeps the pools branch (rendering nothing for that
   * account) instead of falling back to the plain windows.
   */
  hasPools: boolean
}

/** The verbose strip's sections for one account (Orca's getStatusBarUsageSections, verbose). */
export function usageStripVerboseSections(
  windows: readonly UsageStripWindow[],
  options?: UsageStripPoolVisibility
): UsageStripVerbose {
  const poolWindows = windows.filter(isPoolWindow)
  if (poolWindows.length === 0) {
    return { pools: [], plain: [...windows], hasPools: false }
  }
  // The hidden Claude/GPT pool leaves the visible sections (and with
  // it the divider/whitespace the renderer places between pool
  // groups); group labels still resolve against every pool the
  // account carries, so a visible pool's label never changes shape
  // because a sibling was hidden (Orca's visible/allBuckets split).
  const visiblePoolWindows =
    options?.showClaudeGptPool === false
      ? poolWindows.filter((window) => !isAntigravityClaudeGptPoolWindow(window))
      : poolWindows
  const allGroups = [...new Set(poolWindows.map((window) => window.group as string))]
  const byGroup = new Map<string, UsageStripWindow[]>()
  for (const window of visiblePoolWindows) {
    const group = window.group as string
    const list = byGroup.get(group) ?? []
    list.push(window)
    byGroup.set(group, list)
  }
  const pools: UsageStripPool[] = []
  for (const [group, groupWindows] of byGroup) {
    const sorted = [...groupWindows].sort((a, b) => {
      const am = a.windowMinutes ?? 0
      const bm = b.windowMinutes ?? 0
      if (am === bm) return 0
      if (am === 0) return 1
      if (bm === 0) return -1
      return am - bm
    })
    pools.push({
      group,
      groupLabel: usagePoolGroupLabel(group, allGroups),
      windows: sorted.map((window) => ({
        window,
        windowName: usagePoolWindowName(window)
      }))
    })
  }
  return { pools, plain: [], hasPools: true }
}

/**
 * The sections a listing surface (the popover's metric line and
 * details body, the header menu's one line) shows for an account
 * (Orca's getUsageWindowSections): when pool buckets exist, they
 * ARE the sections — the session-length rollup never stands
 * beside them, and the weekly rollup stands only when no bucket
 * duplicates it (same length, percent and reset). Accounts
 * without buckets list every window, as before.
 */
export function usageWindowSections(
  windows: readonly UsageStripWindow[]
): UsageStripWindow[] {
  const buckets = windows.filter(isPoolWindow)
  if (buckets.length === 0) return [...windows]
  return windows.filter((window) => {
    if (isPoolWindow(window)) return true
    if (window.windowMinutes !== 10080) return false
    return !buckets.some(
      (bucket) =>
        bucket.windowMinutes === 10080 &&
        bucket.usedPercent === window.usedPercent &&
        bucket.resetsAt === window.resetsAt
    )
  })
}

/**
 * The compact headline's standing label (Orca's named-bucket
 * rule): a pool bucket headline is named by its roster label —
 * "{group} {window}" with the shortened group — while a plain
 * time window's headline is bare. Returns '' for a bare headline.
 */
export function usageStripCompactLabel(
  windows: readonly UsageStripWindow[],
  headline: UsageStripWindow
): string {
  if (!isPoolWindow(headline)) return ''
  const allGroups = [
    ...new Set(
      windows
        .filter(isPoolWindow)
        .map((window) => window.group as string)
    )
  ]
  const groupLabel = usagePoolGroupLabel(headline.group as string, allGroups)
  const windowName = usagePoolWindowName(headline)
  return windowName ? `${groupLabel} ${windowName}` : groupLabel
}
