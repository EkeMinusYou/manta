/*
 * Ported verbatim from Orca (src/shared/updater/update-delay.ts),
 * MIT — see THIRD-PARTY-NOTICES.md. The update delay withholds a
 * freshly published release from the offer until it has aged the
 * chosen number of days; the settings row (App.tsx) and the update
 * service (main/app-updater.ts) share these shapes.
 */
const DAY_MS = 24 * 60 * 60 * 1000

export const UPDATE_DELAY_DAY_OPTIONS: readonly number[] = [0, 1, 3, 7, 14, 30]
const MAX_UPDATE_DELAY_DAYS = 90

/** Settings may come from older/hand-edited profiles; anything invalid means no delay. */
export function normalizeUpdateDelayDays(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0
  }
  return Math.min(Math.round(value), MAX_UPDATE_DELAY_DAYS)
}

export function isDelayedUpdatePending(
  delayedUpdate: { availableAt: string },
  now: number
): boolean {
  return Date.parse(delayedUpdate.availableAt) > now
}

export function updateDelayDaysToMs(days: number): number {
  return normalizeUpdateDelayDays(days) * DAY_MS
}
