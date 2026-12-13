/**
 * Narrow-window layout (#141, #137 reproduction; corrected after
 * PR #43 review): when the CSS viewport (which already shrinks
 * under UI zoom) cannot hold the actually-open side panels plus a
 * readable main column, the main column wins outright — it stays
 * in the foreground, fully operable, and the panels leave the
 * flow. Opening a panel while narrow is an explicit, temporary
 * sheet (one side at a time, over the main column), never a
 * second simultaneous overlay: two fixed panels at 520px cover
 * the transcript and composer entirely even though the main
 * column's DOM width is the full viewport (PR #43's first cut).
 *
 * The saved open/closed choices and widths are never touched by
 * narrow mode — neither by entering it nor by opening/closing a
 * sheet — so widening (or zooming back out) restores the inline
 * layout exactly as it was. Panels stay mounted while hidden
 * (inert + display none), so composer drafts, panel-local state
 * and focus survive; hidden panels contribute no tab stops.
 *
 * Orca clamps the right sidebar's *rendered* width against the
 * window width while keeping the saved width
 * (right-sidebar-width.ts: reserve 320px of non-sidebar area),
 * and T3 Code switches its right panel to a popover sheet at
 * `max-width: 980px` (rightPanelLayout.ts — the toggle becomes a
 * popover trigger, so outside-click/Esc close it). Manta combines
 * the two at its own widths: the trigger is computed from the real
 * persisted panel widths, not a fixed breakpoint, because both
 * panels can be open at once (280–480px left + 240–560px right).
 */

/** The main column (transcript + composer) never shrinks below this in-flow. */
export const MIN_MAIN_COLUMN_WIDTH = 360

/** A sheet panel leaves at least this sliver of the main column uncovered. */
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
  /**
   * True when the saved-open panels cannot fit beside a readable
   * main column: the main column takes the full viewport in the
   * foreground and open panels become on-demand sheets.
   */
  narrow: boolean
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
    mainWidth: narrow ? viewportWidth : Math.max(0, viewportWidth - occupied)
  }
}

/**
 * Would showing `panelOpen`/`sidebarVisible` at this viewport land
 * in the narrow layout? The toggle handlers evaluate this for the
 * state *after* their flip: opening a panel in a window that fits
 * it only beside a closed partner (both closed at 520px, or the
 * 260px sidebar alone at 640px) crosses into narrow the moment it
 * opens, and the panel must appear as its sheet in the same click
 * — flipping only the saved choice would leave both panels hidden.
 */
export function wouldOpenIntoNarrow(input: NarrowLayoutInput): boolean {
  return computeNarrowLayout(input).narrow
}

/**
 * A sheet panel's rendered width: the saved width, capped so the
 * panel never covers the whole window. The saved width itself is
 * never rewritten here — widening restores it verbatim.
 */
export function overlayPanelWidth(storedWidth: number, viewportWidth: number): number {
  if (!Number.isFinite(storedWidth) || storedWidth <= 0) return 0
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return storedWidth
  const cap = Math.max(160, viewportWidth - NARROW_OVERLAY_EDGE_GUTTER)
  return Math.min(storedWidth, cap)
}
