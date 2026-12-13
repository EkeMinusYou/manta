// node --test tools/qa/worker-history-index.test.cjs
//
// #157 worker-history index: synthetic regression suite. Verification
// SQLite is in-memory only (unique shared-cache memory URIs per
// scope) with constructor-seam mocks for damage/lock/race injection;
// record JSON files live in a temp MANTA_HOME. No real data touched.
//
// Covers: initial import, bot isolation, corrupt/foreign handling,
// secret non-duplication, incremental reconcile, dirty-hook
// semantics, restart adoption, damage quarantine (mocked),
// unavailable fallback, unreadable-directory preservation,
// filename/id/schema validation, bot-recreation scope change,
// lock contention (mocked busy), SQL limit/offset, stat
// verification against in-place overwrites, and the race family:
// same-id update after an earlier chunk applied, mid-import
// addition, reads during apply, and concurrent flushes.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} = require('node:fs')
const { createHash } = require('node:crypto')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync: RealDatabaseSync } = require('node:sqlite')

const home = mkdtempSync(join(tmpdir(), 'manta-worker-index-'))
after(() => rmSync(home, { recursive: true, force: true }))
process.env.HOME = process.env.MANTA_HOME = home

const load = require('jiti').createJiti(__filename, { fsCache: false })
const mod = load('../../src/main/worker-history-index.ts')
const {
  WorkerHistoryIndex,
  getWorkerHistoryIndex,
  forgetWorkerHistoryIndex
} = mod

let memCounter = 0
function botDirs(name) {
  const botDir = join(home, 'bots', name)
  const dispatchesDir = join(botDir, 'dispatches')
  mkdirSync(dispatchesDir, { recursive: true })
  return { botDir, dispatchesDir }
}

function scopeFor(name, botId) {
  const { botDir, dispatchesDir } = botDirs(name)
  memCounter++
  return {
    botName: name,
    botId,
    dispatchesDir,
    // In-memory shared-cache URI: unique per scope, no file created.
    indexPath: `file:mem-worker-index-${name}-${memCounter}?mode=memory&cache=shared`
  }
}

function recordFile(dir, record) {
  writeFileSync(join(dir, `${record.id}.json`), JSON.stringify(record, null, 2) + '\n')
}

let stamp = 0
function fixtureRecord(overrides = {}) {
  stamp++
  return {
    id: `w-${stamp}`,
    botId: 'bot-a',
    botName: 'alpha',
    workerId: 'wk-a',
    workerName: 'alpha-worker',
    agent: 'codex',
    account: 'acct-a',
    status: 'done',
    origin: 'bot',
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, stamp)).toISOString(),
    finishedAt: new Date(Date.UTC(2026, 0, 1, 1, 0, stamp)).toISOString(),
    task: `shared-marker task ${stamp}`,
    result: `result ${stamp}`,
    sessionId: `session-secret-${stamp}`,
    ...overrides
  }
}

function oldScan(dir, predicate) {
  const out = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const record = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (predicate(record)) out.push(record)
    } catch {
      // corrupt: scans skip it
    }
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

async function waitPendingZero(index) {
  for (let spins = 0; spins < 500 && index.pendingDirtyCount() > 0; spins++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/** Reads honestly return null while a build/flush operation is
 * mid-apply; poll until the queue drains before asserting rows. */
async function waitServable(index) {
  for (let spins = 0; spins < 500 && index.listMetadata() === null; spins++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

test('initial import: counts, corrupt tracking, foreign skip, bot isolation, no secret duplication', async () => {
  const scopeA = scopeFor('alpha', 'bot-a')
  const a1 = fixtureRecord({ id: 'a1', sessionId: 'session-secret-A1', account: 'secret-account-A1' })
  const a2 = fixtureRecord({ id: 'a2' })
  const a3 = fixtureRecord({
    id: 'a3',
    task: `${'x'.repeat(200)}TAILBEYONDHEAD`
  })
  const foreign = fixtureRecord({ id: 'f1', botId: 'bot-b', botName: 'beta' })
  recordFile(scopeA.dispatchesDir, a1)
  recordFile(scopeA.dispatchesDir, a2)
  recordFile(scopeA.dispatchesDir, a3)
  recordFile(scopeA.dispatchesDir, foreign)
  writeFileSync(join(scopeA.dispatchesDir, 'bad.json'), '{not json')

  const scopeB = scopeFor('beta', 'bot-b')
  const b1 = fixtureRecord({ id: 'a1', botId: 'bot-b', botName: 'beta', task: 'beta-only shared-marker' })
  const b2 = fixtureRecord({ id: 'b2', botId: 'bot-b', botName: 'beta' })
  recordFile(scopeB.dispatchesDir, b1)
  recordFile(scopeB.dispatchesDir, b2)

  const indexA = getWorkerHistoryIndex(scopeA)
  const indexB = getWorkerHistoryIndex(scopeB)
  assert.equal(indexA.listMetadata(), null)
  assert.equal(indexA.search('shared-marker'), null)
  assert.equal(indexA.count(), null)

  const statsA = await indexA.ensureBuilt()
  await indexB.ensureBuilt()
  assert.equal(statsA.ok, true)
  assert.equal(indexA.generationNumber(), 1)

  assert.equal(indexA.count(), 3)
  assert.equal(indexB.count(), 2)
  assert.equal(statsA.skippedForeign, 1)
  assert.deepEqual(indexA.corruptIds(), ['bad'])

  const a1FromA = indexA.listMetadata().find((r) => r.id === 'a1')
  const a1FromB = indexB.listMetadata().find((r) => r.id === 'a1')
  assert.equal(a1FromA.botId, 'bot-a')
  assert.equal(a1FromB.botId, 'bot-b')
  assert.match(a1FromB.taskHead, /beta-only/)
  assert.deepEqual(
    indexA.search('shared-marker').map((r) => r.id).sort(),
    ['a1', 'a2']
  )

  assert.deepEqual(indexA.search('session-secret-A1'), [])
  assert.deepEqual(indexA.search('secret-account-A1'), [])
  assert.equal(JSON.stringify(indexA.listMetadata()).includes('secret'), false)
  assert.deepEqual(indexA.search('TAILBEYONDHEAD'), [])
  assert.equal(indexA.listMetadata().find((r) => r.id === 'a3').taskLen, a3.task.length)

  const oldHits = oldScan(scopeA.dispatchesDir, (r) => r.botId === 'bot-a' && r.task.includes('shared-marker'))
  assert.deepEqual(
    indexA.search('shared-marker').map((r) => r.id),
    oldHits.map((r) => r.id)
  )
})

test('incremental refresh: add, update, delete reconcile; corrupt files are never rewritten', async () => {
  const scope = scopeFor('gamma', 'bot-g')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 'g1', botId: 'bot-g', botName: 'gamma', status: 'done' }))
  const change = fixtureRecord({ id: 'g2', botId: 'bot-g', botName: 'gamma', status: 'done' })
  recordFile(dir, change)
  recordFile(dir, fixtureRecord({ id: 'g3', botId: 'bot-g', botName: 'gamma', status: 'done' }))
  writeFileSync(join(dir, 'bad.json'), '{broken')
  const badHashBefore = sha256File(join(dir, 'bad.json'))

  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.equal(index.count(), 3)

  recordFile(dir, { ...change, status: 'failed', errorMessage: 'boom-marker' })
  recordFile(dir, fixtureRecord({ id: 'g4', botId: 'bot-g', botName: 'gamma' }))
  rmSync(join(dir, 'g3.json'))

  const stats = await index.refresh()
  assert.equal(stats.ok, true)
  assert.equal(index.generationNumber(), 2)
  assert.equal(index.count(), 3)
  assert.equal(stats.added, 1)
  assert.equal(stats.updated, 1)
  assert.equal(stats.removed, 1)
  const g2 = index.listMetadata().find((r) => r.id === 'g2')
  assert.equal(g2.status, 'failed')
  assert.match(g2.errorHead, /boom-marker/)
  assert.deepEqual(index.corruptIds(), ['bad'])
  assert.equal(sha256File(join(dir, 'bad.json')), badHashBefore)
})

test('write hook only marks dirty (no sync DB work); flush applies later; foreign marks refused', async () => {
  const scope = scopeFor('delta', 'bot-d')
  const dir = scope.dispatchesDir
  const rec = fixtureRecord({ id: 'd1', botId: 'bot-d', botName: 'delta', status: 'running' })
  recordFile(dir, rec)
  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.equal(index.listMetadata()[0].status, 'running')

  const settled = { ...rec, status: 'done', finishedAt: new Date().toISOString(), result: 'ok' }
  recordFile(dir, settled)
  assert.equal(index.noteRecordWritten(settled), true)
  assert.equal(index.pendingDirtyCount(), 1)
  assert.equal(index.serveReady(), false)
  assert.equal(index.listMetadata()[0].status, 'running')
  await index.flushDirty()
  await waitPendingZero(index)
  await waitServable(index)
  assert.equal(index.serveReady(), true)
  assert.equal(index.listMetadata()[0].status, 'done')

  const foreign = fixtureRecord({ id: 'd2', botId: 'bot-x', botName: 'delta' })
  assert.equal(index.noteRecordWritten(foreign), false)
  assert.equal(index.count(), 1)

  assert.equal(mod.noteDispatchRecordWritten(scope, settled), true)
  await index.flushDirty()
  await waitPendingZero(index)
  await waitServable(index)
})

test('restart: reopened instance adopts the sealed generation without re-reading unchanged files', async () => {
  const scope = scopeFor('epsilon', 'bot-e')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 'e1', botId: 'bot-e', botName: 'epsilon', task: 'persist-marker' }))
  recordFile(dir, fixtureRecord({ id: 'e2', botId: 'bot-e', botName: 'epsilon' }))

  // An anchor connection keeps the shared in-memory database alive
  // across the simulated restart (a file DB would persist by itself).
  const anchor = new RealDatabaseSync(scope.indexPath)
  try {
    const first = getWorkerHistoryIndex(scope)
    await first.ensureBuilt()
    assert.equal(first.count(), 2)
    forgetWorkerHistoryIndex(scope.indexPath)

    const reopened = getWorkerHistoryIndex(scope)
    assert.equal(reopened.listMetadata(), null)
    assert.equal(reopened.wasBuilt(), false)
    const stats = await reopened.refresh()
    assert.equal(stats.ok, true)
    assert.equal(stats.added + stats.updated + stats.removed, 0)
    assert.equal(reopened.count(), 2)
    assert.deepEqual(reopened.search('persist-marker').map((r) => r.id), ['e1'])
    assert.equal(reopened.verifySnapshotSync(), true)
  } finally {
    anchor.close()
  }
})

test('damage: a database failing quick_check is abandoned and rebuilt from the untouched JSON records (mocked ctor)', async () => {
  const scope = scopeFor('zeta', 'bot-z')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 'z1', botId: 'bot-z', botName: 'zeta', task: 'rebuild-marker' }))
  const sourceHash = sha256File(join(dir, 'z1.json'))

  let ctorCalls = 0
  let damaged = true
  class FlakyDb {
    constructor(path, opts) {
      ctorCalls++
      this.inner = new RealDatabaseSync(path, opts)
      this.damaged = damaged
      damaged = false
    }
    exec(sql) { return this.inner.exec(sql) }
    prepare(sql) {
      if (this.damaged && sql.includes('quick_check')) {
        this.damaged = false
        return {
          get: () => ({ quick_check: '*** in database main ***' }),
          run: () => ({}),
          all: () => []
        }
      }
      return this.inner.prepare(sql)
    }
    close() { return this.inner.close() }
  }

  const index = new WorkerHistoryIndex(scope, { databaseSyncCtor: FlakyDb })
  const stats = await index.ensureBuilt()
  assert.equal(stats.ok, true)
  assert.ok(ctorCalls >= 2, `expected a reopen after damage, got ${ctorCalls} constructions`)
  assert.equal(index.status(), 'ready')
  assert.equal(stats.added, 1)
  assert.deepEqual(index.search('rebuild-marker').map((r) => r.id), ['z1'])
  assert.equal(sha256File(join(dir, 'z1.json')), sourceHash)
})

test('unavailable sqlite degrades to no-op instead of throwing', async () => {
  const scope = scopeFor('eta', null)
  const index = new WorkerHistoryIndex(scope, { sqliteAvailable: false })
  assert.equal(index.status(), 'unavailable')
  assert.equal(index.listMetadata(), null)
  assert.equal(index.search('anything'), null)
  assert.equal(index.count(), null)
  assert.equal(index.corruptIds(), null)
  assert.equal(index.verifySnapshotSync(), false)
  const stats = await index.ensureBuilt()
  assert.equal(stats.ok, false)
  assert.equal(
    index.noteRecordWritten(fixtureRecord({ botId: undefined, botName: 'eta' })),
    false
  )
  assert.equal(index.pendingDirtyCount(), 0)
})

test('unreadable records directory: refresh fails without deleting indexed rows', async () => {
  const scope = scopeFor('theta', 'bot-t')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 't1', botId: 'bot-t', botName: 'theta' }))
  recordFile(dir, fixtureRecord({ id: 't2', botId: 'bot-t', botName: 'theta' }))
  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.equal(index.count(), 2)
  const genBefore = index.generationNumber()

  const aside = join(home, 'theta-dispatches-aside')
  renameSync(dir, aside)
  writeFileSync(dir, 'not a directory')
  const failed = await index.refresh()
  assert.equal(failed.ok, false)
  assert.equal(failed.removed, 0)
  assert.equal(index.status(), 'failed')
  assert.equal(index.listMetadata(), null)
  assert.equal(index.generationNumber(), genBefore)

  const probe = new RealDatabaseSync(scope.indexPath, { readOnly: true })
  try {
    const row = probe.prepare('SELECT COUNT(*) AS n FROM dispatches').get()
    assert.equal(Number(row.n), 2)
  } finally {
    probe.close()
  }

  rmSync(dir)
  renameSync(aside, dir)
  rmSync(join(dir, 't2.json'))
  const recovered = await index.refresh()
  assert.equal(recovered.ok, true)
  assert.equal(recovered.added, 0)
  assert.equal(recovered.removed, 1)
  assert.equal(index.count(), 1)
})

test('only regular files with matching id and valid shape are indexed; the rest are corrupt under their filename', async () => {
  const scope = scopeFor('iota', 'bot-i')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 'i1', botId: 'bot-i', botName: 'iota' }))
  mkdirSync(join(dir, 'dir.json'))
  recordFile(dir, { ...fixtureRecord({ botId: 'bot-i', botName: 'iota' }), id: 'claimed' })
  renameSync(join(dir, 'claimed.json'), join(dir, 'mismatch.json'))
  const shapeless = fixtureRecord({ id: 'bad2', botId: 'bot-i', botName: 'iota' })
  delete shapeless.task
  recordFile(dir, shapeless)
  // botId of a non-string type: the JSON reader rejects it too
  // (isDispatchRecord), so the index must not accept it either.
  recordFile(dir, fixtureRecord({ id: 'badbot3', botId: 12345, botName: 'iota' }))

  const index = getWorkerHistoryIndex(scope)
  const stats = await index.ensureBuilt()
  assert.equal(stats.ok, true)
  assert.equal(index.count(), 1)
  assert.deepEqual(index.listMetadata().map((r) => r.id), ['i1'])
  assert.deepEqual(index.corruptIds(), ['bad2', 'badbot3', 'mismatch'])
})

test('recreated bot on the same folder: scope change discards the connection and the old rows', async () => {
  const scope1 = scopeFor('kappa', 'bot-k1')
  recordFile(scope1.dispatchesDir, fixtureRecord({ id: 'k1', botId: 'bot-k1', botName: 'kappa', task: 'old-bot-marker' }))
  // Anchor keeps the shared memory DB (and its owner meta) alive
  // across the registry discard, like a file would.
  const anchor = new RealDatabaseSync(scope1.indexPath)
  try {
    const first = getWorkerHistoryIndex(scope1)
    await first.ensureBuilt()
    assert.equal(first.count(), 1)

    const scope2 = { ...scope1, botId: 'bot-k2' }
    const second = getWorkerHistoryIndex(scope2)
    assert.notEqual(second, first)
    const stats = await second.ensureBuilt()
    assert.equal(stats.ok, true)
    assert.equal(second.count(), 0)
    assert.deepEqual(second.search('old-bot-marker'), [])

    recordFile(scope2.dispatchesDir, fixtureRecord({ id: 'k2', botId: 'bot-k2', botName: 'kappa', task: 'new-bot-marker' }))
    await second.refresh()
    assert.deepEqual(second.search('new-bot-marker').map((r) => r.id), ['k2'])
    assert.deepEqual(second.search('old-bot-marker'), [])
  } finally {
    anchor.close()
  }
})

test('lock contention (mocked busy BEGIN): flush fails fast, marks survive, applies after release', async () => {
  const scope = scopeFor('lambda', 'bot-l')
  const dir = scope.dispatchesDir
  const rec = fixtureRecord({ id: 'l1', botId: 'bot-l', botName: 'lambda', status: 'done' })
  recordFile(dir, rec)

  let busy = false
  class BusyDb {
    constructor(path, opts) { this.inner = new RealDatabaseSync(path, opts) }
    exec(sql) {
      if (busy && sql.includes('BEGIN')) {
        const err = new Error('database is locked')
        err.errcode = 5
        throw err
      }
      return this.inner.exec(sql)
    }
    prepare(sql) { return this.inner.prepare(sql) }
    close() { return this.inner.close() }
  }

  const index = new WorkerHistoryIndex(scope, { databaseSyncCtor: BusyDb })
  await index.ensureBuilt()
  assert.equal(index.count(), 1)

  const settled = { ...rec, status: 'failed', errorMessage: 'locked-out' }
  recordFile(dir, settled)
  busy = true
  try {
    const started = performance.now()
    assert.equal(index.noteRecordWritten(settled), true)
    assert.ok(performance.now() - started < 1000, 'noteRecordWritten blocked')
    assert.equal(await index.flushDirty(), 0)
    assert.equal(index.pendingDirtyCount(), 1)
    assert.equal(index.serveReady(), false)
    // Last sealed rows still serve readers once the queued retry
    // flushes drain (busy affected only flush transactions, which
    // applied nothing); while an operation is mid-apply, reads
    // honestly return null instead of a partial state.
    for (let spins = 0; spins < 500 && index.listMetadata() === null; spins++) {
      await new Promise((resolve) => setImmediate(resolve))
    }
    assert.equal(index.listMetadata()[0].status, 'done')
  } finally {
    busy = false
  }
  await index.flushDirty()
  await waitPendingZero(index)
  await waitServable(index)
  assert.equal(index.listMetadata()[0].status, 'failed')
})

test('LIMIT/OFFSET are applied in SQL', async () => {
  const scope = scopeFor('mu', 'bot-m')
  const dir = scope.dispatchesDir
  for (let i = 0; i < 10; i++) {
    recordFile(dir, fixtureRecord({
      id: `m${i}`,
      botId: 'bot-m',
      botName: 'mu',
      createdAt: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(),
      task: i % 2 === 0 ? 'even-marker task' : 'odd task'
    }))
  }
  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.deepEqual(
    index.listMetadata({ limit: 3, offset: 2 }).map((r) => r.id),
    ['m2', 'm3', 'm4']
  )
  assert.deepEqual(
    index.search('even-marker', { limit: 2, offset: 1 }).map((r) => r.id),
    ['m2', 'm4']
  )
  assert.deepEqual(index.listMetadata({ status: 'running' }), [])
})

test('in-place overwrite is caught by stat verification (directory mtime is not used)', async () => {
  const scope = scopeFor('nu', 'bot-n')
  const dir = scope.dispatchesDir
  const target = fixtureRecord({ id: 'n1', botId: 'bot-n', botName: 'nu', retryOf: 'w-old', task: 'nu task' })
  recordFile(dir, target)
  recordFile(dir, fixtureRecord({ id: 'n2', botId: 'bot-n', botName: 'nu' }))
  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.equal(index.verifySnapshotSync(), true)

  // Same-length in-place rewrite: file size and directory mtime are
  // unchanged, only the file's own mtime moves.
  const path = join(dir, 'n1.json')
  const before = statSync(path)
  const rewritten = { ...target, retryOf: 'w-new' }
  const bytes = JSON.stringify(rewritten, null, 2) + '\n'
  assert.equal(bytes.length, before.size)
  writeFileSync(path, bytes)
  const after = statSync(path)
  assert.notEqual(after.mtimeMs, before.mtimeMs)
  assert.equal(index.verifySnapshotSync(), false)

  const stats = await index.refresh()
  assert.equal(stats.ok, true)
  assert.equal(index.verifySnapshotSync(), true)
  assert.deepEqual(index.retryOfValues(), ['w-new'])
})

// --- race family, driven deterministically through the ctor seam ---

class HookDb {
  static onBegin = null
  static begins = 0
  constructor(path, opts) { this.inner = new RealDatabaseSync(path, opts) }
  exec(sql) {
    if (sql.includes('BEGIN IMMEDIATE')) {
      HookDb.begins++
      const cb = HookDb.onBegin
      if (cb) {
        HookDb.onBegin = null
        cb(HookDb.begins)
      }
    }
    return this.inner.exec(sql)
  }
  prepare(sql) { return this.inner.prepare(sql) }
  close() { return this.inner.close() }
}

function raceFixture(name, botId, count) {
  const scope = scopeFor(name, botId)
  const dir = scope.dispatchesDir
  const records = []
  for (let i = 0; i < count; i++) {
    const rec = fixtureRecord({
      id: `r-${String(i).padStart(4, '0')}`,
      botId,
      botName: name,
      createdAt: new Date(Date.UTC(2026, 0, 3, 0, 0, 0) + i * 1000).toISOString(),
      task: `race task ${i}`
    })
    records.push(rec)
    recordFile(dir, rec)
  }
  return { scope, dir, records }
}

test('race: same-id update after its chunk applied is not discarded, and reads during apply see nothing', async () => {
  const { scope, dir } = raceFixture('racea', 'bot-ra', 300)
  const index = new WorkerHistoryIndex(scope, { databaseSyncCtor: HookDb })
  let servedDuringBuild = 'unset'
  let targetId = null
  const handler = (begins) => {
    if (begins < 2) {
      HookDb.onBegin = handler
      return
    }
    // One chunk (96) committed; the build is mid-apply.
    servedDuringBuild = index.listMetadata()
    const raw = new RealDatabaseSync(scope.indexPath, { readOnly: true })
    try {
      const rows = raw.prepare('SELECT id FROM dispatches ORDER BY id ASC').all()
      targetId = String(rows[0].id)
    } finally {
      raw.close()
    }
    const path = join(dir, `${targetId}.json`)
    const current = JSON.parse(readFileSync(path, 'utf8'))
    const updated = { ...current, status: 'failed', errorMessage: 'raced-after' }
    recordFile(dir, updated)
    assert.equal(index.noteRecordWritten(updated), true)
  }
  HookDb.onBegin = handler
  HookDb.begins = 0
  try {
    const stats = await index.ensureBuilt()
    assert.equal(stats.ok, false, 'a build with a mid-import update must not seal')
  } finally {
    HookDb.onBegin = null
  }
  assert.equal(servedDuringBuild, null)
  assert.ok(targetId, 'hook never observed a committed chunk')
  // Unsealed: readers fall back to JSON until a clean build seals.
  assert.equal(index.listMetadata(), null)
  assert.equal(index.generationNumber(), 0)
  assert.equal(index.pendingDirtyCount(), 1)

  await index.flushDirty()
  await waitPendingZero(index)
  // Flush alone does not seal a never-built index.
  assert.equal(index.listMetadata(), null)

  const sealed = await index.refresh()
  assert.equal(sealed.ok, true)
  assert.equal(index.generationNumber(), 1)
  const row = index.listMetadata().find((r) => r.id === targetId)
  assert.equal(row.status, 'failed')
  assert.match(row.errorHead, /raced-after/)
})

test('race: a record added mid-import makes the build incomplete instead of sealing over it', async () => {
  const { scope, dir } = raceFixture('raceb', 'bot-rb', 300)
  const index = new WorkerHistoryIndex(scope, { databaseSyncCtor: HookDb })
  const handler = (begins) => {
    if (begins < 2) {
      HookDb.onBegin = handler
      return
    }
    recordFile(dir, fixtureRecord({
      id: 'late-1',
      botId: 'bot-rb',
      botName: 'raceb',
      task: 'late arrival'
    }))
  }
  HookDb.onBegin = handler
  HookDb.begins = 0
  try {
    const stats = await index.ensureBuilt()
    assert.equal(stats.ok, false)
  } finally {
    HookDb.onBegin = null
  }
  assert.equal(index.listMetadata(), null)

  const sealed = await index.refresh()
  assert.equal(sealed.ok, true)
  assert.ok(index.listMetadata().some((r) => r.id === 'late-1'))
})

test('race: concurrent flushes serialize and settle the mark exactly once', async () => {
  const scope = scopeFor('racec', 'bot-rc')
  const dir = scope.dispatchesDir
  const rec = fixtureRecord({ id: 'c1', botId: 'bot-rc', botName: 'racec', status: 'running' })
  recordFile(dir, rec)
  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()

  const settled = { ...rec, status: 'done', result: 'once' }
  recordFile(dir, settled)
  assert.equal(index.noteRecordWritten(settled), true)
  const [a, b] = await Promise.all([index.flushDirty(), index.flushDirty()])
  await waitPendingZero(index)
  assert.equal(a + b, 1)
  assert.equal(index.pendingDirtyCount(), 0)
  assert.equal(index.listMetadata()[0].status, 'done')
})

test('timing comparison: index query vs old read-every-file scan (logged, correctness asserted)', async (t) => {
  const scope = scopeFor('bench', 'bot-bench')
  const dir = scope.dispatchesDir
  const N = 600
  for (let i = 0; i < N; i++) {
    recordFile(dir, fixtureRecord({
      id: `bench-${i}`,
      botId: 'bot-bench',
      botName: 'bench',
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + i * 1000).toISOString(),
      task: i % 10 === 0 ? 'bench-needle inside the head' : `ordinary task ${i} ${'padding '.repeat(4)}`,
      result: `result ${i} ${'body '.repeat(20)}`
    }))
  }

  const index = getWorkerHistoryIndex(scope)
  const buildStart = performance.now()
  await index.ensureBuilt()
  const buildMs = performance.now() - buildStart

  const oldStart = performance.now()
  const oldHits = oldScan(dir, (r) => r.botId === 'bot-bench' && r.task.includes('bench-needle'))
  const oldMs = performance.now() - oldStart

  const newStart = performance.now()
  const newHits = index.search('bench-needle')
  const listed = index.listMetadata()
  const newMs = performance.now() - newStart

  assert.deepEqual(newHits.map((r) => r.id), oldHits.map((r) => r.id))
  assert.equal(listed.length, N)
  t.diagnostic(`records=${N} build=${buildMs.toFixed(1)}ms old-scan=${oldMs.toFixed(1)}ms index-query=${newMs.toFixed(1)}ms`)
})
