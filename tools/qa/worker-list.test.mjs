// node --test tools/qa/worker-list.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.worker-list-test-'))
after(() => rmSync(home, { recursive: true, force: true }))

// Bundle the actual renderer helper for Node. No GUI or agent is started.
const bundle = await rolldown({
  input: ['src/renderer/src/lib/worker-list.ts'],
  platform: 'node',
  external: ['electron']
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const { WorkerListGenerations, mergeWorkerRow, mergeWorkers } = (
  await import(join(home, 'worker-list.cjs'))
).default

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

test('App.tsx routes every workersByBot write through the generation guard', () => {
  const app = readFileSync('src/renderer/src/App.tsx', 'utf8')
  // Exactly two state writes: the guarded list apply and the row apply.
  assert.equal((app.match(/setWorkersByBot\(/g) ?? []).length, 2)
  // Exactly one listWorkers read, inside refreshWorkersByBot.
  assert.equal((app.match(/window\.manta\.listWorkers\(/g) ?? []).length, 1)
  assert.match(app, /generations\.isCurrent\(botName, generation\)/)
})
