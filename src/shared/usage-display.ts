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
