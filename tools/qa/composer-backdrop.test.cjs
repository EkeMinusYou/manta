// node --test tools/qa/composer-backdrop.test.cjs
// Issue #62: the composer's live-Markdown backdrop must not swap
// layers while an IME conversion is in flight (that swap blinked
// the quote bar/text on every conversion). The renderer's half of
// the fix (backdrop stays, composing segment underlined) is pinned
// by quote-blink-screen.cjs; this pins the pure line/composition
// model it paints from.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { composerLines, composerLiveComposition } = load(
  '../../src/shared/composer-markdown.ts'
)

test('quote lines keep their style and marker; removing > drops both', () => {
  const quoted = composerLines('> 引用です\n通常行')[0]
  assert.equal(quoted.style, 'quote')
  assert.deepEqual(quoted.marker, { from: 0, to: 2 })
  // Quote removal (引用解除): without the marker the same words are plain.
  assert.equal(composerLines('引用です')[0].style, 'plain')
  assert.equal(composerLines('>引用です')[0].style, 'quote')
})

test('live composition range ends at the caret and covers the converting text', () => {
  const live = composerLiveComposition('> 引用かな', '> 引用かな'.length, 2)
  assert.equal(live.text, '> 引用かな')
  assert.equal(live.text.slice(live.from, live.to), 'かな')
  assert.equal(live.to, live.text.length)
})

test('composition start is an empty range at the caret', () => {
  const live = composerLiveComposition('> ', 2, 0)
  assert.deepEqual([live.from, live.to], [2, 2])
})

test('CRLF drafts map DOM offsets into the normalized line model', () => {
  const live = composerLiveComposition('> a\r\nbかな', '> a\r\nbかな'.length, 2)
  assert.equal(live.text, '> a\nbかな')
  assert.equal(live.text.slice(live.from, live.to), 'かな')
  assert.equal(live.to, live.text.length)
})

test('lone CR maps one to one', () => {
  const live = composerLiveComposition('a\rbかな', 'a\rbかな'.length, 2)
  assert.equal(live.text, 'a\nbかな')
  assert.equal(live.text.slice(live.from, live.to), 'かな')
})

test('range clamps to the text and a missing caret means end of text', () => {
  assert.deepEqual(
    (() => { const l = composerLiveComposition('かな', 1, 10); return [l.from, l.to] })(),
    [0, 1]
  )
  assert.deepEqual(
    (() => { const l = composerLiveComposition('かな', null, 1); return [l.from, l.to] })(),
    [1, 2]
  )
})
