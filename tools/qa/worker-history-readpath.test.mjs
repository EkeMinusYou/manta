// node --test tools/qa/worker-history-readpath.test.mjs
//
// #157 read-path connection: WorkerManager.taskRecordsOf serving
// from the worker-history index only behind a stat-verified,
// corrupt-free snapshot, and falling back to the JSON scan
// otherwise. Cases are staged so each exercises exactly one path:
//   1. clean 2000-record folder -> index path (100 JSON reads)
//   2. same-size in-place overwrite -> stat verification fails
//   3. lenient-JSON records the index tracks corrupt -> corrupt
//      gate falls back before any stat verification
//   4. unparseable files added -> same gate, verify never called
//   5. foreign record -> fallback, result unchanged via JSON
// Path proofs are read counts (bundle seam counts readRecordFile
// calls), verify-call counts, and direct taskRecordsFromIndex
// null/non-null — timings are median diagnostics, never asserted.
//
// Bundle seams mirror worker-reuse.test.mjs (in-memory bot ledger,
// in-memory journal, electron stub) plus: in-memory index scope,
// refresh throttle disabled, readRecordFile counter, and index
// registry re-exports so the test can drive builds deterministically.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
globalThis.__mantaReadCount = 0
const resetReads = () => { globalThis.__mantaReadCount = 0 }
const readCount = () => globalThis.__mantaReadCount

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
        const code = readFileSync(id, 'utf8')
        const marker = 'const REFRESH_THROTTLE_MS = 30_000'
        assert.ok(code.includes(marker), 'throttle seam: unexpected REFRESH_THROTTLE_MS')
        return code.replace(marker, 'const REFRESH_THROTTLE_MS = 0')
      }
      if (id.endsWith('/src/main/workers.ts')) {
        let code = readFileSync(id, 'utf8')
        const marker = 'WorkerHistoryIndex.indexPathForBotDir(botDir(botName))'
        assert.ok(code.includes(marker), 'index-path seam: unexpected workerHistoryScope shape')
        code = code.replace(marker, "':memory:'")
        const readMarker = "const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))"
        assert.equal(code.split(readMarker).length - 1, 1, 'read-count seam: marker not unique')
        code = code.replace(
          readMarker,
          `globalThis.__mantaReadCount = ((globalThis.__mantaReadCount ?? 0) + 1)\n    ${readMarker}`
        )
        return (
          code +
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
// Clean fixture only: corrupt/foreign/lenient cases are staged in
// later tests so each path is proven in isolation.
for (let i = 0; i < TOTAL; i++) {
  writeFileSync(join(dispatchesDir, `w-${i}.json`), JSON.stringify(dispatchRecord(i)))
}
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
let verifyCalls = 0
const origVerify = index.verifySnapshotSync.bind(index)
index.verifySnapshotSync = () => {
  verifyCalls++
  return origVerify()
}
const jsonFileCount = () =>
  readdirSync(dispatchesDir).filter((n) => n.endsWith('.json')).length

/** Background refresh ops drain asynchronously; measured calls must
 * run against a settled index (no operation mid-apply). */
async function waitSettled() {
  for (let spins = 0; spins < 2000 && !index.serveReady(); spins++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(index.serveReady(), true, 'index never settled')
}

function medianOfFive(fn) {
  const times = []
  let result
  for (let i = 0; i < 5; i++) {
    const start = performance.now()
    result = fn()
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  return { result, medianMs: times[2] }
}

test('clean folder: index path serves with only the worker records read', async (t) => {
  // JSON scan medians first (index not built yet, so taskRecordsOf
  // necessarily takes the scan; it also schedules the build).
  const scanRetries = new Set()
  resetReads()
  const scan = medianOfFive(() => manager.taskRecordsOf(BOT, 'wk-7', scanRetries))
  assert.equal(scan.result.length, PER_WORKER)
  // That loop read every file 5 times; isolate one measured call
  // for the read-count assertion.
  resetReads()
  const scanOnce = manager.taskRecordsOf(BOT, 'wk-7', new Set())
  assert.equal(readCount(), jsonFileCount())
  assert.deepEqual(scanOnce, scan.result)
  assert.equal(index.verifySnapshotSync(), false)

  const built = await index.ensureBuilt()
  assert.equal(built.ok, true)
  await waitSettled()
  assert.equal(index.verifySnapshotSync(), true)
  assert.deepEqual(index.corruptIds(), [])

  verifyCalls = 0
  resetReads()
  const indexed = medianOfFive(() => manager.taskRecordsOf(BOT, 'wk-7', new Set()))
  // One measured call's profile (the loop above ran 5): recount.
  verifyCalls = 0
  resetReads()
  const retriesIndex = new Set()
  const indexRecords = manager.taskRecordsOf(BOT, 'wk-7', retriesIndex)
  assert.equal(readCount(), PER_WORKER)
  assert.equal(verifyCalls, 1)
  assert.deepEqual(indexRecords, scan.result)
  assert.deepEqual([...retriesIndex].sort(), [...scanRetries].sort())
  // Direct index-path probe: non-null on the clean snapshot.
  assert.notEqual(manager.taskRecordsFromIndex(BOT, 'wk-7'), null)

  t.diagnostic(
    `records=${TOTAL} workers=${WORKERS} scan-median=${scan.medianMs.toFixed(1)}ms index-median=${indexed.medianMs.toFixed(1)}ms (diagnostic only)`
  )

  const read = manager.readWorker(BOT, 'wk-7')
  assert.equal(read.worker.id, 'wk-7')
  assert.equal(read.tasks.length, PER_WORKER)
  assert.match(read.tasks[0].resultText, /result/)
})

test('same-size in-place overwrite defeats directory mtime but not stat verification', async () => {
  const path = join(dispatchesDir, 'w-49.json')
  const before = statSync(path)
  const current = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(current.retryOf, 'w-48')
  const rewritten = { ...current, retryOf: 'w-99' }
  const bytes = JSON.stringify(rewritten)
  assert.equal(bytes.length, before.size)
  writeFileSync(path, bytes)

  assert.equal(index.verifySnapshotSync(), false)
  assert.equal(manager.taskRecordsFromIndex(BOT, 'wk-7'), null)
  const retries = new Set()
  const records = manager.taskRecordsOf(BOT, 'wk-7', retries)
  assert.equal(records.length, PER_WORKER)
  assert.ok(retries.has('w-99'))
  assert.ok(!retries.has('w-48'))

  const refreshed = await index.ensureBuilt()
  assert.equal(refreshed.ok, true)
  assert.equal(index.verifySnapshotSync(), true)
  const retries2 = new Set()
  manager.taskRecordsOf(BOT, 'wk-7', retries2)
  assert.ok(retries2.has('w-99'))
})

test('lenient-JSON records the index tracks corrupt fall back before stat verification', async () => {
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
  await waitSettled()
  const corrupt = index.corruptIds()
  assert.ok(corrupt.includes('mismatch-1'))
  assert.ok(corrupt.includes('baddate-1'))
  assert.ok(corrupt.includes('badbot-1'))
  // Snapshot verification alone would pass (corrupt files are
  // counted); the decision path's corrupt gate must fire first.
  assert.equal(index.verifySnapshotSync(), true)

  verifyCalls = 0
  resetReads()
  assert.equal(manager.taskRecordsFromIndex(BOT, 'wk-7'), null)
  assert.equal(verifyCalls, 0)
  assert.equal(readCount(), 0)

  const retries2 = new Set(['pre-existing'])
  const records2 = manager.taskRecordsOf(BOT, 'wk-7', retries2)
  assert.deepEqual(records2, scanRecords)
  assert.deepEqual([...retries2].sort(), [...retriesScan, 'pre-existing'].sort())
})

test('unparseable files: corrupt gate returns null without stat verification or reads', async () => {
  writeFileSync(join(dispatchesDir, 'corrupt-a.json'), '{broken')
  writeFileSync(join(dispatchesDir, 'corrupt-b.json'), 'also broken')
  const built = await index.ensureBuilt()
  assert.equal(built.ok, true)
  await waitSettled()
  assert.ok(index.corruptIds().includes('corrupt-a'))
  assert.ok(index.corruptIds().includes('corrupt-b'))

  verifyCalls = 0
  resetReads()
  assert.equal(manager.taskRecordsFromIndex(BOT, 'wk-7'), null)
  assert.equal(verifyCalls, 0)
  assert.equal(readCount(), 0)

  // The JSON path result is unchanged and complete.
  resetReads()
  const retries = new Set()
  const records = manager.taskRecordsOf(BOT, 'wk-7', retries)
  assert.equal(readCount(), jsonFileCount())
  const expectedIds = new Set()
  for (let i = 0; i < TOTAL; i++) {
    if (i % WORKERS === 7) expectedIds.add(`w-${i}`)
  }
  expectedIds.add('claimed-mismatch')
  expectedIds.add('baddate-1')
  assert.deepEqual(new Set(records.map((r) => r.id)), expectedIds)
  assert.equal(records.length, PER_WORKER + 2)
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
  assert.equal(manager.taskRecordsFromIndex(BOT, 'wk-7'), null)

  const retries2 = new Set()
  const again = manager.taskRecordsOf(BOT, 'wk-7', retries2)
  assert.deepEqual(again, records)
  assert.deepEqual([...retries2].sort(), [...retries].sort())
})
