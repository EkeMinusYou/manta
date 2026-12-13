// node --test tools/qa/worker-history-index.test.cjs
//
// #157 worker-history index: synthetic-data regression suite for the
// rebuildable SQLite index over per-dispatch JSON records. Covers
// initial import, bot isolation, corrupt/foreign handling, secret
// non-duplication, incremental refresh, the dirty-mark write hook,
// restart persistence, damage quarantine + rebuild, the unavailable
// fallback, unreadable-directory safety, identity/schema validation,
// bot-recreation scope changes, lock contention, SQL limit/offset,
// the update-during-import race, and a same-condition timing
// comparison against the old read-every-file scan. Never touches a
// real MANTA_HOME.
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
  writeFileSync
} = require('node:fs')
const { createHash } = require('node:crypto')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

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

function botDirs(name) {
  const botDir = join(home, 'bots', name)
  const dispatchesDir = join(botDir, 'dispatches')
  mkdirSync(dispatchesDir, { recursive: true })
  return { botDir, dispatchesDir }
}

function scopeFor(name, botId) {
  const { botDir, dispatchesDir } = botDirs(name)
  return {
    botName: name,
    botId,
    dispatchesDir,
    // Extensionless on purpose: the sandboxed QA shell refuses to
    // create *.db/*.sqlite* files, while the module is filename-
    // agnostic (production scopes use worker-history-index.sqlite3
    // via WorkerHistoryIndex.indexPathForBotDir).
    indexPath: join(botDir, 'worker-history-index-for-test')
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

/** The old way, replicated for parity/timing: read every record
 * file synchronously and filter in memory. */
function oldScan(dir, predicate) {
  const out = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const record = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (predicate(record)) out.push(record)
    } catch {
      // corrupt: the old listing surfaces a marker; scans skip it
    }
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

test('initial import: counts, corrupt tracking, foreign skip, bot isolation, no secret duplication', async () => {
  const scopeA = scopeFor('alpha', 'bot-a')
  const a1 = fixtureRecord({ id: 'a1', sessionId: 'session-secret-A1', account: 'secret-account-A1' })
  const a2 = fixtureRecord({ id: 'a2' })
  const a3 = fixtureRecord({
    id: 'a3',
    // Marker past the head cap: known candidate-search limit.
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
  // Never built: not ready, and honestly so (null, not empty-ok).
  assert.equal(indexA.listMetadata(), null)
  assert.equal(indexA.search('shared-marker'), null)
  assert.equal(indexA.count(), null)

  const statsA = await indexA.ensureBuilt()
  await indexB.ensureBuilt()
  assert.equal(statsA.ok, true)

  assert.equal(indexA.count(), 3)
  assert.equal(indexB.count(), 2)
  assert.equal(statsA.skippedForeign, 1)
  assert.deepEqual(indexA.corruptIds(), ['bad'])

  // Bot isolation: same record id in both bots stays in its own index.
  const a1FromA = indexA.listMetadata().find((r) => r.id === 'a1')
  const a1FromB = indexB.listMetadata().find((r) => r.id === 'a1')
  assert.equal(a1FromA.botId, 'bot-a')
  assert.equal(a1FromB.botId, 'bot-b')
  assert.match(a1FromB.taskHead, /beta-only/)
  assert.deepEqual(
    indexA.search('shared-marker').map((r) => r.id).sort(),
    ['a1', 'a2']
  )

  // Secrets/session handles are never copied into the index.
  assert.deepEqual(indexA.search('session-secret-A1'), [])
  assert.deepEqual(indexA.search('secret-account-A1'), [])
  assert.equal(JSON.stringify(indexA.listMetadata()).includes('secret'), false)

  // Head-cap honesty: beyond-cap text is a documented miss, while
  // the length is still indexed correctly.
  assert.deepEqual(indexA.search('TAILBEYONDHEAD'), [])
  assert.equal(indexA.listMetadata().find((r) => r.id === 'a3').taskLen, a3.task.length)

  // Parity with the old scan for a head-covered term.
  const oldHits = oldScan(scopeA.dispatchesDir, (r) => r.botId === 'bot-a' && r.task.includes('shared-marker'))
  assert.deepEqual(
    indexA.search('shared-marker').map((r) => r.id),
    oldHits.map((r) => r.id)
  )
})

test('incremental refresh: add, update, delete reconcile; corrupt files are never rewritten', async () => {
  const scope = scopeFor('gamma', 'bot-g')
  const dir = scope.dispatchesDir
  const keep = fixtureRecord({ id: 'g1', botId: 'bot-g', botName: 'gamma', status: 'done' })
  const change = fixtureRecord({ id: 'g2', botId: 'bot-g', botName: 'gamma', status: 'done' })
  const gone = fixtureRecord({ id: 'g3', botId: 'bot-g', botName: 'gamma', status: 'done' })
  recordFile(dir, keep)
  recordFile(dir, change)
  recordFile(dir, gone)
  writeFileSync(join(dir, 'bad.json'), '{broken')
  const badHashBefore = sha256File(join(dir, 'bad.json'))

  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.equal(index.count(), 3)

  // External changes (another writer, a crash, a hand edit).
  recordFile(dir, { ...change, status: 'failed', errorMessage: 'boom-marker' })
  recordFile(dir, fixtureRecord({ id: 'g4', botId: 'bot-g', botName: 'gamma' }))
  rmSync(join(dir, 'g3.json'))

  const stats = await index.refresh()
  assert.equal(stats.ok, true)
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
  // Marked, not applied: last-built rows still serve (serveReady
  // gates read paths on this pending state), flush applies it.
  assert.equal(index.pendingDirtyCount(), 1)
  assert.equal(index.serveReady(), false)
  assert.equal(index.listMetadata()[0].status, 'running')
  // The hook's own 0ms flush timer may win the race against this
  // explicit flush; assert the settled state, not who applied it.
  await index.flushDirty()
  for (let spins = 0; spins < 200 && index.pendingDirtyCount() > 0; spins++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(index.pendingDirtyCount(), 0)
  assert.equal(index.serveReady(), true)
  assert.equal(index.listMetadata()[0].status, 'done')

  const foreign = fixtureRecord({ id: 'd2', botId: 'bot-x', botName: 'delta' })
  assert.equal(index.noteRecordWritten(foreign), false)
  assert.equal(index.count(), 1)

  // The module-level entry point never throws into a record write.
  assert.equal(mod.noteDispatchRecordWritten(scope, settled), true)
  await index.flushDirty()
})

test('restart: reopened instance is not-ready until opened+built, then serves persisted rows', async () => {
  const scope = scopeFor('epsilon', 'bot-e')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 'e1', botId: 'bot-e', botName: 'epsilon', task: 'persist-marker' }))
  recordFile(dir, fixtureRecord({ id: 'e2', botId: 'bot-e', botName: 'epsilon' }))

  const first = getWorkerHistoryIndex(scope)
  await first.ensureBuilt()
  assert.equal(first.count(), 2)
  forgetWorkerHistoryIndex(scope.indexPath)

  const reopened = getWorkerHistoryIndex(scope)
  // Lazy open: nothing served before the first async build/flush.
  assert.equal(reopened.listMetadata(), null)
  assert.equal(reopened.wasBuilt(), false)
  const stats = await reopened.refresh()
  assert.equal(stats.ok, true)
  assert.equal(stats.added + stats.updated + stats.removed, 0)
  assert.equal(reopened.wasBuilt(), true)
  assert.equal(reopened.count(), 2)
  assert.deepEqual(reopened.search('persist-marker').map((r) => r.id), ['e1'])
})

test('damage: a garbage index file is quarantined and rebuilt from the untouched JSON records', async () => {
  const scope = scopeFor('zeta', 'bot-z')
  const dir = scope.dispatchesDir
  const rec = fixtureRecord({ id: 'z1', botId: 'bot-z', botName: 'zeta', task: 'rebuild-marker' })
  recordFile(dir, rec)
  const sourceHash = sha256File(join(dir, 'z1.json'))

  const first = getWorkerHistoryIndex(scope)
  await first.ensureBuilt()
  forgetWorkerHistoryIndex(scope.indexPath)

  writeFileSync(scope.indexPath, Buffer.from('this is not a sqlite database at all'))
  rmSync(`${scope.indexPath}-wal`, { force: true })
  rmSync(`${scope.indexPath}-shm`, { force: true })

  const rebuilt = getWorkerHistoryIndex(scope)
  const stats = await rebuilt.ensureBuilt()
  assert.equal(stats.ok, true)
  assert.equal(rebuilt.status(), 'ready')
  assert.equal(stats.added, 1)
  assert.deepEqual(rebuilt.search('rebuild-marker').map((r) => r.id), ['z1'])
  assert.equal(sha256File(join(dir, 'z1.json')), sourceHash)
  const siblings = readdirSync(join(dir, '..'))
  assert.ok(
    siblings.some((name) => name.includes('.damaged-')),
    `expected a quarantined damaged file beside the index, got: ${siblings.join(', ')}`
  )
})

test('unavailable sqlite degrades to no-op instead of throwing', async () => {
  const scope = scopeFor('eta', null)
  const index = new WorkerHistoryIndex(scope, { sqliteAvailable: false })
  assert.equal(index.status(), 'unavailable')
  assert.equal(index.listMetadata(), null)
  assert.equal(index.search('anything'), null)
  assert.equal(index.count(), null)
  assert.equal(index.corruptIds(), null)
  const stats = await index.ensureBuilt()
  assert.equal(stats.ok, false)
  assert.equal(
    index.noteRecordWritten(fixtureRecord({ botId: undefined, botName: 'eta' })),
    false
  )
  assert.equal(index.pendingDirtyCount(), 0)
  assert.equal(existsSync(scope.indexPath), false)
})

test('unreadable records directory: refresh fails without deleting indexed rows', async () => {
  const scope = scopeFor('theta', 'bot-t')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 't1', botId: 'bot-t', botName: 'theta' }))
  recordFile(dir, fixtureRecord({ id: 't2', botId: 'bot-t', botName: 'theta' }))
  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.equal(index.count(), 2)

  // Replace the directory with a plain file: readdir must fail, and
  // the failure must not be read as "empty folder, delete all rows".
  const aside = join(home, 'theta-dispatches-aside')
  renameSync(dir, aside)
  writeFileSync(dir, 'not a directory')
  const failed = await index.refresh()
  assert.equal(failed.ok, false)
  assert.equal(failed.removed, 0)
  assert.equal(index.status(), 'failed')
  assert.equal(index.listMetadata(), null)

  // Rows survived in the file itself (raw second connection).
  const { DatabaseSync } = require('node:sqlite')
  const probe = new DatabaseSync(scope.indexPath, { readOnly: true })
  try {
    const row = probe.prepare('SELECT COUNT(*) AS n FROM dispatches').get()
    assert.equal(Number(row.n), 2)
  } finally {
    probe.close()
  }

  // Restore the folder (minus one record): the next refresh works
  // and reconciles exactly the one real removal.
  rmSync(dir)
  renameSync(aside, dir)
  rmSync(join(dir, 't2.json'))
  const recovered = await index.refresh()
  assert.equal(recovered.ok, true)
  assert.equal(recovered.removed, 1)
  assert.equal(index.count(), 1)
})

test('only regular files with matching id and valid shape are indexed; the rest are corrupt under their filename', async () => {
  const scope = scopeFor('iota', 'bot-i')
  const dir = scope.dispatchesDir
  const good = fixtureRecord({ id: 'i1', botId: 'bot-i', botName: 'iota' })
  recordFile(dir, good)
  // A directory whose name looks like a record file.
  mkdirSync(join(dir, 'dir.json'))
  // A record claiming a different id than its filename.
  recordFile(dir, { ...fixtureRecord({ botId: 'bot-i', botName: 'iota' }), id: 'claimed' })
  renameSync(join(dir, 'claimed.json'), join(dir, 'mismatch.json'))
  // A record failing the shape rules the listing applies (no task).
  const shapeless = fixtureRecord({ id: 'bad2', botId: 'bot-i', botName: 'iota' })
  delete shapeless.task
  recordFile(dir, shapeless)

  const index = getWorkerHistoryIndex(scope)
  const stats = await index.ensureBuilt()
  assert.equal(stats.ok, true)
  assert.equal(index.count(), 1)
  assert.deepEqual(index.listMetadata().map((r) => r.id), ['i1'])
  assert.deepEqual(index.corruptIds(), ['bad2', 'mismatch'])
})

test('recreated bot on the same folder: scope change discards the connection and the old rows', async () => {
  const scope1 = scopeFor('kappa', 'bot-k1')
  recordFile(scope1.dispatchesDir, fixtureRecord({ id: 'k1', botId: 'bot-k1', botName: 'kappa', task: 'old-bot-marker' }))
  const first = getWorkerHistoryIndex(scope1)
  await first.ensureBuilt()
  assert.equal(first.count(), 1)

  // Same folder/name, new stable bot id (bot recreated): the
  // registry must not hand back the old instance, and the old
  // bot's rows must not be served under the new scope.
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
})

test('lock contention: dirty flush fails fast, marks survive, and applies after the lock clears', async () => {
  const scope = scopeFor('lambda', 'bot-l')
  const dir = scope.dispatchesDir
  const rec = fixtureRecord({ id: 'l1', botId: 'bot-l', botName: 'lambda', status: 'done' })
  recordFile(dir, rec)
  const index = getWorkerHistoryIndex(scope)
  await index.ensureBuilt()
  assert.equal(index.count(), 1)

  const { DatabaseSync } = require('node:sqlite')
  const rival = new DatabaseSync(scope.indexPath, { timeout: 0 })
  rival.exec('BEGIN IMMEDIATE')
  try {
    const settled = { ...rec, status: 'failed', errorMessage: 'locked-out' }
    recordFile(dir, settled)
    const started = performance.now()
    // The write hook itself must not wait on the database.
    assert.equal(index.noteRecordWritten(settled), true)
    assert.ok(performance.now() - started < 1000, 'noteRecordWritten blocked')
    // Flush fails fast (busy_timeout 0) and keeps the mark. Last
    // built rows remain servable to readers meanwhile (WAL).
    assert.equal(await index.flushDirty(), 0)
    assert.equal(index.pendingDirtyCount(), 1)
    assert.equal(index.serveReady(), false)
    assert.equal(index.listMetadata()[0].status, 'done')
  } finally {
    rival.exec('ROLLBACK')
    rival.close()
  }
  await index.flushDirty()
  for (let spins = 0; spins < 200 && index.pendingDirtyCount() > 0; spins++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(index.pendingDirtyCount(), 0)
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

test('a record changed during import is never reverted by the stale snapshot', async () => {
  const scope = scopeFor('race', 'bot-r')
  const dir = scope.dispatchesDir
  const N = 1200
  for (let i = 0; i < N; i++) {
    recordFile(dir, fixtureRecord({
      id: `race-${String(i).padStart(4, '0')}`,
      botId: 'bot-r',
      botName: 'race',
      createdAt: new Date(Date.UTC(2026, 0, 3, 0, 0, 0) + i * 1000).toISOString(),
      task: `race task ${i}`
    }))
  }
  const index = getWorkerHistoryIndex(scope)
  const building = index.ensureBuilt()
  // Wait until early chunks landed, then rewrite the first record
  // (already read) through the write hook with a newer state.
  for (let spins = 0; spins < 2000; spins++) {
    const c = index.count()
    if (c !== null && c > 0) break
    await new Promise((resolve) => setImmediate(resolve))
  }
  const target = JSON.parse(readFileSync(join(dir, 'race-0000.json'), 'utf8'))
  const settled = { ...target, status: 'failed', errorMessage: 'raced-after' }
  recordFile(dir, settled)
  assert.equal(index.noteRecordWritten(settled), true)

  const stats = await building
  assert.equal(stats.ok, true)
  await index.flushDirty()
  assert.equal(index.pendingDirtyCount(), 0)
  const row = index.listMetadata().find((r) => r.id === 'race-0000')
  assert.equal(row.status, 'failed')
  assert.match(row.errorHead, /raced-after/)
  await index.refresh()
  assert.equal(index.listMetadata().find((r) => r.id === 'race-0000').status, 'failed')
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
