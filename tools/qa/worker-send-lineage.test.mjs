// Run from the repository root with node --test tools/qa/worker-send-lineage.test.mjs.
//
// #148: a NORMAL send (not the resume button, not --retry-of) that
// continues a worker's failed work must carry the same successor
// link a manual resume stamps — retryOf on the new task,
// continuedByTaskId on the failed source — so the dock row/count,
// the history lineage and the host resumable candidate all derive
// one latest state. The link needs certain grounds: an explicit
// --continue-of designation, the explicit --item already linking
// the failure (through its retry lineage), or the one open item
// this worker's dispatches already link to. Anything else (no
// grounds, a different item, several candidate items) links
// nothing — the latest failure is never replaced on a guess — and
// the send receipt names the unlinked predecessor. The dock also
// infers the succession from the item ledger for records that
// predate the stamp (Orca's same-Task later-dispatch rule), and
// only there.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

// Same fixture pattern as worker-item-link.test.mjs: in-memory bot
// registry, stubbed journal, real item store and records, fake codex
// that fails every task so settlements are deterministic.
function fixture(t) {
  mkdirSync(resolve('out'), { recursive: true })
  const home = mkdtempSync(join(resolve('out'), 'manta-send-lineage-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  process.env.GIT_CEILING_DIRECTORIES = home
  process.env.MANTA_HOME = home
  process.env.MANTA_SESSION_BOT_ID = process.env.MANTA_BOT_ID = 'test-bot'
  delete process.env.MANTA_WORKER_ID
  delete process.env.MANTA_TASK_ID
  process.env.PATH = home + ':' + process.env.PATH
  writeFileSync(join(home, 'codex'), '#!/bin/sh\nread -r line\npwd > launched\n\nexit 1\n', { mode: 0o755 })
  const electron = join(home, 'electron.cjs')
  writeFileSync(electron, 'module.exports = {}')
  const load = createJiti(import.meta.url, { fsCache: false, alias: { electron } })

  const bot = {
    name: 'testbot', id: 'test-bot', folder: 'testbot', agent: 'codex',
    account: 'fixture', workers: [], boundProject: 'bound'
  }
  const registry = [bot]
  const bots = load('../../src/main/bots.ts')
  bots.getBotById = (id) => registry.find((entry) => entry.id === id) ?? null
  bots.getBot = (name) => registry.find((entry) => entry.name === name) ?? null
  bots.listBots = () => [...registry]
  const journal = load('../../src/main/journal.ts')
  journal.appendJournal = () => {}
  journal.journalWorkerLine = () => {}

  const { WorkerManager } = load('../../src/main/workers.ts')
  const { OrchestrationServer } = load('../../src/main/orchestration-server.ts')
  const { ItemManager, botItemActor } = load('../../src/main/items.ts')

  mkdirSync(join(home, 'bots', bot.folder), { recursive: true })
  const repo = join(home, 'repo')
  mkdirSync(repo)
  const projectDir = join(home, 'projects', 'bound')
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(
    join(projectDir, 'project.json'),
    JSON.stringify({ name: 'bound', displayName: 'Bound Project', path: repo, kind: 'folder' })
  )

  let settled = Promise.withResolvers()
  const workers = new WorkerManager((_, task) => {
    if (task.status !== 'running') settled.resolve(task)
  })
  const items = new ItemManager({}, {
    dispatches: (name) =>
      workers.listDispatches(name).map((dispatch) => ({
        id: dispatch.id,
        ...(dispatch.workerId ? { workerId: dispatch.workerId } : {}),
        status: dispatch.status,
        ...(dispatch.discarded ? { discarded: true } : {}),
        task: dispatch.task
      }))
  })
  const server = new OrchestrationServer(workers, items)
  const actor = botItemActor(bot)
  const makeItem = () => items.addItem(bot, actor, { title: 'item', status: 'planned' })
  const record = (id) => workers.listDispatches(bot.name).find((task) => task.id === id)
  const workerSummary = (id) => workers.listWorkers(bot.name).find((worker) => worker.id === id)

  return {
    home, server, workers, items, bot, actor, repo, makeItem, record, workerSummary,
    get settled() { return settled.promise },
    reset() { settled = Promise.withResolvers() }
  }
}

const start = (f, params = {}) =>
  f.server.dispatch({ method: 'worker.start', params: { botId: f.bot.id, spec: 'do the brief', ...params } })
const send = (f, workerId, params = {}) =>
  f.server.dispatch({ method: 'worker.send', params: { botId: f.bot.id, workerId, body: 'next brief', ...params } })
async function runStart(f, params) {
  f.reset()
  const result = await start(f, params)
  await f.settled
  return result
}
async function runSend(f, workerId, params) {
  f.reset()
  const task = await send(f, workerId, params)
  await f.settled
  return task
}

test('normal send with the same explicit --item links the failure as its predecessor', async (t) => {
  const f = fixture(t)
  const item = f.makeItem()
  const started = await runStart(f, { item: item.number })
  const first = started.task
  assert.equal(first.status, 'running')
  // The fake codex fails it; the settle has landed by now.
  assert.equal(f.record(first.id).status, 'failed')
  assert.equal(f.workerSummary(started.worker.id).resumableTaskId, first.id)

  const second = await runSend(f, started.worker.id, { item: item.number })
  assert.equal(second.retryOf, first.id)
  assert.equal(second.manualResume, undefined)
  assert.equal(second.unlinkedPreviousFailureId, undefined)
  assert.equal(second.itemNumber, item.number)
  const source = f.record(first.id)
  assert.equal(source.status, 'failed') // history record itself untouched
  assert.equal(source.continuedByTaskId, second.id)
  // Continuous failure: after the linked send also fails, ITS record
  // is the resumable candidate — dock row, count and resume agree.
  assert.equal(f.workerSummary(started.worker.id).resumableTaskId, second.id)
})

test('the unique open item inherited by a plain send also proves the succession', async (t) => {
  const f = fixture(t)
  const item = f.makeItem()
  const started = await runStart(f, { item: item.number })
  assert.equal(f.record(started.task.id).status, 'failed')

  const second = await runSend(f, started.worker.id)
  assert.equal(second.retryOf, started.task.id)
  assert.equal(second.itemNumber, item.number)
  assert.equal(f.record(started.task.id).continuedByTaskId, second.id)
})

test('a plain send with no grounds links nothing and the receipt names the unlinked failure', async (t) => {
  const f = fixture(t)
  const started = await runStart(f)
  assert.equal(f.record(started.task.id).status, 'failed')

  const second = await runSend(f, started.worker.id)
  assert.equal(second.retryOf, undefined)
  assert.equal(second.unlinkedPreviousFailureId, started.task.id)
  assert.equal(f.record(started.task.id).continuedByTaskId, undefined)
  // The new task's own failure is now the latest state.
  assert.equal(f.workerSummary(started.worker.id).resumableTaskId, second.id)
})

test("another item's send preserves the first failure; two candidate items stay ambiguous", async (t) => {
  const f = fixture(t)
  const itemA = f.makeItem()
  const itemB = f.makeItem()
  const started = await runStart(f, { item: itemA.number })
  assert.equal(f.record(started.task.id).status, 'failed')

  // --item B continues different work: no link to A's failure.
  const second = await runSend(f, started.worker.id, { item: itemB.number })
  assert.equal(second.retryOf, undefined)
  assert.equal(second.unlinkedPreviousFailureId, started.task.id)
  assert.equal(f.record(started.task.id).continuedByTaskId, undefined)

  // Now the worker's dispatches link two open items: a plain send
  // cannot tell which work it continues, so it links nothing.
  const third = await runSend(f, started.worker.id)
  assert.equal(third.retryOf, undefined)
  assert.equal(third.unlinkedPreviousFailureId, second.id)
})

test('explicit --continue-of designates the successor; a stale designation sends nothing', async (t) => {
  const f = fixture(t)
  const started = await runStart(f)
  assert.equal(f.record(started.task.id).status, 'failed')

  await assert.rejects(
    send(f, started.worker.id, { continueOf: 'no-such-task' }),
    /not this worker's resumable latest failure; nothing was sent/
  )
  assert.equal(f.workers.listDispatches(f.bot.name).length, 1)

  const second = await runSend(f, started.worker.id, { continueOf: started.task.id })
  assert.equal(second.retryOf, started.task.id)
  assert.equal(f.record(started.task.id).continuedByTaskId, second.id)
  // And once linked, the same designation is stale.
  await assert.rejects(
    send(f, started.worker.id, { continueOf: started.task.id }),
    /nothing was sent/
  )
})

test('continuous failures chain the link task to task', async (t) => {
  const f = fixture(t)
  const item = f.makeItem()
  const started = await runStart(f, { item: item.number })
  const second = await runSend(f, started.worker.id, { item: item.number })
  assert.equal(second.retryOf, started.task.id)
  const third = await runSend(f, started.worker.id, { item: item.number })
  assert.equal(third.retryOf, second.id)
  assert.equal(f.record(second.id).continuedByTaskId, third.id)
  assert.equal(f.record(started.task.id).continuedByTaskId, second.id)
  assert.equal(f.workerSummary(started.worker.id).resumableTaskId, third.id)
})

test('a post-restart continuation failure links through its ancestor item grounds', async (t) => {
  const f = fixture(t)
  const item = f.makeItem()
  // The state a restart continuation leaves behind (its own linking
  // is covered by worker-resume-lineage.test.mjs): the original task
  // failed by interruption, the continuation (retryOf = original)
  // then failed too and is the worker's latest record. The item
  // links only the original — the lineage walk must still prove
  // the grounds for the continuation.
  const folder = join(f.home, 'bots', f.bot.folder)
  const identity = {
    botName: f.bot.name, botId: f.bot.id, workerName: 'default', agent: 'codex',
    account: 'fixture', projectPath: f.repo, projectName: 'bound', workdir: f.repo,
    effectivePlacement: 'current', chat: { kind: 'home' }, origin: 'bot',
    createdAt: '2026-01-01T00:00:00.000Z'
  }
  const worker = { ...identity, id: 'wk-restart', status: 'closed', oneShot: false, taskCount: 2, latestTaskId: 'restart-old', updatedAt: '2026-01-01T00:03:00.000Z' }
  const original = { ...identity, workerId: 'wk-restart', id: 'old', task: 'first try', status: 'failed', finishedAt: '2026-01-01T00:01:00.000Z', continuedByTaskId: 'restart-old', sessionId: 'thread-1' }
  const continuation = { ...identity, workerId: 'wk-restart', id: 'restart-old', task: 'first try', status: 'failed', finishedAt: '2026-01-01T00:02:00.000Z', retryOf: 'old', restartContinuation: true, sessionId: 'thread-1', permissionMode: 'full-access' }
  mkdirSync(join(folder, 'workers'), { recursive: true })
  mkdirSync(join(folder, 'dispatches'), { recursive: true })
  writeFileSync(join(folder, 'workers', 'wk-restart.json'), JSON.stringify(worker))
  writeFileSync(join(folder, 'dispatches', 'old.json'), JSON.stringify(original))
  writeFileSync(join(folder, 'dispatches', 'restart-old.json'), JSON.stringify(continuation))
  f.items.linkStartedWorker(f.bot, f.actor, item.number, 'old')

  const next = await runSend(f, 'wk-restart', { item: item.number })
  assert.equal(next.retryOf, 'restart-old')
  assert.equal(f.record('restart-old').continuedByTaskId, next.id)
  assert.equal(f.record('old').continuedByTaskId, 'restart-old')
})

// --- Renderer dock derivation (pure) -------------------------------------

const load = createJiti(import.meta.url, { fsCache: false, alias: { '@shared': resolve('src/shared') } })
const { dockFailures } = load('../../src/renderer/src/lib/worker-failures.ts')
const { dispatchLineageStates } = load('../../src/renderer/src/lib/worker-lineage.ts')
const home = { kind: 'home' }
const now = Date.now()
const stamp = (age) => new Date(now - age).toISOString()
const task = (id, fields = {}) => ({
  id, botId: 'bot', workerId: 'worker', projectPath: '/sample', chat: home, status: 'failed',
  createdAt: stamp(5000), finishedAt: stamp(1000), task: 'same', ...fields
})
const dockWorker = { id: 'worker', botId: 'bot', chat: home, status: 'idle' }
const dockRows = (tasks, items) =>
  [...dockFailures('bot', [dockWorker], tasks, () => false, now, items).values()].flat()
const itemFact = (refs, status = 'working') => ({
  status, links: refs.map((ref) => ({ kind: 'dispatch', ref }))
})

test('dock: a later same-item task replaces the earlier failure (Orca same-Task rule)', () => {
  const old = task('old')
  const done = task('done', { status: 'done', createdAt: stamp(4000), finishedAt: stamp(500), task: 'other words' })
  // No retryOf stamp (records predating #148): the ledger alone
  // proves the succession.
  assert.equal(dockRows([old, done], [itemFact(['old', 'done'])]).length, 0)
  const failedNext = { ...done, status: 'failed' }
  assert.deepEqual(
    dockRows([old, failedNext], [itemFact(['old', 'done'])]).map((row) => row.failure.taskId),
    ['done']
  )
  // Different items: the other work's failure stays.
  assert.deepEqual(
    dockRows([old, failedNext], [itemFact(['old']), itemFact(['done'])]).map((row) => row.failure.taskId).sort(),
    ['done', 'old'])
  // Unreadable ledger (null): infer nothing.
  assert.equal(dockRows([old, done], null).length, 1)
  // An unvalidated hop (different conversation) infers nothing.
  const sideTask = { ...done, chat: { kind: 'chat', chatId: 'side' } }
  assert.equal(dockRows([old, sideTask], [itemFact(['old', 'done'])]).length, 1)
})

test('history lineage reads the stamped normal-send link as resuming/superseded', () => {
  const parent = task('a')
  const running = task('b', {
    status: 'running', finishedAt: undefined, createdAt: stamp(4000), retryOf: 'a', manualResume: undefined
  })
  assert.deepEqual([...dispatchLineageStates([parent, running]).resuming], ['a'])
  const doneNext = { ...running, status: 'done', finishedAt: stamp(0) }
  const doneStates = dispatchLineageStates([parent, doneNext])
  assert.equal(doneStates.resuming.size + doneStates.superseded.size, 0)
})
