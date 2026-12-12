// node --test tools/qa/send-queue.test.cjs
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const home = mkdtempSync(join(require('node:os').tmpdir(), 'manta-queue-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { SessionManager } = load('../../src/main/sessions.ts')
const { loadSendQueue } = load('../../src/main/journal.ts')
const worker = { worker: { id: 'w', name: 'default' } }

function fixture(name) {
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const bot = { name, folder: name, id: name, agent: 'codex' }
  const sent = []
  const events = []
  const manager = new SessionManager((_, event) => events.push(event))
  manager.getSession = () => ({ send: (text) => sent.push(text) })
  const state = manager.stateFor(bot)
  function finish() {
    state.busy = false
    manager.dispatchNext(name)
  }
  return { manager, bot, sent, state, finish, events, persisted: () => loadSendQueue(name).items }
}

test('only owner slots are visible, editable, reorderable and deliverable', () => {
  const { manager: m, bot, events, state, persisted, sent, finish } = fixture('mixed')
  state.busy = true
  m.send(bot, '[Manta: worker typed by owner]')
  m.send(bot, 'report', worker)
  m.send(bot, 'second')
  m.send(bot, 'item', { item: { uid: 'it', number: 1, title: 'item' } })
  m.send(bot, 'schedule', { schedule: { id: 's', name: 'sched' } })
  m.send(bot, 'host', { hostTurn: 'compact' })
  m.send(bot, 'continue', { autoContinue: true })
  const [a, hidden, b] = persisted()
  assert.deepEqual(events.at(-1).items.map(x => x.id), [a.id, b.id])
  m.editQueued(bot, hidden.id, 'bad')
  m.removeQueuedById(bot, hidden.id)
  m.steerQueued(bot, hidden.id)
  m.reorderQueued(bot, [hidden.id, b.id])
  m.reorderQueued(bot, [b.id, b.id])
  assert.deepEqual(persisted().slice(0, 3), [a, hidden, b])
  m.editQueued(bot, a.id, 'edited')
  m.reorderQueued(bot, [b.id, a.id])
  assert.deepEqual(persisted().map(x => x.id), state.queue.map(x => x.id))
  assert.equal(persisted()[1].id, hidden.id)
  m.sendAllQueued(bot)
  assert.deepEqual(persisted(), state.queue)
  assert.deepEqual(events.at(-1).items.map(x => x.text), ['second', 'edited'])
  for (let i = 0; i < 7; i++) finish()
  assert.deepEqual(sent, ['second', 'report', 'edited', 'item', 'schedule', 'host', 'continue'])
  assert.deepEqual(persisted(), [])
})

test('stop holds drafts across restart while reports still reach the provider', () => {
  const { manager: m, bot, state } = fixture('held')
  state.busy = true
  m.send(bot, 'one', worker)
  m.send(bot, 'draft')
  m.stop(bot)
  m.send(bot, 'two', worker)
  const restored = fixture('held')
  restored.manager.restoreContinues([bot])
  restored.finish()
  restored.finish()
  assert.deepEqual(restored.sent, ['one', 'two'])
  assert.equal(restored.state.holdQueue, true)
  restored.manager.releaseQueue(bot)
  assert.deepEqual(restored.sent, ['one', 'two', 'draft'])
})

test('index removal uses visible positions, and a paused report waits for resume', () => {
  const { manager: m, bot, state, persisted, sent } = fixture('paused')
  state.busy = true
  m.send(bot, 'wake', worker)
  m.send(bot, 'remove')
  m.removeQueued(bot, 0)
  assert.deepEqual(persisted().map(x => x.text), ['wake'])
  state.busy = false
  m.syncQueue({ ...bot, paused: true })
  m.send({ ...bot, paused: true }, 'later', worker)
  assert.deepEqual(sent, [])
  m.syncQueue(bot)
  assert.deepEqual(sent, ['wake\nlater'])
  assert.deepEqual(persisted(), [])
})

test('internal-only backlog waits for the master switch and survives send-all', () => {
  const { setBotsEnabled } = load('../../src/main/settings.ts')
  const { manager: m, bot, persisted, events, sent } = fixture('parked')
  setBotsEnabled(false)
  try {
    m.send(bot, 'report', worker)
    m.syncQueue(bot)
    assert.deepEqual(events.at(-1).items, [])
    m.sendAllQueued(bot)
    assert.deepEqual(sent, [])
    assert.deepEqual(persisted().map(x => x.text), ['report'])
  } finally {
    setBotsEnabled(true)
  }
  m.syncQueue(bot)
  assert.deepEqual(sent, ['report'])
  assert.deepEqual(persisted(), [])
})
