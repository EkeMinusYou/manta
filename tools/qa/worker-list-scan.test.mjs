// #154 regression: listWorkers / readWorker / dispatchProgress must not
// rescan the whole dispatch history per worker (or per missed progress
// check); dispatchProgress must never turn an arbitrary IPC id into a
// file path. Counts are deterministic: fs.readFileSync calls on dispatch
// / gate files during each call are bounded, independent of worker count.
// The bot record and the journal append are mocked at the fs boundary
// (below) so the owner-present paths — resumable judgements, stale
// settlement — run identically in every environment, including
// sandboxes where `bot.json` / `conversation.jsonl` are protected names
// that cannot be created. Only the symlink case skips, and only when
// the OS refuses to create a symlink at all.
// Run: node --test tools/qa/worker-list-scan.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.worker-list-scan-test-'))
process.env.MANTA_HOME = home
after(() => rmSync(home, { recursive: true, force: true }))

// Bundle the real manager (same pattern as worker-progress.test.mjs).
const bundle = await rolldown({
  input: ['src/main/workers.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk']
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
// Deterministic electron stub for the bundled require (i18n's locale only
// on these paths); bundle-local node_modules wins over the repo's.
mkdirSync(join(home, 'node_modules', 'electron'), { recursive: true })
writeFileSync(join(home, 'node_modules', 'electron', 'package.json'),
  JSON.stringify({ name: 'electron', main: 'index.js' }))
writeFileSync(join(home, 'node_modules', 'electron', 'index.js'),
  "module.exports = { app: { getLocale: () => 'ja-JP', getPath: () => process.cwd() }, safeStorage: {}, shell: {}, powerSaveBlocker: {} }\n")

const BOT = 'scanbot'
const BOT_ID = 'id-scanbot'
const BOT_JSON = JSON.stringify({
  id: BOT_ID, name: BOT, folder: BOT, agent: 'codex', account: 'demo',
  workers: [], boundProject: null, permissionMode: 'full-access'
})
const isBotJson = (p) => String(p).endsWith(`/bots/${BOT}/bot.json`)

// Patch fs BEFORE importing the bundle so its captured bindings count too
// (and so the owner mock below is what every bot read resolves through).
import { createRequire } from 'node:module'
const fsMod = createRequire(import.meta.url)('node:fs')
const counts = { dispatches: 0, gates: 0 }
const origRead = fsMod.readFileSync
fsMod.readFileSync = function (path, ...rest) {
  const p = String(path)
  if (isBotJson(p)) return rest[1] === 'utf8' || rest[0] === 'utf8' ? BOT_JSON : Buffer.from(BOT_JSON)
  if (p.includes('/dispatches/')) counts.dispatches++
  else if (p.includes('/gates/')) counts.gates++
  return origRead.call(this, path, ...rest)
}
const origExists = fsMod.existsSync
fsMod.existsSync = function (path, ...rest) {
  if (isBotJson(path)) return true
  return origExists.call(this, path, ...rest)
}
const origAppend = fsMod.appendFileSync
fsMod.appendFileSync = function (path, ...rest) {
  // Journal lines are display-irrelevant here; swallow the append so the
  // settle paths run where conversation.jsonl cannot be created.
  if (String(path).endsWith('conversation.jsonl')) return
  return origAppend.call(this, path, ...rest)
}
async function counted(fn) {
  counts.dispatches = 0; counts.gates = 0
  const out = await fn()
  return { out, dispatches: counts.dispatches, gates: counts.gates }
}

const { WorkerManager } = (await import(join(home, 'workers.cjs'))).default
const manager = new WorkerManager(() => {})

const folder = join(home, 'bots', BOT)
for (const sub of ['dispatches', 'workers', 'gates']) mkdirSync(join(folder, sub), { recursive: true })
// No real bot.json: the fs mock above serves it, so the owner-present
// paths below run in every environment (see the header note).

const iso = (n) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString()
let seq = 0
const PER = 12
const WORKERS = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6']
// w1: closed, latest failed (resumable candidate when an owner resolves)
// w2: idle, done, with a pending gate
// w3: instance says running but nothing is live (must read idle after listing)
// w4: closed, done
// w5: idle, failed, but a successor retries it (not resumable)
// w6: closed, latest is a stale running record (must settle failed on listing)
const statusOf = { w1: 'closed', w2: 'idle', w3: 'running', w4: 'closed', w5: 'idle', w6: 'closed' }
const record = (wid, d, extra = {}) => {
  const id = `${wid}-t${d}`
  const rec = {
    id, botId: BOT_ID, botName: BOT, workerId: `wk-${wid}`, workerName: wid,
    agent: 'codex', account: 'demo', projectPath: '', projectName: '',
    placement: 'current', effectivePlacement: 'current', workdir: folder,
    origin: 'bot', task: 'brief', status: 'done',
    createdAt: iso(seq++), finishedAt: iso(seq), result: 'ok'
  }
  return { ...rec, ...extra }
}
for (const wid of WORKERS) {
  writeFileSync(join(folder, 'workers', `wk-${wid}.json`), JSON.stringify({
    id: `wk-${wid}`, botId: BOT_ID, botName: BOT, workerName: wid,
    agent: 'codex', account: 'demo', projectPath: '', projectName: '',
    placement: 'current', effectivePlacement: 'current', workdir: folder,
    origin: 'bot', oneShot: false, status: statusOf[wid], taskCount: PER,
    latestTaskId: `${wid}-t${PER - 1}`, createdAt: iso(seq++), updatedAt: iso(seq)
  }))
  for (let d = 0; d < PER; d++) {
    let extra = {}
    if (wid === 'w1' && d === PER - 1) extra = { status: 'failed', errorMessage: 'boom', failure: { kind: 'unknown' } }
    if (wid === 'w5' && d === PER - 1) extra = { status: 'failed', errorMessage: 'boom', failure: { kind: 'unknown' } }
    if (wid === 'w6' && d === PER - 1) extra = { status: 'running' }
    writeFileSync(join(folder, 'dispatches', `${wid}-t${d}.json`), JSON.stringify(record(wid, d, extra)))
  }
}
// w5's failure is retried by w5-t0 of... a successor record naming it (global retries set).
const succ = record('w5', 0)
succ.id = 'w5-succ'; succ.retryOf = `w5-t${PER - 1}`; succ.createdAt = iso(seq++)
writeFileSync(join(folder, 'dispatches', 'w5-succ.json'), JSON.stringify(succ))
// Legacy record without botId (matches by botName).
const legacy = record('w4', 50)
delete legacy.botId
legacy.id = 'legacy-t0'
legacy.workerId = 'wk-w4'
writeFileSync(join(folder, 'dispatches', 'legacy-t0.json'), JSON.stringify(legacy))
// Corrupt files surface as markers, never dropped.
writeFileSync(join(folder, 'dispatches', 'corrupt-d.json'), 'not json')
writeFileSync(join(folder, 'workers', 'wk-corrupt.json'), '{bad')
// Gates: one pending for w2, three resolved noise.
for (let g = 0; g < 4; g++) {
  const gid = `gate-${g}`
  writeFileSync(join(folder, 'gates', gid + '.json'), JSON.stringify({
    id: gid, botId: BOT_ID, botName: BOT, workerId: g === 0 ? 'wk-w2' : `wk-w${(g % 6) + 1}`,
    taskId: 'w2-t0', question: 'q?', status: g === 0 ? 'pending' : 'resolved',
    resolution: 'go', createdAt: iso(seq++)
  }))
}
const D_FILES = WORKERS.length * PER + 3 // + successor + corrupt + legacy

test('listWorkers reads the dispatch history once, not once per worker', async () => {
  const { out, dispatches, gates } = await counted(() => manager.listWorkers(BOT))
  assert.ok(dispatches <= 2 * D_FILES + 16, `dispatch reads=${dispatches} for ${D_FILES} files`)
  assert.ok(gates <= 6, `gate reads=${gates} for 4 gate files`)
  // Order: live instances oldest-first (fixture creation order), corrupt marker last.
  assert.deepEqual(out.map((w) => w.id), [...WORKERS.map((w) => `wk-${w}`), 'wk-corrupt'])
  const byId = new Map(out.map((w) => [w.id, w]))
  assert.equal(byId.get('wk-w1').lastTask.id, `w1-t${PER - 1}`)
  assert.equal(byId.get('wk-w1').lastTask.status, 'failed')
  assert.equal(byId.get('wk-w2').reuse.state, 'gate-blocked')
  // Owner-present judgements (mocked bot record): w1's failure is the
  // resumable one; w5's was retried by a successor, so it is history.
  assert.equal(byId.get('wk-w1').resumableTaskId, `w1-t${PER - 1}`)
  assert.equal(byId.get('wk-w5').resumableTaskId, undefined)
  // State transitions preserved: stale running instance reads idle, its record settled failed.
  assert.equal(JSON.parse(readFileSync(join(folder, 'workers', 'wk-w3.json'), 'utf8')).status, 'idle')
  const settled = JSON.parse(readFileSync(join(folder, 'dispatches', `w6-t${PER - 1}.json`), 'utf8'))
  assert.equal(settled.status, 'failed')
  assert.equal(settled.interruptedByRestart, true)
})

test('readWorker shares its one history read with the summary', async () => {
  const { out, dispatches, gates } = await counted(() => manager.readWorker(BOT, 'wk-w1'))
  assert.ok(dispatches <= 2 * D_FILES + 16, `dispatch reads=${dispatches}`)
  assert.ok(gates <= 6, `gate reads=${gates}`)
  assert.equal(out.tasks.length, PER)
  assert.equal(out.worker.lastTask.id, `w1-t${PER - 1}`)
  assert.equal(out.worker.resumableTaskId, `w1-t${PER - 1}`)
})

test('dispatchProgress references the target record, not the whole history', async () => {
  const done = await counted(() => manager.dispatchProgress(BOT, 'legacy-t0', 'check'))
  assert.equal(done.out.status, 'done')
  assert.ok(done.dispatches <= 3, `dispatch reads=${done.dispatches}`)
  const corrupt = await counted(() => manager.dispatchProgress(BOT, 'corrupt-d', 'check'))
  assert.ok(corrupt.dispatches <= 3, `dispatch reads=${corrupt.dispatches}`)
  assert.equal(corrupt.out.id, 'corrupt-d')
  assert.equal(corrupt.out.status, 'failed')
  const missing = await counted(() => manager.dispatchProgress(BOT, 'no-such-id', 'check'))
  assert.equal(missing.out, null)
  assert.ok(missing.dispatches <= 3, `dispatch reads=${missing.dispatches}`)
  // Canonical stamped shape is accepted as a name (then simply missing).
  const stamped = await counted(() => manager.dispatchProgress(BOT, 'w-20260101000000-ab12', 'check'))
  assert.equal(stamped.out, null)
  assert.equal(stamped.dispatches, 0)
})

test('dispatchProgress refuses unsafe ids before any file access', async () => {
  const bad = [
    '../bot', '..', '.', 'a/b', 'a\\b', '/abs/path', '', 'a.json', '.hidden',
    'with space', 'bad\0id', 'semi;colon', 'x'.repeat(200), '../../workers/wk-w1'
  ]
  for (const id of bad) {
    const r = await counted(() => manager.dispatchProgress(BOT, id, 'check'))
    assert.equal(r.out, null, `id=${JSON.stringify(id)}`)
    assert.equal(r.dispatches, 0, `id=${JSON.stringify(id)} reads=${r.dispatches}`)
    assert.equal(r.gates, 0, `id=${JSON.stringify(id)}`)
  }
})

test('dispatchProgress requires the record id to match the file name', async () => {
  const mismatched = record('w4', 60)
  mismatched.id = 'other-id'
  writeFileSync(join(folder, 'dispatches', 'mismatch.json'), JSON.stringify(mismatched))
  const byFile = await counted(() => manager.dispatchProgress(BOT, 'mismatch', 'check'))
  assert.equal(byFile.out, null)
  const byRecord = await counted(() => manager.dispatchProgress(BOT, 'other-id', 'check'))
  assert.equal(byRecord.out, null)
})

test('dispatchProgress keeps the other-bot exclusion', async () => {
  const foreign = record('w4', 61)
  foreign.botId = 'id-other-bot'
  foreign.id = 'foreign-t0'
  writeFileSync(join(folder, 'dispatches', 'foreign-t0.json'), JSON.stringify(foreign))
  const r = await counted(() => manager.dispatchProgress(BOT, 'foreign-t0', 'check'))
  assert.equal(r.out, null)
  assert.ok(r.dispatches <= 3, `dispatch reads=${r.dispatches}`)
})

test('dispatchProgress settles a stale running target in place', async () => {
  const target = record('w4', 99, { status: 'running', workerId: 'wk-w4' })
  target.id = 'stale-target'
  writeFileSync(join(folder, 'dispatches', 'stale-target.json'), JSON.stringify(target))
  const stale = await counted(() => manager.dispatchProgress(BOT, 'stale-target', 'check'))
  assert.equal(stale.out.status, 'failed')
  assert.ok(stale.dispatches <= 3, `dispatch reads=${stale.dispatches}`)
  const onDisk = JSON.parse(readFileSync(join(folder, 'dispatches', 'stale-target.json'), 'utf8'))
  assert.equal(onDisk.status, 'failed')
  assert.equal(onDisk.interruptedByRestart, true)
})

test('dispatchProgress never follows a symlink in the dispatches dir', async (t) => {
  const target = record('w4', 70)
  target.id = 'link-target'
  const targetPath = join(folder, 'outside-target.json')
  const linkPath = join(folder, 'dispatches', 'link-target.json')
  writeFileSync(targetPath, JSON.stringify(target))
  try {
    fsMod.symlinkSync('../outside-target.json', linkPath)
  } catch {
    t.skip('symlink creation unavailable in this environment')
    return
  }
  try {
    const r = await counted(() => manager.dispatchProgress(BOT, 'link-target', 'check'))
    assert.equal(r.out, null)
    assert.equal(r.dispatches, 0, `dispatch reads=${r.dispatches}`)
  } finally {
    rmSync(linkPath, { force: true })
  }
})
