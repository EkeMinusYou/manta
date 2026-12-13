// node --test tools/qa/worktree-cleanup-gate.test.mjs
//
// Issue #118 review regression (gate × cleanup exclusion): while a
// cleanup sweep holds a worker's tree, resolving a gate that holds
// a first task must refuse BEFORE saving the answer — the gate
// stays pending (unanswered) — and resolving after the release
// starts the held task exactly once. Bundle-based like
// worker-progress.test.mjs; when the sandbox copy lacks a usable
// Electron binary the load fails and the test reports itself
// skipped instead of failing (it runs at full strength on the host).
import assert from 'node:assert/strict'
import { existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.gate-cleanup-test-'))
const originalHome = process.env.MANTA_HOME
process.env.MANTA_HOME = home
after(() => {
  if (originalHome === undefined) delete process.env.MANTA_HOME
  else process.env.MANTA_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

let WorkerManager = null
let loadError = null
try {
  const bundle = await rolldown({
    input: ['src/main/workers.ts', 'src/main/worker-git.ts'],
    platform: 'node',
    external: ['electron', '@anthropic-ai/claude-agent-sdk']
  })
  await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
  await bundle.close()
  WorkerManager = (await import(join(home, 'workers.cjs'))).default.WorkerManager
} catch (error) {
  loadError = error
}

test('gate held task: exclusion refuses before saving, release starts it once', async (t) => {
  if (!WorkerManager) {
    t.skip(`workers bundle unavailable in this environment: ${loadError?.message ?? loadError}`)
    return
  }
  const botName = 'gatebot'
  const folder = join(home, 'bots', botName)
  for (const sub of ['workers', 'dispatches', 'gates']) {
    mkdirSync(join(folder, sub), { recursive: true })
  }
  const bot = {
    id: botName, name: botName, folder: botName, agent: 'codex', account: 'demo',
    workers: [], boundProject: null, permissionMode: 'full-access'
  }
  writeFileSync(join(folder, 'bot.json'), JSON.stringify(bot))
  const worker = {
    id: 'wk', botId: bot.id, botName, workerName: 'default', agent: 'codex',
    account: 'demo', projectPath: folder, projectName: botName,
    placement: 'current', effectivePlacement: 'current', workdir: folder,
    origin: 'bot', chat: { kind: 'home' }, oneShot: true, status: 'closed',
    taskCount: 0, createdAt: '2026-01-01', updatedAt: '2026-01-01'
  }
  writeFileSync(join(folder, 'workers', 'wk.json'), JSON.stringify(worker))

  const manager = new WorkerManager(() => {})
  await manager.sweepFinishedWorktrees([])
  assert.equal(manager.sweepInFlight, null, 'empty sweep releases the next tick')
  const ledger = join(folder, 'items.jsonl')
  writeFileSync(ledger, '{"torn":')
  assert.equal(manager.itemsEvidenceFor(bot, worker, []).state, 'unknown')
  rmSync(ledger)
  mkdirSync(ledger)
  assert.equal(manager.itemsEvidenceFor(bot, worker, []).state, 'unknown')
  rmSync(ledger, { recursive: true })
  const starts = []
  manager.beginTask = (...args) => { starts.push(args); return {} }
  manager.resolveWorkerDef = () => ({ name: 'default' })

  const gate = manager.createGate(bot, {
    workerId: 'wk',
    question: 'proceed?',
    pendingTask: { spec: 'do the held work' }
  })

  const key = `${botName}/wk`
  assert.equal(manager.cleanupExclusion.tryAcquire(key), true)
  await assert.rejects(manager.sendOwnerMessage(bot, 'wk', 'new work'), /片付け中|worktree is being cleaned up/)
  assert.throws(
    () => manager.resolveGate(botName, gate.id, 'yes', 'owner'),
    /片付け中|worktree is being cleaned up/
  )
  const stillPending = manager.listGates(botName).find((row) => row.id === gate.id)
  assert.equal(stillPending.status, 'pending', 'gate stays unanswered while held')
  assert.equal(stillPending.resolution, undefined)
  assert.deepEqual(starts, [], 'held task did not start')

  manager.cleanupExclusion.release(key)
  const resolved = manager.resolveGate(botName, gate.id, 'yes', 'owner')
  assert.equal(resolved.status, 'resolved')
  assert.equal(starts.length, 1, 'held task starts exactly once after release')

  // Repeating the same answer is idempotent and never re-starts it.
  manager.resolveGate(botName, gate.id, 'yes', 'owner')
  assert.equal(starts.length, 1)
})

test('real worker sweep reads both links, respects holds, removes only after all done', async (t) => {
  if (!WorkerManager) return t.skip(String(loadError))
  const { createWorkerTree, gitBytes } = (await import(join(home, 'worker-git.cjs'))).default
  const name = 'sweepbot'
  const bot = { id: name, folder: name, name, agent: 'codex', workers: [], createdAt: '2026-01-01' }
  const folder = join(home, 'bots', name)
  for (const sub of ['workers', 'dispatches', 'gates']) mkdirSync(join(folder, sub), { recursive: true })
  writeFileSync(join(folder, 'bot.json'), JSON.stringify(bot))
  const root = join(home, 'repo')
  mkdirSync(root)
  await gitBytes(root, ['init', '-q', '-b', 'main'])
  await gitBytes(root, ['commit', '--allow-empty', '-qm', 'seed'])
  const id = 'wk-20261212120000-abcd'
  const branch = 'manta/' + name + '/' + id
  const workdir = join(home, 'worktrees', name, id)
  mkdirSync(join(home, 'worktrees', name), { recursive: true })
  await createWorkerTree(root, workdir, branch, 'HEAD')
  writeFileSync(join(workdir, 'feature'), 'unlanded')
  await gitBytes(workdir, ['add', 'feature'])
  await gitBytes(workdir, ['commit', '-qm', 'feature'])
  writeFileSync(join(workdir, 'feature'), 'dirty')
  const worker = {
    id, botId: name, botName: name, workerName: 'default', status: 'closed',
    effectivePlacement: 'worktree', repoRoot: root, workdir, branch, taskCount: 1,
    createdAt: '2026-01-01', updatedAt: '2026-01-01', oneShot: true
  }
  const dispatch = { ...worker, id: 'task1', workerId: id, task: 'fixture', status: 'done' }
  const taskPath = join(folder, 'dispatches', 'task1.json')
  writeFileSync(taskPath, JSON.stringify(dispatch))
  const manager = new WorkerManager(() => {})
  await manager.sweepFinishedWorktrees([])
  for (const [status, keepOpen] of [['working', false], ['done', true], ['done', false]]) {
    writeFileSync(join(folder, 'workers', id + '.json'), JSON.stringify({ ...worker, keepOpen }))
    const events = [id, dispatch.id].map((ref, i) => JSON.stringify({
      v: 1, id: i + 1, kind: 'made', itemUid: 'case' + i, at: i, actor: { kind: 'owner' },
      data: { number: i + 1, status: i ? status : 'done', links: [{ kind: 'dispatch', ref }] }
    }))
    writeFileSync(join(folder, 'items.jsonl'), events.join('\n') + '\n')
    if (status === 'done' && !keepOpen) {
      // Simulate a reopen while the asynchronous Git assessment is in flight.
      const assess = manager.assessWorkerCleanup.bind(manager)
      manager.assessWorkerCleanup = async (...args) => {
        const result = await assess(...args)
        const reopen = { v: 1, id: 3, kind: 'status', itemUid: 'case1', at: 3,
          actor: { kind: 'owner' }, data: { to: 'working' } }
        writeFileSync(join(folder, 'items.jsonl'), [...events, JSON.stringify(reopen)].join('\n') + '\n')
        return result
      }
      await manager.sweepFinishedWorktrees([bot])
      assert.ok(existsSync(workdir), 'reopen between assessment and removal protects dirty tree')
      manager.assessWorkerCleanup = assess
      writeFileSync(join(folder, 'items.jsonl'), events.join('\n') + '\n')
    }
    await manager.sweepFinishedWorktrees([bot])
    const record = JSON.parse(readFileSync(taskPath, 'utf8'))
    const removed = status === 'done' && !keepOpen
    assert.equal(existsSync(workdir), !removed, JSON.stringify(record))
    assert.equal(Boolean(record.worktreeCleaned), removed)
  }
  assert.equal((await gitBytes(root, ['show', branch + ':feature'])).toString(), 'unlanded')
})
