// node --test tools/qa/narrow-layout.test.cjs
//
// #141 (from #137): at 520 CSS px the fixed 260px sidebar + 360px
// right panel squeezed the main column to 0px. The narrow layout
// is derived from the *actual* open panel widths (Orca reserves a
// minimum non-sidebar area by clamping the rendered width; T3
// Code sheets its right panel at max-width 980px): below the
// threshold the open panels float over the main column instead,
// the saved widths and open/closed choices stay untouched, and
// widening restores the inline layout. The React wiring is
// pinned by source assertions below; the rendered widths are
// measured in tools/qa/narrow-layout-init.js via headless_run.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  MIN_MAIN_COLUMN_WIDTH,
  NARROW_OVERLAY_EDGE_GUTTER,
  computeNarrowLayout,
  overlayPanelWidth
} = load('../../src/renderer/src/lib/narrow-layout.ts')

const appSource = readFileSync(
  join(__dirname, '../../src/renderer/src/App.tsx'),
  'utf8'
)
const styles = readFileSync(
  join(__dirname, '../../src/renderer/src/styles.css'),
  'utf8'
)

const layout = (overrides = {}) =>
  computeNarrowLayout({
    viewportWidth: 520,
    sidebarWidth: 260,
    sidebarVisible: true,
    panelWidth: 360,
    panelOpen: true,
    ...overrides
  })

test('#137: 520px with 260 + 360 open panels floats both, main gets the viewport', () => {
  const result = layout()
  assert.equal(result.narrow, true)
  assert.equal(result.sidebarOverlay, true)
  assert.equal(result.panelOverlay, true)
  assert.equal(result.mainWidth, 520)
})

test('wide windows keep the inline layout and the saved widths', () => {
  const result = layout({ viewportWidth: 1280 })
  assert.equal(result.narrow, false)
  assert.equal(result.sidebarOverlay, false)
  assert.equal(result.panelOverlay, false)
  assert.equal(result.mainWidth, 1280 - 260 - 360)
})

test('the trigger follows the actual widths, not a fixed breakpoint', () => {
  // The same 900px window fits the smallest panels inline but
  // floats the largest: a fixed breakpoint cannot decide this.
  assert.equal(
    layout({ viewportWidth: 900, sidebarWidth: 200, panelWidth: 240 }).narrow,
    false
  )
  assert.equal(200 + 240 + MIN_MAIN_COLUMN_WIDTH, 800)
  const big = layout({ viewportWidth: 900, sidebarWidth: 480, panelWidth: 560 })
  assert.equal(big.narrow, true)
  assert.equal(big.mainWidth, 900)
  // Exactly at the threshold the main column is already readable inline.
  assert.equal(layout({ viewportWidth: 620 + MIN_MAIN_COLUMN_WIDTH }).narrow, false)
  assert.equal(layout({ viewportWidth: 620 + MIN_MAIN_COLUMN_WIDTH - 1 }).narrow, true)
})

test('a closed panel never floats the other one wider than its own fit', () => {
  // Closing the right panel at 640px drops the occupied width to
  // the sidebar alone (260 + 360 <= 640), so it fits inline again.
  const rightClosed = layout({ viewportWidth: 640, panelOpen: false })
  assert.equal(rightClosed.panelOverlay, false)
  assert.equal(rightClosed.sidebarOverlay, false)
  assert.equal(rightClosed.mainWidth, 640 - 260)
  const sidebarOnly = layout({ viewportWidth: 600, panelOpen: false })
  assert.equal(sidebarOnly.sidebarOverlay, true)
  assert.equal(sidebarOnly.mainWidth, 600)
  const bothClosed = layout({ viewportWidth: 320, sidebarVisible: false, panelOpen: false })
  assert.equal(bothClosed.sidebarOverlay, false)
  assert.equal(bothClosed.panelOverlay, false)
  assert.equal(bothClosed.mainWidth, 320)
})

test('overlay widths cap against the viewport but never rewrite the saved width', () => {
  assert.equal(overlayPanelWidth(360, 520), 360)
  assert.equal(overlayPanelWidth(560, 520), 520 - NARROW_OVERLAY_EDGE_GUTTER)
  assert.equal(overlayPanelWidth(480, 1280), 480)
  assert.equal(overlayPanelWidth(0, 520), 0)
  assert.equal(overlayPanelWidth(360, Number.NaN), 360)
})

test('zoom shrinks the CSS viewport into the same rule', () => {
  // A 1280px window at 200% UI zoom presents ~640 CSS px: the
  // panels float even though the physical window never resized.
  const zoomed = layout({ viewportWidth: 640, sidebarWidth: 280, panelWidth: 350 })
  assert.equal(zoomed.narrow, true)
  assert.equal(zoomed.mainWidth, 640)
})

test('the wiring keeps the panels mounted and toggles reachable while narrow', () => {
  // Viewport tracking re-derives from window.innerWidth on resize.
  assert.match(appSource, /setViewportWidth\(window\.innerWidth\)/)
  assert.match(appSource, /computeNarrowLayout\(\{/)
  // Both sidebars and all three right panels carry the overlay mark.
  assert.equal((appSource.match(/data-narrow-overlay=/g) || []).length, 5)
  // The titlebar segment stops taking the sidebar's width while it
  // floats, so its toggle stays clear of an open right panel.
  assert.match(appSource, /props\.sidebarVisible && !props\.sidebarOverlay/)
  assert.match(appSource, /sidebarOverlay=\{narrowLayout\.sidebarOverlay\}/)
  // Panels receive the capped width as a separate prop: the saved
  // width still drives the resize handles and is never rewritten.
  assert.match(appSource, /overlayWidth=\{renderedPanelOverlayWidth\}/)
  assert.match(appSource, /overlayPanelWidth\(panelWidth, viewportWidth\)/)
  assert.match(appSource, /overlayPanelWidth\(sidebarWidth, viewportWidth\)/)
  // Floating rules hang below the titlebar on the left, full-height on the right.
  assert.match(styles, /\[data-narrow-overlay='sidebar'\][^}]*position: fixed/)
  assert.match(styles, /\[data-narrow-overlay='panel'\][^}]*position: fixed/)
})
