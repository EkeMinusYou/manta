// node --test tools/qa/code-block-highlight.test.cjs
// #126: streaming code blocks must not re-run whole-block shiki on
// every chunk. Synthetic 400-line stream (40 cumulative updates):
// the legacy CodeBlock effect highlighted per update (40 high-
// lighter calls, ~2.5s of CPU in the local baseline measurement);
// the gate must make ZERO calls during the burst and ONE for the
// settled final code, single-flighted, with stale results never
// shown and finished HTML cached for history.
// #126 follow-up (#125 pacing: 60ms flushes, up to 300ms holds while
// typing): a uniform 300ms quiet window fires at every hold
// boundary (~100ms sync pass when input matters most). Blocks whose
// code has changed wait CODE_HIGHLIGHT_CHANGED_QUIET_MS instead;
// blocks first seen unchanged (static history) keep the short
// window. Flights also serialize globally across blocks.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  CODE_HIGHLIGHT_QUIET_MS,
  CODE_HIGHLIGHT_CHANGED_QUIET_MS,
  CODE_HIGHLIGHT_INPUT_IDLE_MS,
  CODE_HIGHLIGHT_INPUT_RECHECK_MS,
  createCodeHighlightGate,
  createUserInputActivityTracker,
  peekCodeHighlight
} = load('../../src/renderer/src/lib/code-block-highlight.ts')
const {
  createHighlightWorkerClient,
  highlightCode,
  planHighlightedChunks,
  splitHighlightedHtml,
  HIGHLIGHT_CHUNK_MIN_LINES,
  HIGHLIGHT_CHUNK_LINES
} = load('../../src/renderer/src/lib/syntax-highlight.ts')
const { highlightCodeWithShiki } = load(
  '../../src/renderer/src/lib/syntax-highlight-worker.ts'
)

function htmlToText(html) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

function fakeTimers() {
  let now = 0
  let seq = 0
  const pending = new Map()
  return {
    setTimeout(fn, ms) {
      const id = ++seq
      pending.set(id, { fn, at: now + ms })
      return id
    },
    clearTimeout(id) {
      pending.delete(id)
    },
    advance(ms) {
      const target = now + ms
      for (;;) {
        let next = null
        for (const [id, entry] of pending) {
          if (entry.at <= target && (!next || entry.at < next.entry.at)) {
            next = { id, entry }
          }
        }
        if (!next) break
        pending.delete(next.id)
        now = next.entry.at
        next.entry.fn()
      }
      now = target
    },
    pendingCount: () => pending.size
  }
}

function marker(code, lang) {
  return `<html lang=${lang}>${code}</html>`
}

function rig({ cache = new Map(), manual = false, ...gateOptions } = {}) {
  const timers = fakeTimers()
  const calls = []
  const flights = []
  let rejectNext = false
  const highlight = (code, lang) => {
    calls.push([code, lang])
    if (manual) {
      return new Promise((resolve, reject) => flights.push({ resolve, reject, code, lang }))
    }
    if (rejectNext) {
      rejectNext = false
      return Promise.reject(new Error('grammar failed'))
    }
    return Promise.resolve(marker(code, lang))
  }
  const shown = []
  let current = null
  const gate = createCodeHighlightGate({
    highlight,
    onHtml: (html) => {
      current = html
      shown.push(html)
    },
    timers,
    cache,
    quietMs: CODE_HIGHLIGHT_QUIET_MS,
    changedQuietMs: CODE_HIGHLIGHT_CHANGED_QUIET_MS,
    ...gateOptions
  })
  return {
    gate,
    timers,
    calls,
    flights,
    shown,
    current: () => current,
    failNext() {
      rejectNext = true
    }
  }
}

const lines = (n) =>
  Array.from({ length: n }, (_, i) =>
    `export const value${i}: number = compute(${i}, "item-${i}") // line ${i}`).join('\n')

test('quiet windows are the documented 300ms (static) / 1000ms (changed)', () => {
  assert.equal(CODE_HIGHLIGHT_QUIET_MS, 300)
  assert.equal(CODE_HIGHLIGHT_CHANGED_QUIET_MS, 1000)
})

test('400-line burst: zero highlight calls while streaming, one for the final code', async () => {
  const r = rig()
  let legacyCalls = 0 // the pre-fix effect highlighted on every update
  for (let n = 10; n <= 400; n += 10) {
    legacyCalls++
    r.gate.update(lines(n), 'typescript')
    r.timers.advance(50) // chunk cadence well inside the quiet window
    assert.equal(r.calls.length, 0, `no highlight at ${n} lines`)
    assert.equal(r.current(), null, 'plain (readable) code streams')
  }
  // The last loop step already advanced 50ms past the final update;
  // a block observed changing waits the long window (see cadence
  // tests below), so completion settles at 1000ms of quiet.
  r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS - 51)
  assert.equal(r.calls.length, 0, 'still quiet, still plain')
  r.timers.advance(1)
  assert.equal(r.calls.length, 1, 'exactly one settled highlight')
  assert.equal(r.calls[0][0], lines(400), 'highlighted text is the final code, untransformed')
  assert.equal(r.calls[0][1], 'typescript')
  await flush()
  assert.equal(r.current(), marker(lines(400), 'typescript'), 'final display is the settled highlight')
  assert.equal(legacyCalls, 40, 'legacy per-update model for comparison')
  assert.ok(r.calls.length < legacyCalls / 10, 'high-cost calls drop by more than 10x')
  r.gate.dispose()
})

test('a mid-stream pause highlights once; the next chunk falls back to plain latest code', async () => {
  const r = rig()
  r.gate.update(lines(200), 'typescript')
  r.timers.advance(300)
  await flush()
  assert.equal(r.current(), marker(lines(200), 'typescript'))
  assert.equal(r.calls.length, 1)
  r.gate.update(lines(210), 'typescript')
  assert.equal(r.current(), null, 'new chunk replaces settled HTML with plain latest code')
  r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS)
  await flush()
  assert.equal(r.calls.length, 2)
  assert.equal(r.calls[1][0], lines(210))
  assert.equal(r.current(), marker(lines(210), 'typescript'))
  r.gate.dispose()
})

test('repeated updates with unchanged code are no-ops (render churn is not streaming)', async () => {
  const r = rig()
  const code = lines(20)
  for (let i = 0; i < 5; i++) {
    r.gate.update(code, 'typescript')
    r.timers.advance(100)
  }
  await flush()
  assert.equal(r.calls.length, 1, 'window armed by the first sight of this code')
  assert.equal(r.current(), marker(code, 'typescript'))
  r.gate.dispose()
})

test('single flight: a superseded result is never shown, the settled latest follows at once', async () => {
  const r = rig({ manual: true })
  r.gate.update(lines(100), 'typescript')
  r.timers.advance(300)
  assert.equal(r.calls.length, 1)
  r.gate.update(lines(110), 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS) // quiet fires during the flight: must not start a second one
  assert.equal(r.calls.length, 1, 'one flight at a time')
  r.flights[0].resolve(marker(lines(100), 'typescript'))
  await flush()
  assert.equal(r.current(), null, 'stale HTML for superseded code is discarded')
  assert.equal(r.calls.length, 2, 'latest starts immediately — its quiet window already passed')
  assert.equal(r.calls[1][0], lines(110))
  r.flights[1].resolve(marker(lines(110), 'typescript'))
  await flush()
  assert.equal(r.current(), marker(lines(110), 'typescript'))
  r.gate.dispose()
})

test('dispose (unmount) cancels the timer and silences a late flight', async () => {
  const armed = rig({ manual: true })
  armed.gate.update(lines(50), 'typescript')
  armed.gate.dispose()
  armed.timers.advance(5000)
  assert.equal(armed.calls.length, 0, 'pending window cancelled')
  armed.gate.update(lines(60), 'typescript')
  armed.timers.advance(5000)
  assert.equal(armed.calls.length, 0, 'updates after dispose are ignored')

  const flying = rig({ manual: true })
  flying.gate.update(lines(50), 'typescript')
  flying.timers.advance(300)
  assert.equal(flying.calls.length, 1)
  const shownBefore = flying.shown.length
  flying.gate.dispose()
  flying.flights[0].resolve(marker(lines(50), 'typescript'))
  await flush()
  assert.equal(flying.shown.length, shownBefore, 'no setState after unmount')
  assert.equal(flying.current(), null)
})

test('a failed highlight stays plain with no retry storm; the next distinct code retries', async () => {
  const r = rig()
  r.failNext()
  r.gate.update(lines(80), 'typescript')
  r.timers.advance(300)
  await flush()
  assert.equal(r.current(), null, 'plain readable code after failure (error/stop settle)')
  r.timers.advance(5000)
  assert.equal(r.calls.length, 1, 'no silent retries')
  r.gate.update(lines(90), 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS)
  await flush()
  assert.equal(r.calls.length, 2)
  assert.equal(r.current(), marker(lines(90), 'typescript'))
  r.gate.dispose()
})

test('finished HTML is cached for history remounts; a language change misses', async () => {
  const cache = new Map()
  const first = rig({ cache })
  const code = lines(120)
  first.gate.update(code, 'typescript')
  first.timers.advance(300)
  await flush()
  assert.equal(first.calls.length, 1)
  first.gate.dispose()

  const remount = rig({ cache })
  remount.gate.update(code, 'typescript')
  assert.equal(remount.current(), marker(code, 'typescript'), 'synchronous cache hit, colored at once')
  assert.equal(remount.calls.length, 0)
  assert.equal(peekCodeHighlight(code, 'typescript', cache), marker(code, 'typescript'))

  remount.gate.update(code, 'python')
  assert.equal(remount.current(), null, 'same code, other language: plain until re-highlighted')
  remount.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS)
  await flush()
  assert.deepEqual(remount.calls, [[code, 'python']])
  assert.equal(remount.current(), marker(code, 'python'))
  remount.gate.dispose()
})

test('cache evicts oldest beyond the entry bound', async () => {
  const cache = new Map()
  const r = rig({ cache, cacheMaxEntries: 2 })
  for (const n of [10, 20, 30]) {
    r.gate.update(lines(n), 'typescript')
    r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS)
    await flush()
  }
  assert.equal(peekCodeHighlight(lines(10), 'typescript', cache), null, 'oldest evicted')
  assert.equal(peekCodeHighlight(lines(20), 'typescript', cache), marker(lines(20), 'typescript'))
  assert.equal(peekCodeHighlight(lines(30), 'typescript', cache), marker(lines(30), 'typescript'))
  r.gate.dispose()
})

test('unsupported language or empty code never calls the highlighter', async () => {
  const r = rig()
  r.gate.update(lines(10), null)
  r.gate.update('', 'typescript')
  r.timers.advance(5000)
  await flush()
  assert.equal(r.calls.length, 0)
  assert.equal(r.current(), null)
  r.gate.dispose()
})

// #125 pacing simulation: display updates reach the app every
// 60ms normally, held up to 300ms while the owner types. Ten
// cumulative batches grow the synthetic block 40 -> 400 lines.
async function cadence(gaps, gateOptions = {}) {
  const r = rig(gateOptions)
  let n = 0
  for (const gap of gaps) {
    n += 40
    r.gate.update(lines(n), 'typescript')
    r.timers.advance(gap)
    await flush()
  }
  const duringCalls = r.calls.length
  r.gate.dispose()
  return { duringCalls, calls: r.calls }
}

test('#125 pacing with a uniform 300ms window reproduces the per-hold firing (legacy model)', async () => {
  const held = await cadence(Array(10).fill(300), {
    changedQuietMs: CODE_HIGHLIGHT_QUIET_MS
  })
  assert.ok(held.duringCalls >= 8, `300ms holds fired per batch (got ${held.duringCalls})`)
  const jitter = await cadence(
    Array.from({ length: 10 }, (_, i) => (i % 2 ? 310 : 290)),
    { changedQuietMs: CODE_HIGHLIGHT_QUIET_MS }
  )
  assert.ok(jitter.duringCalls >= 4, `290/310 jitter fired repeatedly (got ${jitter.duringCalls})`)
})

test('#125 pacing: 60ms flushes, 300ms holds and jitter never fire mid-stream; completion settles once', async () => {
  for (const [name, gaps] of [
    ['60ms', Array(10).fill(60)],
    ['jitter290/310', Array.from({ length: 10 }, (_, i) => (i % 2 ? 310 : 290))]
  ]) {
    const { duringCalls } = await cadence(gaps)
    assert.equal(duringCalls, 0, `${name}: no highlight while streaming`)
  }

  // 300ms holds: the first sighting's short window can fire once at
  // the very first boundary (timer vs. next flush order), then the
  // changed window takes over — at most one early pass, never one
  // per hold, and the settled final code still wins.
  const r = rig()
  let n = 0
  for (let i = 0; i < 10; i++) {
    n += 40
    r.gate.update(lines(n), 'typescript')
    r.timers.advance(300)
    await flush()
    assert.ok(r.calls.length <= 1, `300ms hold ${i + 1}: at most the first-sighting boundary pass`)
  }
  // The loop already advanced 300ms past the final update.
  r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS - 301)
  const beforeFinal = r.calls.length
  r.timers.advance(1)
  await flush()
  assert.equal(r.calls.length, beforeFinal + 1, 'one settled pass after completion')
  assert.equal(r.calls.at(-1)[0], lines(400), 'final pass highlights the completed code (what copy returns)')
  assert.equal(r.current(), marker(lines(400), 'typescript'), 'completed/stopped/error settle shows the latest code')
  r.gate.dispose()
})

test('static history (first seen unchanged) settles at the short window, not delayed', async () => {
  const r = rig()
  r.gate.update(lines(400), 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_QUIET_MS - 1)
  assert.equal(r.calls.length, 0)
  r.timers.advance(1)
  await flush()
  assert.equal(r.calls.length, 1)
  assert.equal(r.current(), marker(lines(400), 'typescript'))
  r.gate.dispose()
})

test('multiple static blocks settling together serialize globally, yielding between flights', async () => {
  let active = 0
  let maxActive = 0
  const flights = []
  const highlight = (code, lang) => {
    active++
    maxActive = Math.max(maxActive, active)
    return new Promise((resolve) =>
      flights.push({ code, resolve: (v) => { active--; resolve(v) } })
    )
  }
  const rigs = [10, 20, 30].map((n) => {
    const timers = fakeTimers()
    let current = null
    const gate = createCodeHighlightGate({
      highlight,
      onHtml: (html) => { current = html },
      timers,
      cache: new Map()
    })
    return { gate, timers, code: lines(n), current: () => current }
  })
  for (const r of rigs) r.gate.update(r.code, 'typescript')
  for (const r of rigs) r.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  assert.equal(flights.length, 1, 'only the first block starts; the rest queue behind the lock')
  assert.equal(maxActive, 1)
  for (let i = 0; i < rigs.length; i++) {
    flights[i].resolve(marker(rigs[i].code, 'typescript'))
    await flush()
    if (i < rigs.length - 1) {
      assert.equal(flights.length, i + 1, 'next flight waits for the inter-flight yield')
      rigs[i].timers.advance(0)
      assert.equal(flights.length, i + 2, 'yield elapsed: next block starts')
    }
  }
  await flush()
  assert.equal(maxActive, 1, 'never two synchronous passes at once')
  for (const r of rigs) {
    assert.equal(r.current(), marker(r.code, 'typescript'), 'every queued block settles')
    r.gate.dispose()
  }
})

test('cache byte bound evicts large entries even under the entry bound', async () => {
  const cache = new Map()
  const big = lines(400)
  const bigger = big + '\n// tail'
  // One settled entry (code + HTML, counted x2) fits under 100k;
  // two do not, long before the 48-entry bound matters. (Real
  // 400-line shiki HTML is ~370KB, so the byte bound is the one
  // that binds first in production too.)
  const r = rig({ cache, cacheMaxBytes: 100000 })
  r.gate.update(big, 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  await flush()
  r.gate.update(bigger, 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS)
  await flush()
  assert.equal(peekCodeHighlight(big, 'typescript', cache), null, 'oldest large entry evicted by bytes')
  assert.equal(
    peekCodeHighlight(bigger, 'typescript', cache),
    marker(bigger, 'typescript')
  )
  assert.equal(cache.size, 1, 'retained bytes stay bounded')
  r.gate.dispose()
})

test('real shiki (worker-thread conversion): a streamed 400-line block settles to one dual-theme highlight of the final code', async () => {
  // The conversion that used to run on the UI thread now runs in
  // the Web Worker; highlightCodeWithShiki is that worker's entry
  // function, exercised here directly (no Worker global in Node).
  // The main-thread highlightCode path is pinned separately below:
  // it must reject rather than convert synchronously.
  const calls = []
  const shown = []
  const gate = createCodeHighlightGate({
    highlight: (code, lang) => {
      calls.push([code, lang])
      return highlightCodeWithShiki(code, lang)
    },
    onHtml: (html) => shown.push(html),
    quietMs: 40,
    changedQuietMs: 40,
    cache: new Map()
  })
  for (let n = 10; n <= 400; n += 10) gate.update(lines(n), 'typescript')
  assert.equal(calls.length, 0, 'no shiki pass during the burst')
  const deadline = Date.now() + 10000
  let html = null
  while (Date.now() < deadline) {
    html = shown.filter(Boolean).at(-1) ?? null
    if (html) break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  gate.dispose()
  assert.equal(calls.length, 1, 'one shiki pass for the settled block')
  assert.equal(calls[0][0], lines(400))
  assert.ok(html.includes('--shiki-light'), 'light theme variables present')
  assert.ok(html.includes('--shiki-dark'), 'dark theme variables present')
  assert.ok(html.includes('<span'), 'token spans present (language matched)')
  const text = html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
  assert.equal(text, lines(400), 'highlighted text is exactly the final code (what copy returns)')
})

// #144: input priority. The settled pass used to fire on the code's
// quiet window alone, landing mid-typing (#143). While the owner is
// entering text (keys / IME composition) a flight must neither
// start nor apply; it resumes after the input idle window.
function fakeInputActivity() {
  const state = { active: false }
  return { state, activity: { isActive: () => state.active } }
}

test('input tracker: idle by default, keydown activates until the idle window, modifiers ignored', () => {
  let nowMs = 1000
  const tracker = createUserInputActivityTracker({ now: () => nowMs })
  assert.equal(tracker.isActive(), false, 'no input yet')
  tracker.noteKeydown('Control')
  tracker.noteKeydown('Shift')
  assert.equal(tracker.isActive(), false, 'lone modifiers are not text entry')
  tracker.noteKeydown('a')
  assert.equal(tracker.isActive(), true)
  nowMs += CODE_HIGHLIGHT_INPUT_IDLE_MS - 1
  assert.equal(tracker.isActive(), true, 'still inside the idle window')
  nowMs += 1
  assert.equal(tracker.isActive(), false, 'idle window elapsed')
  tracker.noteBeforeInput()
  assert.equal(tracker.isActive(), true, 'beforeinput counts (IME updates included)')
})

test('input tracker: composition blocks for its whole duration, then restarts the idle window', () => {
  let nowMs = 0
  const tracker = createUserInputActivityTracker({ now: () => nowMs })
  tracker.noteCompositionStart()
  nowMs += 100000
  assert.equal(tracker.isActive(), true, 'composition never times out')
  tracker.noteCompositionEnd()
  assert.equal(tracker.isActive(), true, 'just committed: idle window runs from composition end')
  nowMs += CODE_HIGHLIGHT_INPUT_IDLE_MS
  assert.equal(tracker.isActive(), false)
})

test('input active at quiet expiry defers the flight start until idle', async () => {
  const input = fakeInputActivity()
  input.state.active = true
  const r = rig({ inputActivity: input.activity })
  r.gate.update(lines(50), 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  await flush()
  assert.equal(r.calls.length, 0, 'no highlight starts under the keys')
  assert.equal(r.current(), null, 'plain code while typing')
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS * 4)
  assert.equal(r.calls.length, 0, 'rechecks do not start it either')
  input.state.active = false
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS)
  await flush()
  assert.equal(r.calls.length, 1, 'starts promptly once idle')
  assert.equal(r.current(), marker(lines(50), 'typescript'))
  r.gate.dispose()
})

test('a flight finishing while input is active defers application (result still cached)', async () => {
  const input = fakeInputActivity()
  const cache = new Map()
  const r = rig({ manual: true, cache, inputActivity: input.activity })
  const code = lines(60)
  r.gate.update(code, 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  assert.equal(r.calls.length, 1, 'flight started while idle')
  input.state.active = true
  r.flights[0].resolve(marker(code, 'typescript'))
  await flush()
  await flush()
  assert.equal(r.current(), null, 'finished HTML is not applied under the keys')
  assert.equal(
    peekCodeHighlight(code, 'typescript', cache),
    marker(code, 'typescript'),
    'but the result is cached for when it applies'
  )
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS * 3)
  assert.equal(r.current(), null, 'still deferred while active')
  input.state.active = false
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS)
  assert.equal(r.current(), marker(code, 'typescript'), 'applied at the first idle recheck')
  assert.equal(r.calls.length, 1, 'no second conversion for the deferred application')
  r.gate.dispose()
})

test('a queued flight handed over by the global pump defers its start if typing resumed', async () => {
  const input = fakeInputActivity()
  const a = rig({ manual: true, inputActivity: input.activity })
  const b = rig({ manual: true, inputActivity: input.activity })
  a.gate.update(lines(10), 'typescript')
  a.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  assert.equal(a.calls.length, 1, 'first block owns the flight')
  b.gate.update(lines(20), 'typescript')
  b.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  assert.equal(b.calls.length, 0, 'second block queued behind the lock')
  input.state.active = true
  a.flights[0].resolve(marker(lines(10), 'typescript'))
  await flush()
  await flush()
  a.timers.advance(0) // inter-flight yield: the pump hands over
  assert.equal(b.calls.length, 0, 'pump does not start it under the keys')
  assert.equal(a.current(), null, 'first result application is deferred too')
  input.state.active = false
  a.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS)
  b.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS)
  await flush()
  assert.equal(a.current(), marker(lines(10), 'typescript'))
  assert.equal(b.calls.length, 1, 'second block starts once idle')
  b.flights[0].resolve(marker(lines(20), 'typescript'))
  await flush()
  assert.equal(b.current(), marker(lines(20), 'typescript'))
  a.gate.dispose()
  b.gate.dispose()
})

test('a cache hit while input is active defers showing (no conversion either way)', async () => {
  const cache = new Map()
  const prime = rig({ cache })
  const code = lines(30)
  prime.gate.update(code, 'typescript')
  prime.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  await flush()
  prime.gate.dispose()

  const input = fakeInputActivity()
  input.state.active = true
  const r = rig({ cache, inputActivity: input.activity })
  r.gate.update(code, 'typescript')
  assert.equal(r.current(), null, 'cached HTML waits for idle like any application')
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS * 2)
  assert.equal(r.current(), null)
  input.state.active = false
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS)
  assert.equal(r.current(), marker(code, 'typescript'))
  assert.equal(r.calls.length, 0, 'served from cache, never converted')
  r.gate.dispose()
})

test('gate + tracker: IME composition holds the flight across gate timers until composition ends and input idles', async () => {
  let nowMs = 1000
  const tracker = createUserInputActivityTracker({ now: () => nowMs })
  const r = rig({ inputActivity: tracker })
  tracker.noteKeydown('k')
  r.gate.update(lines(40), 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  assert.equal(r.calls.length, 0, 'keystroke shortly before quiet expiry defers the start')
  tracker.noteCompositionStart()
  nowMs = 500000 // wall-clock idle window long past, composition still open
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS * 4)
  assert.equal(r.calls.length, 0, 'composition blocks regardless of elapsed time')
  tracker.noteCompositionEnd()
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS * 2)
  assert.equal(r.calls.length, 0, 'idle window runs from composition end')
  nowMs += CODE_HIGHLIGHT_INPUT_IDLE_MS
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS)
  await flush()
  assert.equal(r.calls.length, 1, 'flight starts after composition + idle')
  assert.equal(r.current(), marker(lines(40), 'typescript'))
  r.gate.dispose()
})

test('a deferred application is discarded when the code changes underneath it', async () => {
  const input = fakeInputActivity()
  const r = rig({ manual: true, inputActivity: input.activity })
  r.gate.update(lines(10), 'typescript')
  r.timers.advance(CODE_HIGHLIGHT_QUIET_MS)
  input.state.active = true
  r.flights[0].resolve(marker(lines(10), 'typescript'))
  await flush()
  await flush()
  assert.equal(r.current(), null, 'result for lines(10) deferred')
  r.gate.update(lines(20), 'typescript') // supersedes the deferred show
  input.state.active = false
  r.timers.advance(CODE_HIGHLIGHT_INPUT_RECHECK_MS)
  assert.equal(r.current(), null, 'stale deferred HTML never shows')
  r.timers.advance(CODE_HIGHLIGHT_CHANGED_QUIET_MS)
  await flush()
  assert.equal(r.calls.length, 2, 'latest code converts after its own quiet window')
  r.flights[1].resolve(marker(lines(20), 'typescript'))
  await flush()
  assert.equal(r.current(), marker(lines(20), 'typescript'))
  r.gate.dispose()
})

// #144: worker client protocol. The conversion must live off the UI
// thread; every failure path rejects (plain display) and never
// falls back to an in-page synchronous conversion.
function fakeHighlightWorker() {
  const listeners = { message: [], error: [], messageerror: [] }
  const messages = []
  const worker = {
    messages,
    terminated: false,
    postMessage(message) {
      messages.push(message)
    },
    terminate() {
      worker.terminated = true
    },
    addEventListener(type, fn) {
      listeners[type].push(fn)
    },
    respond(data) {
      for (const fn of listeners.message) fn({ data })
    },
    fail() {
      for (const fn of listeners.error) fn()
    }
  }
  return worker
}

test('worker client creates one worker lazily, resolves by request id, and reuses it', async () => {
  const worker = fakeHighlightWorker()
  let created = 0
  const client = createHighlightWorkerClient(() => {
    created++
    return worker
  })
  assert.equal(created, 0, 'no worker before the first highlight')
  const first = client.highlight('const a = 1', 'typescript')
  assert.equal(created, 1)
  assert.deepEqual(worker.messages, [
    { id: 1, code: 'const a = 1', lang: 'typescript' }
  ])
  worker.respond({ id: 99, ok: true, html: 'stray' })
  worker.respond({ id: 1, ok: true, html: '<pre>one</pre>' })
  assert.equal(await first, '<pre>one</pre>', 'stray ids do not settle the call')
  const second = client.highlight('const b = 2', 'typescript')
  assert.equal(created, 1, 'same worker reused')
  assert.equal(worker.messages[1].id, 2)
  worker.respond({ id: 2, ok: true, html: '<pre>two</pre>' })
  assert.equal(await second, '<pre>two</pre>')
  client.dispose()
})

test('worker client: an error response rejects only that call; the next call still works', async () => {
  const worker = fakeHighlightWorker()
  const client = createHighlightWorkerClient(() => worker)
  const failing = client.highlight('const a = 1', 'typescript')
  worker.respond({ id: 1, ok: false, error: 'grammar exploded' })
  await assert.rejects(failing, /grammar exploded/)
  const next = client.highlight('const a = 1', 'typescript')
  worker.respond({ id: 2, ok: true, html: '<pre>ok</pre>' })
  assert.equal(await next, '<pre>ok</pre>')
  client.dispose()
})

test('worker client: a worker error rejects pending calls, terminates, and latches failed (no recreation)', async () => {
  const worker = fakeHighlightWorker()
  let created = 0
  const client = createHighlightWorkerClient(() => {
    created++
    return worker
  })
  const first = client.highlight('const a = 1', 'typescript')
  const second = client.highlight('const b = 2', 'typescript')
  worker.fail()
  await assert.rejects(first, /highlight worker failed/)
  await assert.rejects(second, /highlight worker failed/)
  assert.equal(worker.terminated, true)
  await assert.rejects(client.highlight('const c = 3', 'typescript'), /unavailable/)
  assert.equal(created, 1, 'a latched failure never constructs another worker')
  client.dispose()
})

test('worker client: a throwing factory rejects without any synchronous fallback and is not retried', async () => {
  let attempts = 0
  const client = createHighlightWorkerClient(() => {
    attempts++
    throw new Error('Web Worker unavailable')
  })
  await assert.rejects(client.highlight('const a = 1', 'typescript'), /unavailable/)
  await assert.rejects(client.highlight('const a = 1', 'typescript'), /unavailable/)
  assert.equal(attempts, 1, 'startup failure latches: plain display, no per-block retries')
  client.dispose()
})

test('main-thread highlightCode rejects when no Worker exists (Node) instead of converting synchronously', async () => {
  assert.equal(typeof Worker, 'undefined', 'test premise: Node has no global Worker')
  await assert.rejects(highlightCode('const a = 1', 'typescript'), /Worker/)
})

// #144: chunked application planning. Splitting happens on the
// worker's whole-block HTML at shiki line boundaries, so syntax
// spanning lines (template literals, block comments), empty lines
// and a trailing newline keep their exact places, and the chunk
// texts reassemble to the precise code (what selection/copy sees).
test('highlighted HTML splits at line boundaries with context, empty lines and exact text intact', async () => {
  const code = [
    'const text = `first',
    'second ${value} third`;',
    '/* block',
    'still comment */',
    '',
    'const after = 1;',
    ''
  ].join('\n')
  const html = await highlightCodeWithShiki(code, 'typescript')
  const parts = splitHighlightedHtml(html)
  assert.ok(parts, 'shiki shape recognized')
  assert.equal(parts.lines.length, code.split('\n').length)
  assert.ok(
    parts.lines.every((line) => line.startsWith('<span class="line"')),
    'every part is one complete line span'
  )
  assert.equal(parts.lines[4], '<span class="line"></span>', 'empty line preserved')
  assert.equal(
    parts.lines[6],
    '<span class="line"></span>',
    'trailing newline keeps its empty last line'
  )
  assert.ok(
    parts.lines[2].includes('6A737D') && parts.lines[3].includes('6A737D'),
    'block-comment context colors both lines identically'
  )
  assert.ok(
    parts.lines[1].includes('--shiki-light') && parts.lines[1].includes('--shiki-dark'),
    'multi-line template token keeps dual-theme variables on its second line'
  )

  const plan = planHighlightedChunks(html, code, { minLines: 3, linesPerChunk: 2 })
  assert.ok(plan)
  assert.equal(plan.chunks.length, Math.ceil(code.split('\n').length / 2))
  assert.equal(plan.totalLines, code.split('\n').length)
  const rejoined = plan.chunks.map(htmlToText).join('\n')
  assert.equal(rejoined, code, 'chunk texts reassemble to the exact code')
  for (const chunk of plan.chunks) {
    assert.ok(chunk.startsWith('<pre'), 'each slice is a complete pre fragment')
    assert.ok(chunk.endsWith('</code></pre>'), 'each slice is closed')
  }

  assert.equal(
    planHighlightedChunks(html, code),
    null,
    'below the default line threshold the block renders whole'
  )
  assert.equal(
    planHighlightedChunks(html, code + '\nconst extra = 2;'),
    null,
    'a line-count mismatch falls back to whole rendering'
  )
  assert.equal(splitHighlightedHtml('<pre>not shiki</pre>'), null)
  assert.equal(HIGHLIGHT_CHUNK_MIN_LINES, 120)
  assert.equal(HIGHLIGHT_CHUNK_LINES, 40)
})
