// node --test tools/qa/worker-wakes.test.mjs
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { promisify } from 'node:util'
import { rolldown } from 'rolldown'

// Keep the Unix socket short, but resolve bundled dependencies from the repo.
const home = mkdtempSync('/tmp/manta-wake-')
const bundleDir = mkdtempSync(join(process.cwd(), '.wake-test-'))
const originalHome = process.env.MANTA_HOME
process.env.MANTA_HOME = home
after(() => {
  if (originalHome === undefined) delete process.env.MANTA_HOME
  else process.env.MANTA_HOME = originalHome
  rmSync(bundleDir, { recursive: true, force: true })
  rmSync(home, { recursive: true, force: true })
})
const bundle = await rolldown({
  input: ['src/main/sessions.ts', 'src/main/workers.ts', 'src/main/journal.ts', 'src/main/worker-git.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk']
})
await bundle.write({ dir: bundleDir, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const { SessionManager, botInstructions } = (await import(join(bundleDir, 'sessions.cjs'))).default
const { localCommitInstruction } = (await import(join(bundleDir, 'worker-git.cjs'))).default
const { workerWakeText, workerBriefText } = (await import(join(bundleDir, 'workers.cjs'))).default
const { loadSendQueue, loadJournal } = (await import(join(bundleDir, 'journal.cjs'))).default
const worker = { id: 'wk', workerName: 'default' }

// The mock socket and its CLI must share the fixture bot's identity even
// when this suite was launched inside another Manta worker.
function fixtureEnv(bot) {
  return {
    ...process.env, MANTA_BOT_ID: bot.id, MANTA_SESSION_BOT_ID: bot.id,
    MANTA_WORKER_ID: '', MANTA_TASK_ID: '', MANTA_COORDINATOR: '', MANTA_LOOK_RUN: ''
  }
}

function fixture(name) {
  const bot = { id: name, name }
  mkdirSync(join(home, 'bots', name), { recursive: true })
  const sent = []
  const events = []
  const manager = new SessionManager((_, event) => events.push(event))
  manager.getSession = () => ({ send: (text) => sent.push(text) })
  const wake = (taskId, id = 'wk') => manager.send(bot, taskId, {
    worker: { id, name: 'default', taskId }
  })
  return { bot, manager, sent, events, wake }
}

test('restart drains five reports around an owner message in order without losing provenance', () => {
  const first = fixture('burst')
  first.manager.stateFor(first.bot).busy = true
  first.wake('a')
  first.wake('b')
  first.manager.send(first.bot, 'owner')
  first.wake('c')
  first.wake('d', 'other')
  first.wake('e')
  const { manager, bot, sent, events, wake } = fixture('burst')
  wake('b')
  assert.equal(loadSendQueue(bot.name).items.length, 6)
  for (let i = 0; i < 3; i++) {
    manager.stateFor(bot).busy = false
    manager.syncQueue(bot)
  }
  assert.deepEqual(sent, ['a\nb', 'owner', 'c\nd\ne'])
  assert.deepEqual(loadSendQueue(bot.name).items, [])
  const users = loadJournal(bot.name).filter((row) => row.role === 'user')
  assert.deepEqual(users.map((row) => row.workerWakeTaskId), ['a', 'b', undefined, 'c', 'd', 'e'])
  assert.deepEqual(users.map((row) => row.workerWakeId), ['wk', 'wk', undefined, 'wk', 'other', 'wk'])
  assert.deepEqual(events.filter((e) => e.type === 'user_message').map((e) => e.text),
    ['a', 'b', 'owner', 'c', 'd', 'e'])
  assert.equal(new Set(users.map((row) => row.turnId)).size, 3)
})

test('a held queue stays held and long legacy messages stay intact', () => {
  const { manager, bot, sent, wake } = fixture('held')
  manager.stateFor(bot).busy = true
  manager.send(bot, 'draft')
  manager.stop(bot)
  manager.send(bot, 'x'.repeat(2000), { worker: { id: 'wk', name: 'default' } })
  wake('next')
  wake('last')
  assert.deepEqual(sent, [])
  manager.stateFor(bot).busy = false
  manager.syncQueue(bot)
  assert.deepEqual(sent, ['x'.repeat(2000)])
  manager.stateFor(bot).busy = false
  manager.syncQueue(bot)
  assert.deepEqual(sent, ['x'.repeat(2000), 'next\nlast'])
  assert.equal(loadSendQueue(bot.name).held, true)
  assert.deepEqual(loadSendQueue(bot.name).items.map((item) => item.text), ['draft'])
  manager.stateFor(bot).busy = false
  manager.releaseQueue(bot)
  assert.deepEqual(sent, ['x'.repeat(2000), 'next\nlast', 'draft'])
})

test('compact pointers retrieve exact earlier results and errors through the CLI', async (t) => {
  const { bot } = fixture('cli')
  writeFileSync(join(home, 'bots', bot.name, 'bot.json'), JSON.stringify(bot))
  const long = 'report'.repeat(2000)
  const resultFile = join(home, 'result.md')
  writeFileSync(resultFile, long)
  const tasks = [
    { id: 'inline', status: 'done', result: long },
    { id: 'file', status: 'done', resultFile },
    { id: 'error', status: 'failed', errorMessage: long },
    { id: 'new', status: 'running' }
  ]
  const server = createServer((socket) => socket.once('data', () => {
    socket.end(JSON.stringify({ ok: true, result: { worker, tasks } }) + '\n')
  }))
  server.listen(join(home, 'manta.sock'))
  t.after(() => server.close())
  await once(server, 'listening')
  for (const task of tasks.slice(0, 3)) {
    const text = workerWakeText(worker, task)
    assert.ok(text.length < 200)
    assert.ok(text.includes(task.status))
    const args = text.split('Read: manta ')[1].split(' ')
    const { stdout } = await promisify(execFile)(process.execPath, ['cli/manta.mjs', ...args], {
      env: fixtureEnv(bot)
    })
    assert.ok(stdout.includes('task ' + task.id + ' ('))
    assert.ok(stdout.includes(long))
    assert.match(stdout, /Only if more work is needed: manta orchestration send --to worker:wk /)
  }
})

test('parent receipts end worker and gate waits without asking for a poll', async (t) => {
  const { bot } = fixture('receipts')
  writeFileSync(join(home, 'bots', bot.name, 'bot.json'), JSON.stringify(bot))
  const task = { id: 'task', status: 'running', workdir: '/fixture' }
  const gate = { id: 'gate', workerId: worker.id, question: 'Decision?' }
  const server = createServer(socket => socket.once('data', data => {
    const { method, params } = JSON.parse(data)
    const result = method === 'worker.start' ? { worker, task, gate: params.gate && gate }
      : method === 'worker.send' ? task : gate
    socket.end(JSON.stringify({ ok: true, result }) + '\n')
  }))
  server.listen(join(home, 'manta.sock'))
  t.after(() => server.close())
  await once(server, 'listening')
  for (const args of [
    ['worker-start', '--spec', 'check'],
    ['worker-start', '--spec', 'check', '--gate', 'Decision?'],
    ['send', '--to', 'worker:wk', '--body', 'follow up'],
    ['gate-create', '--worker', 'wk', '--question', 'Decision?']
  ]) {
    const { stdout } = await promisify(execFile)(process.execPath, ['cli/manta.mjs', 'orchestration', ...args], {
      env: fixtureEnv(bot)
    })
    assert.match(stdout, /end your turn\. Do not poll/)
    assert.doesNotMatch(stdout, /next: manta orchestration (worker-read|gate-list)/)
  }
})

test('shared Home and side instructions describe actual CLI, delivery and approval limits', () => {
  const { bot } = fixture('instructions')
  const dir = join(home, 'bots', bot.name)
  const soul = 'Owner-authored instructions'
  writeFileSync(join(dir, 'SOUL.md'), soul)
  writeFileSync(join(dir, 'MEMORY.md'), 'owner notes')
  const text = botInstructions({ ...bot, agent: 'codex', workers: [], boundProject: null })
  for (const phrase of [
    soul, 'owner notes', 'report to Home', 'Do not sleep or poll',
    'worker-read --worker <id> --task <task-id>', 'When the owner requests local integration',
    '/integrate-local main <full SHA>', 'never retry it or ask a second time', 'Worker dispatch is unavailable',
    'automation-add', 'does not start a new turn', '--status needs_you --ask'
  ]) assert.ok(text.includes(phrase), phrase)
  assert.doesNotMatch(text, /--results-to|--recommended|--multi|--option |tells you here/)
  assert.equal(readFileSync(join(dir, 'SOUL.md'), 'utf8'), soul)
  assert.equal(readFileSync(join(dir, 'MEMORY.md'), 'utf8'), 'owner notes')
})

test('each worker brief distinguishes host requests from direct Git writes', () => {
  const bot = { ...fixture('brief').bot, maxWorkerDepth: 2 }
  const record = { effectivePlacement: 'worktree', workdir: '/fixture' }
  const marker = 'MANTA_COMMIT_fixture '
  const ticket = localCommitInstruction(marker, ['a.ts'])
  const text = workerBriefText(bot, worker, record, 'change a.ts', ticket)
  assert.match(text, /commit on this dedicated branch yourself only when this task explicitly asks for a commit/)
  assert.match(text, /push this branch only when this task explicitly asks for a push/)
  assert.match(text, /never force-push/)
  assert.doesNotMatch(text, /stage, commit, merge or push yourself/)
  assert.match(text, /Only if explicitly asked.*host commit/)
  assert.match(text, /Owner restriction: \["a.ts"\]/)
  assert.match(text, /pending.*after your turn ends successfully/)
  assert.equal(text.split('\n').filter(line => line.includes(marker)).length, 1)
  assert.ok(text.includes('\n' + marker + '{"message":"short subject"}\n'))
  assert.match(text, /Helper reports go to the bot in Home/)
  assert.ok(text.endsWith('\n\nchange a.ts'))
  const next = workerBriefText(bot, { ...worker, depth: 2 }, record, 'follow up')
  assert.match(next, /unavailable for this task.*Never reuse/)
  assert.doesNotMatch(next, /MANTA_COMMIT_|worker-start/)
  assert.match(next, /gate-create --worker wk .*end this turn without polling/)
  const plain = workerBriefText(bot, worker, { ...record, effectivePlacement: 'current' }, 'plain')
  assert.match(plain, /Do not initialize a Git repository/)
  assert.match(plain, /Do not poll for a receipt/)
  assert.doesNotMatch(plain, /dedicated worktree|host commit|MANTA_COMMIT_/i)
})

test('CLI routes look commands and reports the actual destination for asynchronous work', async t => {
  const { bot } = fixture('destinations')
  writeFileSync(join(home, 'bots', bot.name, 'bot.json'), JSON.stringify(bot))
  const calls = []
  const server = createServer(socket => socket.once('data', data => {
    const { method, params } = JSON.parse(data)
    calls.push({ method, params })
    const result = {
      'bots.lookAround.get': { running: true },
      'bots.suggest': { suggestion: { id: 'suggestion' } },
      'worker.send': { id: 'test', origin: params.body, status: 'running', workdir: '/fixture' },
      'schedules.runNow': { schedules: [{ id: 'a', name: 'test', resultsTo: 'none' }] }
    }[method]
    socket.end(JSON.stringify({ ok: true, result }) + '\n')
  }))
  server.listen(join(home, 'manta.sock'))
  t.after(() => server.close())
  await once(server, 'listening')
  async function run(args, extra) {
    const env = { ...fixtureEnv(bot), ...extra }
    return (await promisify(execFile)(process.execPath, ['cli/manta.mjs', ...args], { env })).stdout
  }
  const args = ['bot', 'suggest', '--title', 'check', '--why', 'now', '--ask', 'please check']
  await assert.rejects(run(args), /active look-around run/)
  assert.equal(calls.length, 0)
  assert.match(await run(args, { MANTA_LOOK_RUN: 'live' }), /Suggested suggestion/)
  assert.deepEqual(calls[0], { method: 'bots.suggest', params: {
    botId: bot.id, lookRunId: 'live', title: 'check', why: 'now', ask: 'please check'
  } })
  assert.equal(JSON.parse(await run(['bot', 'look-around', '--json'])).running, true)
  const send = ['orchestration', 'send', '--to', 'worker:wk', '--body']
  assert.match(await run([...send, 'ui']), /No automatic Home wake/)
  assert.match(await run([...send, 'bot'], { MANTA_WORKER_ID: 'parent' }), /bot in Home.*Do not poll/)
  const sha = 'a'.repeat(40)
  await run([...send, '/integrate-local main ' + sha], { MANTA_COORDINATOR: 'home' })
  assert.deepEqual(calls.at(-1), { method: 'worker.send', params: {
    botId: bot.id, workerId: 'wk', coordinator: 'home', interrupt: false,
    body: '/integrate-local main ' + sha
  } })
  const receipt = await run(['orchestration', 'automation-run', '--id', 'a'])
  assert.match(receipt, /Results stay in the run thread.*Do not poll/)
  assert.doesNotMatch(receipt, /automation-list/)
})
