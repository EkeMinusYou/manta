// node --test tools/qa/worker-history-readpath.test.mjs
//
// #157 read-path connection: WorkerManager.taskRecordsOf (the task
// history behind worker-read and the resume/send checks) serving
// from the worker-history index when it can prove equivalence with
// the JSON scan, and falling back to the scan otherwise.
//
// Same bundle seams as worker-reuse.test.mjs (in-memory bot ledger,
// in-memory journal, electron stub) plus one more: the bundle's
// workerHistoryScope points at an extensionless index filename,
// because the sandboxed QA shell refuses to create *.sqlite3 files.
// The production scope helper is untouched.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'
import { DatabaseSync } from 'node:sqlite'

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
        // The 30s refresh throttle would make the foreign-record
        // refresh wait out the whole poll window; the bundle seam
        // disables just the throttle (production value untouched).
        const code = readFileSync(id, 'utf8')
        const marker = 'const REFRESH_THROTTLE_MS = 30_000'
        assert.ok(code.includes(marker), 'throttle seam: unexpected REFRESH_THROTTLE_MS')
        return code.replace(marker, 'const REFRESH_THROTTLE_MS = 0')
      }
      if (id.endsWith('/src/main/workers.ts')) {
        const code = readFileSync(id, 'utf8')
        const marker = 'WorkerHistoryIndex.indexPathForBotDir(botDir(botName))'
        assert.ok(code.includes(marker), 'index-path seam: unexpected workerHistoryScope shape')
        return code.replace(
          marker,
          "join(botDir(botName), 'worker-history-index-for-test')"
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
const { WorkerManager } = (await import(join(home, 'workers.cjs'))).default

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
// Target worker instance for the readWorker smoke below.
writeFileSync(join(folder, 'workers', 'wk-7.json'), JSON.stringify({
  id: 'wk-7', botId: 'bot-hist', botName: BOT, workerName: 'worker-7',
  agent: 'codex', account: 'demo', projectPath: project, projectName: BOT,
  workdir: folder, placement: 'current', effectivePlacement: 'current',
  chat: { kind: 'home' }, origin: 'bot', status: 'closed',
  createdAt: '2026-01-01', updatedAt: '2026-01-01'
}))

const indexPath = join(folder, 'worker-history-index-for-test')
const manager = new WorkerManager(() => {})

function rawIndexMeta(key) {
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 0 })
  try {
    const row = db.prepare('SELECT value FROM index_meta WHERE key = ?').get(key)
    return row ? String(row.value) : undefined
  } finally {
    db.close()
  }
}
async function waitForBuilt() {
  const deadline = Date.now() + 30_000
  for (;;) {
    try {
      if (rawIndexMeta('built_at')) return
    } catch {
      // index file not created yet / mid-write: keep polling
    }
    if (Date.now() > deadline) throw new Error('index did not build within 30s')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

test('taskRecordsOf serves from the index when built and caught up, identical to the scan', async (t) => {
  // Fallback first (also schedules the background build).
  const retriesScan = new Set()
  const scanStart = performance.now()
  const scanRecords = manager.taskRecordsOf(BOT, 'wk-7', retriesScan)
  const scanMs = performance.now() - scanStart
  assert.equal(scanRecords.length, PER_WORKER)

  await waitForBuilt()

  const retriesIndex = new Set()
  const indexStart = performance.now()
  const indexRecords = manager.taskRecordsOf(BOT, 'wk-7', retriesIndex)
  const indexMs = performance.now() - indexStart

  assert.deepEqual(indexRecords, scanRecords)
  assert.deepEqual([...retriesIndex].sort(), [...retriesScan].sort())
  assert.ok(
    indexMs < scanMs,
    `index path (${indexMs.toFixed(1)}ms) should beat the scan (${scanMs.toFixed(1)}ms)`
  )
  t.diagnostic(
    `records=${TOTAL} workers=${WORKERS} scan=${scanMs.toFixed(1)}ms index=${indexMs.toFixed(1)}ms`
  )

  // worker-read end to end over the indexed history.
  const read = manager.readWorker(BOT, 'wk-7')
  assert.equal(read.worker.id, 'wk-7')
  assert.equal(read.tasks.length, PER_WORKER)
  assert.match(read.tasks[0].resultText, /result/)
})

test('a foreign record in the folder disables the index path but never the result', async () => {
  const foreign = {
    ...dispatchRecord(0),
    id: 'foreign-1',
    botId: 'bot-other',
    workerId: 'wk-7',
    retryOf: 'w-foreign-target'
  }
  writeFileSync(join(dispatchesDir, 'foreign-1.json'), JSON.stringify(foreign))

  // The folder changed, so the next call falls back to the scan
  // (which, unlike the index, does not bot-filter) and queues a
  // refresh that records the foreign skip.
  const retries = new Set()
  const records = manager.taskRecordsOf(BOT, 'wk-7', retries)
  assert.equal(records.length, PER_WORKER + 1)
  assert.ok(records.some((r) => r.id === 'foreign-1'))
  assert.ok(retries.has('w-foreign-target'))

  const deadline = Date.now() + 30_000
  for (;;) {
    try {
      if (rawIndexMeta('foreign_count') === '1') break
    } catch {
      // keep polling
    }
    if (Date.now() > deadline) throw new Error('refresh did not record the foreign skip')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  // Even after the refresh lands (directory mtime caught up), the
  // foreign record keeps the index path off: the scan's unfiltered
  // retry collection could differ from the index's.
  const retries2 = new Set()
  const again = manager.taskRecordsOf(BOT, 'wk-7', retries2)
  assert.deepEqual(again, records)
  assert.deepEqual([...retries2].sort(), [...retries].sort())
})
