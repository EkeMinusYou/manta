// node --test tools/qa/worker-refresh.test.cjs
// #155 regression: onWorkerEvent bursts used to fire one listWorkers
// (and, for the open worker, one readWorker) per event, each landing
// as a fresh state object — five notifications, five reads, five
// applies, and a progress-poll restart per apply even when nothing
// had changed. The renderer-side coalescer
// (lib/worker-refresh-coalescer.ts, shaped on Orca's
// orchestration-session-workers feed) pins instead: one read per
// key in flight, mid-read notifications collapse into a single
// trailing re-read, an unchanged result never applies, an apply
// behind pending input waits (capped), and the final state always
// lands. Generation freshness stays the caller's (#149): the guard
// seam is exercised here, not reimplemented. Synthetic data only;
// the last test measures old-style vs coalesced request/apply counts
// under the same conditions (#152's shape, small scale).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  createKeyedReadCoalescer,
  workerSummaryListsEqual,
  workerReadResultsEqual,
  dispatchSummariesEqual,
  WORKER_REFRESH_MAX_INPUT_DELAY_MS,
  WORKER_REFRESH_INPUT_RETRY_MS
} = load('../../src/renderer/src/lib/worker-refresh-coalescer.ts')

const flush = () => new Promise((resolve) => setImmediate(resolve))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A load whose every call is settled by hand, in call order. */
function controllableLoad() {
  const calls = []
  return {
    calls,
    load(key) {
      const d = deferred()
      calls.push({ key, ...d })
      return d.promise
    }
  }
}

function recorder() {
  const applied = []
  const errors = []
  return {
    applied,
    errors,
    apply(key, value) {
      applied.push([key, value])
    },
    onError(key, error) {
      errors.push([key, error])
    }
  }
}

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
    }
  }
}

const workers = (status) => [
  { id: 'w1', botName: 'Studio', status, updatedAt: 't1', lastTask: { id: 'task-1', status, resultText: '結果' } },
  { id: 'w2', botName: 'Studio', status: 'idle', updatedAt: 't1' }
]

test('five notifications during one read collapse into one trailing re-read', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply, onError: rec.onError })
  const outcomes = [refresh.request('Studio')]
  for (let i = 0; i < 4; i += 1) outcomes.push(refresh.request('Studio'))
  assert.deepEqual(outcomes, ['started', 'trailing', 'trailing', 'trailing', 'trailing'])
  assert.equal(calls.length, 1, 'one read in flight per bot, never five')
  assert.equal(refresh.isBusy('Studio'), true)
  assert.equal(refresh.hasTrailing('Studio'), true)

  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(calls.length, 2, 'the burst queued exactly one re-read')
  assert.deepEqual(rec.applied, [['Studio', workers('running')]])

  calls[1].resolve(workers('idle'))
  await flush()
  assert.equal(calls.length, 2, 'no third read: the trailing request was consumed')
  assert.deepEqual(rec.applied.at(-1), ['Studio', workers('idle')], 'the final state lands')
  assert.equal(refresh.isBusy('Studio'), false)
})

test('a burst spanning the trailing read queues one more, never a parallel read', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  refresh.request('Studio')
  refresh.request('Studio')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(calls.length, 2)
  // More events land while the trailing read is in flight.
  refresh.request('Studio')
  refresh.request('Studio')
  refresh.request('Studio')
  assert.equal(calls.length, 2, 'still one in flight')
  calls[1].resolve(workers('running'))
  await flush()
  assert.equal(calls.length, 3, 'exactly one further re-read')
  calls[2].resolve(workers('idle'))
  await flush()
  assert.equal(rec.applied.length, 3)
  assert.equal(refresh.isBusy('Studio'), false)
})

test('settled and resumed states arriving mid-read are never lost', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  // Read 1 starts; the worker ends, fails, and is resumed while it flies.
  refresh.request('Studio')
  refresh.request('Studio')
  refresh.request('Studio')
  calls[0].resolve(workers('done'))
  await flush()
  calls[1].resolve(workers('failed'))
  await flush()
  assert.deepEqual(rec.applied.at(-1)[1][0].status, 'failed')
  // The resume event starts a fresh read (nothing outstanding).
  refresh.request('Studio')
  assert.equal(calls.length, 3)
  calls[2].resolve(workers('running'))
  await flush()
  assert.deepEqual(rec.applied.at(-1)[1][0].status, 'running', 'the resumed state is the last word')
})

test('an unchanged result never applies again, but the next change does', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: rec.apply,
    equals: (a, b) => workerSummaryListsEqual(a, b)
  })
  refresh.request('Studio')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 1)
  // A duplicate notification burst: the re-read returns fresh but
  // identical objects — no apply, so no new state reference lands.
  refresh.request('Studio')
  refresh.request('Studio')
  calls[1].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 1, 'identical re-read suppressed')
  calls[2].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 1, 'its trailing re-read was identical too')
  // A real change still applies after suppressed rounds.
  refresh.request('Studio')
  calls[3].resolve(workers('idle'))
  await flush()
  assert.equal(rec.applied.length, 2)
  assert.deepEqual(rec.applied.at(-1)[1], workers('idle'))
})

test('a failed read applies nothing, reports once, and the trailing re-read recovers', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply, onError: rec.onError })
  refresh.request('Studio')
  refresh.request('Studio')
  refresh.request('Studio')
  calls[0].reject(new Error('ipc down'))
  await flush()
  assert.equal(rec.errors.length, 1)
  assert.equal(rec.applied.length, 0, 'no partial state from a failed read')
  assert.equal(calls.length, 2, 'the queued re-read still runs after the failure')
  calls[1].resolve(workers('idle'))
  await flush()
  assert.deepEqual(rec.applied, [['Studio', workers('idle')]], 'final state lands despite the failure')
  // A failure with nothing queued does not retry on a loop.
  refresh.request('Studio')
  calls[2].reject(new Error('ipc down again'))
  await flush()
  assert.equal(calls.length, 3)
  assert.equal(refresh.isBusy('Studio'), false)
  refresh.request('Studio')
  assert.equal(calls.length, 4, 'the next event requests again')
})

test('a synchronously throwing load is a failed read, not a crash', async () => {
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load() {
      throw new Error('sync boom')
    },
    apply: rec.apply,
    onError: rec.onError
  })
  assert.equal(refresh.request('Studio'), 'started')
  await flush()
  assert.equal(rec.errors.length, 1)
  assert.equal(refresh.isBusy('Studio'), false)
})

test('the caller generation guard drops a stale settle; the trailing read re-checks', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  let generation = 1
  const guard = () => generation === 1
  refresh.request('Studio', { isCurrent: guard })
  // The bot switches / a new generation starts while the read flies,
  // and the newest event queues its re-read under the new guard.
  generation = 2
  refresh.request('Studio', { isCurrent: () => generation === 2 })
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0, 'the stale-generation result never applies')
  assert.equal(calls.length, 2, 'the current generation\'s re-read runs')
  calls[1].resolve(workers('idle'))
  await flush()
  assert.deepEqual(rec.applied, [['Studio', workers('idle')]])
})

test('invalidation bars an in-flight result and clears the queued re-read (deletion)', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  refresh.request('Studio')
  refresh.request('Studio')
  refresh.invalidate('Studio')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0, 'a deleted bot\'s late read never lands')
  assert.equal(calls.length, 1, 'the queued re-read was dropped with it')
  assert.equal(refresh.isBusy('Studio'), false)
  // A fresh request after invalidation reads and applies normally.
  refresh.request('Studio')
  calls[1].resolve(workers('running'))
  await flush()
  assert.deepEqual(rec.applied, [['Studio', workers('running')]])
})

test('invalidateWhere bars one bot\'s worker details and nothing else', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  refresh.request('Studio\nw1')
  refresh.request('Other\nw1')
  refresh.invalidateWhere((key) => key.startsWith('Studio\n'))
  calls[0].resolve({ worker: { id: 'w1' }, tasks: [] })
  calls[1].resolve({ worker: { id: 'w1' }, tasks: [] })
  await flush()
  assert.deepEqual(rec.applied, [['Other\nw1', { worker: { id: 'w1' }, tasks: [] }]])
})

test('reads for different bots and workers never block each other (switch-safe)', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  refresh.request('Studio')
  refresh.request('Workbench')
  refresh.request('Studio\nw1')
  refresh.request('Studio\nw2')
  assert.deepEqual(calls.map((c) => c.key), ['Studio', 'Workbench', 'Studio\nw1', 'Studio\nw2'])
  // The owner switches bots mid-flight: each key settles into its own slot.
  calls[2].resolve({ worker: { id: 'w1' }, tasks: [] })
  calls[0].resolve(workers('idle'))
  await flush()
  assert.deepEqual(rec.applied.map(([key]) => key), ['Studio\nw1', 'Studio'])
  calls[1].resolve([])
  calls[3].resolve({ worker: { id: 'w2' }, tasks: [] })
  await flush()
  assert.equal(rec.applied.length, 4)
})

test('an apply behind pending input waits for idle, then lands', async () => {
  const clock = fakeClock()
  let pending = true
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: rec.apply,
    inputPending: () => pending,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  })
  refresh.request('Studio')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0, 'input is waiting: the render goes after it')
  assert.equal(refresh.isBusy('Studio'), true, 'the single flight still owns the key')
  clock.advance(WORKER_REFRESH_INPUT_RETRY_MS * 3)
  assert.equal(rec.applied.length, 0)
  pending = false
  clock.advance(WORKER_REFRESH_INPUT_RETRY_MS)
  assert.deepEqual(rec.applied, [['Studio', workers('running')]])
  assert.equal(refresh.isBusy('Studio'), false)
})

test('pending input cannot starve an apply past the cap', async () => {
  const clock = fakeClock()
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: rec.apply,
    inputPending: () => true,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  })
  refresh.request('Studio')
  calls[0].resolve(workers('done'))
  await flush()
  clock.advance(WORKER_REFRESH_MAX_INPUT_DELAY_MS - 1)
  assert.equal(rec.applied.length, 0)
  clock.advance(2)
  assert.deepEqual(rec.applied, [['Studio', workers('done')]], 'the cap lands the final state')
})

test('requests during a deferred apply queue the trailing re-read', async () => {
  const clock = fakeClock()
  let pending = true
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: rec.apply,
    inputPending: () => pending,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  })
  refresh.request('Studio')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(refresh.request('Studio'), 'trailing')
  assert.equal(refresh.request('Studio'), 'trailing')
  assert.equal(calls.length, 1, 'no parallel read starts behind the deferred apply')
  pending = false
  clock.advance(WORKER_REFRESH_INPUT_RETRY_MS)
  assert.equal(calls.length, 2, 'after the deferred apply, exactly one re-read runs')
  calls[1].resolve(workers('idle'))
  await flush()
  assert.deepEqual(rec.applied.at(-1), ['Studio', workers('idle')])
})

test('dispose bars every outstanding settle and refuses new requests', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply, onError: rec.onError })
  refresh.request('Studio')
  refresh.request('Studio')
  refresh.dispose()
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0)
  assert.equal(rec.errors.length, 0)
  assert.equal(calls.length, 1, 'no trailing read after dispose')
  assert.equal(refresh.request('Studio'), 'disposed')
})

test('list, read and dispatch equality are structural and order-free in keys', () => {
  const a = workers('running')
  const reordered = a.map((w) => {
    const out = {}
    for (const key of Object.keys(w).reverse()) out[key] = w[key]
    return out
  })
  assert.equal(workerSummaryListsEqual(a, reordered), true)
  assert.equal(workerSummaryListsEqual(a, a), true)
  assert.equal(workerSummaryListsEqual(undefined, []), false)
  assert.equal(workerSummaryListsEqual([], []), true)
  assert.equal(workerSummaryListsEqual(a, workers('done')), false, 'status is a change')
  assert.equal(workerSummaryListsEqual(a, [...a, { id: 'w3' }]), false, 'length is a change')
  const changedText = workers('running')
  changedText[0] = { ...changedText[0], lastTask: { ...changedText[0].lastTask, resultText: '別' } }
  assert.equal(workerSummaryListsEqual(a, changedText), false, 'nested text is a change')
  // undefined members count as absent (structured-clone round trips).
  assert.equal(workerSummaryListsEqual([{ id: 'w', branch: undefined }], [{ id: 'w' }]), true)

  const read = (status) => ({ worker: { id: 'w1', status }, tasks: [{ id: 't1', status }] })
  assert.equal(workerReadResultsEqual(read('running'), read('running')), true)
  assert.equal(workerReadResultsEqual(read('running'), read('done')), false)
  assert.equal(workerReadResultsEqual(undefined, read('running')), false)
  assert.equal(
    workerReadResultsEqual(read('running'), { ...read('running'), tasks: [] }),
    false,
    'a shorter history is a change'
  )

  const dispatch = (status) => [{ id: 'd1', status, chat: { kind: 'home' }, queuedBriefs: [] }]
  assert.equal(dispatchSummariesEqual(dispatch('running'), dispatch('running')), true)
  assert.equal(dispatchSummariesEqual(dispatch('running'), dispatch('failed')), false)
  assert.equal(dispatchSummariesEqual(undefined, []), false)
})

test('measurement, same conditions: 5-event burst old style vs coalesced', async () => {
  // Small synthetic shape of #152's conditions: a list read takes
  // ~125 ms there (5 workers / 100 items); here a 25 ms stand-in
  // per read keeps the test fast while the counts stay comparable.
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  let loads = 0
  const listWorkers = async () => {
    loads += 1
    await delay(25)
    return workers('running')
  }

  // Before (#155): the handler fired one read + one apply per event.
  loads = 0
  let applies = 0
  const beforeStart = Date.now()
  await Promise.all(Array.from({ length: 5 }, async () => {
    const list = await listWorkers('Studio')
    applies += 1
    void list
  }))
  const beforeMs = Date.now() - beforeStart
  assert.equal(loads, 5)
  assert.equal(applies, 5)

  // After: the same five notifications through the coalescer, wired
  // the way App now wires it — no coalescer-cache `equals`; the
  // apply callback compares against the latest state once and
  // keeps the previous reference when nothing changed.
  loads = 0
  applies = 0
  let stateChanges = 0
  let state = null
  const refresh = createKeyedReadCoalescer({
    load: listWorkers,
    apply: (_key, value) => {
      applies += 1
      if (state && workerSummaryListsEqual(state, value)) return
      state = value
      stateChanges += 1
    }
  })
  const afterStart = Date.now()
  for (let i = 0; i < 5; i += 1) refresh.request('Studio')
  // Let the first read and its single trailing re-read settle.
  for (let i = 0; i < 50 && refresh.isBusy('Studio'); i += 1) await delay(5)
  const afterMs = Date.now() - afterStart
  console.log(
    `worker-refresh measurement (synthetic, per-read 25ms): ` +
    `before loads=${5} applies=${5} wall=${beforeMs}ms; ` +
    `after loads=${loads} applies=${applies} stateChanges=${stateChanges} wall=${afterMs}ms`
  )
  assert.equal(loads, 2, 'initial read + one coalesced trailing re-read')
  assert.equal(applies, 2, 'both settled reads reach the latest-state check')
  assert.equal(stateChanges, 1, 'the identical trailing result changes state once')
  refresh.dispose()
})

test('an input-held apply keeps its own guard; a later guard owns only the trailing read', async () => {
  const clock = fakeClock()
  let pending = true
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: rec.apply,
    inputPending: () => pending,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  })
  // Read 1 starts under guard A; a second request queues behind it
  // under guard B while read 1 settles into the input-held apply.
  let guardA = true
  refresh.request('Studio', { isCurrent: () => guardA })
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0, 'held behind pending input')
  refresh.request('Studio', { isCurrent: () => true })
  // Guard A goes stale while held: the held value must drop (its
  // own guard), and the trailing re-read under guard B still runs.
  guardA = false
  pending = false
  clock.advance(WORKER_REFRESH_INPUT_RETRY_MS)
  assert.equal(rec.applied.length, 0, 'the held stale value never applies')
  assert.equal(calls.length, 2, 'the trailing re-read runs under the newer guard')
  calls[1].resolve(workers('idle'))
  await flush()
  assert.deepEqual(rec.applied, [['Studio', workers('idle')]])
})

test('an input-held current apply is not vetoed by a later request guard', async () => {
  const clock = fakeClock()
  let pending = true
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: rec.apply,
    inputPending: () => pending,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  })
  refresh.request('Studio', { isCurrent: () => true })
  calls[0].resolve(workers('running'))
  await flush()
  // The queued request carries a guard that will be false at its
  // settle; it must not reach back and veto the held apply.
  refresh.request('Studio', { isCurrent: () => false })
  pending = false
  clock.advance(WORKER_REFRESH_INPUT_RETRY_MS)
  assert.deepEqual(rec.applied, [['Studio', workers('running')]], 'held current value lands')
  assert.equal(calls.length, 2, 'trailing re-read still runs and drops by its own guard')
  calls[1].resolve(workers('idle'))
  await flush()
  assert.equal(rec.applied.length, 1)
})

test('external updates are not lost to the coalescer cache (latest-state check)', async () => {
  const { calls, load } = controllableLoad()
  // Simulated App state + applyWorkersList-style merge: rows merge
  // newer-wins against the LATEST state, changed or not.
  let state = null
  let applyCalls = 0
  const refresh = createKeyedReadCoalescer({
    load,
    apply: (_key, value) => {
      applyCalls += 1
      if (!state) { state = value; return }
      const keepIfOlder = state[0].updatedAt > value[0].updatedAt
      if (!keepIfOlder) state = value
    }
  })
  refresh.request('Studio')
  calls[0].resolve([{ id: 'w1', status: 'running', updatedAt: 't1' }])
  await flush()
  assert.equal(state[0].status, 'running')
  // Another path writes a newer row directly (e.g. stopWorker).
  state = [{ id: 'w1', status: 'idle', updatedAt: 't2' }]
  // The next read returns content equal to what the coalescer last
  // applied (t1 running) — a cache-equals suppression would drop
  // it silently; instead it must reach apply for the latest-state
  // merge, which keeps the newer external row (no rollback).
  refresh.request('Studio')
  calls[1].resolve([{ id: 'w1', status: 'running', updatedAt: 't1' }])
  await flush()
  assert.equal(applyCalls, 2, 'the settled read reached the latest-state merge')
  assert.deepEqual(state, [{ id: 'w1', status: 'idle', updatedAt: 't2' }])
})

test('refresh() awaits the trailing re-read, and resolves on invalidate/dispose/failure', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply, onError: rec.onError })
  const order = []
  const first = refresh.refresh('Studio').then(() => order.push('first'))
  const second = refresh.refresh('Studio').then(() => order.push('second'))
  calls[0].resolve(workers('running'))
  await flush()
  assert.deepEqual(order, [], 'neither awaiter resolves on the pre-trailing snapshot')
  assert.equal(calls.length, 2)
  calls[1].resolve(workers('idle'))
  await Promise.all([first, second])
  assert.deepEqual(order.sort(), ['first', 'second'])
  assert.deepEqual(rec.applied.at(-1), ['Studio', workers('idle')])

  // Invalidation (deletion) resolves awaiters instead of hanging.
  let invalidatedSettled = false
  const third = refresh.refresh('Studio').then(() => { invalidatedSettled = true })
  refresh.invalidate('Studio')
  await third
  assert.equal(invalidatedSettled, true)
  calls[2].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 2, 'the invalidated corpse read never applies')

  // Failure resolves too (the awaited-refresh contract never rejects).
  const fourth = refresh.refresh('Studio')
  calls[3].reject(new Error('ipc down'))
  await fourth
  assert.equal(refresh.isBusy('Studio'), false)

  // Dispose resolves a pending awaiter.
  let disposedSettled = false
  const fifth = refresh.refresh('Studio').then(() => { disposedSettled = true })
  refresh.dispose()
  await fifth
  assert.equal(disposedSettled, true)
})

test('generation-counter burst: 5 awaited refreshes, 2 reads, final state applies once', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  // The App seam, simulated: every refreshWorkersByBot call takes
  // the next per-bot generation; the guard closes over it.
  let sequence = 0
  const refreshWorkersByBot = () => {
    sequence += 1
    const generation = sequence
    return refresh.refresh('Studio', { isCurrent: () => generation === sequence })
  }
  const awaiters = [refreshWorkersByBot(), refreshWorkersByBot(), refreshWorkersByBot(),
    refreshWorkersByBot(), refreshWorkersByBot()]
  assert.equal(calls.length, 1, 'one read in flight for the whole burst')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0, 'superseded generations drop the first settle')
  assert.equal(calls.length, 2, 'one trailing re-read for generations 2-5')
  calls[1].resolve(workers('idle'))
  await Promise.all(awaiters)
  assert.deepEqual(rec.applied, [['Studio', workers('idle')]])
})

test('StrictMode cycle: suspend bars the old settle, resume serves new reads', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply, onError: rec.onError })
  // Setup #1: a read starts, then the dev double-effect cleanup
  // suspends, then setup resumes and a new read starts.
  refresh.request('Studio')
  refresh.suspend()
  refresh.resume()
  refresh.request('Studio')
  assert.equal(calls.length, 2, 'the re-setup read starts fresh')
  // The pre-suspend read lands late: discarded untouched, and it
  // must not clear the new read's busy flag or resolve its waiter.
  let resumedSettled = false
  const waiter = refresh.refresh('Studio').then(() => { resumedSettled = true })
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0, 'the pre-suspend response never applies')
  assert.equal(refresh.isBusy('Studio'), true, 'the new read still owns the key')
  assert.equal(resumedSettled, false)
  calls[1].resolve(workers('idle'))
  await flush()
  assert.deepEqual(rec.applied, [['Studio', workers('idle')]])
  assert.equal(calls.length, 3, 'the awaited refresh queued its one trailing re-read')
  assert.equal(resumedSettled, false, 'the waiter still waits for the trailing settle')
  calls[2].resolve(workers('done'))
  await waiter
  assert.equal(resumedSettled, true)
  // A second full cycle keeps working (the coalescer is not closed).
  refresh.suspend()
  refresh.resume()
  refresh.request('Studio')
  assert.equal(calls.length, 4)
  calls[3].resolve(workers('done'))
  await flush()
  assert.deepEqual(rec.applied.at(-1), ['Studio', workers('done')])
})

test('suspend resolves awaiters and drops input-held applies; refresh while suspended resolves', async () => {
  const clock = fakeClock()
  let pending = true
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: rec.apply,
    inputPending: () => pending,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  })
  let awaited = false
  const waiter = refresh.refresh('Studio').then(() => { awaited = true })
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0, 'held behind pending input')
  refresh.suspend()
  await waiter
  assert.equal(awaited, true, 'suspend resolves the awaited refresh instead of hanging')
  pending = false
  clock.advance(1000)
  assert.equal(rec.applied.length, 0, 'the held apply was dropped with the suspend')
  // While suspended, refresh resolves immediately and starts nothing.
  await refresh.refresh('Studio')
  assert.equal(calls.length, 1)
  assert.equal(refresh.request('Studio'), 'disposed')
  refresh.resume()
  refresh.request('Studio')
  assert.equal(calls.length, 2, 'resume re-enables reads')
  calls[1].resolve(workers('done'))
  await flush()
  assert.deepEqual(rec.applied, [['Studio', workers('done')]])
})

test('dispose stays permanent across resume (true unmount)', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply, onError: rec.onError })
  refresh.request('Studio')
  refresh.dispose()
  refresh.resume()
  assert.equal(refresh.request('Studio'), 'disposed')
  await refresh.refresh('Studio')
  assert.equal(calls.length, 1, 'no new read starts after dispose+resume')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0)
  assert.equal(rec.errors.length, 0)
})

/**
 * The App detail wiring (applyWorkerRead + onError + openWorker +
 * bot deletion) replayed against the real coalescer: every detail
 * read — first open, post-send, live events — shares this one
 * queue, a success clears the error and marks loaded-with-data,
 * a failure surfaces only with no data ever applied (and drops
 * the loaded mark so re-selecting retries), and deletion bars
 * both late successes and late failures.
 */
function detailHarness() {
  const { calls, load } = controllableLoad()
  const data = new Map()
  const errors = new Set()
  const loaded = new Set()
  const dataKeys = new Set()
  const refresh = createKeyedReadCoalescer({
    load,
    apply: (key, read) => {
      loaded.add(key)
      dataKeys.add(key)
      errors.delete(key)
      data.set(key, read)
    },
    onError: (key) => {
      if (dataKeys.has(key)) return
      loaded.delete(key)
      errors.add(key)
    }
  })
  const prefix = (bot) => `${bot}\n`
  return {
    calls,
    data,
    errors,
    loaded,
    openWorker(key) {
      if (loaded.has(key)) return
      loaded.add(key)
      void refresh.refresh(key)
    },
    eventRead(key) {
      if (loaded.has(key)) refresh.request(key)
    },
    deleteBot(bot) {
      refresh.invalidateWhere((key) => key.startsWith(prefix(bot)))
      for (const map of [data]) {
        for (const key of [...map.keys()]) if (key.startsWith(prefix(bot))) map.delete(key)
      }
      for (const set of [errors, loaded, dataKeys]) {
        for (const key of [...set]) if (key.startsWith(prefix(bot))) set.delete(key)
      }
    }
  }
}

const detailRead = (status) => ({ worker: { id: 'w1', status }, tasks: [{ id: 't1', status }] })

test('slow first-read failure crossing a later success: the success wins and clears the error', async () => {
  const h = detailHarness()
  const key = 'Studio\nw1'
  h.openWorker(key)
  h.eventRead(key)
  assert.equal(h.calls.length, 1, 'one read in flight behind the queue')
  h.calls[0].reject(new Error('slow first read fails'))
  await flush()
  assert.equal(h.errors.has(key), true, 'no data ever applied: the failure surfaces')
  assert.equal(h.calls.length, 2, 'the queued event re-read runs')
  h.calls[1].resolve(detailRead('done'))
  await flush()
  assert.deepEqual(h.data.get(key), detailRead('done'))
  assert.equal(h.errors.has(key), false, 'the latest success clears the error')
  assert.equal(h.loaded.has(key), true)
})

test('a trailing failure after a success keeps the data and sets no error', async () => {
  const h = detailHarness()
  const key = 'Studio\nw1'
  h.openWorker(key)
  h.calls[0].resolve(detailRead('running'))
  await flush()
  h.eventRead(key)
  h.calls[1].reject(new Error('follow-up fails'))
  await flush()
  assert.deepEqual(h.data.get(key), detailRead('running'), 'last good read stays')
  assert.equal(h.errors.has(key), false)
  assert.equal(h.loaded.has(key), true)
})

test('initial failure then re-select retries and recovers', async () => {
  const h = detailHarness()
  const key = 'Studio\nw1'
  h.openWorker(key)
  h.calls[0].reject(new Error('record missing'))
  await flush()
  assert.equal(h.errors.has(key), true)
  assert.equal(h.loaded.has(key), false, 'the loaded mark was dropped by the failure')
  h.openWorker(key)
  assert.equal(h.calls.length, 2, 're-selecting starts a fresh read')
  h.calls[1].resolve(detailRead('idle'))
  await flush()
  assert.deepEqual(h.data.get(key), detailRead('idle'))
  assert.equal(h.errors.has(key), false)
})

test('post-deletion settles recreate neither data nor error; recreation reads fresh', async () => {
  const h = detailHarness()
  const gone = 'Studio\nw1'
  h.openWorker(gone)
  h.deleteBot('Studio')
  h.calls[0].resolve(detailRead('running'))
  await flush()
  assert.equal(h.data.has(gone), false, 'a late success cannot resurrect the cache entry')
  assert.equal(h.errors.has(gone), false)
  assert.equal(h.loaded.has(gone), false)
  // A late failure after deletion likewise lands nowhere.
  const gone2 = 'Studio\nw2'
  h.openWorker(gone2)
  h.deleteBot('Studio')
  h.calls[1].reject(new Error('too late'))
  await flush()
  assert.equal(h.errors.has(gone2), false)
  assert.equal(h.data.has(gone2), false)
  // Same-name recreation: the first open reads again and applies.
  h.openWorker(gone)
  assert.equal(h.calls.length, 3)
  h.calls[2].resolve(detailRead('idle'))
  await flush()
  assert.deepEqual(h.data.get(gone), detailRead('idle'))
  assert.equal(h.errors.has(gone), false)
})

test('deletion then recreation: the corpse settle cannot roll the new read back', async () => {
  const { calls, load } = controllableLoad()
  const rec = recorder()
  const refresh = createKeyedReadCoalescer({ load, apply: rec.apply })
  refresh.request('Studio')
  // Deleted while read 1 flies; the same name is recreated and
  // requested again before read 1 settles.
  refresh.invalidate('Studio')
  refresh.request('Studio')
  assert.equal(calls.length, 1, 'still single-flight behind the corpse read')
  calls[0].resolve(workers('running'))
  await flush()
  assert.equal(rec.applied.length, 0)
  assert.equal(calls.length, 2, 'the recreation re-read runs after the corpse settles')
  calls[1].resolve(workers('idle'))
  await flush()
  assert.deepEqual(rec.applied, [['Studio', workers('idle')]])
})
