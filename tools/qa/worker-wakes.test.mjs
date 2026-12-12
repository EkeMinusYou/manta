// node --test tools/qa/worker-wakes.test.mjs
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  input: ['src/main/sessions.ts', 'src/main/workers.ts', 'src/main/journal.ts'],
  platform: 'node',
  external: ['electron', '@anthropic-ai/claude-agent-sdk']
})
await bundle.write({ dir: bundleDir, format: 'cjs', entryFileNames: '[name].cjs' })
await bundle.close()
const { SessionManager } = (await import(join(bundleDir, 'sessions.cjs'))).default
const { workerWakeText } = (await import(join(bundleDir, 'workers.cjs'))).default
const { loadSendQueue, loadJournal } = (await import(join(bundleDir, 'journal.cjs'))).default
const worker = { id: 'wk', workerName: 'default' }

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
      env: { ...process.env, MANTA_BOT_ID: bot.id }
    })
    assert.ok(stdout.includes('task ' + task.id + ' ('))
    assert.ok(stdout.includes(long))
    assert.match(stdout, /next: manta orchestration send --to worker:wk /)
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
      env: { ...process.env, MANTA_BOT_ID: bot.id, MANTA_WORKER_ID: '' }
    })
    assert.match(stdout, /end your turn\. Do not poll/)
    assert.doesNotMatch(stdout, /next: manta orchestration (worker-read|gate-list)/)
  }
})
