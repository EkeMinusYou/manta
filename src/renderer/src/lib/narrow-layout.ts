/**
 * Narrow-window layout (#141, #137 reproduction): when the CSS
 * viewport (which already shrinks under UI zoom) cannot hold the
 * actually-open side panels plus a readable main column, the open
 * panels float over the main column instead of squeezing it to
 * zero. The panels stay mounted — only their positioning changes —
 * so focus, a composer's draft, panel-local state, the manual
 * open/closed choices and the saved widths are untouched, and
 * widening the window (or zooming back out) restores the inline
 * layout exactly as it was.
 *
 * Orca clamps the right sidebar's *rendered* width against the
 * window width while keeping the saved width
 * (right-sidebar-width.ts: reserve 320px of non-sidebar area),
 * and T3 Code switches its right panel to a popover/sheet at
 * `max-width: 980px` (rightPanelLayout.ts). Manta combines the
 * two at its own widths: the trigger is computed from the real
 * persisted panel widths, not a fixed breakpoint, because both
 * panels can be open at once (280–480px left + 240–560px right).
 */

/** The main column (transcript + composer) never shrinks below this in-flow. */
export const MIN_MAIN_COLUMN_WIDTH = 360

/** An overlay panel leaves at least this sliver of the main column uncovered. */
export const NARROW_OVERLAY_EDGE_GUTTER = 48

export interface NarrowLayoutInput {
  /** CSS px window width (`window.innerWidth` — zoom already applied). */
  viewportWidth: number
  sidebarWidth: number
  sidebarVisible: boolean
  panelWidth: number
  panelOpen: boolean
}

export interface NarrowLayout {
  narrow: boolean
  sidebarOverlay: boolean
  panelOverlay: boolean
  /** Width the main column gets: the full viewport while narrow, else what's left. */
  mainWidth: number
}

export function computeNarrowLayout(input: NarrowLayoutInput): NarrowLayout {
  const viewportWidth =
    Number.isFinite(input.viewportWidth) && input.viewportWidth > 0
      ? input.viewportWidth
      : 0
  const occupied =
    (input.sidebarVisible ? input.sidebarWidth : 0) +
    (input.panelOpen ? input.panelWidth : 0)
  const narrow =
    viewportWidth > 0 && viewportWidth < occupied + MIN_MAIN_COLUMN_WIDTH
  return {
    narrow,
    sidebarOverlay: narrow && input.sidebarVisible,
    panelOverlay: narrow && input.panelOpen,
    mainWidth: narrow ? viewportWidth : Math.max(0, viewportWidth - occupied)
  }
}

/**
 * An overlay panel's rendered width: the saved width, capped so the
 * panel never covers the whole window. The saved width itself is
 * never rewritten here — widening restores it verbatim.
 */
export function overlayPanelWidth(storedWidth: number, viewportWidth: number): number {
  if (!Number.isFinite(storedWidth) || storedWidth <= 0) return 0
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return storedWidth
  const cap = Math.max(160, viewportWidth - NARROW_OVERLAY_EDGE_GUTTER)
  return Math.min(storedWidth, cap)
}
