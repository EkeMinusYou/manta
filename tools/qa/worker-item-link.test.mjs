// Run from the repository root with node --test tools/qa/worker-item-link.test.mjs.
//
// #113: worker-start/send --item (Orca's linkStartedWorker in Manta's
// shape). A dispatch that starts successfully links to the named item
// by its dispatch id, once; the item's own bot starting it moves a
// planned/waiting (or question-free needs_you) item back to In
// progress. An explicit number always wins; without one, a follow-up
// or retry inherits a link only when the worker's dispatches already
// link to exactly one open item. A gate-held start parks the number
// and links when the held task begins at gate resolution (#113
// follow-up). Item status stays manual otherwise: a failed run never
// rewrites it.
//
// The bot registry is an in-memory test double (the #114 pattern):
// bots.ts exports are patched on the shared jiti loader, so the full
// OrchestrationServer dispatch path runs even where bot.json and
// conversation.jsonl creation are write-protected by the shell
// sandbox. The journal line sink is stubbed for the same reason; the
// item store and worker/dispatch records stay real files.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

function fixture(t) {
  // Under the repo (out/) rather than os.tmpdir(): the sandboxed dev
  // shell that runs this suite can only write inside the worktree.
  mkdirSync(resolve('out'), { recursive: true })
  const home = mkdtempSync(join(resolve('out'), 'manta-item-link-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  process.env.GIT_CEILING_DIRECTORIES = home
  process.env.MANTA_HOME = home
  process.env.MANTA_SESSION_BOT_ID = process.env.MANTA_BOT_ID = 'test-bot'
  delete process.env.MANTA_WORKER_ID
  delete process.env.MANTA_TASK_ID
  process.env.PATH = home + ':' + process.env.PATH
  writeFileSync(join(home, 'codex'), '#!/bin/sh\nread -r line\npwd > launched\nexit 1\n', { mode: 0o755 })
  const electron = join(home, 'electron.cjs')
  writeFileSync(electron, 'module.exports = {}')
  const load = createJiti(import.meta.url, { fsCache: false, alias: { electron } })

  // In-memory bot registry (#114 pattern): folder === name, so the
  // item store resolves to bots/<name> with or without a bot.json.
  const bot = {
    name: 'testbot', id: 'test-bot', folder: 'testbot', agent: 'codex',
    account: 'fixture', workers: [], boundProject: 'bound'
  }
  const otherBot = {
    name: 'otherbot', id: 'other-bot', folder: 'otherbot', agent: 'codex',
    account: 'fixture', workers: [], boundProject: 'bound'
  }
  const registry = [bot, otherBot]
  const bots = load('../../src/main/bots.ts')
  bots.getBotById = (id) => registry.find((entry) => entry.id === id) ?? null
  bots.getBot = (name) => registry.find((entry) => entry.name === name) ?? null
  bots.listBots = () => [...registry]
  const journal = load('../../src/main/journal.ts')
  journal.appendJournal = () => {}
  journal.journalWorkerLine = () => {}

  const { WorkerManager } = load('../../src/main/workers.ts')
  const { OrchestrationServer } = load('../../src/main/orchestration-server.ts')
  const { ItemManager, botItemActor, ownerItemActor } = load('../../src/main/items.ts')

  for (const entry of registry) {
    mkdirSync(join(home, 'bots', entry.folder), { recursive: true })
  }
  // A plain folder project (no Git): workers run in place, so the
  // fixture needs no git repository — and none can be created inside
  // the sandboxed dev shell.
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
  }, {
    // Mirrors index.ts: a gate-held start's parked item links when
    // its first dispatch begins.
    onItemDispatchStarted: (startedBot, _worker, task, itemNumber) => {
      try {
        items.linkStartedWorker(startedBot, botItemActor(startedBot), itemNumber, task.id)
      } catch {
        // The dispatch record carries the number; see index.ts.
      }
    }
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
  const makeItem = (status = 'planned', patch = {}) => {
    let item = items.addItem(bot, actor, { title: `item ${status}`, status: 'planned' })
    if (status !== 'planned') {
      item = items.setItem(bot, actor, item.uid, { status, note: 'waiting on CI', ...patch })
    }
    return item
  }
  const show = (ref, owner = bot) => items.showItem(owner, ref)
  const dispatchLinks = (ref, owner = bot) =>
    show(ref, owner).item.links.filter((link) => link.kind === 'dispatch')
  return {
    home, server, workers, items, bot, otherBot, actor, ownerItemActor, makeItem, show, dispatchLinks,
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
const workerList = async (f) =>
  (await f.server.dispatch({ method: 'worker.list', params: { botId: f.bot.id } })).workers
const latestTask = (f) => f.workers.listDispatches(f.bot.name).at(-1)

// ── ItemManager.linkStartedWorker (Orca semantics, no dispatch needed) ──

test('linkStartedWorker moves planned/waiting/question-free needs_you, keeps asked needs_you', { timeout: 60000 }, (t) => {
  const f = fixture(t)
  const planned = f.makeItem('planned')
  assert.equal(f.items.linkStartedWorker(f.bot, f.actor, planned.number, 'd-plan').status, 'working')
  const waiting = f.makeItem('waiting')
  assert.equal(f.items.linkStartedWorker(f.bot, f.actor, waiting.number, 'd-wait').status, 'working')
  const asked = f.makeItem('needs_you', { ask: 'Merge now?' })
  const askedLinked = f.items.linkStartedWorker(f.bot, f.actor, asked.number, 'd-ask')
  assert.equal(askedLinked.status, 'needs_you')
  assert.equal(f.dispatchLinks(asked.number).length, 1)
  const plain = f.makeItem('needs_you')
  assert.equal(f.items.linkStartedWorker(f.bot, f.actor, plain.number, 'd-plain').status, 'working')
})

test('linkStartedWorker dedupes by dispatch id and writes linked+status events once', { timeout: 60000 }, (t) => {
  const f = fixture(t)
  const item = f.makeItem('waiting')
  assert.ok(f.items.linkStartedWorker(f.bot, f.actor, item.number, 'd1'))
  assert.equal(f.items.linkStartedWorker(f.bot, f.actor, item.number, 'd1'), null)
  const shown = f.show(item.number)
  assert.equal(shown.item.links.filter((l) => l.kind === 'dispatch').length, 1)
  assert.equal(shown.events.filter((e) => e.kind === 'linked').length, 1)
  assert.equal(shown.events.filter((e) => e.kind === 'status').length, 2)
})

test('linkStartedWorker refuses other bots and takes no link on a closed item', { timeout: 60000 }, (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  assert.throws(
    () => f.items.linkStartedWorker(f.bot, { kind: 'bot', botId: 'other-bot' }, item.number, 'd2'),
    /belongs to/
  )
  f.items.doneItem(f.bot, f.actor, item.uid, { note: 'done' })
  assert.equal(f.items.linkStartedWorker(f.bot, f.actor, item.number, 'd3'), null)
  assert.equal(f.show(item.number).item.links.length, 0)
})

test("moveToWorking:false links without moving (a nested worker's start)", { timeout: 60000 }, (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const linked = f.items.linkStartedWorker(f.bot, f.actor, item.number, 'd-nested', { moveToWorking: false })
  assert.equal(linked.status, 'planned')
  assert.equal(f.dispatchLinks(item.number).length, 1)
})

test('an owner-assigned item links without moving to working', { timeout: 60000 }, (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  f.items.reassignItem(f.bot, f.actor, item.uid, { kind: 'owner' })
  const linked = f.items.linkStartedWorker(f.bot, f.actor, item.number, 'd-owner')
  assert.equal(linked.status, 'planned')
  assert.equal(f.dispatchLinks(item.number).length, 1)
})

test('itemsLinkingDispatches returns only open items for the given refs', { timeout: 60000 }, (t) => {
  const f = fixture(t)
  const open = f.makeItem('planned')
  const closed = f.makeItem('planned')
  f.items.linkStartedWorker(f.bot, f.actor, open.number, 'd-open')
  f.items.linkStartedWorker(f.bot, f.actor, closed.number, 'd-closed')
  f.items.doneItem(f.bot, f.actor, closed.uid, { note: 'done', force: true, reason: 'wrap up' })
  assert.deepEqual(
    f.items.itemsLinkingDispatches(f.bot, ['d-open', 'd-closed']).map((i) => i.number),
    [open.number]
  )
  assert.deepEqual(f.items.itemsLinkingDispatches(f.bot, []), [])
})

// ── Full server path (real dispatch through WorkerManager) ──

test('planned item: worker-start --item links the dispatch and moves it to working', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const result = await runStart(f, { item: item.number })
  assert.equal(result.itemNumber, item.number)
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'working')
  const links = f.dispatchLinks(item.number)
  assert.equal(links.length, 1)
  assert.equal(links[0].ref, result.task.id)
  assert.deepEqual(shown.events.map((e) => e.kind).slice(-2), ['linked', 'status'])
})

test('waiting and asked needs_you items behave on a real start', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const waiting = f.makeItem('waiting')
  await runStart(f, { item: waiting.number })
  assert.equal(f.show(waiting.number).item.status, 'working')
  const asked = f.makeItem('needs_you', { ask: 'Merge now?' })
  await runStart(f, { item: asked.number })
  assert.equal(f.show(asked.number).item.status, 'needs_you')
  assert.equal(f.dispatchLinks(asked.number).length, 1)
})

test('a failed run leaves the item status manual (working stays working)', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  await runStart(f, { item: item.number })
  // The fake agent exits 1: the dispatch failed, the link shows it,
  // and the item does not move on its own.
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'working')
  assert.equal(shown.item.links[0].state, 'failed')
})

test('closed or unknown item refuses before any worker starts', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const closed = f.makeItem('planned')
  f.items.doneItem(f.bot, f.actor, closed.uid, { note: 'done' })
  await assert.rejects(start(f, { item: closed.number }), /closed|reopen/)
  await assert.rejects(start(f, { item: 999 }), /not in/)
  assert.equal((await workerList(f)).length, 0)
})

test('a start that fails before creating a dispatch links nothing', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  await assert.rejects(start(f, { item: item.number, retryOf: 'no-such-dispatch' }), /Unknown dispatch/)
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'planned')
  assert.equal(shown.item.links.length, 0)
})

test('a gate-held start has no dispatch to link yet', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const result = await start(f, { item: item.number, gate: { question: 'Proceed?' } })
  assert.ok(result.gate)
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'planned')
  assert.equal(shown.item.links.length, 0)
})

test('send --item links the follow-up dispatch and picks the item back up', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('waiting')
  const started = await runStart(f, {})
  assert.equal(f.dispatchLinks(item.number).length, 0)
  const task = await runSend(f, started.worker.id, { item: item.number })
  assert.equal(task.itemNumber, item.number)
  assert.equal(f.show(item.number).item.status, 'working')
  assert.deepEqual(f.dispatchLinks(item.number).map((l) => l.ref), [task.id])
})

test('a plain follow-up inherits the link only when it is unique', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const started = await runStart(f, { item: item.number })
  const task = await runSend(f, started.worker.id, {})
  assert.equal(task.itemNumber, item.number)
  assert.deepEqual(
    f.dispatchLinks(item.number).map((l) => l.ref).sort(),
    [started.task.id, task.id].sort()
  )
})

test('explicit --item wins over inheritance; ambiguous inheritance links nothing', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const a = f.makeItem('planned')
  const b = f.makeItem('planned')
  const started = await runStart(f, { item: a.number })
  const second = await runSend(f, started.worker.id, { item: b.number })
  assert.equal(second.itemNumber, b.number)
  assert.equal(f.dispatchLinks(a.number).length, 1)
  assert.equal(f.dispatchLinks(b.number).length, 1)
  const third = await runSend(f, started.worker.id, {})
  assert.equal(third.itemNumber, undefined)
  assert.equal(f.dispatchLinks(a.number).length, 1)
  assert.equal(f.dispatchLinks(b.number).length, 1)
})

test('retry-of without --item inherits the unique link', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const started = await runStart(f, { item: item.number })
  const retried = await runStart(f, { retryOf: started.task.id })
  assert.equal(retried.itemNumber, item.number)
  assert.ok(f.dispatchLinks(item.number).some((l) => l.ref === retried.task.id))
})

test('a completed/canceled item\'s failed dispatch is history: no resume candidate, host refuses resume and retry-of (#133)', { timeout: 60000 }, async (t) => {
  for (const close of ['done', 'canceled']) {
    const f = fixture(t)
    const item = f.makeItem('planned')
    const started = await runStart(f, { item: item.number })
    // The fake agent exits 1: the dispatch failed and is a genuine
    // resume candidate while the item is still open.
    const openWorker = (await workerList(f)).find((w) => w.id === started.worker.id)
    assert.equal(openWorker.resumableTaskId, started.task.id, close)
    if (close === 'done') {
      f.items.doneItem(f.bot, f.actor, item.uid, { note: 'done' })
    } else {
      f.items.cancelItem(f.bot, f.actor, item.uid, { reason: 'no longer needed', force: true })
    }
    // Closed case: the host stops offering the failure as resumable
    // (the record stays in history), and even a stale UI click on
    // the old card is refused before any new task record exists.
    const closedWorker = (await workerList(f)).find((w) => w.id === started.worker.id)
    assert.equal(closedWorker.resumableTaskId, undefined, close)
    const dispatchesBefore = f.workers.listDispatches(f.bot.name).length
    const workersBefore = (await workerList(f)).length
    await assert.rejects(
      f.workers.sendToWorker(f.bot, started.worker.id, { resumeTaskId: started.task.id }),
      /no longer eligible|再開できる最新の失敗ではありません/,
      close
    )
    await assert.rejects(
      start(f, { retryOf: started.task.id }),
      /completed or canceled/,
      close
    )
    assert.equal(f.workers.listDispatches(f.bot.name).length, dispatchesBefore, close)
    assert.equal((await workerList(f)).length, workersBefore, close)
    // The failure record itself is untouched history.
    assert.equal(f.show(item.number).item.links[0].state, 'failed', close)
  }
})

test("a nested worker's start links without moving the item", { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const parent = await runStart(f, {})
  f.reset()
  const nested = await start(f, {
    item: item.number,
    parentWorkerId: parent.worker.id,
    parentTaskId: parent.task.id
  })
  await f.settled
  assert.ok(nested.task)
  assert.equal(nested.itemNumber, item.number)
  assert.equal(f.show(item.number).item.status, 'planned')
  assert.equal(f.dispatchLinks(item.number).length, 1)
})

// ── Gate-held starts (#113 follow-up): the parked number links when
//    the held task begins, and only then. ──

async function runGateStart(f, itemNumber) {
  const result = await start(f, { item: itemNumber, gate: { question: 'Proceed?' } })
  assert.ok(result.gate)
  return result
}
async function resolveGate(f, gateId) {
  f.reset()
  await f.server.dispatch({
    method: 'gate.resolve',
    params: { botId: f.bot.id, gateId, resolution: 'go ahead' }
  })
  await f.settled
}

test('gate resolution begins the held task and links it to the parked item', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const held = await runGateStart(f, item.number)
  assert.equal(f.show(item.number).item.status, 'planned')
  assert.equal(f.show(item.number).item.links.length, 0)
  await resolveGate(f, held.gate.id)
  const task = latestTask(f)
  assert.equal(task.itemNumber, item.number)
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'working')
  assert.deepEqual(f.dispatchLinks(item.number).map((l) => l.ref), [task.id])
})

test('an item closed while its gate was parked takes no link at resolution', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const held = await runGateStart(f, item.number)
  f.items.doneItem(f.bot, f.actor, item.uid, { note: 'done meanwhile' })
  await resolveGate(f, held.gate.id)
  assert.ok(latestTask(f))
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'done')
  assert.equal(shown.item.links.length, 0)
})

test('a question raised while parked keeps needs_you at resolution but still links', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const held = await runGateStart(f, item.number)
  f.items.setItem(f.bot, f.actor, item.uid, { status: 'needs_you', ask: 'Which branch?' })
  await resolveGate(f, held.gate.id)
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'needs_you')
  assert.equal(f.dispatchLinks(item.number).length, 1)
})

test('reassignment to the owner while parked links without moving', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const held = await runGateStart(f, item.number)
  f.items.reassignItem(f.bot, f.actor, item.uid, { kind: 'owner' })
  await resolveGate(f, held.gate.id)
  const shown = f.show(item.number)
  assert.equal(shown.item.status, 'planned')
  assert.equal(f.dispatchLinks(item.number).length, 1)
})

test('a cross-bot move while parked leaves the started dispatch unlinked', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const item = f.makeItem('planned')
  const held = await runGateStart(f, item.number)
  f.items.reassignItem(f.bot, f.actor, item.uid, {
    kind: 'bot', botId: f.otherBot.id, name: f.otherBot.name
  })
  await resolveGate(f, held.gate.id)
  assert.ok(latestTask(f))
  assert.equal(f.dispatchLinks(item.uid, f.otherBot).length, 0)
})

test('CLI usage carries --item on worker-start and send', { timeout: 60000 }, async (t) => {
  const f = fixture(t)
  const out = execFileSync(process.execPath, [resolve('cli/manta.mjs')], {
    cwd: f.home, encoding: 'utf8', env: { ...process.env, MANTA_HOME: f.home }
  })
  assert.match(out, /worker-start .*\[--item <number>\]/)
  assert.match(out, /send .*\[--item <number>\]/)
})
