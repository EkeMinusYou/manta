/*
 * Ported verbatim from Orca (src/shared/app-lifecycle/windows/
 * ui-zoom-level.ts), MIT — see THIRD-PARTY-NOTICES.md. The zoom
 * level is Chromium's: one step multiplies the rendered size by
 * UI_ZOOM_BASE. Manta's preload bridge (batch R) steps the same
 * levels through webFrame; its clamp is [-3, 3] where Orca's
 * constants allow [-3, 5] — the settings row disables its Plus
 * button at the bridge's max, not Orca's (BENCHMARK §67).
 */

/** Chromium's zoom-level base: one level step multiplies rendered size by this. */
export const UI_ZOOM_BASE = 1.2

export const UI_ZOOM_STEP = 0.5
export const UI_ZOOM_MIN = -3
export const UI_ZOOM_MAX = 5

export type UIZoomDirection = 'in' | 'out' | 'reset'

export function stepUIZoomLevel(current: number, direction: UIZoomDirection): number {
  if (direction === 'reset') {
    return 0
  }
  const next = direction === 'in' ? current + UI_ZOOM_STEP : current - UI_ZOOM_STEP
  return Math.max(UI_ZOOM_MIN, Math.min(UI_ZOOM_MAX, next))
}

/** CSS pixels × zoom factor = window DIP; convert for traffic lights, OS cursor positions and guest viewports. */
export function uiZoomFactorFromLevel(level: number): number {
  return UI_ZOOM_BASE ** level
}

export function zoomLevelToPercent(level: number): number {
  return Math.round(100 * uiZoomFactorFromLevel(level))
}
