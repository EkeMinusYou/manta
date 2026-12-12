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
const { composerComposingInLine, composerLines, composerLiveComposition } = load(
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

// #92 follow-up: the composing range used to reach every line
// above the conversion with a fresh whole-text `to`, defeating
// the backdrop line memo on every IME keystroke (8,669 renders
// over 24 keys of a 360-line draft). Only lines the range
// intersects — clamped to line bounds — may carry a segment.
function segments(text, composing) {
  let start = 0
  return text.split('\n').map(line => {
    const seg = composerComposingInLine(start, line.length, composing)
    start += line.length + 1
    return seg
  })
}

test('composing segment reaches only the line it intersects', () => {
  const text = '> 一行目\n二行目です' // line0 len 5, line1 starts at 6
  assert.deepEqual(segments(text, { from: 7, to: 9 }), [undefined, { from: 1, to: 3 }])
  assert.deepEqual(segments(text, { from: 1, to: 3 }), [{ from: 1, to: 3 }, undefined])
})

test('a composition spanning the newline clamps to both line bounds', () => {
  const text = '> 一行目\n二行目です'
  assert.deepEqual(segments(text, { from: 4, to: 8 }), [{ from: 4, to: 5 }, { from: 0, to: 2 }])
})

test('boundary touches carry no segment on the untouched side', () => {
  const text = '> 一行目\n二行目です'
  // Ends exactly where line 1 starts.
  assert.deepEqual(segments(text, { from: 3, to: 6 }), [{ from: 3, to: 5 }, undefined])
  // Starts exactly where line 0 ends (on the newline).
  assert.deepEqual(segments(text, { from: 5, to: 8 }), [undefined, { from: 0, to: 2 }])
  // Empty ranges touch nothing, wherever they sit.
  assert.deepEqual(segments(text, { from: 6, to: 6 }), [undefined, undefined])
  assert.deepEqual(segments(text, { from: 0, to: 0 }), [undefined, undefined])
  assert.deepEqual(segments(text, null), [undefined, undefined])
  assert.deepEqual(segments(text, undefined), [undefined, undefined])
})

test('preceding lines stay segment-free as the conversion grows at the end', () => {
  const text = Array.from({ length: 360 }, () => '行です').join('\n') // len 3/line
  const lastStart = 359 * 4
  for (const to of [lastStart + 1, lastStart + 2, lastStart + 3]) {
    const segs = segments(text, { from: lastStart, to })
    assert.equal(segs.length, 360)
    assert.ok(segs.slice(0, 359).every(seg => seg === undefined),
      'no preceding line may churn while the tail conversion grows')
    assert.deepEqual(segs[359], { from: 0, to: to - lastStart })
  }
  // A range past the text end intersects no line.
  assert.ok(segments(text, { from: text.length + 10, to: text.length + 11 }).every(seg => seg === undefined))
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
