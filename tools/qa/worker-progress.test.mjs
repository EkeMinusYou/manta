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
  // #151: the dock pill moved to components/worker/WorkerDock.tsx.
  const dock = readFileSync('src/renderer/src/components/worker/WorkerDock.tsx', 'utf8')
  assert.doesNotMatch(app + dock, /background-strip|runningDispatches\.map/)
  assert.match(dock, /data-worker-dock-pill/)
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

function resumeFixture(name) {
  const folder = join(home, 'bots', name)
  const project = join(home, 'projects', name)
  for (const dir of [project, join(folder, 'workers'), join(folder, 'dispatches')]) {
    mkdirSync(dir, { recursive: true })
  }
  const save = (file, value) => writeFileSync(join(folder, file + '.json'), JSON.stringify(value))
  const bot = {
    id: name, name, folder: name, agent: 'codex', account: 'demo', workers: [],
    boundProject: name, permissionMode: 'full-access'
  }
  save('bot', bot)
  writeFileSync(join(project, 'project.json'), JSON.stringify({ name, path: project }))
  const identity = {
    botName: name, botId: name, workerName: 'default', agent: bot.agent, account: bot.account,
    projectPath: project, workdir: folder, effectivePlacement: 'worktree', branch: 'fixture',
    chat: { kind: 'home' }, origin: 'bot', createdAt: '2026-01-01'
  }
  const worker = { ...identity, id: 'wk', status: 'closed', latestTaskId: 'old', taskCount: 1 }
  const task = {
    ...identity, workerId: 'wk', id: 'old', task: 'finish the report', status: 'failed',
    permissionMode: 'ask', sentBy: 'owner', errorMessage: 'App is quitting.', sessionId: 'thread'
  }
  save('workers/wk', worker)
  save('dispatches/old', task)
  const launches = []
  const manager = new WorkerManager(() => {}, { homeWorkerPermission: () => 'full-access' })
  manager.runTask = async (_, def, instance, record, model, run, brief) => {
    launches.push({ def, instance, record, run, brief })
  }
  const resume = () => manager.sendToWorker(bot, 'wk', { resumeTaskId: 'old' })
  return { manager, bot, worker, task, save, launches, resume }
}

test('closed quit failure resumes once on the original worker without a Home permission upgrade', async () => {
  const { manager, bot, task, launches, resume } = resumeFixture('resume')
  assert.equal(manager.listWorkers(bot.name)[0].resumableTaskId, task.id)
  const [first, duplicate] = await Promise.allSettled([resume(), resume()])
  assert.equal(first.status, 'fulfilled', first.reason?.message)
  assert.equal(duplicate.status, 'rejected')
  assert.equal(launches.length, 1)
  const [{ instance, record, run, brief }] = launches
  assert.equal(instance.sessionId, task.sessionId)
  assert.equal(record.workerId, task.workerId)
  assert.equal(record.workdir, task.workdir)
  assert.equal(record.task, task.task)
  assert.equal(record.retryOf, task.id)
  assert.equal(record.manualResume, true)
  assert.equal(record.permissionMode, 'ask')
  assert.equal(run.permissionMode, 'ask')
  assert.equal(run.homeMode, undefined)
  assert.match(brief, /partial results.*unfinished work/)
  assert.ok(brief.endsWith(task.task))
  assert.equal(manager.taskRecordsOf(bot.name, 'wk')[0].errorMessage, task.errorMessage)
  await assert.rejects(resume())
})

test('stale, busy, removed and special operations cannot resume or enqueue', async () => {
  const { manager, bot, worker, task, save, launches, resume } = resumeFixture('ineligible')
  for (const change of [
    { status: 'discarded' }, { stopped: true }, { status: 'running' }, { worktreeCleanedAt: 'today' },
    { queuedBriefs: [{ text: 'later' }] }, { latestTaskId: 'other' }, { account: 'other' }
  ]) {
    save('workers/wk', { ...worker, ...change })
    await assert.rejects(resume())
  }
  save('workers/wk', worker)
  for (const change of [
    { status: 'done' }, { discarded: true }, { worktreeCleaned: true }, { continuedByTaskId: 'other' },
    { localIntegration: true }, { task: '/integrate-local main fake' }, { workdir: '/other' }
  ]) {
    save('dispatches/old', { ...task, ...change })
    await assert.rejects(resume())
  }
  save('dispatches/old', task)
  save('dispatches/new', { ...task, id: 'new', createdAt: '2026-02-01' })
  await assert.rejects(resume())
  save('dispatches/new', { ...task, id: 'new', workerId: 'wk2', retryOf: task.id })
  await assert.rejects(resume())
  assert.equal(manager.listWorkers(bot.name)[0].resumableTaskId, undefined)
  assert.equal(launches.length, 0)
})

test('launch cleanup retains failed worktrees and idle sessions for manual resume', async () => {
  const { manager, bot, worker, save } = resumeFixture('retained')
  let cleaned = false
  manager.maybeAutoCleanWorktree = () => { cleaned = true }
  await manager.sweepFinishedWorktrees([bot])
  assert.equal(cleaned, false)
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ orchestration: { workerAutoReleaseEnabled: true } }))
  save('workers/wk', { ...worker, status: 'idle', sessionId: 'original' })
  await manager.autoReleaseIdleWorkers([bot])
  assert.equal(manager.listWorkers(bot.name)[0].sessionId, 'original')
})

test('resume respects live decisions, capacity, project binding and account ownership', async () => {
  const { manager, bot, resume, launches } = resumeFixture('blocked')
  bot.paused = true
  await assert.rejects(resume())
  bot.paused = false
  bot.account = 'changed'
  await assert.rejects(resume())
  bot.account = 'demo'
  bot.boundProject = null
  await assert.rejects(resume())
  bot.boundProject = bot.name
  for (let i = 0; i < 16; i++) manager.liveRuns.set('other/' + i, { botId: bot.id })
  await assert.rejects(resume(), /Too many workers/)
  manager.liveRuns.clear()
  manager.createGate(bot, { workerId: 'wk', question: 'Which draft?' })
  await assert.rejects(resume())
  assert.equal(launches.length, 0)
})
