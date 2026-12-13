// node --test tools/qa/stream-text-pacing.test.cjs
// Issue #125: streaming text deltas coalesce per conversation before
// they touch display state. These pin the pacing contract the App
// handler relies on: one flush per window with text concatenated in
// arrival order, input-pending deferral bounded by a cap measured
// from the burst's first delta, boundary flush/drop, per-key
// isolation, and dispose semantics. Display-only: nothing here
// touches the journal or event order in the main process.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  STREAM_TEXT_FLUSH_INTERVAL_MS,
  STREAM_TEXT_MAX_DELAY_MS,
  STREAM_TEXT_MAX_FLUSH_INTERVAL_MS,
  streamFlushIntervalMs,
  createStreamTextCoalescer
} = load('../../src/renderer/src/lib/stream-text-coalescer.ts')

/** Deterministic clock + timers: advance(ms) fires due timers in time order. */
function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++
      timers.set(id, { fn, at: now + ms })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    advance(ms) {
      const until = now + ms
      for (;;) {
        let earliest = null
        for (const [id, timer] of timers) {
          if (timer.at <= until && (!earliest || timer.at < earliest.timer.at)) {
            earliest = { id, timer }
          }
        }
        if (!earliest) break
        timers.delete(earliest.id)
        now = Math.max(now, earliest.timer.at)
        earliest.timer.fn()
      }
      now = until
    },
    timerCount: () => timers.size
  }
}

function coalescer(clock, extra = {}) {
  return createStreamTextCoalescer({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    ...extra
  })
}

test('a burst of deltas flushes once, concatenated in arrival order', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (key, text) => flushed.push([key, text])
  for (const delta of ['あ', 'い', 'う', 'え', 'お']) stream.push('bot', delta, flush)
  assert.deepEqual(flushed, [])
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS - 1)
  assert.deepEqual(flushed, [])
  clock.advance(1)
  assert.deepEqual(flushed, [['bot', 'あいうえお']])
  assert.equal(stream.hasPending('bot'), false)
})

test('the cadence re-arms for the next burst instead of flushing per delta', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (_key, text) => flushed.push(text)
  stream.push('bot', '一', flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  stream.push('bot', '二', flush)
  stream.push('bot', '三', flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, ['一', '二三'])
})

test('input pending defers the flush, capped from the burst start', () => {
  const clock = fakeClock()
  let pendingInput = true
  const stream = coalescer(clock, { inputPending: () => pendingInput })
  const flushed = []
  stream.push('bot', 'x', (_key, text) => flushed.push(text))
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS * 3)
  assert.deepEqual(flushed, [])
  // The cap is measured from the first delta, not the last deferral:
  // at maxDelay the text lands even though input is still pending.
  clock.advance(STREAM_TEXT_MAX_DELAY_MS)
  assert.deepEqual(flushed, ['x'])
})

test('input pending clearing before the cap flushes on the next step', () => {
  const clock = fakeClock()
  let pendingInput = true
  const stream = coalescer(clock, { inputPending: () => pendingInput })
  const flushed = []
  stream.push('bot', 'x', (_key, text) => flushed.push(text))
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, [])
  pendingInput = false
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, ['x'])
})

test('a boundary flush applies pending text now and cancels its timer', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  stream.push('bot', 'ab', (_key, text) => flushed.push(text))
  stream.flush('bot')
  assert.deepEqual(flushed, ['ab'])
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS * 2)
  assert.deepEqual(flushed, ['ab']) // no second delivery from the old timer
})

test('drop discards pending text (a cleared conversation stays cleared)', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  stream.push('bot', 'ghost', (_key, text) => flushed.push(text))
  stream.drop('bot')
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS * 2)
  assert.deepEqual(flushed, [])
  assert.equal(stream.hasPending('bot'), false)
})

test('conversations are isolated by key (bot and side-chat keys)', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (key, text) => flushed.push([key, text])
  stream.push('botA', 'A1', flush)
  stream.push('botA\nchat1', 'C1', flush)
  stream.push('botB', 'B1', flush)
  stream.flush('botA\nchat1')
  assert.deepEqual(flushed, [['botA\nchat1', 'C1']])
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, [
    ['botA\nchat1', 'C1'],
    ['botA', 'A1'],
    ['botB', 'B1']
  ])
})

test('a flush that itself pushes starts a fresh burst, delivered once', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  stream.push('bot', '一', (key, text) => {
    flushed.push(text)
    stream.push(key, '二', (_k, t) => flushed.push(t))
  })
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, ['一'])
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, ['一', '二'])
})

test('empty deltas never arm a timer or flush', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  let calls = 0
  stream.push('bot', '', () => { calls++ })
  assert.equal(clock.timerCount(), 0)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS * 2)
  assert.equal(calls, 0)
})

test('reload guards: pending text is visible to hasPending, dropped text never resurrects', () => {
  // The App history loads skip their journal replace while deltas
  // are coalesced (live state wins), and the rewind reload drops
  // the key before replacing the transcript. Both ride on these
  // two primitives; pin the sequences here.
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (_key, text) => flushed.push(text)
  stream.push('bot', '途中', flush)
  assert.equal(stream.hasPending('bot'), true)
  stream.drop('bot') // rewind/clear: replacement transcript must stay clean
  assert.equal(stream.hasPending('bot'), false)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS * 4)
  assert.deepEqual(flushed, [])
  // A boundary flush (turn end) after pushes reports no longer pending.
  stream.push('bot', '了', flush)
  stream.flush('bot')
  assert.equal(stream.hasPending('bot'), false)
  assert.deepEqual(flushed, ['了'])
})

test('the flush interval grows with delivered size and caps (40k measurement)', () => {
  // Basis (#125 follow-up): on the 40k-char synthetic reply the
  // whole-bubble reparse made commits land ~90 ms apart despite the
  // 60 ms timer, with >100 ms long tasks late in the stream, while
  // forced layout read ~5 ms — parse dominates, so the cadence
  // steps up as the delivered size grows, capped at 300 ms.
  assert.equal(streamFlushIntervalMs(0), STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.equal(streamFlushIntervalMs(8000), STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.equal(streamFlushIntervalMs(11999), STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.equal(streamFlushIntervalMs(12000), 90)
  assert.equal(streamFlushIntervalMs(20000), 150)
  assert.equal(streamFlushIntervalMs(40000), STREAM_TEXT_MAX_FLUSH_INTERVAL_MS)
  assert.equal(streamFlushIntervalMs(100000), STREAM_TEXT_MAX_FLUSH_INTERVAL_MS)
})

test('a long turn flushes less often as it grows, but keeps progressing', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (_key, text) => flushed.push(text)
  stream.push('bot', 'x'.repeat(40000), flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed.map((t) => t.length), [40000])
  // Next burst paces at the grown interval, not the base cadence.
  stream.push('bot', 'y', flush)
  clock.advance(STREAM_TEXT_MAX_FLUSH_INTERVAL_MS - 1)
  assert.equal(flushed.length, 1)
  clock.advance(1)
  assert.deepEqual(flushed[1], 'y')
  // Display still advances between flushes while the turn grows.
  stream.push('bot', 'z1', flush)
  clock.advance(STREAM_TEXT_MAX_FLUSH_INTERVAL_MS)
  stream.push('bot', 'z2', flush)
  clock.advance(STREAM_TEXT_MAX_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed.slice(2), ['z1', 'z2'])
})

test('a boundary flush lands immediately and keeps the grown pacing until reset', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (_key, text) => flushed.push(text)
  stream.push('bot', 'x'.repeat(40000), flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  flushed.length = 0
  // Boundary (e.g. a tool row): pending text lands now, ahead of it.
  stream.push('bot', '前', flush)
  stream.flush('bot')
  assert.deepEqual(flushed, ['前'])
  // Mid-turn boundaries do not reset the size counter: the next
  // burst still paces at the grown interval.
  stream.push('bot', '後', flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, ['前'])
  clock.advance(STREAM_TEXT_MAX_FLUSH_INTERVAL_MS - STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, ['前', '後'])
  // The App resets at turn boundaries: a fresh bubble paces at base.
  stream.reset('bot')
  stream.push('bot', '新', flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed, ['前', '後', '新'])
})

test('drop and flushAll forget the size counter', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (_key, text) => flushed.push(text)
  stream.push('bot', 'x'.repeat(40000), flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  stream.drop('bot')
  stream.push('bot', 'y', flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed[1], 'y')
  stream.push('bot', 'z'.repeat(40000), flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  stream.push('bot', 'w', flush)
  stream.flushAll()
  assert.deepEqual(flushed[3], 'w')
  stream.push('bot', 'v', flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.deepEqual(flushed[4], 'v')
})

test('input-pending deferral still lands by the cap at the grown interval', () => {
  const clock = fakeClock()
  let pendingInput = true
  const stream = coalescer(clock, { inputPending: () => pendingInput })
  const flushed = []
  const flush = (_key, text) => flushed.push(text)
  // Deliver a long turn first with input clear, then type.
  pendingInput = false
  stream.push('bot', 'x'.repeat(40000), flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS)
  assert.equal(flushed.length, 1)
  pendingInput = true
  stream.push('bot', 'y', flush)
  clock.advance(STREAM_TEXT_MAX_DELAY_MS - 1)
  assert.equal(flushed.length, 1)
  clock.advance(1)
  assert.deepEqual(flushed[1], 'y')
})

test('flushAll delivers every key; dispose cancels timers and ignores later pushes', () => {
  const clock = fakeClock()
  const stream = coalescer(clock)
  const flushed = []
  const flush = (key, text) => flushed.push([key, text])
  stream.push('a', '1', flush)
  stream.push('b', '2', flush)
  stream.flushAll()
  assert.deepEqual(flushed, [['a', '1'], ['b', '2']])
  stream.push('a', '3', flush)
  stream.dispose()
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS * 2)
  assert.deepEqual(flushed, [['a', '1'], ['b', '2']])
  stream.push('a', '4', flush)
  clock.advance(STREAM_TEXT_FLUSH_INTERVAL_MS * 2)
  assert.deepEqual(flushed, [['a', '1'], ['b', '2']])
  assert.equal(stream.hasPending('a'), false)
})
