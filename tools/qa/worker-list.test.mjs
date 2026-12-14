// node --test tools/qa/worker-list.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.worker-list-test-'))
after(() => rmSync(home, { recursive: true, force: true }))

// Bundle the actual renderer helpers for Node. No GUI or agent is started.
const bundle = await rolldown({
  input: [
    'src/renderer/src/lib/worker-list.ts',
    'src/renderer/src/lib/worker-refresh-coalescer.ts',
    'src/renderer/src/lib/worker-progress.ts'
  ],
  platform: 'node',
  external: ['electron']
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const { WorkerListGenerations, mergeWorkerRow, mergeWorkers } = (
  await import(join(home, 'worker-list.cjs'))
).default
const { createKeyedReadCoalescer, workerSummaryListsEqual } = (
  await import(join(home, 'worker-refresh-coalescer.cjs'))
).default
const { mergeDispatches } = (await import(join(home, 'worker-progress.cjs'))).default

const task = (id, status) => ({ id, status, task: `brief ${id}` })
const workerRow = (patch = {}) => ({
  id: 'wk-1',
  botName: 'bot',
  workerName: 'default',
  status: 'idle',
  latestTaskId: 'd1',
  lastTask: task('d1', 'done'),
  updatedAt: '2026-01-01T00:00:02.000Z',
  ...patch
})
const runningRow = (patch = {}) =>
  workerRow({
    status: 'running',
    lastTask: task('d1', 'running'),
    updatedAt: '2026-01-01T00:00:01.000Z',
    ...patch
  })

test('generations supersede per bot and never across bots', () => {
  const generations = new WorkerListGenerations()
  const slow = generations.begin('bot-a')
  const fast = generations.begin('bot-a')
  const otherBot = generations.begin('bot-b')
  assert.equal(generations.isCurrent('bot-a', slow), false)
  assert.equal(generations.isCurrent('bot-a', fast), true)
  assert.equal(generations.isCurrent('bot-b', otherBot), true)
  const reload = generations.begin('bot-a')
  assert.equal(generations.isCurrent('bot-a', fast), false)
  assert.equal(generations.isCurrent('bot-a', reload), true)
  assert.equal(generations.isCurrent('bot-b', otherBot), true)
})

test('a late running row cannot roll a settled same-task worker back', () => {
  const settled = workerRow()
  assert.equal(mergeWorkerRow(settled, runningRow()), settled)
  // Same-task protection holds even when the stale row carries no
  // lastTask status, as long as the settled worker is not running.
  const settledBare = workerRow({ lastTask: undefined })
  assert.equal(
    mergeWorkerRow(settledBare, runningRow({ lastTask: undefined })),
    settledBare
  )
  // A list-level reversal keeps the settled row in place.
  const merged = mergeWorkers([settled], [runningRow()])
  assert.equal(merged[0], settled)
  assert.equal(merged[0].status, 'idle')
})

test('a different task legitimately re-runs the worker', () => {
  const settled = workerRow()
  const rerun = runningRow({
    latestTaskId: 'd2',
    lastTask: task('d2', 'running'),
    updatedAt: '2026-01-01T00:00:03.000Z'
  })
  assert.equal(mergeWorkerRow(settled, rerun), rerun)
  assert.equal(mergeWorkers([settled], [rerun])[0].status, 'running')
})

test('deletion drops the row, and a stale list cannot resurrect it', () => {
  const settled = workerRow()
  // A current read without the worker drops it (list is authoritative).
  assert.deepEqual(mergeWorkers([settled], []), [])
  // Discarded rows stay discarded against equal-or-older rows.
  const discarded = workerRow({ status: 'discarded' })
  assert.equal(mergeWorkerRow(discarded, workerRow({ status: 'idle' })), discarded)
  assert.equal(
    mergeWorkerRow(discarded, workerRow({ status: 'running', updatedAt: '2026-01-01T00:00:01.000Z' })),
    discarded
  )
  // The generation guard is what discards a whole stale list that
  // still carries the deleted worker (the App helper composition):
  const generations = new WorkerListGenerations()
  const slow = generations.begin('bot')
  generations.begin('bot') // the fresher read that observed the deletion
  const appliesSlow = generations.isCurrent('bot', slow)
  assert.equal(appliesSlow, false)
})

test('newer updatedAt wins per row; older incoming rows lose', () => {
  const current = workerRow({ approvalMode: { next: 'auto' } })
  const stale = workerRow({ approvalMode: { next: 'ask' }, updatedAt: '2026-01-01T00:00:01.000Z' })
  assert.equal(mergeWorkerRow(current, stale), current)
  const fresher = workerRow({ approvalMode: { next: 'full-access' }, updatedAt: '2026-01-01T00:00:03.000Z' })
  assert.equal(mergeWorkerRow(current, fresher), fresher)
  // Equal timestamps accept the incoming (normally-ordered) row.
  const sameStamp = workerRow({ approvalMode: { next: 'ask' } })
  assert.equal(mergeWorkerRow(current, sameStamp), sameStamp)
})

test('mergeWorkers preserves incoming membership and order, keeps identity when unchanged', () => {
  const a = workerRow({ id: 'wk-a' })
  const b = workerRow({ id: 'wk-b' })
  assert.deepEqual(mergeWorkers([a, b], [b, a]), [b, a])
  const settled = workerRow()
  const previousList = [settled]
  assert.equal(mergeWorkers(previousList, [settled]), previousList)
})

test('an identical re-read keeps the previous list reference (structural no-change)', () => {
  // mergeWorkers is reference-based: fresh IPC rows are new objects,
  // so App's applyWorkersList adds this structural check against
  // the latest state to keep prev when nothing changed.
  const previous = [workerRow(), workerRow({ id: 'wk-2' })]
  const fresh = [workerRow(), workerRow({ id: 'wk-2' })]
  const merged = mergeWorkers(previous, fresh)
  assert.notEqual(merged, previous, 'fresh rows are new references')
  assert.equal(workerSummaryListsEqual(previous, merged), true, 'content is unchanged')
  const changed = mergeWorkers(previous, [workerRow({ status: 'running', lastTask: task('d1', 'running') })])
  assert.equal(workerSummaryListsEqual(previous, changed), false)
})

test('coalesced re-read merges against an external row update without rollback', async () => {
  // The #155 composition: refreshWorkersByBot coalesces through
  // createKeyedReadCoalescer with the generation guard; between
  // the coalesced read starting and settling, another path
  // (stopWorker via applyWorkerRow) writes a fresher row. The
  // settled list merges per row, so the external row survives.
  const generations = new WorkerListGenerations()
  let state = [runningRow()]
  const applyList = (list) => {
    const merged = mergeWorkers(state ?? [], list)
    if (merged === state || workerSummaryListsEqual(state, merged)) return
    state = merged
  }
  let releaseRead
  const gate = new Promise((resolve) => { releaseRead = resolve })
  const refresh = createKeyedReadCoalescer({
    load: async () => {
      await gate
      return [runningRow({ updatedAt: '2026-01-01T00:00:01.500Z' })]
    },
    apply: (_bot, list) => applyList(list)
  })
  const generation = generations.begin('bot')
  const done = refresh.refresh('bot', {
    isCurrent: () => generations.isCurrent('bot', generation)
  })
  // External path lands the stopped row while the read flies.
  const stopped = workerRow({ status: 'idle', updatedAt: '2026-01-01T00:00:02.000Z' })
  state = [mergeWorkerRow(state[0], stopped)]
  releaseRead()
  await done
  assert.equal(state[0].status, 'idle', 'the external stop is not rolled back')
  assert.equal(state[0].updatedAt, '2026-01-01T00:00:02.000Z')
})

test('a slow first detail read cannot overwrite a fresher event read', () => {
  // The applyWorkerRead composition (App): an event-driven read
  // applied the settled state; the slow initial openWorker read
  // (sampled while running) lands afterwards and must merge, not
  // overwrite — worker row by mergeWorkerRow, tasks by
  // mergeDispatches.
  const eventRead = {
    worker: workerRow({ status: 'idle', updatedAt: '2026-01-01T00:00:02.000Z' }),
    tasks: [{ ...task('d1', 'done'), resultText: '結果' }]
  }
  const slowFirstRead = {
    worker: runningRow(),
    tasks: [{ ...task('d1', 'running'), resultText: '' }]
  }
  const worker = mergeWorkerRow(eventRead.worker, slowFirstRead.worker)
  const tasks = mergeDispatches(eventRead.tasks, slowFirstRead.tasks)
  assert.equal(worker, eventRead.worker, 'the settled row survives')
  assert.deepEqual(tasks, eventRead.tasks, 'the settled task survives')
})

test('App.tsx routes every workersByBot write through the generation guard', () => {
  const app = readFileSync('src/renderer/src/App.tsx', 'utf8')
  // Exactly two state writes: the guarded list apply and the row apply.
  assert.equal((app.match(/setWorkersByBot\(/g) ?? []).length, 2)
  // Exactly one listWorkers read, inside refreshWorkersByBot's coalescer load.
  assert.equal((app.match(/window\.manta\.listWorkers\(/g) ?? []).length, 1)
  assert.match(app, /generations\.isCurrent\(botName, generation\)/)
  // Event and progress refreshes coalesce through that single site (#155).
  assert.match(app, /workerListRefresh\.refresh\(botName/)
  assert.match(app, /workerReadRefresh\.request\(key\)/)
  // StrictMode remount: suspend/resume, never a permanent dispose
  // of the state-held coalescers in the effect cleanup.
  assert.match(app, /workerListRefresh\.resume\(\)/)
  assert.match(app, /workerReadRefresh\.suspend\(\)/)
  assert.doesNotMatch(app, /workerListRefresh\.dispose\(\)|workerReadRefresh\.dispose\(\)/)
  // Detail reads are unified on the queue (behavior is pinned in
  // worker-refresh.test.cjs; here only the wiring shape): the
  // first open goes through workerReadRefresh.refresh, and no
  // direct readWorker remains outside the coalescer load.
  assert.match(app, /void workerReadRefresh\.refresh\(key\)/)
  assert.equal((app.match(/window\.manta\.readWorker\(/g) ?? []).length, 1)
  // Bot deletion forgets opened-worker keys so a same-name
  // recreation takes the first-read path again.
  assert.match(app, /workerReadLoadedRef\.current\.delete\(key\)/)
})

test('the coalescer retains no last-value copy unless equals compares it', () => {
  const source = readFileSync('src/renderer/src/lib/worker-refresh-coalescer.ts', 'utf8')
  assert.match(source, /if \(options\.equals\) \{\s*entry\.lastValue = value/)
  assert.match(source, /suspend: \(\) => void/)
  assert.match(source, /resume: \(\) => void/)
})
