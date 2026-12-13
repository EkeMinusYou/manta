// node --test tools/qa/item-idle-note.test.cjs
//
// #115: an In progress item nothing runs for is said once in the
// bot's next Home turn (Orca bot-active-work's nothingRuns +
// botIdleItemsNote, adapted to Manta's records). Three layers:
// the coverage matrix over dispatch/worker/prompt/gate/automation
// facts, the memo's given-once semantics, and the real
// SessionManager delivery path (agent text carries the note; the
// journal and the chat event keep the sender's original words).
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { appendFileSync, mkdirSync, mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const home = mkdtempSync(join(process.cwd(), '.idle-note-test-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home
// The import graph touches Electron at module scope (i18n/settings).
// Where the Electron binary is not installed (offline checkouts),
// stub it so the real modules still load; where it is installed the
// stub is never used.
try {
  require('electron')
} catch {
  const path = require.resolve('electron')
  const anything = new Proxy(function () {}, {
    get: () => anything,
    apply: () => anything
  })
  const app = {
    getPath: () => home,
    getVersion: () => '0.0.0',
    on: () => {},
    once: () => {},
    quit: () => {},
    whenReady: () => Promise.resolve()
  }
  const stub = new Proxy({}, { get: (_target, prop) => (prop === 'app' ? app : anything) })
  require.cache[path] = {
    id: path,
    filename: path,
    loaded: true,
    exports: stub,
    children: [],
    paths: []
  }
}
const load = require('jiti').createJiti(__filename, { fsCache: false })
const { botIdleItems, botIdleItemsNote, ItemIdleNotes } = load('../../src/main/item-idle-note.ts')
const { SessionManager } = load('../../src/main/sessions.ts')
const { loadJournal } = load('../../src/main/journal.ts')

const NOW = 1_800_000_000_000
const item = (number, patch = {}) => ({
  uid: `u${number}`,
  number,
  ownerBotId: 'bot-1',
  ownerBotName: 'bot',
  assignee: null,
  title: `Item ${number}`,
  status: 'working',
  links: [],
  lastEventId: `e${number}`,
  snoozedUntil: null,
  question: null,
  wait: null,
  version: 3,
  lastActivityAt: NOW - 40 * 24 * 60 * 60_000,
  createdAt: NOW - 50 * 24 * 60 * 60_000,
  updatedAt: NOW - 40 * 24 * 60 * 60_000,
  ...patch
})
const dispatch = (patch = {}) => ({
  id: 'w1',
  workerId: 'wk1',
  status: 'failed',
  createdAt: '2026-01-01T00:00:00.000Z',
  finishedAt: '2026-01-01T01:00:00.000Z',
  ...patch
})
const worker = (patch = {}) => ({ id: 'wk1', status: 'closed', ...patch })
const facts = (patch = {}) => ({
  dispatches: [],
  workers: [],
  prompts: [],
  gates: [],
  activeAutomations: new Set(),
  ...patch
})
const idleNumbers = (items, f) => botIdleItems(items, f, NOW).map((idle) => idle.number)
const linked = (ref = 'w1') => [{ kind: 'dispatch', ref }]

test('nothing runs: unlinked and settled links are idle, reasons name the last outcome', () => {
  // No link at all — even with an unrelated worker running.
  assert.deepEqual(
    botIdleItems([item(1)], facts({ dispatches: [dispatch({ id: 'w9', workerId: 'wk9', status: 'running' })], workers: [worker({ id: 'wk9', status: 'running' })] }), NOW),
    [{ number: 1, key: botIdleItems([item(1)], facts(), NOW)[0].key, reason: 'unlinked' }]
  )
  const cases = [
    ['completed', dispatch({ status: 'done' }), worker(), 'completed'],
    ['failed', dispatch(), worker(), 'failed'],
    ['stopped', dispatch(), worker({ stopped: true }), 'stopped'],
    ['interrupted', dispatch({ interruptedByRestart: true }), worker(), 'interrupted'],
    ['usage-limit', dispatch({ failure: { kind: 'usage_limit' } }), worker(), 'usage-limit']
  ]
  for (const [label, row, wk, reason] of cases) {
    const idle = botIdleItems([item(2, { links: linked() })], facts({ dispatches: [row], workers: [wk] }), NOW)
    assert.equal(idle.length, 1, label)
    assert.equal(idle[0].reason, reason, label)
  }
  // Links that resolve nowhere (record gone, nothing to run).
  const missing = botIdleItems([item(3, { links: linked('gone') })], facts(), NOW)
  assert.deepEqual(missing.map((i) => i.reason), ['missing'])
  // A discarded record is not a running worker.
  const discarded = botIdleItems(
    [item(4, { links: linked() })],
    facts({ dispatches: [dispatch({ status: 'running', discarded: true })], workers: [worker({ status: 'discarded' })] }),
    NOW
  )
  assert.equal(discarded.length, 1)
  assert.equal(discarded[0].reason, 'missing')
})

test('live coverage: running, multi-worker, prompts, gates, reservations, recovery, automations', () => {
  const covered = [
    ['running dispatch', facts({ dispatches: [dispatch({ status: 'running' })], workers: [worker({ status: 'running' })] })],
    ['one of several running', facts({ dispatches: [dispatch({ id: 'w1', status: 'done' }), dispatch({ id: 'w2', workerId: 'wk2', status: 'running' })], workers: [worker(), worker({ id: 'wk2', status: 'running' })] })],
    ['approval parked on the task', facts({ dispatches: [dispatch()], workers: [worker()], prompts: [{ taskId: 'w1', workerId: 'wk1' }] })],
    ['pending gate naming the task', facts({ dispatches: [dispatch({ status: 'done' })], workers: [worker()], gates: [{ workerId: 'wk1', status: 'pending', taskId: 'w1' }] })],
    ['queued brief behind the task', facts({ dispatches: [dispatch({ status: 'done' })], workers: [worker({ latestTaskId: 'w1', queuedBriefs: [{ text: 'next', at: '2026-01-02' }] })] })],
    ['restart continuation running', facts({ dispatches: [dispatch({ continuedByTaskId: 'w2' }), dispatch({ id: 'w2', status: 'running', retryOf: 'w1' })], workers: [worker({ status: 'running' })] })],
    ['manual resume running', facts({ dispatches: [dispatch(), dispatch({ id: 'w3', status: 'running', retryOf: 'w1' })], workers: [worker({ status: 'running' })] })],
    ['worker link, worker running', facts({ dispatches: [dispatch({ status: 'running' })], workers: [worker({ status: 'running' })] })],
    ['worker link, prompt parked', facts({ dispatches: [dispatch()], workers: [worker()], prompts: [{ taskId: 'wX', workerId: 'wk1' }] })],
    ['worker link, held gate task', facts({ dispatches: [], workers: [worker()], gates: [{ workerId: 'wk1', status: 'pending', pendingTask: { spec: 'held' } }] })],
    ['worker link, queued briefs', facts({ dispatches: [dispatch({ status: 'done' })], workers: [worker({ queuedBriefs: [{ text: 'next', at: '2026-01-02' }] })] })]
  ]
  for (const [label, f] of covered) {
    const ref = label.startsWith('worker link') ? 'wk1' : 'w1'
    const links =
      label === 'one of several running'
        ? [{ kind: 'dispatch', ref: 'w1' }, { kind: 'dispatch', ref: 'w2' }]
        : linked(ref)
    assert.deepEqual(idleNumbers([item(5, { links })], f), [], label)
  }
  // An active automation linked to the item covers it; a dead one does not.
  const auto = [{ kind: 'automation', ref: 'sched-1' }]
  assert.deepEqual(idleNumbers([item(6, { links: auto })], facts({ activeAutomations: new Set(['sched-1']) })), [])
  assert.equal(botIdleItems([item(6, { links: auto })], facts(), NOW)[0].reason, 'unlinked')
  // A settled retry does not cover (the recovery itself failed).
  assert.equal(
    botIdleItems(
      [item(7, { links: linked() })],
      facts({ dispatches: [dispatch(), dispatch({ id: 'w2', status: 'failed', retryOf: 'w1', finishedAt: '2026-01-03T00:00:00.000Z' })], workers: [worker()] }),
      NOW
    )[0].reason,
    'failed'
  )
})

test('a worker reused for another item never covers the first item again', () => {
  // Item A's task w1 on wk1 failed. The same worker now runs item
  // B's task w2 (running / parked / queued / gated): A is idle
  // with reason failed in every variant.
  const reused = [
    ['running B task', facts({ dispatches: [dispatch(), dispatch({ id: 'w2', status: 'running', finishedAt: undefined })], workers: [worker({ status: 'running', latestTaskId: 'w2' })] })],
    ['B prompt parked on the worker', facts({ dispatches: [dispatch(), dispatch({ id: 'w2', status: 'running' })], workers: [worker({ latestTaskId: 'w2' })], prompts: [{ taskId: 'w2', workerId: 'wk1' }] })],
    ['B brief queued behind B', facts({ dispatches: [dispatch(), dispatch({ id: 'w2', status: 'done', finishedAt: '2026-01-04T00:00:00.000Z' })], workers: [worker({ latestTaskId: 'w2', queuedBriefs: [{ text: 'B next', at: '2026-01-04' }] })] })],
    ['B gate pending', facts({ dispatches: [dispatch(), dispatch({ id: 'w2', status: 'done', finishedAt: '2026-01-04T00:00:00.000Z' })], workers: [worker({ latestTaskId: 'w2' })], gates: [{ workerId: 'wk1', status: 'pending', taskId: 'w2' }] })],
    ['B held gate task', facts({ dispatches: [dispatch()], workers: [worker({ latestTaskId: 'w1' })], gates: [{ workerId: 'wk1', status: 'pending', pendingTask: { spec: 'B held' } }] })]
  ]
  for (const [label, f] of reused) {
    const idle = botIdleItems([item(11, { links: linked() })], f, NOW)
    assert.equal(idle.length, 1, label)
    assert.equal(idle[0].reason, 'failed', label)
  }
  // B-side churn does not move A's key: no re-warning per B settle.
  const before = botIdleItems([item(11, { links: linked() })], reused[0][1], NOW)[0].key
  const afterB = facts({
    dispatches: [dispatch(), dispatch({ id: 'w2', status: 'failed', finishedAt: '2026-01-05T00:00:00.000Z' }), dispatch({ id: 'w3', workerId: 'wk1', status: 'done', finishedAt: '2026-01-06T00:00:00.000Z' })],
    workers: [worker({ latestTaskId: 'w3' })]
  })
  assert.equal(botIdleItems([item(11, { links: linked() })], afterB, NOW)[0].key, before)
  // But the lineage itself settling again (a retry of w1 fails)
  // is news: the key changes.
  const retried = facts({
    dispatches: [dispatch(), dispatch({ id: 'w9', status: 'failed', retryOf: 'w1', finishedAt: '2026-01-07T00:00:00.000Z' })],
    workers: [worker({ latestTaskId: 'w9' })]
  })
  assert.notEqual(botIdleItems([item(11, { links: linked() })], retried, NOW)[0].key, before)
})

test('lineage follows continuations and retries transitively, and survives cycles', () => {
  // w1 -> retry w2 -> retry w3 (running): covered at two hops.
  const twoHops = facts({
    dispatches: [
      dispatch(),
      dispatch({ id: 'w2', status: 'failed', retryOf: 'w1', finishedAt: '2026-01-02T00:00:00.000Z' }),
      dispatch({ id: 'w3', status: 'running', retryOf: 'w2', finishedAt: undefined })
    ],
    workers: [worker({ status: 'running', latestTaskId: 'w3' })]
  })
  assert.deepEqual(idleNumbers([item(12, { links: linked() })], twoHops), [])
  // A prompt parked on the retry (not the seed) covers.
  const retryPrompt = facts({
    dispatches: [dispatch(), dispatch({ id: 'w2', status: 'failed', retryOf: 'w1' })],
    workers: [worker({ latestTaskId: 'w2' })],
    prompts: [{ taskId: 'w2', workerId: 'wk1' }]
  })
  assert.deepEqual(idleNumbers([item(12, { links: linked() })], retryPrompt), [])
  // A corrupt retry cycle terminates and stays idle.
  const cycle = facts({
    dispatches: [dispatch({ retryOf: 'w2' }), dispatch({ id: 'w2', status: 'failed', retryOf: 'w1', finishedAt: '2026-01-02T00:00:00.000Z' })],
    workers: [worker({ latestTaskId: 'w2' })]
  })
  assert.equal(botIdleItems([item(12, { links: linked() })], cycle, NOW).length, 1)
})

test('a missing task record still seeds its lineage (retry, prompt, gate)', () => {
  // The linked task's own record is gone, but a retry names it and
  // is running: covered, no false warning.
  const retryRunning = facts({
    dispatches: [dispatch({ id: 'w2', status: 'running', retryOf: 'w1', finishedAt: undefined })],
    workers: [worker({ status: 'running', latestTaskId: 'w2' })]
  })
  assert.deepEqual(idleNumbers([item(13, { links: linked() })], retryRunning), [])
  // The retry itself settled failed: idle, with the retry's outcome.
  const retryFailed = facts({
    dispatches: [dispatch({ id: 'w2', status: 'failed', retryOf: 'w1', finishedAt: '2026-01-02T00:00:00.000Z' })],
    workers: [worker({ latestTaskId: 'w2' })]
  })
  const idle = botIdleItems([item(13, { links: linked() })], retryFailed, NOW)
  assert.equal(idle.length, 1)
  assert.equal(idle[0].reason, 'failed')
  // Two hops from the missing seed.
  const twoHops = facts({
    dispatches: [
      dispatch({ id: 'w2', status: 'failed', retryOf: 'w1', finishedAt: '2026-01-02T00:00:00.000Z' }),
      dispatch({ id: 'w3', status: 'running', retryOf: 'w2', finishedAt: undefined })
    ],
    workers: [worker({ status: 'running', latestTaskId: 'w3' })]
  })
  assert.deepEqual(idleNumbers([item(13, { links: linked() })], twoHops), [])
  // A prompt still parked on the missing task, or a gate naming
  // it, also covers — other records still name the task.
  const promptLeft = facts({ dispatches: [], workers: [worker()], prompts: [{ taskId: 'w1', workerId: 'wk1' }] })
  assert.deepEqual(idleNumbers([item(13, { links: linked() })], promptLeft), [])
  const gateLeft = facts({ dispatches: [], workers: [worker()], gates: [{ workerId: 'wk1', status: 'pending', taskId: 'w1' }] })
  assert.deepEqual(idleNumbers([item(13, { links: linked() })], gateLeft), [])
  // Nothing names it anywhere: genuinely missing, still warned.
  const missing = botIdleItems([item(13, { links: linked() })], facts({ workers: [worker()] }), NOW)
  assert.deepEqual(missing.map((i) => i.reason), ['missing'])
})

test('a resumable pointer moving to another item never re-says this item', () => {
  // A's task failed and is resumable on wk1: warned once (key K).
  const notified = facts({
    dispatches: [dispatch()],
    workers: [worker({ latestTaskId: 'w1', resumableTaskId: 'w1' })]
  })
  const keyA = botIdleItems([item(14, { links: linked() })], notified, NOW)[0].key
  const idleA = botIdleItems([item(14, { links: linked() })], notified, NOW)[0]
  assert.equal(idleA.reason, 'failed')
  // The same worker starts unrelated B: the resumable pointer
  // clears, then points at B's failed task. A's key must not move.
  const bRunning = facts({
    dispatches: [dispatch(), dispatch({ id: 'w2', status: 'running', finishedAt: undefined })],
    workers: [worker({ status: 'running', latestTaskId: 'w2' })]
  })
  assert.equal(botIdleItems([item(14, { links: linked() })], bRunning, NOW)[0].key, keyA)
  const bFailed = facts({
    dispatches: [dispatch(), dispatch({ id: 'w2', status: 'failed', finishedAt: '2026-01-06T00:00:00.000Z' })],
    workers: [worker({ latestTaskId: 'w2', resumableTaskId: 'w2' })]
  })
  const afterB = botIdleItems([item(14, { links: linked() })], bFailed, NOW)[0]
  assert.equal(afterB.key, keyA)
  assert.equal(afterB.reason, 'failed')
  // The memo therefore stays silent across B's whole cycle.
  const memo = new Map()
  botIdleItemsNote(memo, 'b', [idleA]).given()
  assert.equal(botIdleItemsNote(memo, 'b', [afterB]), null)
})

test('candidates: only unsnoozed, bot-assigned In progress items; silence never judges', () => {
  assert.deepEqual(idleNumbers([item(8, { status: 'planned' })], facts()), [])
  assert.deepEqual(idleNumbers([item(8, { status: 'waiting' })], facts()), [])
  assert.deepEqual(idleNumbers([item(8, { status: 'needs_you' })], facts()), [])
  assert.deepEqual(idleNumbers([item(8, { status: 'done' })], facts()), [])
  assert.deepEqual(idleNumbers([item(8, { snoozedUntil: NOW + 60_000 })], facts()), [])
  assert.deepEqual(idleNumbers([item(8, { snoozedUntil: NOW - 60_000 })], facts()), [8])
  assert.deepEqual(idleNumbers([item(8, { assignee: { kind: 'owner' } })], facts()), [])
  assert.deepEqual(
    idleNumbers([item(8, { assignee: { kind: 'bot', botId: 'bot-1', name: 'bot' } })], facts()),
    [8]
  )
  // Forty days quiet with a worker running is still covered; forty
  // days quiet settled is idle because it settled, not because it
  // was quiet.
  assert.deepEqual(
    idleNumbers([item(8, { links: linked() })], facts({ dispatches: [dispatch({ status: 'running' })], workers: [worker({ status: 'running' })] })),
    []
  )
})

test('the memo says a state once, until it changes; given() is the only recorder', () => {
  const memo = new Map()
  const idle7 = [{ number: 7, key: 'k1', reason: 'failed' }]
  const first = botIdleItemsNote(memo, 'bot-1', idle7)
  assert.match(first.text, /Item 7 is In progress but nothing is running for it \(its last worker failed\)/)
  assert.match(first.text, /item-link --item 7 dispatch:<id>/)
  // Not given (the turn never delivered it): said again next turn.
  assert.equal(botIdleItemsNote(memo, 'bot-1', idle7)?.text, first.text)
  first.given()
  assert.equal(botIdleItemsNote(memo, 'bot-1', idle7), null)
  // A new item event or a new worker outcome changes the key.
  assert.ok(botIdleItemsNote(memo, 'bot-1', [{ ...idle7[0], key: 'k2' }])?.text.includes('Item 7'))
  // An item absent from the idle set is forgotten as it is read:
  // an item that left and returns at the same key is said again.
  const both = [
    { number: 7, key: 'k1', reason: 'failed' },
    { number: 8, key: 'k1', reason: 'unlinked' }
  ]
  const memo2 = new Map()
  botIdleItemsNote(memo2, 'bot-1', both).given()
  botIdleItemsNote(memo2, 'bot-1', [{ number: 8, key: 'k2', reason: 'unlinked' }]).given()
  assert.ok(botIdleItemsNote(memo2, 'bot-1', both)?.text.includes('#7'))
  // Another bot's memo is its own.
  assert.ok(botIdleItemsNote(memo2, 'bot-2', both))
})

test('note text: numbers, reasons and the next actions, capped', () => {
  const many = Array.from({ length: 15 }, (_, i) => ({
    number: i + 1,
    key: 'k',
    reason: i === 0 ? 'interrupted' : 'unlinked'
  }))
  const text = botIdleItemsNote(new Map(), 'b', many).text
  assert.match(text, /Items #1 \(its last worker was interrupted by a restart\)/)
  assert.match(text, /and 3 more/)
  assert.doesNotMatch(text, /#13/)
  assert.match(text, /set Waiting with what wakes you, or set Needs you/)
  assert.match(text, /item-link --item <n> dispatch:<id>/)
})

test('given() records only the named items: the cap remainder is said next turn', () => {
  const memo = new Map()
  const many = Array.from({ length: 15 }, (_, i) => ({ number: i + 1, key: 'k', reason: 'unlinked' }))
  const first = botIdleItemsNote(memo, 'b', many)
  assert.match(first.text, /and 3 more/)
  first.given()
  const second = botIdleItemsNote(memo, 'b', many)
  assert.ok(second, 'the unnamed remainder is fresh again next turn')
  assert.match(second.text, /Items #13 \(no worker is linked to it\), #14/)
  assert.match(second.text, /#15/)
  assert.doesNotMatch(second.text, /#1 /)
  second.given()
  assert.equal(botIdleItemsNote(memo, 'b', many), null)
})

test('an item that ran again is re-detected at the same key', () => {
  const memo = new Map()
  const idle7 = [{ number: 7, key: 'k1', reason: 'failed' }]
  botIdleItemsNote(memo, 'b', idle7).given()
  assert.equal(botIdleItemsNote(memo, 'b', idle7), null)
  // Its worker runs (covered) for one turn…
  assert.equal(botIdleItemsNote(memo, 'b', []), null)
  // …and it is idle again at the very same key: said again.
  assert.ok(botIdleItemsNote(memo, 'b', idle7)?.text.includes('Item 7'))
})

test('retract() un-records exactly the shown items (refused delivery is re-said)', () => {
  const memo = new Map()
  const idle7 = [{ number: 7, key: 'k1', reason: 'failed' }]
  const note = botIdleItemsNote(memo, 'b', idle7)
  note.given()
  assert.equal(botIdleItemsNote(memo, 'b', idle7), null)
  note.retract()
  assert.ok(botIdleItemsNote(memo, 'b', idle7)?.text.includes('Item 7'))
  // A stale retract does not delete a newer recording of the item.
  const again = botIdleItemsNote(memo, 'b', [{ ...idle7[0], key: 'k2' }])
  again.given()
  note.retract()
  assert.equal(botIdleItemsNote(memo, 'b', [{ ...idle7[0], key: 'k2' }]), null)
})

// ─── The real delivery path ─────────────────────────────────────────

function fixture(name) {
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const bot = { name, folder: name, id: `id-${name}`, agent: 'codex' }
  const sent = []
  const events = []
  const manager = new SessionManager((_, event) => events.push(event))
  manager.getSession = () => ({ send: (text) => sent.push(text) })
  // The worker sandbox's Seatbelt profile refuses writes to a file
  // named conversation.jsonl (real bot journals stay protected);
  // where that happens, capture the journal entries instead of
  // writing them — recordDelivery still builds every entry for
  // real. On a normal host the real journal path runs as usual.
  const journaled = []
  try {
    appendFileSync(join(home, 'bots', name, 'conversation.jsonl'), '')
  } catch {
    manager.journalAppend = (_botName, entry) => journaled.push(entry)
  }
  const state = manager.stateFor(bot)
  const finish = () => {
    state.busy = false
    manager.dispatchNext(name)
  }
  const journalUserTexts = () =>
    (journaled.length > 0
      ? journaled.filter((row) => row.role === 'user').map((row) => row.text)
      : loadJournal(bot.name).filter((row) => row.role === 'user').map((row) => row.text))
  return { manager, bot, sent, events, state, finish, journalUserTexts }
}

function wiredNotes() {
  const live = { items: [], dispatches: [], workers: [], prompts: [], gates: [], autos: new Set() }
  const notes = new ItemIdleNotes({
    items: () => live.items,
    dispatches: () => live.dispatches,
    workers: () => live.workers,
    prompts: () => live.prompts,
    gates: () => live.gates,
    activeAutomations: () => live.autos,
    now: () => NOW
  })
  return { live, notes }
}

test('Home turns: the note rides the agent text once; journal and chat keep the original words', () => {
  const { manager: m, bot, sent, events, finish, journalUserTexts } = fixture('idlehome')
  const { live, notes } = wiredNotes()
  let asked = 0
  m.onHomeTurnNote = (b) => {
    asked += 1
    return notes.noteFor(b)
  }
  live.items = [item(7)]
  m.send(bot, 'hello')
  assert.equal(sent.length, 1)
  assert.match(sent[0], /^\[Manta: Item 7 is In progress but nothing is running for it \(no worker is linked to it\):/)
  assert.ok(sent[0].endsWith('\n\nhello'))
  assert.deepEqual(events.filter((e) => e.type === 'user_message').map((e) => e.text), ['hello'])
  assert.deepEqual(journalUserTexts(), ['hello'])
  // Same state next turn: reconciled again, said no second time.
  finish()
  m.send(bot, 'again')
  assert.equal(sent[1], 'again')
  assert.equal(asked, 2)
  // The worker settles failed under the item (the item itself did
  // not move): the signature changed, so it is said again, with
  // the outcome named.
  live.items = [item(7, { links: linked() })]
  live.dispatches = [dispatch()]
  live.workers = [worker()]
  finish()
  m.send(bot, 'third')
  assert.match(sent[2], /its last worker failed/)
  assert.ok(sent[2].endsWith('\n\nthird'))
  // A worker starts: covered, silence.
  live.dispatches = [dispatch({ status: 'running' })]
  live.workers = [worker({ status: 'running' })]
  finish()
  m.send(bot, 'fourth')
  assert.equal(sent[3], 'fourth')
})

test('host-command turns never ask, and a batched delivery carries one note', () => {
  const { manager: m, bot, sent, state, finish } = fixture('idlebatch')
  const { live, notes } = wiredNotes()
  let asked = 0
  m.onHomeTurnNote = (b) => {
    asked += 1
    return notes.noteFor(b)
  }
  live.items = [item(9)]
  m.send(bot, '/compact', { hostTurn: 'compact' })
  assert.deepEqual(sent, ['/compact'])
  assert.equal(asked, 0)
  // Two worker wakes queued behind a turn batch into one delivery:
  // one reconcile, one note, ahead of both wakes.
  finish()
  state.busy = true
  m.send(bot, 'wake-a', { worker: { id: 'wk1', name: 'default', taskId: 'w1' } })
  m.send(bot, 'wake-b', { worker: { id: 'wk1', name: 'default', taskId: 'w2' } })
  finish()
  assert.equal(sent.length, 2)
  assert.equal(sent[1].match(/Item 9 is In progress/g)?.length, 1)
  assert.ok(sent[1].endsWith('\n\nwake-a\nwake-b'))
  assert.equal(asked, 1)
})

test('unreadable execution state stays silent instead of warning', () => {
  const notes = new ItemIdleNotes({
    items: () => [item(3)],
    dispatches: () => {
      throw new Error('unreadable')
    },
    workers: () => [],
    prompts: () => [],
    gates: () => [],
    activeAutomations: () => new Set()
  })
  assert.equal(notes.noteFor({ name: 'bot', id: 'bot-1' }), null)
})

test('no candidate skips the execution reads (no per-turn rescan without idle work)', () => {
  let reads = 0
  const count = (rows) => () => {
    reads += 1
    return rows
  }
  const notes = new ItemIdleNotes({
    items: () => [item(3, { status: 'planned' })],
    dispatches: count([]),
    workers: count([]),
    prompts: count([]),
    gates: count([]),
    activeAutomations: () => new Set()
  })
  assert.equal(notes.noteFor({ name: 'bot', id: 'bot-1' }), null)
  assert.equal(reads, 0)
})

test('a refused Codex delivery re-says the note on restore, then never again', () => {
  const { manager: m, bot, events, finish } = fixture('idlerefused')
  const { live, notes } = wiredNotes()
  m.onHomeTurnNote = (b) => notes.noteFor(b)
  live.items = [item(21)]
  // A session on the real Codex prototype (deliver only wires the
  // refusal callback for CodexSession), with send stubbed: the
  // first delivery is refused after acceptance, the restore
  // redelivers, and the second send accepts.
  const real = m.createSession(bot, () => {}, undefined)
  const fake = Object.create(Object.getPrototypeOf(real))
  const sent = []
  let refused = null
  let calls = 0
  fake.send = (text, _attachments, onRefused) => {
    calls += 1
    sent.push(text)
    if (calls === 1) refused = onRefused
  }
  m.getSession = () => fake
  m.sessions.set(bot.name, fake)
  m.send(bot, 'hello')
  assert.equal(sent.length, 1)
  assert.match(sent[0], /^\[Manta: Item 21 is In progress/)
  assert.ok(sent[0].endsWith('\n\nhello'))
  // The provider refuses after the fact: the note is un-recorded
  // and the restored message is delivered again, note included.
  refused()
  assert.equal(sent.length, 2)
  assert.match(sent[1], /^\[Manta: Item 21 is In progress/)
  assert.ok(sent[1].endsWith('\n\nhello'))
  // Chat/journal words stayed the sender's throughout.
  const userTexts = events.filter((e) => e.type === 'user_message').map((e) => e.text)
  assert.ok(userTexts.every((text) => text === 'hello'))
  // Accepted now: the next turn carries no repeat.
  finish()
  m.send(bot, 'again')
  assert.equal(sent[2], 'again')
})

test('index wiring feeds the provider the live manager reads', () => {
  const index = require('node:fs').readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /sessions\.onHomeTurnNote = \(bot\) => itemIdleNotes\.noteFor\(bot\)/)
  assert.match(index, /dispatches: \(botName\) => workers\.listDispatches\(botName\)/)
  assert.match(index, /prompts: \(botName\) => workers\.listPendingPrompts\(botName\)/)
})
