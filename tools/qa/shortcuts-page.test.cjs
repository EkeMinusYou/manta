// Regression for the black screen on Settings > Keyboard shortcuts:
// every row of ShortcutsPage carries a Radix Tooltip, and Radix
// Tooltip throws "`Tooltip` must be used within `TooltipProvider`"
// during render when no provider wraps it. Manta's root rendered
// <App/> bare (Orca wraps its whole app in TooltipProvider), so the
// first Tooltip on the page unmounted the entire React tree — the
// window went black. These tests pin both halves: the root provides
// the provider, and the page renders under it (and only under it).
//
//   node --test tools/qa/shortcuts-page.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { resolve, join } = require('node:path')

const repoRoot = resolve(__dirname, '..', '..')
const load = require('jiti').createJiti(__filename, {
  fsCache: false,
  jsx: { runtime: 'automatic' },
  alias: {
    // The real keyboard-input-modality module touches Vite's
    // import.meta.hot at module scope; see the stub fixture.
    '@renderer/lib/keyboard/keyboard-input-modality': join(
      repoRoot,
      'tools/qa/fixtures/keyboard-input-modality-stub.cjs'
    ),
    '@shared': join(repoRoot, 'src/shared'),
    '@renderer': join(repoRoot, 'src/renderer/src')
  }
})
const React = require('react')
const { renderToString } = require('react-dom/server')
const { ShortcutsPage } = load('../../src/renderer/src/components/ShortcutsPage.tsx')
const { TooltipProvider } = load('../../src/renderer/src/components/ui/tooltip.tsx')

test('the app root wraps <App/> in TooltipProvider (Orca App.tsx shape)', () => {
  const main = fs.readFileSync(join(repoRoot, 'src/renderer/src/main.tsx'), 'utf8')
  assert.match(main, /import \{ TooltipProvider \} from '\.\/components\/ui\/tooltip'/)
  assert.match(main, /<TooltipProvider>\s*<App \/>\s*<\/TooltipProvider>/)
})

test('ShortcutsPage throws without TooltipProvider (the black-screen mechanism)', () => {
  assert.throws(
    () => renderToString(React.createElement(ShortcutsPage)),
    /must be used within `TooltipProvider`/
  )
})

test('ShortcutsPage renders its catalog under TooltipProvider', () => {
  const html = renderToString(
    React.createElement(TooltipProvider, null, React.createElement(ShortcutsPage))
  )
  assert.ok(html.includes('キーボードショートカット'))
  for (const title of [
    '設定を開く',
    'サイドバーを表示 / 隠す',
    '拡大',
    '縮小',
    '次の会話タブ',
    'チャット内を検索',
    'オートメーションを検索'
  ]) {
    assert.ok(html.includes(title), title)
  }
  // Default chords render as darwin glyphs (Mod+Comma, Mod+F, ...).
  assert.ok(html.includes('⌘'))
  // One recorder per effective default binding across the catalog:
  // 1+1+1 (zoom.in) +2 (zoom.out) +1+1+1+1+1 = 13.
  assert.equal((html.match(/data-shortcut-recorder=""/g) || []).length, 13)
})
