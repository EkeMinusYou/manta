// node --test tools/qa/composer-drafts.test.cjs
// Draft persistence coalescing (Orca's PERSIST_DEBOUNCE_MS=250 model):
// typing schedules ONE write per window instead of a synchronous
// localStorage write of every conversation's draft per keystroke;
// a clear (a draft turning empty, i.e. a send) flushes immediately
// via the caller's flush(), and pagehide/beforeunload flush too.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('jiti').createJiti(__filename, { fsCache: false })
const {
  COMPOSER_DRAFTS_STORAGE_KEY,
  COMPOSER_DRAFT_PERSIST_DEBOUNCE_MS,
  createComposerDraftPersister,
  recoveredAttachmentsAfterFailedSend,
  recoveredDraftAfterFailedSend
} = load('../../src/renderer/src/lib/composer-drafts.ts')

function fakeStorage() {
  const writes = []
  let fail = false
  return {
    writes,
    setFail(value) { fail = value },
    setItem(key, value) {
      if (fail) throw new Error('quota')
      writes.push([key, value])
    }
  }
}

function fakeTimers() {
  const timers = []
  return {
    timers,
    setTimeout(fn, ms) {
      const timer = { fn, ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimeout(timer) { if (timer) timer.cleared = true },
    fireAll() {
      for (const timer of timers.splice(0)) {
        if (!timer.cleared) timer.fn()
      }
    }
  }
}

function persister(storage, timers) {
  return createComposerDraftPersister(storage, {
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  })
}

test('the window matches Orca\u2019s 250ms coalescing', () => {
  assert.equal(COMPOSER_DRAFT_PERSIST_DEBOUNCE_MS, 250)
  assert.equal(COMPOSER_DRAFTS_STORAGE_KEY, 'manta.composer.drafts')
})

test('a typing burst coalesces into one write of the latest record', () => {
  const storage = fakeStorage()
  const timers = fakeTimers()
  const p = persister(storage, timers)
  p.schedule({ 'a\nmain': 'x' })
  p.schedule({ 'a\nmain': 'xy' })
  p.schedule({ 'a\nmain': 'xyz', 'group:g': '下書き' })
  assert.equal(storage.writes.length, 0, 'nothing writes synchronously per key')
  assert.equal(timers.timers.length, 1, 'one window armed, not one per key')
  assert.equal(timers.timers[0].ms, 250)
  timers.fireAll()
  assert.equal(storage.writes.length, 1)
  assert.deepEqual(storage.writes[0], [
    COMPOSER_DRAFTS_STORAGE_KEY,
    JSON.stringify({ 'a\nmain': 'xyz', 'group:g': '下書き' })
  ])
})

test('flush writes now, cancels the window, and dedupes unchanged records', () => {
  const storage = fakeStorage()
  const timers = fakeTimers()
  const p = persister(storage, timers)
  p.schedule({ 'a\nmain': '送る' })
  p.flush()
  assert.equal(storage.writes.length, 1, 'a send/clear flush is immediate')
  timers.fireAll()
  assert.equal(storage.writes.length, 1, 'the cancelled window does not rewrite')
  p.schedule({ 'a\nmain': '送る' })
  p.flush()
  assert.equal(storage.writes.length, 1, 'an unchanged record is not rewritten')
  p.flush()
  assert.equal(storage.writes.length, 1, 'flush with nothing pending is a no-op')
})

test('a failed write stays pending and the next flush retries it', () => {
  const storage = fakeStorage()
  const timers = fakeTimers()
  const p = persister(storage, timers)
  storage.setFail(true)
  p.schedule({ 'a\nmain': '残る' })
  p.flush()
  assert.equal(storage.writes.length, 0)
  storage.setFail(false)
  p.flush()
  assert.equal(storage.writes.length, 1)
  assert.deepEqual(JSON.parse(storage.writes[0][1]), { 'a\nmain': '残る' })
})

test('dispose cancels the window and stops accepting schedules', () => {
  const storage = fakeStorage()
  const timers = fakeTimers()
  const p = persister(storage, timers)
  p.schedule({ 'a\nmain': 'x' })
  p.dispose()
  timers.fireAll()
  assert.equal(storage.writes.length, 0)
  p.schedule({ 'a\nmain': 'y' })
  p.flush()
  assert.equal(storage.writes.length, 0, 'a disposed persister never writes')
})

test('failed-send recovery restores the sent text ahead of newer typing', () => {
  // No typing during the send: the sent text comes back verbatim.
  assert.equal(recoveredDraftAfterFailedSend('失敗で戻る文', ''), '失敗で戻る文')
  // Typed during the send (another switch-away and back): the
  // recovered text leads, the newer typing follows — never
  // overwritten, never dropped.
  assert.equal(
    recoveredDraftAfterFailedSend('失敗する文', '後続'),
    '失敗する文\n後続'
  )
  // Attachments staged during the send survive behind the
  // recovered rows; re-staging a recovered path dedupes.
  const recovered = [{ path: '/demo/a.png', name: 'a.png' }]
  const during = [
    { path: '/demo/b.png', name: 'b.png' },
    { path: '/demo/a.png', name: 'a.png' }
  ]
  assert.deepEqual(recoveredAttachmentsAfterFailedSend(recovered, during), [
    { path: '/demo/a.png', name: 'a.png' },
    { path: '/demo/b.png', name: 'b.png' }
  ])
  assert.deepEqual(recoveredAttachmentsAfterFailedSend([], during), during)
})

test('a new burst after a flush arms a fresh window', () => {
  const storage = fakeStorage()
  const timers = fakeTimers()
  const p = persister(storage, timers)
  p.schedule({ 'a\nmain': '一' })
  timers.fireAll()
  p.schedule({ 'a\nmain': '一二' })
  assert.equal(storage.writes.length, 1)
  timers.fireAll()
  assert.equal(storage.writes.length, 2)
  assert.deepEqual(JSON.parse(storage.writes[1][1]), { 'a\nmain': '一二' })
})
