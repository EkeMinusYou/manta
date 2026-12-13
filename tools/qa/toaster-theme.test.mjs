// Issue #90: the bottom-right toasts (Sonner) followed Sonner's own
// palette instead of the app appearance — with no `theme` prop the
// library defaults to 'light', so every toast stayed white in dark
// mode. The fix mirrors Orca (components/ui/sonner.tsx +
// assets/main.css): App passes the host appearance theme (with the
// 'system' fallback Orca uses while settings load) and the
// --normal-* variables, and styles.css remaps the toast surface,
// text, muted/secondary/accent fills, buttons and the close button
// onto the --notice-* tokens. Run: node --test tools/qa/toaster-theme.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const appSource = readFileSync(join(repoRoot, 'src/renderer/src/App.tsx'), 'utf8')
const stylesSource = readFileSync(join(repoRoot, 'src/renderer/src/styles.css'), 'utf8')

const toasterTag = appSource.match(/<Toaster[\s\S]*?\/>/)?.[0] ?? ''

// The inserted [data-sonner-toaster] block: from the remap rule to
// the chat-appearance block that follows it.
const sonnerBlockStart = stylesSource.indexOf('\n[data-sonner-toaster] {\n  --popover:')
const sonnerBlockEnd = stylesSource.indexOf('\n/*\n * Chat appearance', sonnerBlockStart)
const sonnerBlock =
  sonnerBlockStart >= 0 && sonnerBlockEnd > sonnerBlockStart
    ? stylesSource.slice(sonnerBlockStart, sonnerBlockEnd)
    : ''

test('the Toaster follows the app appearance theme and keeps the bottom-right corner', () => {
  assert.ok(toasterTag, 'App.tsx renders a <Toaster />')
  assert.match(toasterTag, /theme=\{hostAppearance\?\.theme \?\? 'system'\}/)
  assert.match(toasterTag, /position="bottom-right"/)
})

test('the Toaster paints its surface, text and edge from the notice tokens', () => {
  assert.ok(toasterTag, 'App.tsx renders a <Toaster />')
  assert.match(toasterTag, /'--normal-bg': 'var\(--notice-surface\)'/)
  assert.match(toasterTag, /'--normal-text': 'var\(--popover-foreground\)'/)
  assert.match(toasterTag, /'--normal-border': 'var\(--notice-border\)'/)
})

test('styles.css remaps the toast tokens onto the notice palette', () => {
  assert.ok(sonnerBlock, 'styles.css carries the [data-sonner-toaster] block')
  for (const declaration of [
    '--popover: var(--notice-surface);',
    '--card: var(--notice-surface);',
    '--background: var(--notice-surface);',
    '--foreground: var(--popover-foreground);',
    '--card-foreground: var(--popover-foreground);',
    '--muted: var(--notice-muted);',
    '--muted-foreground: var(--notice-muted-foreground);',
    '--secondary: var(--notice-secondary);',
    '--secondary-foreground: var(--popover-foreground);',
    '--accent: var(--notice-accent);',
    '--accent-foreground: var(--notice-accent-foreground);',
    '--input: var(--notice-input);',
    '--border: var(--notice-edge);'
  ]) {
    assert.ok(sonnerBlock.includes(declaration), `remap carries ${declaration}`)
  }
})

test('styled toasts take their shadow, title and description from the notice tokens', () => {
  assert.ok(sonnerBlock, 'styles.css carries the [data-sonner-toaster] block')
  assert.match(sonnerBlock, /\[data-sonner-toast\]\[data-styled='true'\] \{\n[^}]*box-shadow: var\(--notice-shadow\)/)
  assert.match(sonnerBlock, /\[data-title\] \{\n\s*color: var\(--popover-foreground\)/)
  assert.match(sonnerBlock, /\[data-description\] \{\n\s*color: var\(--notice-description\)/)
})

test('toast action, cancel and close buttons follow the app palette', () => {
  assert.ok(sonnerBlock, 'styles.css carries the [data-sonner-toaster] block')
  assert.match(sonnerBlock, /\[data-button\] \{\n[^}]*background: var\(--primary\);[^}]*color: var\(--primary-foreground\)/)
  assert.match(sonnerBlock, /\[data-button\]\[data-cancel\] \{\n\s*background: var\(--secondary\);/)
  assert.match(sonnerBlock, /\[data-button\]\[data-cancel\][^}]*color: var\(--secondary-foreground\)/)
  assert.match(sonnerBlock, /\[data-close-button\] \{[^}]*background: var\(--notice-surface\);[^}]*border-color: var\(--notice-border\)/)
  assert.match(sonnerBlock, /\[data-close-button\]:hover \{[^}]*background: var\(--notice-accent\)/)
})

test('the notice tokens the toasts rely on exist for both palettes', () => {
  assert.match(stylesSource, /--notice-surface: var\(--popover\);/)
  assert.match(stylesSource, /\.dark \{\n[^}]*--notice-surface: color-mix\(in srgb, var\(--foreground\) 15%, var\(--popover\)\)/)
})
