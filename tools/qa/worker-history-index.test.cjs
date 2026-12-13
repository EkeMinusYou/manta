// node --test tools/qa/worker-history-index.test.cjs
//
// #157 worker-history index: synthetic-data regression suite for the
// rebuildable SQLite index over per-dispatch JSON records. Covers
// initial import, bot isolation, corrupt/foreign handling, secret
// non-duplication, incremental refresh, the write-hook upsert,
// restart persistence, damage quarantine + rebuild, the unavailable
// fallback, and a same-condition timing comparison against the old
// read-every-file scan. Never touches a real MANTA_HOME.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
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
  const statsA = await indexA.ensureBuilt()
  await indexB.ensureBuilt()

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

test('write-hook upsert reflects a settled record without a refresh, and refuses foreign records', async () => {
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
  assert.equal(index.listMetadata()[0].status, 'done')

  const foreign = fixtureRecord({ id: 'd2', botId: 'bot-x', botName: 'delta' })
  assert.equal(index.noteRecordWritten(foreign), false)
  assert.equal(index.count(), 1)

  // The module-level entry point never throws into a record write.
  assert.equal(mod.noteDispatchRecordWritten(scope, settled), true)
})

test('restart: a reopened index serves persisted rows and a stat-only refresh is a no-op', async () => {
  const scope = scopeFor('epsilon', 'bot-e')
  const dir = scope.dispatchesDir
  recordFile(dir, fixtureRecord({ id: 'e1', botId: 'bot-e', botName: 'epsilon', task: 'persist-marker' }))
  recordFile(dir, fixtureRecord({ id: 'e2', botId: 'bot-e', botName: 'epsilon' }))

  const first = getWorkerHistoryIndex(scope)
  await first.ensureBuilt()
  assert.equal(first.count(), 2)
  forgetWorkerHistoryIndex(scope.indexPath)

  const reopened = getWorkerHistoryIndex(scope)
  assert.equal(reopened.wasBuilt(), true)
  assert.deepEqual(reopened.search('persist-marker').map((r) => r.id), ['e1'])
  const stats = await reopened.refresh()
  assert.equal(stats.added + stats.updated + stats.removed, 0)
  assert.equal(reopened.count(), 2)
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
  assert.deepEqual(index.listMetadata(), [])
  assert.deepEqual(index.search('anything'), [])
  assert.deepEqual(await index.ensureBuilt(), {
    scanned: 0, added: 0, updated: 0, removed: 0, corrupt: 0, skippedForeign: 0
  })
  assert.equal(
    index.noteRecordWritten(fixtureRecord({ botId: undefined, botName: 'eta' })),
    false
  )
  assert.equal(existsSync(scope.indexPath), false)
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
