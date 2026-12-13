// node --test tools/qa/worker-reuse.test.mjs
//
// #116: existing-worker reuse. A closed-but-retained worker is
// reusable on the same id/workspace; discarded, auto-cleaned,
// missing-workdir and other-project workers refuse BEFORE any task
// record is created. Planned provider-session resume (the send
// receipt / list) is kept distinct from the actual outcome recorded
// on the task (resumed / fresh / fresh-after-expired), and
// --retry-of is a new worker with a fresh session, not a send.
// Manager paths run against an isolated temp MANTA_HOME with the
// run itself stubbed (no agent, no Git); CLI paths run the real
// cli/manta.mjs printing logic against an in-test IPC mock.
//
// Test-only seams (#116 follow-up): some sandboxes refuse to create
// `bot.json` / `conversation.jsonl` files or unix sockets at all
// (Seatbelt-protected basenames), so this suite must not depend on
// them. Two seams keep every assertion on the REAL manager and CLI
// code while replacing only those storage/transport edges:
//   1. A rolldown `load` transform (below) gives the bundle an
//      in-memory bot ledger (`globalThis.__mantaTestBots`, consulted
//      first by getBot/getBotById) and an in-memory journal ledger
//      (appendJournal pushes to `globalThis.__mantaTestJournal`).
//      Everything else — records, reuse judgement, send refusals —
//      is the production code on real temp files.
//   2. The CLI cases execute a copy of cli/manta.mjs whose ONLY
//      changes are bot resolution (env ledger id) and the RPC
//      transport (answers from an `ipc-fixture.json` written by the
//      test). All printing/receipt logic is verbatim; the real
//      socket transport remains covered by bot-cli.test.mjs.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { promisify } from 'node:util'
import { rolldown } from 'rolldown'

const home = mkdtempSync(join(process.cwd(), '.reuse-test-'))
const originalHome = process.env.MANTA_HOME
process.env.MANTA_HOME = home
after(() => {
  if (originalHome === undefined) delete process.env.MANTA_HOME
  else process.env.MANTA_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

/** Replace the span from `start` to the first `\n}\n` at/after it (inclusive). */
function spliceSpan(source, startMarker, replacement) {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `test seam marker missing: ${startMarker}`)
  const end = source.indexOf('\n}\n', start)
  assert.notEqual(end, -1, `test seam span unterminated: ${startMarker}`)
  return source.slice(0, start) + replacement + source.slice(end + 3)
}

// In-memory ledgers the bundle seams consult (see header note).
globalThis.__mantaTestBots = new Map()
globalThis.__mantaTestJournal = []

/**
 * Test-only bundle seams: bots.ts gains an in-memory bot ledger in
 * front of getBot/getBotById, and journal.ts appendJournal becomes
 * an in-memory ledger push. Production behavior is untouched when
 * the ledgers are empty/absent (fixtures always seed them).
 */
function testSeams() {
  return {
    name: 'worker-reuse-test-seams',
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
      return undefined
    }
  }
}

// Bundle the actual manager for Node. No GUI or agent is started.
const bundle = await rolldown({
  input: ['src/main/workers.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk'],
  plugins: [testSeams()]
})
await bundle.write({ dir: home, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
// The bundle's external `electron` resolves from its own folder:
// stub it so the test needs no Electron binary (the manager paths
// exercised here never touch Electron APIs).
const electronStub = join(home, 'node_modules', 'electron')
mkdirSync(electronStub, { recursive: true })
writeFileSync(join(electronStub, 'package.json'), JSON.stringify({ name: 'electron', version: '0.0.0', main: 'index.js' }))
writeFileSync(join(electronStub, 'index.js'), 'module.exports = {}\n')
const { WorkerManager, sessionContextOutcome } = (await import(join(home, 'workers.cjs'))).default

function makeFixture(name) {
  const folder = join(home, 'bots', name)
  const project = join(home, 'projects', name)
  for (const dir of [project, join(folder, 'workers'), join(folder, 'dispatches')]) {
    mkdirSync(dir, { recursive: true })
  }
  const save = (file, value) => writeFileSync(join(folder, file + '.json'), JSON.stringify(value))
  const bot = {
    id: name, name, folder: name, agent: 'codex', account: 'demo', workers: [],
    boundProject: name, permissionMode: 'ask'
  }
  // In-memory bot ledger (see header): no bot.json file is written.
  globalThis.__mantaTestBots.set(bot.name, bot)
  writeFileSync(join(project, 'project.json'), JSON.stringify({ name, path: project }))
  const identity = {
    botName: name, botId: name, workerName: 'default', agent: 'codex', account: 'demo',
    projectPath: project, workdir: folder, placement: 'current', effectivePlacement: 'current',
    chat: { kind: 'home' }, origin: 'bot', createdAt: '2026-01-01', updatedAt: '2026-01-01'
  }
  const worker = {
    ...identity, id: 'wk', status: 'closed', latestTaskId: 'old', taskCount: 1,
    sessionId: 'sess-1'
  }
  const task = {
    ...identity, workerId: 'wk', id: 'old', task: 'first job', status: 'done',
    createdAt: '2026-01-01', result: 'done', sessionId: 'sess-1'
  }
  save('workers/wk', worker)
  save('dispatches/old', task)
  const launches = []
  const manager = new WorkerManager(() => {})
  manager.runTask = async (botArg, def, instance, record, model, run, brief) => {
    launches.push({ def, instance, record, run, brief })
  }
  const dispatchCount = () =>
    readdirSync(join(folder, 'dispatches')).filter((f) => f.endsWith('.json')).length
  const workerCount = () =>
    readdirSync(join(folder, 'workers')).filter((f) => f.endsWith('.json')).length
  return { manager, bot, worker, task, identity, save, launches, folder, project, dispatchCount, workerCount }
}

const reuseOf = (f, id = 'wk') => f.manager.listWorkers(f.bot.name).find((w) => w.id === id)?.reuse

test('closed-but-retained worker is reusable: same id/workspace, resume planned', async () => {
  const f = makeFixture('retained')
  const reuse = reuseOf(f)
  assert.equal(reuse.state, 'reusable')
  assert.equal(reuse.reusable, true)
  assert.equal(reuse.sessionContext, 'resume-planned')
  assert.match(reuse.next, /send --to worker:wk/)
  const sent = await f.manager.sendToWorker(f.bot, 'wk', 'follow up')
  assert.equal(sent.workerId, 'wk')
  assert.equal(sent.workdir, f.worker.workdir)
  assert.equal(sent.resumeSessionId, 'sess-1')
  assert.equal(f.launches.length, 1)
  assert.equal(f.launches[0].record.resumeSessionId, 'sess-1')
})

test('released worker reuses the workspace with a fresh planned context', async () => {
  const f = makeFixture('released')
  const { sessionId, ...rest } = f.worker
  f.save('workers/wk', { ...rest, releasedAt: '2026-01-02' })
  const reuse = reuseOf(f)
  assert.equal(reuse.state, 'reusable')
  assert.equal(reuse.sessionContext, 'fresh')
  assert.match(reuse.reason, /released/)
  const sent = await f.manager.sendToWorker(f.bot, 'wk', 'follow up')
  assert.equal(sent.workerId, 'wk')
  assert.equal(sent.resumeSessionId, undefined)
})

test('discarded, auto-cleaned, missing-workdir and other-project workers refuse before any task exists', async () => {
  const cases = [
    {
      name: 'discarded',
      change: { status: 'discarded' },
      state: 'discarded',
      pattern: /discarded/
    },
    {
      name: 'cleaned',
      change: { worktreeCleanedAt: '2026-01-03', branch: 'manta/bot/wk' },
      state: 'worktree-cleaned',
      pattern: /auto-cleaned/
    },
    {
      name: 'missing',
      change: { workdir: join(home, 'bots', 'missing', 'gone') },
      state: 'workdir-missing',
      pattern: /no longer exists/
    },
    {
      name: 'otherproject',
      change: { projectPath: join(home, 'elsewhere') },
      state: 'project-changed',
      pattern: /different project/
    }
  ]
  for (const { name, change, state, pattern } of cases) {
    const f = makeFixture(name)
    f.save('workers/wk', { ...f.worker, ...change })
    const reuse = reuseOf(f)
    assert.equal(reuse.state, state, name)
    assert.equal(reuse.reusable, false, name)
    assert.equal(reuse.sessionContext, 'none', name)
    const before = f.dispatchCount()
    await assert.rejects(f.manager.sendToWorker(f.bot, 'wk', 'follow up'), (err) => {
      assert.match(err.message, pattern)
      assert.match(err.message, /Nothing was sent/)
      return true
    })
    assert.equal(f.dispatchCount(), before, `${name}: no task record may be created`)
    assert.equal(f.launches.length, 0, name)
  }
})

test('busy and gate-blocked workers report why, with the conditional next step', async () => {
  const f = makeFixture('blockedstates')
  // Busy: a running record with a live run registered.
  f.save('workers/wk', { ...f.worker, id: 'wk-busy', status: 'running', latestTaskId: 'busy1' })
  f.save('dispatches/busy1', { ...f.task, id: 'busy1', workerId: 'wk-busy', status: 'running' })
  f.manager.liveRuns.set(`${f.bot.name}/busy1`, { control: { coordinator: 'x' } })
  const busy = reuseOf(f, 'wk-busy')
  assert.equal(busy.state, 'busy')
  assert.equal(busy.reusable, false)
  assert.match(busy.next, /wait for task busy1/)
  // Gate-blocked on the retained worker.
  f.save('workers/wk', f.worker)
  const gate = f.manager.createGate(f.bot, { workerId: 'wk', question: 'Which draft?' })
  const gated = reuseOf(f)
  assert.equal(gated.state, 'gate-blocked')
  assert.match(gated.reason, /Which draft/)
  assert.match(gated.next, new RegExp(`gate-resolve --gate ${gate.id}`))
})

test('actual session outcome is classified from planned vs provider-named handle', () => {
  assert.equal(sessionContextOutcome('sess-1', 'sess-1'), 'resumed')
  assert.equal(sessionContextOutcome('sess-1', 'sess-2'), 'fresh-after-expired')
  assert.equal(sessionContextOutcome(undefined, 'sess-2'), 'fresh')
  assert.equal(sessionContextOutcome('sess-1', undefined), undefined)
  assert.equal(sessionContextOutcome(undefined, undefined), undefined)
})

test('--retry-of on a retained source makes a NEW worker, same workspace, fresh session', async () => {
  const f = makeFixture('retryretained')
  const { worker, task } = await f.manager.startWorker(f.bot, {
    workerName: 'default', task: 'redo it', origin: 'bot', retryOf: 'old'
  })
  assert.notEqual(worker.id, 'wk')
  assert.equal(task.retryOf, 'old')
  assert.equal(task.workdir, f.worker.workdir)
  assert.equal(task.resumeSessionId, undefined)
  assert.equal(f.launches[0].record.resumeSessionId, undefined)
})

test('an irreconcilable dedicated tree is not reusable, and send refuses before any task exists (#133)', async () => {
  const f = makeFixture('irreconcilable')
  const treeId = 'wk-20260101000000-aaaa'
  const workdir = join(home, 'worktrees', f.bot.id, treeId)
  mkdirSync(workdir, { recursive: true })
  // The stamped tree id and the branch disagree, and no retry
  // lineage can prove ownership: the workspace cannot be reused.
  f.save('workers/wk-20260102000000-bbbb', {
    ...f.worker, id: 'wk-20260102000000-bbbb', effectivePlacement: 'worktree',
    workdir, branch: `manta/${f.bot.folder}/wk-99990101000000-cccc`, repoRoot: f.project
  })
  const reuse = f.manager.listWorkers(f.bot.name).find((w) => w.id === 'wk-20260102000000-bbbb')?.reuse
  assert.equal(reuse.state, 'unavailable')
  assert.equal(reuse.reusable, false)
  assert.equal(reuse.sessionContext, 'none')
  assert.match(reuse.reason, /cannot be verified/)
  const before = f.dispatchCount()
  await assert.rejects(
    f.manager.sendToWorker(f.bot, 'wk-20260102000000-bbbb', 'follow up'),
    (err) => {
      assert.match(err.message, /cannot be verified/)
      assert.match(err.message, /Nothing was sent/)
      return true
    }
  )
  assert.equal(f.dispatchCount(), before, 'no task record may be created')
  assert.equal(f.launches.length, 0)
})

test('workerTreeId traces a retry worker back to the stamped tree owner by validated hops (#133)', async () => {
  const f = makeFixture('treetrace')
  const treeId = 'wk-20260101000000-aaaa'
  const retryId = 'wk-20260102000000-bbbb'
  const workdir = join(home, 'worktrees', f.bot.id, treeId)
  const branch = `manta/${f.bot.folder}/${treeId}`
  const treeFields = {
    projectPath: f.project, workdir, branch, repoRoot: f.project,
    effectivePlacement: 'worktree', chat: { kind: 'home' }
  }
  f.save('workers/src', { ...f.identity, ...treeFields, id: treeId, status: 'closed', taskCount: 1, latestTaskId: 'old' })
  f.save('dispatches/old', { ...f.identity, ...treeFields, workerId: treeId, id: 'old', task: 'first', status: 'failed', createdAt: '2026-01-01' })
  f.save('workers/wk', { ...f.identity, ...treeFields, id: retryId, status: 'closed', taskCount: 1, latestTaskId: 'retry1' })
  f.save('dispatches/retry1', { ...f.identity, ...treeFields, workerId: retryId, id: 'retry1', task: 'redo', status: 'failed', createdAt: '2026-01-02', retryOf: 'old' })
  const retryWorker = JSON.parse(readFileSync(join(f.folder, 'workers/wk.json'), 'utf8'))
  assert.equal(f.manager.workerTreeId(f.bot, retryWorker), treeId)
  // An unproven hop (a different project on the parent record)
  // stops the trace: no owner is claimed.
  f.save('dispatches/old', { ...f.identity, ...treeFields, workerId: treeId, id: 'old', task: 'first', status: 'failed', createdAt: '2026-01-01', projectPath: join(home, 'elsewhere') })
  assert.equal(f.manager.workerTreeId(f.bot, retryWorker), undefined)
})

test('--retry-of refuses while the source workspace still runs a newer task (#133)', async () => {
  const f = makeFixture('retrybusy')
  // The retried dispatch settled, but the source worker has since
  // started newer work in the same workspace: retrying would run
  // two tasks in one tree.
  f.save('dispatches/newer', { ...f.task, id: 'newer', status: 'running', createdAt: '2026-01-02', finishedAt: undefined })
  const workersBefore = f.workerCount()
  const dispatchesBefore = f.dispatchCount()
  assert.throws(
    () => f.manager.startWorker(f.bot, { workerName: 'default', task: 'redo', origin: 'bot', retryOf: 'old' }),
    /still in use/
  )
  assert.equal(f.workerCount(), workersBefore)
  assert.equal(f.dispatchCount(), dispatchesBefore)
  assert.equal(f.launches.length, 0)
})

test('--retry-of on a discarded/cleaned source refuses before creating a worker or task', async () => {
  for (const [name, change, pattern] of [
    ['retrydiscarded', { status: 'discarded' }, /discarded/],
    ['retrycleaned', { worktreeCleanedAt: '2026-01-03', branch: 'manta/bot/wk' }, /--retry-of cannot reuse/]
  ]) {
    const f = makeFixture(name)
    f.save('workers/wk', { ...f.worker, ...change })
    const workersBefore = f.workerCount()
    const dispatchesBefore = f.dispatchCount()
    assert.throws(
      () => f.manager.startWorker(f.bot, { workerName: 'default', task: 'redo', origin: 'bot', retryOf: 'old' }),
      pattern
    )
    assert.equal(f.workerCount(), workersBefore, name)
    assert.equal(f.dispatchCount(), dispatchesBefore, name)
    assert.equal(f.launches.length, 0, name)
  }
})

// ---------------------------------------------------------------------------
// CLI rendering against an in-test IPC mock. The copy executed here
// is cli/manta.mjs verbatim except two seams (asserted below):
// bot resolution reads the mock ledger id from the env instead of
// scanning bot.json files, and rpc() answers from
// <MANTA_HOME>/ipc-fixture.json (method -> result) instead of the
// unix socket. Sandboxes that refuse socket/bot.json creation can
// therefore run this suite unchanged; the real socket transport
// stays covered by bot-cli.test.mjs against the unmodified CLI.
// ---------------------------------------------------------------------------

function cliWithIpcMock(source) {
  const resolveStart = source.indexOf('function resolveBotId(flags) {')
  const agentStart = source.indexOf('/** The agent of an already resolved bot')
  assert.notEqual(resolveStart, -1, 'CLI seam: resolveBotId not found')
  assert.notEqual(agentStart, -1, 'CLI seam: botAgentById boundary not found')
  let out =
    source.slice(0, resolveStart) +
    [
      'function resolveBotId(flags) {',
      '  // [test IPC mock] identity from the mock ledger env, never bot.json files.',
      '  return process.env.MANTA_BOT_ID',
      '}',
      '',
      'function requestedBotId(flags) {',
      '  return process.env.MANTA_BOT_ID',
      '}',
      ''
    ].join('\n') +
    source.slice(agentStart)
  const rpcStart = out.indexOf('/** One request to the app')
  const headStart = out.indexOf('\nfunction head(')
  assert.notEqual(rpcStart, -1, 'CLI seam: rpc boundary not found')
  assert.notEqual(headStart, -1, 'CLI seam: head boundary not found')
  out =
    out.slice(0, rpcStart) +
    [
      '/** One request to the app; [test IPC mock] answered from ipc-fixture.json. */',
      'async function rpc(method, params) {',
      "  const fixture = JSON.parse(readFileSync(join(MANTA_HOME, 'ipc-fixture.json'), 'utf8'))",
      '  if (!(method in fixture)) throw new Error(`Test IPC mock has no fixture for ${method}.`)',
      '  return fixture[method]',
      '}',
      ''
    ].join('\n') +
    out.slice(headStart + 1)
  assert.ok(!out.includes('connect(SOCKET_PATH)'), 'CLI seam: real socket transport leaked into the mock copy')
  return out
}

async function cliFixture(t) {
  const cliHome = mkdtempSync(join(process.cwd(), '.reuse-cli-'))
  t.after(() => rmSync(cliHome, { recursive: true, force: true }))
  const mockCli = join(cliHome, 'cli-mock.mjs')
  writeFileSync(mockCli, cliWithIpcMock(readFileSync(resolve('cli/manta.mjs'), 'utf8')))
  const run = (...args) =>
    promisify(execFile)(process.execPath, [mockCli, ...args], {
      env: { ...process.env, MANTA_HOME: cliHome, MANTA_BOT_ID: 'bot-1' },
      cwd: cliHome
    })
  return {
    run,
    setHandler: (resultsByMethod) =>
      writeFileSync(join(cliHome, 'ipc-fixture.json'), JSON.stringify(resultsByMethod))
  }
}

test('CLI worker-list prints reuse state, reason and conditional next per worker', async (t) => {
  const { run, setHandler } = await cliFixture(t)
  setHandler({ 'worker.list': {
    workers: [
      {
        id: 'wk1', status: 'closed', workerName: 'default', agent: 'codex', account: 'demo',
        taskCount: 2, workdir: '/w1',
        lastTask: { id: 't1', status: 'done', task: 'job' },
        reuse: {
          state: 'reusable', reusable: true, sessionContext: 'resume-planned',
          reason: 'same worker and workspace',
          next: 'manta orchestration send --to worker:wk1 --body "<follow-up brief>"'
        }
      },
      {
        id: 'wk2', status: 'discarded', workerName: 'default', agent: 'codex', account: 'demo',
        taskCount: 1, workdir: '/w2',
        lastTask: { id: 't2', status: 'done', task: 'job' },
        reuse: {
          state: 'discarded', reusable: false, sessionContext: 'none',
          reason: 'discarded — its worktree and branch were removed',
          next: 'manta orchestration worker-start --spec "<brief>"'
        }
      }
    ]
  } })
  const { stdout } = await run('orchestration', 'worker-list')
  assert.match(stdout, /wk1\s+closed.*reuse: reusable — same worker\/workspace; provider-session resume planned/)
  assert.match(stdout, /next: manta orchestration send --to worker:wk1/)
  assert.match(stdout, /wk2\s+discarded.*reuse: not reusable \(discarded\) — discarded/)
})

test('CLI send receipt states planned resume without claiming acceptance', async (t) => {
  const { run, setHandler } = await cliFixture(t)
  setHandler({ 'worker.send': {
    id: 't3', status: 'running', workdir: '/w1', origin: 'bot', resumeSessionId: 'sess-1'
  } })
  const { stdout } = await run('orchestration', 'send', '--to', 'worker:wk1', '--body', 'next brief')
  assert.match(stdout, /Sent to worker wk1 \(same worker id and workspace\)/)
  assert.match(stdout, /resuming the stored session is PLANNED/)
  assert.match(stdout, /does not prove the provider accepted it/)
})

test('CLI start receipt distinguishes --retry-of (new worker, fresh session) from send', async (t) => {
  const { run, setHandler } = await cliFixture(t)
  setHandler({ 'worker.start': {
    worker: { id: 'wk-new', workerName: 'default', agent: 'codex', account: 'demo', origin: 'bot' },
    task: { id: 't4', status: 'running', workdir: '/w1', retryOf: 't1' }
  } })
  const { stdout } = await run('orchestration', 'worker-start', '--spec', 'redo', '--retry-of', 't1')
  assert.match(stdout, /Started worker wk-new/)
  assert.match(stdout, /Retry \(--retry-of t1\): new worker wk-new.*FRESH provider session/)
  assert.match(stdout, /does not keep the original worker id/)
})

test('CLI worker-read prints the actual outcome: a different session is not a resume and asserts no cause', async (t) => {
  const { run, setHandler } = await cliFixture(t)
  setHandler({ 'worker.read': {
    worker: {
      id: 'wk1', workerName: 'default', agent: 'codex', account: 'demo', status: 'closed',
      workdir: '/w1', branch: 'manta/bot/wk1',
      reuse: {
        state: 'reusable', reusable: true, sessionContext: 'resume-planned',
        next: 'manta orchestration send --to worker:wk1 --body "<follow-up brief>"'
      }
    },
    tasks: [{
      id: 't9', status: 'done', task: 'do it', result: 'done',
      resumeSessionId: 'sess-1', sessionContext: 'fresh-after-expired'
    }]
  } })
  const { stdout } = await run('orchestration', 'worker-read', '--worker', 'wk1')
  assert.match(stdout, /Reuse: reusable/)
  assert.match(stdout, /FRESH in a different session — the planned session was not continued/)
  assert.match(stdout, /not carried over/)
  assert.match(stdout, /does not say why/)
  // A changed session id alone must not be displayed as proven expiry.
  assert.doesNotMatch(stdout, /expired/i)
})

test('CLI worker-read distinguishes a running planned resume from a settled unconfirmed one', async (t) => {
  const { run, setHandler } = await cliFixture(t)
  const worker = {
    id: 'wk1', workerName: 'default', agent: 'codex', account: 'demo', status: 'closed',
    workdir: '/w1', branch: 'manta/bot/wk1',
    reuse: {
      state: 'reusable', reusable: true, sessionContext: 'resume-planned',
      next: 'manta orchestration send --to worker:wk1 --body "<follow-up brief>"'
    }
  }
  // Still running: the session has genuinely not been opened yet.
  setHandler({ 'worker.read': {
    worker,
    tasks: [{ id: 't-run', status: 'running', task: 'doing it', resumeSessionId: 'sess-1' }]
  } })
  let { stdout } = await run('orchestration', 'worker-read', '--worker', 'wk1')
  assert.match(stdout, /resume planned; outcome not yet recorded \(the run has not opened its session yet\)/)
  // Settled failed with no recorded outcome: the run is over, so
  // "not yet" would be wrong — the context is simply unconfirmed.
  setHandler({ 'worker.read': {
    worker,
    tasks: [{
      id: 't-failed', status: 'failed', task: 'tried it', resumeSessionId: 'sess-1',
      errorMessage: 'provider unavailable'
    }]
  } })
  ;({ stdout } = await run('orchestration', 'worker-read', '--worker', 'wk1'))
  assert.match(stdout, /resume was planned, but this task settled without recording an outcome/)
  assert.match(stdout, /treat the provider context as unconfirmed/)
  assert.doesNotMatch(stdout, /has not opened its session yet/)
  assert.doesNotMatch(stdout, /outcome not yet recorded/)
})
