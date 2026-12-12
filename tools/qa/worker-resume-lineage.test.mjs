// node --test tools/qa/worker-resume-lineage.test.mjs
//
// #94 resume-lineage cases, kept out of the hash-pinned baseline
// suites (worker-progress.test.mjs / worker-follow-up.test.cjs are
// pinned by full-file SHA in integration-local.ts): manual/auto
// resume linking, boot settles, bot wake, and the renderer's
// dispatchLineageStates latest-state derivation.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.resume-lineage-test-'))
const originalHome = process.env.MANTA_HOME
process.env.MANTA_HOME = home
after(() => {
  if (originalHome === undefined) delete process.env.MANTA_HOME
  else process.env.MANTA_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

// Bundle the actual manager and renderer helpers for Node. No GUI or agent is started.
const bundle = await rolldown({
  input: ['src/main/workers.ts', 'src/renderer/src/lib/worker-lineage.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk']
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const { WorkerManager } = (await import(join(home, 'workers.cjs'))).default
const { dispatchLineageStates } = (await import(join(home, 'worker-lineage.cjs'))).default
function resumeFixture(name, hooks = {}) {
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
  const manager = new WorkerManager(() => {}, { homeWorkerPermission: () => 'full-access', ...hooks })
  manager.runTask = async (_, def, instance, record, model, run, brief) => {
    launches.push({ def, instance, record, run, brief })
  }
  const resume = () => manager.sendToWorker(bot, 'wk', { resumeTaskId: 'old' })
  return { manager, bot, worker, task, save, launches, resume }
}

test('manual resume stamps continuedByTaskId on the failed source', async () => {
  const f = resumeFixture('manual-link')
  const next = await f.manager.sendToWorker(f.bot, 'wk', { resumeTaskId: 'old' })
  assert.equal(next.retryOf, 'old')
  assert.equal(next.manualResume, true)
  const source = f.manager.taskRecordsOf(f.bot.name, 'wk').find((task) => task.id === 'old')
  assert.equal(source.status, 'failed')
  assert.equal(source.errorMessage, f.task.errorMessage)
  assert.equal(source.continuedByTaskId, next.id)
  await assert.rejects(f.manager.sendToWorker(f.bot, 'wk', { resumeTaskId: 'old' }))
})
const lineageTask = (id, fields = {}) => ({
  id, botId: 'bot', workerId: 'wk', projectPath: '/project', chat: { kind: 'home' },
  task: 'first', createdAt: '01', finishedAt: '02', status: 'failed', ...fields
})

test('explicit successors show the latest state; unrelated follow-ups link nothing', () => {
  const parent = lineageTask('a')
  const running = lineageTask('b', {
    status: 'running', finishedAt: undefined, createdAt: '03', retryOf: 'a'
  })
  assert.deepEqual([...dispatchLineageStates([parent, running]).resuming], ['a'])
  // Legacy continuations that only carry the reverse link count too.
  const legacy = { ...running, retryOf: undefined }
  assert.deepEqual(
    [...dispatchLineageStates([{ ...parent, continuedByTaskId: 'b' }, legacy]).resuming], ['a'])
  const failedNext = { ...running, status: 'failed', finishedAt: '04' }
  const failedStates = dispatchLineageStates([parent, failedNext])
  assert.deepEqual([...failedStates.superseded], ['a'])
  assert.equal(failedStates.resuming.size, 0)
  const doneNext = { ...running, status: 'done', finishedAt: '04' }
  const doneStates = dispatchLineageStates([parent, doneNext])
  assert.equal(doneStates.resuming.size + doneStates.superseded.size, 0)
  // An unrelated job on the same worker never inherits the failure.
  const unrelated = lineageTask('u', {
    status: 'done', finishedAt: '04', createdAt: '03', task: 'other'
  })
  assert.equal(dispatchLineageStates([parent, unrelated]).resuming.size, 0)
  assert.equal(dispatchLineageStates([parent, unrelated]).superseded.size, 0)
  for (const mismatch of [
    { chat: { kind: 'chat', chatId: 'side' } }, { botId: 'elsewhere' }, { projectPath: '/elsewhere' }
  ]) {
    assert.equal(
      dispatchLineageStates([parent, { ...running, ...mismatch }]).resuming.size, 0, JSON.stringify(mismatch))
  }
  // A chain defers each link to its own latest successor.
  const third = { ...running, id: 'c', createdAt: '05', retryOf: 'b' }
  const chain = dispatchLineageStates([parent, failedNext, third])
  assert.deepEqual([...chain.resuming], ['b'])
  assert.deepEqual([...chain.superseded], ['a'])
})

test('indeterminate lineage is flagged, never silently recovered', () => {
  const parent = lineageTask('a')
  assert.deepEqual(
    [...dispatchLineageStates([{ ...parent, continuedByTaskId: 'missing' }]).indeterminate], ['a'])
  assert.deepEqual(
    [...dispatchLineageStates([{ ...parent, needsConfirmation: true }]).indeterminate], ['a'])
  assert.equal(dispatchLineageStates([parent]).indeterminate.size, 0)
  // A live explicit successor settles the question the flag raised.
  const running = lineageTask('b', {
    status: 'running', finishedAt: undefined, createdAt: '03', retryOf: 'a'
  })
  const settled = dispatchLineageStates([{ ...parent, needsConfirmation: true }, running])
  assert.deepEqual([...settled.resuming], ['a'])
  assert.equal(settled.indeterminate.size, 0)
})
test('automatic restart recovery links both ways and resumes only once', () => {
  const f = resumeFixture('autorestart')
  f.save('dispatches/old', { ...f.task, status: 'running', errorMessage: undefined, finishedAt: undefined })
  f.save('workers/wk', { ...f.worker, status: 'running' })
  f.manager.resumeInterruptedWork([f.bot])
  assert.equal(f.launches.length, 1)
  const [launch] = f.launches
  assert.equal(launch.record.restartContinuation, true)
  assert.equal(launch.record.retryOf, 'old')
  const source = f.manager.taskRecordsOf(f.bot.name, 'wk')[0]
  assert.equal(source.status, 'failed')
  assert.equal(source.continuedByTaskId, launch.record.id)
  // The message is localized (t()); accept either catalog form.
  assert.match(source.errorMessage, /アプリの再起動で中断|Interrupted by an app restart\./)
  assert.match(source.errorMessage, /継続されました|Continued with the same worker after the restart\./)
  // The claimed original never resumes twice, and the live
  // continuation is not settled as stale underneath its run.
  f.manager.resumeInterruptedWork([f.bot])
  assert.equal(f.launches.length, 1)
})

test('boot settles what can never resume and flags indeterminate lineage', () => {
  const noSession = resumeFixture('nosession')
  const { sessionId: _dropped, ...bare } = noSession.task
  noSession.save('dispatches/old', { ...bare, status: 'running', errorMessage: undefined })
  noSession.manager.resumeInterruptedWork([noSession.bot])
  assert.equal(noSession.launches.length, 0)
  let source = noSession.manager.taskRecordsOf(noSession.bot.name, 'wk')[0]
  assert.equal(source.status, 'failed')
  assert.equal(source.interruptedByRestart, true)
  assert.equal(source.needsConfirmation, undefined)

  const claimed = resumeFixture('claimed')
  claimed.save('dispatches/old', {
    ...claimed.task, status: 'running', errorMessage: undefined,
    restartClaimedAt: '2026-02-01'
  })
  claimed.manager.resumeInterruptedWork([claimed.bot])
  assert.equal(claimed.launches.length, 0)
  source = claimed.manager.taskRecordsOf(claimed.bot.name, 'wk')[0]
  assert.equal(source.status, 'failed')
  assert.equal(source.needsConfirmation, true)

  const orphan = resumeFixture('orphan')
  orphan.save('dispatches/old', { ...orphan.task, status: 'running', errorMessage: undefined })
  orphan.save('workers/wk', { ...orphan.worker, status: 'running', latestTaskId: 'newer' })
  orphan.manager.resumeInterruptedWork([orphan.bot])
  assert.equal(orphan.launches.length, 0)
  source = orphan.manager.taskRecordsOf(orphan.bot.name, 'wk')[0]
  assert.equal(source.status, 'failed')
  assert.equal(source.needsConfirmation, true)
})

test('boot-settled bot-origin failures wake the bot once; UI-origin and paused never do', () => {
  const wakes = []
  const onBotTaskSettled = (_bot, _worker, task) => wakes.push(task.id)
  const botOrigin = resumeFixture('bootwake', { onBotTaskSettled })
  const { sessionId: _dropped, ...bare } = botOrigin.task
  botOrigin.save('dispatches/old', { ...bare, status: 'running', errorMessage: undefined })
  botOrigin.manager.resumeInterruptedWork([botOrigin.bot])
  assert.equal(botOrigin.manager.taskRecordsOf(botOrigin.bot.name, 'wk')[0].status, 'failed')
  assert.deepEqual(wakes, ['old'])
  // Settled records never wake twice.
  botOrigin.manager.resumeInterruptedWork([botOrigin.bot])
  assert.deepEqual(wakes, ['old'])

  const uiOrigin = resumeFixture('bootwakeui', { onBotTaskSettled })
  const { sessionId: _dropped2, ...bareUi } = uiOrigin.task
  uiOrigin.save('dispatches/old', { ...bareUi, origin: 'ui', status: 'running', errorMessage: undefined })
  uiOrigin.manager.resumeInterruptedWork([uiOrigin.bot])
  assert.equal(uiOrigin.manager.taskRecordsOf(uiOrigin.bot.name, 'wk')[0].status, 'failed')
  assert.deepEqual(wakes, ['old'])

  const paused = resumeFixture('bootwakepaused', { onBotTaskSettled })
  const { sessionId: _dropped3, ...barePaused } = paused.task
  paused.bot.paused = true
  paused.save('dispatches/old', { ...barePaused, status: 'running', errorMessage: undefined })
  paused.manager.resumeInterruptedWork([paused.bot])
  assert.equal(paused.manager.taskRecordsOf(paused.bot.name, 'wk')[0].status, 'failed')
  assert.deepEqual(wakes, ['old'])
})

test('a capacity-blocked restart resume stays unclaimed for a later boot', () => {
  const f = resumeFixture('capacityrestart')
  f.save('dispatches/old', { ...f.task, status: 'running', errorMessage: undefined })
  f.save('workers/wk', { ...f.worker, status: 'running' })
  for (let i = 0; i < 16; i++) f.manager.liveRuns.set('other/' + i, { botId: f.bot.id })
  f.manager.resumeInterruptedWork([f.bot])
  assert.equal(f.launches.length, 0)
  let source = f.manager.taskRecordsOf(f.bot.name, 'wk')[0]
  assert.equal(source.status, 'running')
  assert.equal(source.restartClaimedAt, undefined)
  f.manager.liveRuns.clear()
  f.manager.resumeInterruptedWork([f.bot])
  assert.equal(f.launches.length, 1)
  assert.equal(f.launches[0].record.retryOf, 'old')
  source = f.manager.taskRecordsOf(f.bot.name, 'wk')[0]
  assert.equal(source.continuedByTaskId, f.launches[0].record.id)
})

test('a decision continuation links back to the task it continues', () => {
  const f = resumeFixture('decisionlink')
  f.save('dispatches/old', {
    ...f.task, status: 'done', errorMessage: undefined, finishedAt: '2026-01-02'
  })
  f.save('workers/wk', { ...f.worker, status: 'idle' })
  const gate = f.manager.createGate(f.bot, { workerId: 'wk', question: 'Which draft?' })
  assert.equal(gate.taskId, 'old')
  f.manager.resolveGate(f.bot.name, gate.id, 'first', 'owner')
  assert.equal(f.launches.length, 1)
  const [launch] = f.launches
  assert.equal(launch.record.retryOf, 'old')
  assert.deepEqual(launch.record.gateIds, [gate.id])
  const source = f.manager.taskRecordsOf(f.bot.name, 'wk').find((task) => task.id === 'old')
  assert.equal(source.status, 'done')
  assert.equal(source.continuedByTaskId, launch.record.id)
})

test('an unrelated follow-up on the same worker links nothing', async () => {
  const f = resumeFixture('unrelated')
  const next = await f.manager.sendToWorker(f.bot, 'wk', 'a different job')
  assert.equal(next.retryOf, undefined)
  assert.equal(next.manualResume, undefined)
  const source = f.manager.taskRecordsOf(f.bot.name, 'wk').find((task) => task.id === 'old')
  assert.equal(source.continuedByTaskId, undefined)
  assert.equal(source.errorMessage, f.task.errorMessage)
})
