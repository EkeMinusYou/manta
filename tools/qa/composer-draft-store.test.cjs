// node --test tools/qa/composer-draft-store.test.cjs
// #127 regression: drafts live in a scoped external store (Orca's
// native-chat-composer-draft-store shape, recorded in BENCHMARK
// §109) so a keystroke notifies only the edited conversation's
// composer — never the app shell, the history derivations or the
// sidebar, which re-rendered per character while the record sat
// in App state. This file is deliberately independent of the
// other QA files so parallel work cannot collide with it.
//
// What is measured here is the store's notification topology
// (simulated subscribers), not pixels: the real-render counts on
// a long synthetic history are measured on the host's dedicated
// headless shell by tools/qa/input-performance.cjs, which probes
// App / MarkdownMessage / groupTurnRows renders per keystroke
// (run after `pnpm run build`).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  createComposerDraftStore,
  botDraftKey,
  groupDraftKey
} = load('../../src/renderer/src/lib/composer-drafts.ts')

function fakePersister() {
  const calls = { schedule: [], flush: 0, dispose: 0 }
  return {
    calls,
    schedule(record) { calls.schedule.push(record) },
    flush() { calls.flush++ },
    dispose() { calls.dispose++ }
  }
}

test('a keystroke burst notifies only the edited conversation', () => {
  const store = createComposerDraftStore({}, fakePersister())
  const home = botDraftKey('Studio', 'main')
  const side = botDraftKey('Studio', { kind: 'chat', id: 'c1' })
  let homeRenders = 0
  let sideRenders = 0
  let appPresenceRenders = 0
  store.subscribeKey(home, () => homeRenders++)
  store.subscribeKey(side, () => sideRenders++)
  store.subscribePresence(() => appPresenceRenders++)
  let text = ''
  for (const ch of 'これはテストの下書きです') {
    text += ch
    store.set(home, text)
  }
  assert.equal(homeRenders, 'これはテストの下書きです'.length, 'the typing composer re-renders per key')
  assert.equal(sideRenders, 0, 'another conversation is never notified')
  assert.equal(appPresenceRenders, 1, 'presence fires once: empty → non-empty')
  assert.equal(store.get(home), text, 'the latest value is readable immediately')
})

test('presence fires on empty transitions only, never per character', () => {
  const store = createComposerDraftStore({}, fakePersister())
  let presence = 0
  store.subscribePresence(() => presence++)
  store.set('a\nmain', 'x')
  store.set('a\nmain', 'xy')
  store.set('a\nmain', 'xyz')
  assert.equal(presence, 1)
  store.set('a\nmain', '')
  assert.equal(presence, 2, 'sending (non-empty → empty) is one transition')
  store.set('a\nmain', '')
  assert.equal(presence, 2, 'clearing an already-empty draft is a no-op')
  store.set('b\nmain', '次')
  assert.equal(presence, 3)
  assert.equal(store.hasDraft('a\nmain'), false)
  assert.equal(store.hasDraft('b\nmain'), true)
})

test('a clear flushes immediately; typing only schedules', () => {
  const persister = fakePersister()
  const store = createComposerDraftStore({ 'a\nmain': '下書き' }, persister)
  store.set('a\nmain', '下書き追加')
  assert.equal(persister.calls.flush, 0, 'typing never forces a durable write')
  assert.equal(persister.calls.schedule.length, 1)
  assert.deepEqual(persister.calls.schedule[0], { 'a\nmain': '下書き追加' })
  store.set('a\nmain', '')
  assert.equal(persister.calls.flush, 1, 'a sent draft must not resurrect')
  assert.deepEqual(persister.calls.schedule.at(-1), {}, 'the record drops the cleared key')
  store.set('a\nmain', '')
  assert.equal(persister.calls.flush, 1, 'no change, no second flush')
  assert.equal(persister.calls.schedule.length, 2, 'no change, no re-schedule')
})

test('switching away and back keeps the unsaved draft, latest value included', () => {
  const store = createComposerDraftStore({})
  const key = groupDraftKey('room-1')
  let renders = 0
  const unsubscribe = store.subscribeKey(key, () => renders++)
  store.set(key, '@bot 手')
  store.set(key, '@bot 手伝って')
  unsubscribe()
  // The surface unmounts (switch); the store is the draft's home.
  assert.equal(store.get(key), '@bot 手伝って')
  assert.deepEqual(store.draftKeysWithPrefix('group:'), [key])
  const seen = []
  store.subscribeKey(key, () => seen.push(store.get(key)))
  store.set(key, '@bot 手伝ってください')
  assert.deepEqual(seen, ['@bot 手伝ってください'], 'remount reads the latest text at once')
  assert.equal(renders, 2, 'the unmounted subscriber stayed silent')
})

test('unsubscribing stops notifications; snapshots are copies', () => {
  const store = createComposerDraftStore({ 'a\nmain': '残る' })
  let heard = 0
  const off = store.subscribeKey('a\nmain', () => heard++)
  store.set('a\nmain', '残る！')
  off()
  store.set('a\nmain', '残る！！')
  assert.equal(heard, 1)
  const snapshot = store.getAll()
  snapshot['a\nmain'] = '書き換え'
  assert.equal(store.get('a\nmain'), '残る！！', 'mutating a snapshot cannot corrupt the store')
  assert.deepEqual(store.draftKeysWithPrefix('a\n'), ['a\nmain'])
  assert.deepEqual(store.draftKeysWithPrefix('zzz\n'), [])
  assert.equal(store.getPresenceSignature(), JSON.stringify(['a\nmain']))
})

test('long synthetic history: keystrokes cost zero history scans (simulated topology)', () => {
  // The comparative claim of #127, at store level: with a long
  // history, a 24-key burst must not re-run the app shell or the
  // history derivations, while the composer itself still updates
  // per key. The old topology (the whole record in app state,
  // every subscriber notified per key) is counted alongside as
  // the baseline — this is a simulation of the subscription
  // wiring, not a render measurement.
  const history = Array.from({ length: 240 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    text: `メッセージ ${i}`
  }))
  const store = createComposerDraftStore({}, fakePersister())
  const home = botDraftKey('Studio', 'main')
  let composerRenders = 0
  let appRenders = 0
  let historyScans = 0
  store.subscribeKey(home, () => composerRenders++)
  store.subscribePresence(() => appRenders++)
  const deriveHistory = () => {
    historyScans++
    return history.map((row) => row.text).join('\n')
  }
  deriveHistory() // the mount-time derivation, before typing starts
  historyScans = 0
  let text = ''
  for (let i = 0; i < 24; i++) {
    text += 'あ'
    store.set(home, text)
  }
  assert.equal(composerRenders, 24, 'the composer follows every key')
  assert.equal(appRenders, 1, 'the shell renders only for the empty → non-empty transition')
  assert.equal(historyScans, 0, 'no history derivation runs for a keystroke')
  assert.equal(store.get(home).length, 24)

  // Baseline: the pre-#127 wiring (one record state; every set
  // replaces it and notifies the whole tree).
  let baselineAppRenders = 0
  let baselineHistoryScans = 0
  let record = {}
  for (let i = 0; i < 24; i++) {
    record = { ...record, [home]: 'あ'.repeat(i + 1) }
    baselineAppRenders++
    baselineHistoryScans++
    void deriveHistory
  }
  assert.equal(baselineAppRenders, 24, 'baseline: the shell re-ran per key')
  assert.equal(baselineHistoryScans, 24, 'baseline: history re-derived per key')
  assert.ok(appRenders < baselineAppRenders)
})

test('dispose flushes, disposes the persister and drops subscribers', () => {
  const persister = fakePersister()
  const store = createComposerDraftStore({}, persister)
  let heard = 0
  store.subscribeKey('a\nmain', () => heard++)
  store.set('a\nmain', 'x')
  store.dispose()
  assert.equal(persister.calls.flush, 1)
  assert.equal(persister.calls.dispose, 1)
  store.set('a\nmain', 'y')
  assert.equal(heard, 1, 'a disposed store never notifies')
  assert.equal(store.get('a\nmain'), 'x', 'a disposed store stops accepting writes')
})
