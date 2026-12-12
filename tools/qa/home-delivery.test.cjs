// node --test tools/qa/home-delivery.test.cjs
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const home = mkdtempSync(join(require('node:os').tmpdir(), 'manta-delivery-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { appendDelivery } = load('../../src/renderer/src/lib/home-delivery.ts')
const { sentPromptsFromItems } = load('../../src/renderer/src/lib/prompt-suggestion.ts')
const { SessionManager } = load('../../src/main/sessions.ts')
const { appendJournal, loadJournal, loadHomeHistory, queuePath } = load('../../src/main/journal.ts')
const text = '[Manta: worker "default" (wk-1) settled task task-1 — done.]\nResult:\nlong report'
const at = '2026-12-12T01:53:00.000Z'
const worker = { text, workerWakeId: 'wk-1', workerWakeName: 'default', turnId: 'turn1', at }
function project(inputs, live) {
  let rows = []
  for (const input of inputs) {
    if (live) rows = [...rows]
    appendDelivery(rows, input)
  }
  return rows
}

test('same-turn worker delivery folds once without empty assistant rows', () => {
  const inputs = [worker, { ...worker, workerWakeName: 'other', text: 'short pointer' }]
  const live = project(inputs, true)
  const history = project(inputs, false)
  assert.deepEqual(live, history)
  assert.equal(history.length, 1)
  assert.deepEqual(history[0].notice.names, ['default', 'other'])
  assert.equal(history[0].text, text + '\nshort pointer')
  assert.equal(history[0].role, 'system')
  assert.equal(project([worker, { ...worker, turnId: 'turn2' }], false).length, 2)
  assert.equal(project([worker, { ...worker, turnId: undefined }], false).length, 2)
})

test('user text, including identical steered pastes, remains the owner’s', () => {
  for (const live of [false, true]) {
    const rows = project([
      { ...worker, steered: true },
      { text, at, steered: true, attachments: ['notes.md'] },
      worker,
      { text: 'item', itemWakeNumber: 1 },
      { text: 'schedule', scheduleId: 's' },
      { text: 'resume', autoContinue: true },
      { text: 'host', hostTurn: 'import-update' },
      { text: 'plain' }
    ], live)
    assert.equal(rows.some(row => row.role === 'assistant'), false)
    assert.deepEqual(sentPromptsFromItems(rows), [text, 'plain'])
    assert.deepEqual(rows.filter(r => r.notice).map(r => r.notice.kind),
      ['worker', 'worker', 'item', 'schedule', 'continue'])
    assert.equal(rows[0].steered, undefined)
    const owner = rows.find(r => r.role === 'user')
    assert.equal(owner.steered, true)
    assert.deepEqual(owner.attachments, ['notes.md'])
  }
})

test('old send-now recovers origin only from a matching queue removal without changing history', () => {
  const name = 'legacy'
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const removed = [
    { kind: 'queued', id: 'old', text, workerId: 'w', workerName: 'default', at },
    { kind: 'removed', id: 'old', at }
  ]
  writeFileSync(queuePath(name), removed.map(x => JSON.stringify(x)).join('\n') + '\n')
  const bytes = readFileSync(queuePath(name))
  const entries = [
    { role: 'user', text, at },
    { role: 'user', text: text + ' extra', at, steered: true },
    { role: 'user', text, at, steered: true },
    { role: 'user', text, at, steered: true },
    { role: 'user', text, at: '2026-12-12T02:00:00Z', steered: true }
  ]
  for (const entry of entries) appendJournal(name, entry)
  const rows = project(loadHomeHistory(name), false)
  assert.deepEqual(rows.map(r => r.role), ['user', 'user', 'system', 'user', 'user'])
  assert.deepEqual(loadJournal(name), entries)
  assert.deepEqual(readFileSync(queuePath(name)), bytes)
})

test('interrupt-steer can finish much later than the legacy queue removal', () => {
  const name = 'interrupt'
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const later = '2026-12-12T02:00:00Z'
  const events = [
    { kind: 'queued', id: 'old', text, workerId: 'w', workerName: 'default', at },
    { kind: 'removed', id: 'old', at },
    { kind: 'queued', id: 'interrupt', text, steered: true, at },
    { kind: 'handed-over', id: 'interrupt', at: later }
  ]
  writeFileSync(queuePath(name), events.map(x => JSON.stringify(x)).join('\n') + '\n')
  appendJournal(name, { role: 'user', text, at: later, steered: true })
  assert.equal(loadHomeHistory(name)[0].workerWakeName, 'default')
})

test('actual session delivery keeps both reports and the owner input across reload', () => {
  const name = 'provider'
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const bot = { name, folder: name, id: name, agent: 'codex' }
  const sent = []
  const events = []
  const manager = new SessionManager((_, e) => {
    if (e.type === 'user_message') events.push(e)
  })
  manager.getSession = () => ({ send: body => sent.push(body) })
  const state = manager.stateFor(bot)
  state.busy = true
  for (const id of ['1', '2']) {
    manager.send(bot, 'report ' + id, { worker: { name: 'default', id, taskId: id } })
  }
  manager.send(bot, text)
  while (state.queue.length) {
    state.busy = false
    manager.dispatchNext(name)
  }
  assert.equal(sent.join('\n'), 'report 1\nreport 2\n' + text)
  const history = loadHomeHistory(name).filter(row => row.role === 'user')
  assert.deepEqual(history.map(row => row.text), ['report 1', 'report 2', text])
  for (const deliveries of [events, history]) {
    assert.deepEqual(deliveries.map(row => row.workerWakeTaskId), ['1', '2', undefined])
  }
  for (const rows of [project(events, true), project(history, false)]) {
    assert.equal(rows.some(row => row.role === 'assistant'), false)
    assert.deepEqual(sentPromptsFromItems(rows), [text])
    assert.equal(rows.filter(row => row.notice).length, sent.length - 1)
  }
})
