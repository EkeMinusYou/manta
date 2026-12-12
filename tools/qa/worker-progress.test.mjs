// node --test tools/qa/worker-progress.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.progress-test-'))
const originalHome = process.env.MANTA_HOME
process.env.MANTA_HOME = home
after(() => {
  if (originalHome === undefined) delete process.env.MANTA_HOME
  else process.env.MANTA_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

// Bundle the actual manager and renderer helpers for Node. No GUI or agent is started.
const bundle = await rolldown({
  input: ['src/main/workers.ts', 'src/renderer/src/lib/worker-progress.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk']
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const { WorkerManager, RunControl } = (await import(join(home, 'workers.cjs'))).default
const { mergeDispatches, reconcileProgress } = (await import(join(home, 'worker-progress.cjs'))).default
const old = { id: 'old', workerId: 'wk', botName: 'bot', task: 'survey', status: 'running' }
const next = { ...old, id: 'next', task: 'fix' }

test('late snapshots and events cannot resurrect terminal rows or lose follow-ups', () => {
  for (const status of ['done', 'failed']) {
    const settled = { ...old, status }
    const tasks = mergeDispatches([old, next], [settled])
    assert.deepEqual(mergeDispatches(tasks, [old]), [settled, next])
    assert.equal(reconcileProgress(tasks, old.id, null), tasks)
  }
  assert.deepEqual(reconcileProgress([old, next], old.id, null), [next])
})

test('missed completion and stale × reconcile only the old dispatch, live × stops and retains work', async () => {
  const folder = join(home, 'bots', 'bot')
  for (const sub of ['dispatches', 'workers']) mkdirSync(join(folder, sub), { recursive: true })
  const save = (task) => writeFileSync(join(folder, 'dispatches', task.id + '.json'), JSON.stringify(task))
  const instance = join(folder, 'workers', 'wk.json')
  const worker = { id: 'wk', botName: 'bot', workerName: 'default', status: 'running', workdir: folder }
  writeFileSync(instance, JSON.stringify(worker))
  save({ ...old, createdAt: '2026-01-01', status: 'done', result: 'report' })
  save({ ...next, createdAt: '2026-01-02' })
  const manager = new WorkerManager(() => {})
  const control = new RunControl()
  // Stand in for the provider's settle callback.
  control.onTeardown(() => save({ ...next, createdAt: '2026-01-02', status: 'failed' }))
  manager.liveRuns.set('bot/next', { control, settled: Promise.resolve() })
  for (const action of ['check', 'stop']) {
    const result = await manager.dispatchProgress('bot', old.id, action)
    const tasks = reconcileProgress([old, next], old.id, result)
    assert.equal(tasks[0].resultText, 'report')
    assert.deepEqual(tasks.filter((task) => task.status === 'running'), [next])
    assert.equal(control.interrupted, false)
    assert.deepEqual(JSON.parse(readFileSync(instance)), worker)
  }
  assert.equal((await manager.dispatchProgress('bot', next.id, 'check')).status, 'running')
  assert.equal(control.interrupted, false)
  assert.equal((await manager.dispatchProgress('bot', next.id, 'stop')).status, 'failed')
  assert.equal(control.interruptMessage, 'Stopped.')
  const { updatedAt, ...closed } = JSON.parse(readFileSync(instance))
  assert.ok(updatedAt)
  assert.deepEqual(closed, { ...worker, status: 'closed', stopped: true })
  assert.equal((await manager.dispatchProgress('bot', old.id, 'check')).resultText, 'report')
})

test('the composer keeps the worker dock and missed-event checks without a second task list', () => {
  const app = readFileSync('src/renderer/src/App.tsx', 'utf8')
  assert.doesNotMatch(app, /background-strip|runningDispatches\.map/)
  assert.match(app, /data-worker-dock-pill/)
  assert.match(app, /checkProgress\(progressBot, task.id\)/)
  assert.match(app, /handleStopWorker\(current.name, worker.id\)/)
})

test('owner follow-ups wait for active work and gates, then drain in order', async () => {
  const bot = { name: 'follow', id: 'follow' }
  const folder = join(home, 'bots', bot.name)
  for (const sub of ['dispatches', 'workers']) mkdirSync(join(folder, sub), { recursive: true })
  writeFileSync(join(folder, 'bot.json'), JSON.stringify({ ...bot, agent: 'codex', account: 'fixture' }))
  const worker = { id: 'wk', botName: bot.name, botId: bot.id, workdir: folder, workerName: 'default', status: 'running' }
  const instance = join(folder, 'workers', 'wk.json')
  writeFileSync(instance, JSON.stringify(worker))
  writeFileSync(join(folder, 'dispatches', 'old.json'), JSON.stringify({ ...old, botName: bot.name }))
  const manager = new WorkerManager(() => {})
  const control = new RunControl()
  manager.liveRuns.set('follow/old', { control })
  const sent = []
  manager.resolveWorkerDef = () => ({})
  manager.beginTask = (_, __, ___, text, ____, options) => sent.push([text, options.sentBy])
  assert.equal((await manager.sendOwnerMessage(bot, 'wk', 'a')).queued, true)
  assert.equal(control.interrupted, false)
  manager.liveRuns.clear()
  const gate = manager.createGate(bot, { workerId: 'wk', question: 'wait?' })
  assert.equal((await manager.sendOwnerMessage(bot, 'wk', 'b')).queued, true)
  assert.deepEqual(sent, [])
  assert.deepEqual(JSON.parse(readFileSync(instance)).queuedBriefs.map(row => row.text), ['a','b'])
  manager.resolveGate(bot.name, gate.id, 'go', 'owner')
  for (let i = 0; i < 3; i++) manager.drainQueuedBriefs(bot, 'wk')
  assert.deepEqual(sent, [['a','owner'],['b','owner']])
})
