// node --test tools/qa/worker-history-readpath.test.mjs
//
// #157 read-path connection: WorkerManager.taskRecordsOf serving
// from the worker-history index only behind a stat-verified
// snapshot, and falling back to the JSON scan otherwise (including
// same-size in-place overwrites, which directory mtime cannot see).
//
// Bundle seams mirror worker-reuse.test.mjs (in-memory bot ledger,
// in-memory journal, electron stub) plus: the index scope points at
// an in-memory database, the refresh throttle is disabled, and the
// index registry accessors are re-exported so the test can drive
// builds deterministically. Production code is untouched.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.histindex-test-'))
const originalHome = process.env.MANTA_HOME
process.env.MANTA_HOME = home
after(() => {
  if (originalHome === undefined) delete process.env.MANTA_HOME
  else process.env.MANTA_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

globalThis.__mantaTestBots = new Map()
globalThis.__mantaTestJournal = []

function spliceSpan(source, startMarker, replacement) {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `test seam marker missing: ${startMarker}`)
  const end = source.indexOf('\n}\n', start)
  assert.notEqual(end, -1, `test seam span unterminated: ${startMarker}`)
  return source.slice(0, start) + replacement + source.slice(end + 3)
}

function testSeams() {
  return {
    name: 'worker-history-readpath-test-seams',
    load(id) {
      if (id.endsWith('/src/main/bots.ts')) {
        let code = readFileSync(id, 'utf8')
        code = spliceSpan(
          code,
          'export function getBotById(id: string): BotDefinition | null {',
          [
            'export function getBotById(id: string): BotDefinition | null {',
            '  const mem = (globalThis as { __mantaTestBots?: Map<string, BotDefinition> }).__mantaTestBots',
            "  const hit = mem ? [...mem.values()].find((bot) => bot.id === id) : undefined",
            '  return hit ?? listBots().find((bot) => bot.id === id) ?? null',
            '}'
          ].join('\n')
        )
        code = spliceSpan(
          code,
          'export function getBot(name: string): BotDefinition | null {',
          [
            'export function getBot(name: string): BotDefinition | null {',
            '  const mem = (globalThis as { __mantaTestBots?: Map<string, BotDefinition> }).__mantaTestBots',
            '  return mem?.get(name) ?? readBot(name)',
            '}'
          ].join('\n')
        )
        return code
      }
      if (id.endsWith('/src/main/journal.ts')) {
        const code = readFileSync(id, 'utf8')
        assert.ok(code.includes('appendFileSync'), 'journal seam: unexpected appendJournal shape')
        return spliceSpan(
          code,
          'export function appendJournal(',
          [
            'export function appendJournal(',
            '  botName: string,',
            '  entry: JournalMessage,',
            '  scope?: ConversationScope',
            '): void {',
            '  const g = globalThis as { __mantaTestJournal?: unknown[] }',
            '  ;(g.__mantaTestJournal ??= []).push({ botName, entry, scope })',
            '}'
          ].join('\n')
        )
      }
      if (id.endsWith('/src/main/worker-history-index.ts')) {
        // Disable the 30s refresh throttle so scheduled refreshes
        // land inside the test windows (production value untouched).
        const code = readFileSync(id, 'utf8')
        const marker = 'const REFRESH_THROTTLE_MS = 30_000'
        assert.ok(code.includes(marker), 'throttle seam: unexpected REFRESH_THROTTLE_MS')
        return code.replace(marker, 'const REFRESH_THROTTLE_MS = 0')
      }
      if (id.endsWith('/src/main/workers.ts')) {
        const code = readFileSync(id, 'utf8')
        const marker = 'WorkerHistoryIndex.indexPathForBotDir(botDir(botName))'
        assert.ok(code.includes(marker), 'index-path seam: unexpected workerHistoryScope shape')
        return (
          code.replace(marker, "':memory:'") +
          "\nexport { getWorkerHistoryIndex, peekWorkerHistoryIndex } from './worker-history-index'\n"
        )
      }
      return undefined
    }
  }
}

const bundle = await rolldown({
  input: ['src/main/workers.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk'],
  plugins: [testSeams()]
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const electronStub = join(home, 'node_modules', 'electron')
mkdirSync(electronStub, { recursive: true })
writeFileSync(join(electronStub, 'package.json'), JSON.stringify({ name: 'electron', version: '0.0.0', main: 'index.js' }))
writeFileSync(join(electronStub, 'index.js'), 'module.exports = {}\n')
const bundleExports = (await import(join(home, 'workers.cjs'))).default
const { WorkerManager, getWorkerHistoryIndex } = bundleExports
assert.equal(typeof getWorkerHistoryIndex, 'function')

const BOT = 'hist'
const folder = join(home, 'bots', BOT)
const project = join(home, 'projects', BOT)
const dispatchesDir = join(folder, 'dispatches')
mkdirSync(join(folder, 'workers'), { recursive: true })
mkdirSync(dispatchesDir, { recursive: true })
mkdirSync(project, { recursive: true })
writeFileSync(join(project, 'project.json'), JSON.stringify({ name: BOT, path: project }))
const bot = {
  id: 'bot-hist', name: BOT, folder: BOT, agent: 'codex', account: 'demo', workers: [],
  boundProject: BOT, permissionMode: 'ask'
}
globalThis.__mantaTestBots.set(bot.name, bot)

const WORKERS = 20
const PER_WORKER = 100
const TOTAL = WORKERS * PER_WORKER
function dispatchRecord(i) {
  const w = i % WORKERS
  return {
    id: `w-${i}`,
    botId: 'bot-hist',
    botName: BOT,
    workerId: `wk-${w}`,
    workerName: `worker-${w}`,
    agent: 'codex',
    account: 'demo',
    projectPath: project,
    projectName: BOT,
    placement: 'current',
    effectivePlacement: 'current',
    workdir: folder,
    chat: { kind: 'home' },
    origin: 'bot',
    task: `task ${i}`,
    status: 'done',
    createdAt: new Date(Date.UTC(2026, 0, 4, 0, 0, 0) + i * 1000).toISOString(),
    finishedAt: new Date(Date.UTC(2026, 0, 4, 1, 0, 0) + i * 1000).toISOString(),
    result: `result ${i}`,
    ...(i % 50 === 49 ? { retryOf: `w-${i - 1}` } : {})
  }
}
for (let i = 0; i < TOTAL; i++) {
  writeFileSync(join(dispatchesDir, `w-${i}.json`), JSON.stringify(dispatchRecord(i)))
}
writeFileSync(join(dispatchesDir, 'corrupt-a.json'), '{broken')
writeFileSync(join(dispatchesDir, 'corrupt-b.json'), 'also broken')
writeFileSync(join(folder, 'workers', 'wk-7.json'), JSON.stringify({
  id: 'wk-7', botId: 'bot-hist', botName: BOT, workerName: 'worker-7',
  agent: 'codex', account: 'demo', projectPath: project, projectName: BOT,
  workdir: folder, placement: 'current', effectivePlacement: 'current',
  chat: { kind: 'home' }, origin: 'bot', status: 'closed',
  createdAt: '2026-01-01', updatedAt: '2026-01-01'
}))

const manager = new WorkerManager(() => {})
const indexScope = {
  botName: BOT,
  botId: 'bot-hist',
  dispatchesDir,
  indexPath: ':memory:'
}
const index = getWorkerHistoryIndex(indexScope)

test('taskRecordsOf serves from the index behind stat verification, identical to the scan', async (t) => {
  const retriesScan = new Set()
  const scanStart = performance.now()
  const scanRecords = manager.taskRecordsOf(BOT, 'wk-7', retriesScan)
  const scanMs = performance.now() - scanStart
  assert.equal(scanRecords.length, PER_WORKER)
  // Not sealed yet: the index path must not have served.
  assert.equal(index.verifySnapshotSync(), false)

  const built = await index.ensureBuilt()
  assert.equal(built.ok, true)
  assert.equal(index.verifySnapshotSync(), true)

  // Best of 3 for the index path: stat verification over 2000
  // files is FS-latency sensitive (in this sandbox it can rival
  // the scan itself; the equality assertions are the contract).
  let indexRecords = null
  let retriesIndex = new Set()
  let indexMs = Infinity
  for (let attempt = 0; attempt < 3; attempt++) {
    retriesIndex = new Set()
    const start = performance.now()
    indexRecords = manager.taskRecordsOf(BOT, 'wk-7', retriesIndex)
    indexMs = Math.min(indexMs, performance.now() - start)
  }

  assert.deepEqual(indexRecords, scanRecords)
  assert.deepEqual([...retriesIndex].sort(), [...retriesScan].sort())
  t.diagnostic(
    `records=${TOTAL} workers=${WORKERS} scan=${scanMs.toFixed(1)}ms index+verify(best-of-3)=${indexMs.toFixed(1)}ms`
  )

  const read = manager.readWorker(BOT, 'wk-7')
  assert.equal(read.worker.id, 'wk-7')
  assert.equal(read.tasks.length, PER_WORKER)
  assert.match(read.tasks[0].resultText, /result/)
})

test('same-size in-place overwrite defeats directory mtime but not stat verification', async () => {
  // w-49 carries retryOf 'w-48'; rewrite it same-length in place.
  const path = join(dispatchesDir, 'w-49.json')
  const before = statSync(path)
  const current = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(current.retryOf, 'w-48')
  const rewritten = { ...current, retryOf: 'w-99' }
  const bytes = JSON.stringify(rewritten)
  assert.equal(bytes.length, before.size)
  writeFileSync(path, bytes)

  assert.equal(index.verifySnapshotSync(), false)
  const retries = new Set()
  const records = manager.taskRecordsOf(BOT, 'wk-7', retries)
  assert.equal(records.length, PER_WORKER)
  // Fallback scan sees the new value; a stale index would not.
  assert.ok(retries.has('w-99'))
  assert.ok(!retries.has('w-48'))

  const refreshed = await index.ensureBuilt()
  assert.equal(refreshed.ok, true)
  assert.equal(index.verifySnapshotSync(), true)
  const retries2 = new Set()
  manager.taskRecordsOf(BOT, 'wk-7', retries2)
  assert.ok(retries2.has('w-99'))
})

test('records the JSON reader accepts but the index tracks corrupt still decide via JSON', async () => {
  // The JSON reader (isDispatchRecord) is lenient: it accepts a
  // record whose claimed id differs from its filename and one with
  // an unparseable createdAt. The index is stricter and tracks both
  // as corrupt — with retryOf values the index path cannot see.
  // Decision reads must therefore fall back whenever corrupt rows
  // exist, and must not mix index retryOf values into the caller's
  // set on the way to falling back. A non-string botId is the
  // mirror case: both readers reject it.
  const base = dispatchRecord(7)
  writeFileSync(
    join(dispatchesDir, 'mismatch-1.json'),
    JSON.stringify({ ...base, id: 'claimed-mismatch', retryOf: 'w-retry-mismatch' })
  )
  writeFileSync(
    join(dispatchesDir, 'baddate-1.json'),
    JSON.stringify({ ...base, id: 'baddate-1', createdAt: 'not-a-date', retryOf: 'w-retry-baddate' })
  )
  writeFileSync(
    join(dispatchesDir, 'badbot-1.json'),
    JSON.stringify({ ...base, id: 'badbot-1', botId: 12345, retryOf: 'w-retry-badbot' })
  )

  const retriesScan = new Set()
  const scanRecords = manager.taskRecordsOf(BOT, 'wk-7', retriesScan)
  assert.equal(scanRecords.length, PER_WORKER + 2)
  assert.ok(scanRecords.some((r) => r.id === 'claimed-mismatch'))
  assert.ok(scanRecords.some((r) => r.id === 'baddate-1'))
  assert.ok(!scanRecords.some((r) => r.id === 'badbot-1'))
  assert.ok(retriesScan.has('w-retry-mismatch'))
  assert.ok(retriesScan.has('w-retry-baddate'))
  assert.ok(!retriesScan.has('w-retry-badbot'))

  const built = await index.ensureBuilt()
  assert.equal(built.ok, true)
  const corrupt = index.corruptIds()
  assert.ok(corrupt.includes('mismatch-1'))
  assert.ok(corrupt.includes('baddate-1'))
  assert.ok(corrupt.includes('badbot-1'))
  // Snapshot verification alone would pass (corrupt files are
  // counted); the decision path's corrupt gate is what falls back.
  assert.equal(index.verifySnapshotSync(), true)

  const retries2 = new Set(['pre-existing'])
  const records2 = manager.taskRecordsOf(BOT, 'wk-7', retries2)
  assert.deepEqual(records2, scanRecords)
  assert.deepEqual([...retries2].sort(), [...retriesScan, 'pre-existing'].sort())
})

test('a foreign record in the folder disables the index path but never the result', async () => {
  const baselineRecords = manager.taskRecordsOf(BOT, 'wk-7')
  const foreign = {
    ...dispatchRecord(0),
    id: 'foreign-1',
    botId: 'bot-other',
    workerId: 'wk-7',
    retryOf: 'w-foreign-target'
  }
  writeFileSync(join(dispatchesDir, 'foreign-1.json'), JSON.stringify(foreign))

  const retries = new Set()
  const records = manager.taskRecordsOf(BOT, 'wk-7', retries)
  assert.equal(records.length, baselineRecords.length + 1)
  assert.ok(records.some((r) => r.id === 'foreign-1'))
  assert.ok(retries.has('w-foreign-target'))

  const refreshed = await index.ensureBuilt()
  assert.equal(refreshed.ok, true)
  assert.equal(index.foreignCountAtBuild(), 1)
  assert.equal(index.verifySnapshotSync(), false)

  // Even with the folder stat-verified against the index, the
  // foreign record keeps the index path off: the scan's unfiltered
  // retry collection could differ from the index's.
  const retries2 = new Set()
  const again = manager.taskRecordsOf(BOT, 'wk-7', retries2)
  assert.deepEqual(again, records)
  assert.deepEqual([...retries2].sort(), [...retries].sort())
})
