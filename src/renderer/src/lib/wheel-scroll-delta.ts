/*
 * Ported verbatim from Orca (src/renderer/src/lib/wheel-scroll-delta.ts).
 * Orca is MIT-licensed — Copyright (c) 2026 Lovecast Inc.
 * See THIRD-PARTY-NOTICES.md at the repository root.
 */
export function getWheelScrollDeltaY(
  event: Pick<WheelEvent, 'deltaMode' | 'deltaY'>,
  pageHeight: number
): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * 16
  }
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * pageHeight
  }
  return event.deltaY
}
