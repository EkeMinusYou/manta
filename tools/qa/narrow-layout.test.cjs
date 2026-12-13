// node --test tools/qa/narrow-layout.test.cjs
//
// #141 (from #137; corrected after the PR #43 review): at 520 CSS
// px the fixed 260px sidebar + 360px right panel squeezed the main
// column to 0px. The first fix floated both panels at once — the
// main column's DOM width was the full viewport, yet both fixed
// panels together covered the transcript and composer entirely,
// so elementFromPoint at the composer/panel hit the panels and a
// real click never focused the input. The corrected rule: while
// narrow (actual open widths + 360px do not fit the CSS viewport)
// the main column owns the viewport in the foreground and a panel
// appears only as the one explicit sheet the owner opened
// (Orca clamps the rendered width and keeps the saved one; T3
// Code sheets its panel at max-width 980px as a popover). Sheets
// never write the saved open/closed choices or widths, so
// widening restores the inline layout; hidden panels stay mounted
// but inert, contributing no tab stops. The rendered foreground
// is measured with elementFromPoint + real pointer clicks via
// tools/qa/narrow-layout-init.js under workspace_headless_run;
// this file pins the pure rule and the wiring.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  MIN_MAIN_COLUMN_WIDTH,
  NARROW_OVERLAY_EDGE_GUTTER,
  computeNarrowLayout,
  overlayPanelWidth,
  wouldOpenIntoNarrow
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

test('#137: 520px with 260 + 360 saved open is narrow, main takes the viewport foreground', () => {
  const result = layout()
  assert.equal(result.narrow, true)
  assert.equal(result.mainWidth, 520)
})

test('wide windows keep the inline layout and the saved widths', () => {
  const result = layout({ viewportWidth: 1280 })
  assert.equal(result.narrow, false)
  assert.equal(result.mainWidth, 1280 - 260 - 360)
})

test('the trigger follows the actual widths, not a fixed breakpoint', () => {
  // The same 900px window fits the smallest panels inline but is
  // narrow with the largest: a fixed breakpoint cannot decide this.
  assert.equal(
    layout({ viewportWidth: 900, sidebarWidth: 200, panelWidth: 240 }).narrow,
    false
  )
  assert.equal(200 + 240 + MIN_MAIN_COLUMN_WIDTH, 800)
  const big = layout({ viewportWidth: 900, sidebarWidth: 480, panelWidth: 560 })
  assert.equal(big.narrow, true)
  assert.equal(big.mainWidth, 900)
  // Even the widest saved pair (480 + 560) is narrow at 1280.
  assert.equal(layout({ viewportWidth: 1280, sidebarWidth: 480, panelWidth: 560 }).narrow, true)
  // Exactly at the threshold the main column is already readable inline.
  assert.equal(layout({ viewportWidth: 620 + MIN_MAIN_COLUMN_WIDTH }).narrow, false)
  assert.equal(layout({ viewportWidth: 620 + MIN_MAIN_COLUMN_WIDTH - 1 }).narrow, true)
})

test('a closed panel does not count toward the occupied width', () => {
  // Closing the right panel at 640px drops the occupied width to
  // the sidebar alone (260 + 360 <= 640), so it fits inline again.
  const rightClosed = layout({ viewportWidth: 640, panelOpen: false })
  assert.equal(rightClosed.narrow, false)
  assert.equal(rightClosed.mainWidth, 640 - 260)
  const sidebarOnly = layout({ viewportWidth: 600, panelOpen: false })
  assert.equal(sidebarOnly.narrow, true)
  assert.equal(sidebarOnly.mainWidth, 600)
  const bothClosed = layout({ viewportWidth: 320, sidebarVisible: false, panelOpen: false })
  assert.equal(bothClosed.mainWidth, 320)
})

test('sheet widths cap against the viewport but never rewrite the saved width', () => {
  assert.equal(overlayPanelWidth(360, 520), 360)
  assert.equal(overlayPanelWidth(560, 520), 520 - NARROW_OVERLAY_EDGE_GUTTER)
  assert.equal(overlayPanelWidth(480, 1280), 480)
  assert.equal(overlayPanelWidth(0, 520), 0)
  assert.equal(overlayPanelWidth(360, Number.NaN), 360)
})

test('opening into narrow is judged after the flip, in one click (PR #43 final review)', () => {
  const opens = (overrides = {}) =>
    wouldOpenIntoNarrow({
      viewportWidth: 520,
      sidebarWidth: 260,
      sidebarVisible: false,
      panelWidth: 360,
      panelOpen: false,
      ...overrides
    })
  // Both closed at 520px: opening either side alone crosses into
  // narrow (360/260 + 360 > 520), so it must show as a sheet at once.
  assert.equal(opens({ panelOpen: true }), true)
  assert.equal(opens({ sidebarVisible: true }), true)
  // Left 260px alone fits at 640px; opening the right panel crosses.
  assert.equal(opens({ viewportWidth: 640, sidebarVisible: true }), false)
  assert.equal(opens({ viewportWidth: 640, sidebarVisible: true, panelOpen: true }), true)
  // Bug (1) combo: saved-hidden sidebar beside an open 360px panel
  // at 520px is narrow before and after showing the sidebar sheet.
  assert.equal(opens({ sidebarVisible: true, panelOpen: true }), true)
  // Wide windows open inline, no sheet needed.
  assert.equal(opens({ viewportWidth: 1280, sidebarVisible: true, panelOpen: true }), false)
})

test('zoom shrinks the CSS viewport into the same rule', () => {
  // A 1280px window at 200% UI zoom presents ~640 CSS px: narrow
  // even though the physical window never resized.
  const zoomed = layout({ viewportWidth: 640, sidebarWidth: 280, panelWidth: 350 })
  assert.equal(zoomed.narrow, true)
  assert.equal(zoomed.mainWidth, 640)
})

test('the wiring keeps the main column foreground and sheets one at a time', () => {
  // Viewport tracking re-derives from window.innerWidth on resize.
  assert.match(appSource, /setViewportWidth\(window\.innerWidth\)/)
  assert.match(appSource, /computeNarrowLayout\(\{/)
  // Effective visibility: narrow shows a panel only as its sheet.
  assert.match(appSource, /const sidebarSheetShown = narrow && narrowSheet === 'sidebar'/)
  assert.match(appSource, /const panelSheetShown = narrow && narrowSheet === 'panel'/)
  assert.match(appSource, /const sidebarEffectiveVisible = narrow \? sidebarSheetShown : !sidebarHidden/)
  assert.match(appSource, /const panelEffectiveVisible = narrow \? panelSheetShown : panelOpen/)
  // The hidden class follows effective visibility in BOTH sidebars:
  // a saved-hidden sidebar shown as a sheet must not stay hidden
  // (final-review bug 1), and an opening toggle whose post-flip
  // layout is narrow shows its sheet in the same click (bug 2).
  assert.equal(
    (appSource.match(/\(narrow \? !sidebarSheetShown : sidebarHidden\) && 'hidden'/g) || []).length,
    2
  )
  assert.match(appSource, /opensIntoNarrow\(true, panelOpen\)/)
  assert.match(appSource, /opensIntoNarrow\(!sidebarHidden, true\)/)
  assert.match(appSource, /setNarrowSheet\('sidebar'\)/)
  assert.match(appSource, /setNarrowSheet\('panel'\)/)
  // The keybinding effect must re-register when the widths it
  // judges change, or its closure keeps the pre-resize viewport
  // and the keyboard open lands in the wrong layout.
  assert.match(appSource, /view, narrow, viewportWidth, sidebarWidth, panelWidth, sidebarHidden\]/)
  // Toggles route through the sheet while narrow, saved state wide.
  assert.match(appSource, /const toggleSidebar = /)
  assert.match(appSource, /const togglePanel = /)
  assert.match(appSource, /onToggleSidebar=\{toggleSidebar\}/)
  assert.match(appSource, /onTogglePanel=\{togglePanel\}/)
  assert.match(appSource, /showPanelToggle=\{view === 'chat' && !!current && !panelEffectiveVisible\}/)
  // Hidden panels stay mounted but inert + display none (no tab stops).
  assert.match(appSource, /inert=\{narrow && !sidebarSheetShown\}/)
  assert.match(appSource, /hidden=\{narrow && !panelSheetShown\}/)
  // Both sidebars and all three right panels carry the sheet mark.
  // #151: the two sidebars stay in App.tsx; the three right panels
  // (BotPanel / GroupPanel / WorkerActivityPanel) moved to
  // components/panel/BotPanel.tsx — the count is over both files.
  const panelSource = readFileSync(
    join(__dirname, '../../src/renderer/src/components/panel/BotPanel.tsx'),
    'utf8'
  )
  assert.equal(
    ((appSource.match(/data-narrow-overlay=\{/g) || []).length) +
      ((panelSource.match(/data-narrow-overlay=\{/g) || []).length),
    5
  )
  // The backdrop closes the sheet on an outside click; Esc does too
  // (unless a menu/dialog inside the sheet owns the Escape first).
  assert.match(appSource, /data-narrow-backdrop/)
  assert.match(appSource, /onClick=\{\(\) => setNarrowSheet\(null\)\}/)
  assert.match(appSource, /if \(document\.querySelector\('\[role="dialog"\], \[role="menu"\]'\)\) return/)
  // Escaping narrow (widening) drops any sheet without saved writes.
  assert.match(appSource, /if \(narrowSheet && \(!narrow \|\|/)
  // Choosing in settings (or returning to chat) closes the sheet so
  // the body is operable again.
  assert.match(appSource, /setSettingsPage\(page\)[\s\S]{0,200}?setNarrowSheet\(null\)/)
  // The titlebar segment stops taking the sidebar's width while
  // narrow, so its toggle stays reachable from either sheet.
  // #151: AppTitlebar moved to components/sidebar/SidebarChrome.tsx.
  const chromeSource = readFileSync(
    join(__dirname, '../../src/renderer/src/components/sidebar/SidebarChrome.tsx'),
    'utf8'
  )
  assert.match(chromeSource, /props\.sidebarVisible && !props\.sidebarOverlay/)
  assert.match(appSource, /sidebarOverlay=\{narrow\}/)
  // Panels receive the capped width as a separate prop: the saved
  // width still drives the resize handles and is never rewritten.
  assert.match(appSource, /hidden=\{narrow && !panelSheetShown\}/)
  assert.match(appSource, /overlayPanelWidth\(panelWidth, viewportWidth\)/)
  assert.match(appSource, /overlayPanelWidth\(sidebarWidth, viewportWidth\)/)
  // Sheet rules: left below the titlebar, right full-height.
  assert.match(styles, /\[data-narrow-overlay='sidebar'\][^}]*position: fixed/)
  assert.match(styles, /\[data-narrow-overlay='panel'\][^}]*position: fixed/)
})
