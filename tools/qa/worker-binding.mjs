// Run from the repository root with node --test tools/qa/worker-binding.mjs.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createJiti } from 'jiti'

function fixture(t, plain = false) {
  const home = mkdtempSync(join(realpathSync('/tmp'), 'manta-worker-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  // Keep Git discovery inside this fixture even for the plain folder.
  process.env.GIT_CEILING_DIRECTORIES = home
  process.env.MANTA_HOME = home
  process.env.MANTA_BOT_ID = 'test-bot'
  delete process.env.MANTA_WORKER_ID
  delete process.env.MANTA_TASK_ID
  process.env.PATH = home + ':' + process.env.PATH
  // Record the actual launch directory and stop before any provider traffic.
  writeFileSync(join(home, 'codex'), '#!/bin/sh\nread -r line\npwd > launched\nexit 1\n', { mode: 0o755 })
  const electron = join(home, 'electron.cjs')
  writeFileSync(electron, 'module.exports = {}')
  const load = createJiti(import.meta.url, { fsCache: false, alias: { electron } })
  const { WorkerManager } = load('../../src/main/workers.ts')
  const { OrchestrationServer } = load('../../src/main/orchestration-server.ts')
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const repo = join(home, 'repo')
  mkdirSync(repo)
  if (!plain) {
    git(repo, 'init', '-q')
    git(repo, '-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '--no-gpg-sign', '-qm', 'seed', '--allow-empty')
  }
  function save(path, value) {
    const dir = join(home, path)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, path.startsWith('bots/') ? 'bot.json' : 'project.json'), JSON.stringify(value))
  }
  const project = { name: 'bound', displayName: 'Bound Project', path: repo, kind: plain ? 'folder' : 'git' }
  save('projects/bound', project)
  save('projects/other', { name: 'other', path: home })
  const bot = {
    name: 'Manta Developer', id: 'test-bot', folder: 'original-slug', agent: 'codex',
    account: 'fixture', workers: [], boundProject: 'bound'
  }
  const saveBot = () => save('bots/original-slug', bot)
  saveBot()
  let settled = Promise.withResolvers()
  const hooks = {}
  const workers = new WorkerManager((_, task) => {
    if (task.status !== 'running') settled.resolve(task)
  }, hooks)
  const server = new OrchestrationServer(workers)
  return {
    load, hooks, workers, home, server, bot, saveBot, save, repo, project, git,
    get settled() { return settled.promise },
    reset() { settled = Promise.withResolvers() }
  }
}

test('host prepares a worktree after setup failure', { timeout: 30000 }, async (t) => {
  const f = fixture(t)
  const { server, bot, save, repo, project } = f
  const start = retryOf => server.dispatch({
    method: 'worker.start', params: { botId: bot.id, spec: 'test', retryOf }
  })
  // A failed worktree add settles a task but has prepared no workspace.
  const send = workerId => server.dispatch({
    method: 'worker.send', params: { botId: bot.id, workerId, body: 'try again' }
  })
  const run = async start => {
    f.reset()
    await start()
    const result = await f.settled
    assert.equal(existsSync(join(repo, 'launched')), false, 'agent launched in original checkout')
    return result
  }
  save('projects/bound', { ...project, worktreeBaseRef: 'missing-base' })
  const failed = await run(() => start())
  assert.equal(failed.status, 'failed')
  assert.match(failed.errorMessage, /missing-base/)
  assert.match((await run(() => send(failed.workerId))).errorMessage, /missing-base/)
  assert.match((await run(() => start(failed.id))).errorMessage, /missing-base/)
  save('projects/bound', project)
  const recovered = await run(() => send(failed.workerId))
  assert.equal(recovered.effectivePlacement, 'worktree')
  assert.equal(readFileSync(join(recovered.workdir, 'launched'), 'utf8').trim(), recovered.workdir)
  const followUp = await run(() => send(failed.workerId))
  assert.equal(followUp.workdir, recovered.workdir)
  assert.equal(followUp.branch, recovered.branch)
  const retry = await run(() => start(failed.id))
  assert.equal(retry.workdir, recovered.workdir)
  const normal = await run(() => start())
  assert.equal(normal.effectivePlacement, 'worktree')
  assert.equal(readFileSync(join(normal.workdir, 'launched'), 'utf8').trim(), normal.workdir)

  const plain = join(f.home, 'plain')
  mkdirSync(plain)
  save('projects/bound', { ...project, path: plain })
  assert.equal((await run(() => start())).status, 'failed')
  assert.equal(existsSync(join(plain, 'launched')), false)
  save('projects/bound', { ...project, path: plain, kind: 'folder' })
  assert.equal((await run(() => start())).effectivePlacement, 'current')
  assert.equal(readFileSync(join(plain, 'launched'), 'utf8').trim(), plain)
})

test('host prepares and commits an explicit worker request without a grant or file list', { timeout: 30000 }, async t => {
  const f = fixture(t)
  const { home, repo, bot, server, git } = f
  const initial = git(repo, 'rev-parse', 'HEAD')
  // The provider simulator only writes its own file and replies on stdio.
  writeFileSync(join(home, 'codex'), `#!${process.execPath}
    const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }))
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line)
      if (id == null) return
      if (method === 'thread/start') {
        if (params.sandbox !== 'workspace-write') process.exit(3)
        return send({ id, result: { thread: { id: 'fixture' } } })
      }
      if (method !== 'turn/start') return send({ id, result: {} })
      const prompt = params.input[0].text
      const marker = prompt.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
      require('node:fs').writeFileSync('result.txt', 'local')
      const text = marker + JSON.stringify({ message: 'fixture' })
      send({ id, result: { turn: { id: 'turn' } } })
      send({ method: 'item/completed', params: { item: { id: 'item', type: 'agentMessage', text } } })
      send({ method: 'turn/completed', params: { turn: { id: 'turn', status: 'completed' } } })
    })
  `)
  await server.dispatch({ method: 'worker.start', params: { botId: bot.id, spec: 'Commit result.txt locally' } })
  const result = await f.settled
  assert.equal(result.status, 'done', result.errorMessage)
  assert.equal(result.resultText, 'Manta local commit ' + git(result.workdir, 'rev-parse', 'HEAD') + '\nresult.txt')
  assert.equal(git(result.workdir, 'show', 'HEAD:result.txt'), 'local')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), initial)
  assert.equal(existsSync(join(repo, 'result.txt')), false)
})

test('worker-start through the CLI, orchestration socket and Git', { timeout: 30000 }, async (t) => {
  const f = fixture(t)
  const { server, bot, saveBot, repo, git } = f
  await server.start()
  t.after(() => server.dispose())
  const cli = (...args) => promisify(execFile)(process.execPath, [
    'cli/manta.mjs', 'orchestration', 'worker-start', '--json', '--spec', 'test', ...args
  ], { timeout: 10000 }).then(({ stdout }) => JSON.parse(stdout))
  const legacy = (project) => server.dispatch({
    method: 'worker.start', params: { botId: bot.id, project, spec: 'test', gate: { question: 'Hold?' } }
  })
  await assert.rejects(cli('--project', 'other'), /no longer supported/)
  await assert.rejects(cli('--worker'), /--worker is required/)
  await assert.rejects(cli('--worker', 'missing'), /Unknown worker/)
  await assert.rejects(legacy('other'), /not available/)
  const { worker, task } = await cli()
  assert.equal(worker.workerName, 'default')
  assert.equal(worker.account, 'fixture')
  const done = await f.settled
  assert.equal(done.branch, 'manta/original-slug/' + worker.id)
  assert.equal(git(done.workdir, 'branch', '--show-current'), done.branch)
  assert.equal(readFileSync(join(done.workdir, 'launched'), 'utf8').trim(), done.workdir)
  f.reset()
  const retry = await cli('--retry-of', task.id)
  assert.equal(retry.worker.workdir, done.workdir)
  assert.equal((await f.settled).branch, done.branch)
  bot.workers = ['default', 'review'].map(name => ({
    name, account: name + '-account', agent: 'codex', placement: 'new-top-level', permissionMode: 'ask'
  }))
  saveBot()
  assert.equal((await cli('--gate', 'Hold?')).worker.account, 'default-account')
  assert.equal((await cli('--worker', 'review', '--gate', 'Hold?')).worker.account, 'review-account')
  for (const selector of ['bound', 'Bound Project', repo]) {
    assert.equal((await legacy(selector)).worker.projectPath, repo)
  }
  bot.boundProject = 'other'
  saveBot()
  await assert.rejects(cli('--retry-of', task.id), /outside the current bound project/)
  bot.boundProject = null
  saveBot()
  await assert.rejects(cli(), /no project bound/)
  await assert.rejects(cli('--retry-of', task.id), /no project bound/)
})

test('Codex home Auto follows the live caller on start and resume without granting commands', { timeout: 30000 }, async t => {
  const f = fixture(t, true)
  const { load, hooks, workers, home, server } = f
  const { SessionManager } = load('../../src/main/sessions.ts')
  const { getBotById } = load('../../src/main/bots.ts')
  const { setChatPermissionChoice, setOrchestrationSettings } = load('../../src/main/settings.ts')
  const bot = getBotById(f.bot.id)
  setChatPermissionChoice('ask')
  setOrchestrationSettings({ coordinatorApproveWorkerPrompts: true })
  const events = []
  const sessions = new SessionManager((_, event) => events.push(event))
  hooks.homeWorkerPermission = bot => sessions.homeWorkerPermission(bot)
  hooks.coordinatorPermission = (bot, context) => sessions.coordinatorPermission(bot, context)
  const contextPath = join(home, 'home-context')
  const trace = join(home, 'wire.jsonl')
  writeFileSync(join(home, 'codex'), `#!${process.execPath}
    const fs = require('node:fs')
    const worker = !!process.env.MANTA_WORKER_ID
    const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }))
    const done = () => send({ method: 'turn/completed', params: { turn: { id: 'turn', status: 'completed' } } })
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params, result } = JSON.parse(line)
      if (id == null) return
      if (id === 'approval') {
        fs.writeFileSync(${JSON.stringify(join(home, 'decision'))}, result.decision)
        return done()
      }
      if (worker && ['thread/start', 'thread/resume', 'turn/start'].includes(method)) {
        const { approvalsReviewer, approvalPolicy, sandbox, sandboxPolicy } = params
        fs.appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ method, approvalsReviewer, approvalPolicy, sandbox, sandboxPolicy }) + '\\n')
      }
      if (method === 'thread/start' || method === 'thread/resume') {
        const approvalsReviewer = fs.existsSync(${JSON.stringify(join(home, 'mismatch'))}) ? 'user' : params.approvalsReviewer
        return send({ id, result: { approvalsReviewer, thread: { id: 'fixture' } } })
      }
      if (method !== 'turn/start') return send({ id, result: {} })
      send({ id, result: { turn: { id: 'turn' } } })
      if (!worker) return fs.writeFileSync(${JSON.stringify(contextPath)}, process.env.MANTA_COORDINATOR)
      if (params.input[0].text.endsWith('ask owner')) {
        return send({ id: 'approval', method: 'item/commandExecution/requestApproval',
          params: { command: 'fixture command', reason: 'needs owner' } })
      }
      done()
    })
  `)
  sessions.setPermissionChoice(bot, 'auto')
  const session = sessions.getSession(bot)
  t.after(() => session.dispose())
  session.send('test')
  for (let i = 0; !existsSync(contextPath) && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20))
  const coordinator = readFileSync(contextPath, 'utf8')
  assert.ok(coordinator)
  assert.equal(sessions.coordinatorPermission(bot, coordinator), 'auto')
  assert.equal(workers.resolveWorkerDef(bot, '', 'unknown').permissionMode, 'ask')
  assert.equal(workers.resolveWorkerDef(bot, '', coordinator).permissionMode, 'auto')
  const explicit = { ...bot, workers: [{ ...workers.defaultWorkerDef(bot), permissionMode: 'ask' }] }
  assert.equal(workers.resolveWorkerDef(explicit, '', coordinator).permissionMode, 'ask')
  const homeAnswer = session.handleCommandApproval({ itemId: 'test', command: 'fixture command' })
  const homePrompt = events.find(event => event.type === 'approval_request')
  assert.equal(homePrompt.alwaysAllowLabel, undefined)
  session.respondApproval(homePrompt.requestId, 'deny')
  assert.deepEqual(await homeAnswer, { decision: 'decline' })
  const params = { botId: bot.id, coordinator }
  const { worker } = await server.dispatch({ method: 'worker.start', params: { ...params, spec: 'test' } })
  assert.equal((await f.settled).status, 'done')
  const prompt = Promise.withResolvers()
  let offered = false
  hooks.onPrompt = p => prompt.resolve(p)
  hooks.onPromptForCoordinator = () => { offered = true }
  f.reset()
  const follow = body => server.dispatch({ method: 'worker.send', params: { ...params, workerId: worker.id, body } })
  await follow('ask owner')
  const parked = await Promise.race([prompt.promise, f.settled])
  assert.equal(parked.kind, 'approval')
  assert.equal(parked.alwaysAllowLabel, undefined)
  const parentContext = [...workers.liveRuns.values()][0].control.coordinator
  assert.equal(workers.resolveWorkerDef(bot, '', parentContext).permissionMode, 'auto')
  assert.equal(workers.resolveWorkerDef({ ...bot, account: 'another' }, '', parentContext).permissionMode, 'ask')
  assert.equal(offered, false)
  const status = () => workers.listWorkers(bot.name).find(w => w.id === worker.id).approvalMode
  assert.deepEqual(status(), { active: 'auto', next: 'auto' })
  sessions.setPermissionChoice(bot, 'ask')
  assert.deepEqual(status(), { active: 'auto', next: 'ask' })
  assert.equal(sessions.activeCodexMode(bot), 'auto')
  assert.equal(sessions.homeWorkerPermission({ ...bot, id: 'other' }), undefined)
  assert.equal(sessions.homeWorkerPermission({ ...bot, account: 'other' }), undefined)
  assert.equal(workers.listPendingPrompts(bot.name)[0].requestId, parked.requestId)
  assert.equal(workers.resolveWorkerDef(bot, '', parentContext).permissionMode, 'auto')
  assert(!existsSync(join(home,'decision')))
  const { updateBotWorkerLimit } = load('../../src/main/bots.ts')
  updateBotWorkerLimit(bot.id, 'maxConcurrentWorkers', 1)
  await assert.rejects(server.dispatch({ method: 'worker.start', params: {
    ...params, spec: 'blocked', maxConcurrentWorkers: 16
  } }), /up to 1/)
  assert.equal(workers.listPendingPrompts(bot.name)[0].requestId, parked.requestId)
  updateBotWorkerLimit(bot.id, 'maxConcurrentWorkers', null)
  const requestId = parked.requestId
  await assert.rejects(server.dispatch({ method: 'worker.promptAnswer', params: {
    botId: bot.id, requestId, decision: 'allow'
  }}), /Only the owner/)
  assert.equal(workers.respondApproval(requestId, 'allow_always'), false)
  assert.equal(workers.respondApproval(requestId, 'deny'), true)
  assert.equal((await f.settled).status, 'done')
  assert.equal(readFileSync(join(home, 'decision'), 'utf8'), 'decline')
  assert.equal(workers.resolveWorkerDef(bot, '', parentContext).permissionMode, 'ask')
  const wire = () => readFileSync(trace, 'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(wire().map(x => x.method), ['thread/start', 'turn/start', 'thread/resume', 'turn/start'])
  for (const row of wire()) {
    assert.equal(row.approvalPolicy, 'on-request')
    assert.equal(row.approvalsReviewer, 'auto_review')
    assert.equal(row.sandbox, row.method === 'turn/start' ? undefined : 'workspace-write')
    assert.equal(row.sandboxPolicy, undefined)
  }
  f.reset()
  const second = Promise.withResolvers()
  hooks.onPrompt = p => second.resolve(p)
  await follow('ask owner')
  const ask = await second.promise
  assert.deepEqual(status(), { active: 'ask', next: 'ask' })
  assert.equal(wire().at(-1).approvalsReviewer, 'user')
  sessions.setPermissionChoice(bot, 'auto')
  assert.deepEqual(status(), { active: 'ask', next: 'auto' })
  assert.equal(workers.listPendingPrompts(bot.name)[0].requestId, ask.requestId)
  assert.equal((await workers.sendOwnerMessage(bot, worker.id, 'queued')).queued, true)
  assert.equal(wire().length, 6)
  assert.equal(workers.respondApproval(ask.requestId, 'deny'), true)
  assert.equal((await f.settled).status, 'done')
  for (let i = 0; i < 100 && workers.liveRuns.size; ++i) await new Promise(r => setTimeout(r, 20))
  assert.equal(workers.liveRuns.size, 0)
  assert.equal(wire().length, 8)
  assert.equal(wire().at(-1).approvalsReviewer, 'auto_review')
  assert.equal(readFileSync(join(home, 'decision'), 'utf8'), 'decline')
  assert.deepEqual(status(), { next: 'auto' })
  // The first await in setup is Git discovery. A change before turn/start
  // belongs to the upcoming turn even though the dispatch already exists.
  for (const choice of ['ask', 'auto']) {
    f.reset()
    const dispatch = workers.sendOwnerMessage(bot, worker.id, 'setup')
    sessions.setPermissionChoice(bot, choice)
    await dispatch
    assert.equal((await f.settled).status, 'done')
    assert.equal(wire().at(-1).approvalsReviewer, choice === 'auto' ? 'auto_review' : 'user')
    assert.equal(wire().at(-1).sandboxPolicy, undefined)
  }
  for (const chat of ['chat:side', 'group:other', 'schedule:s:t']) {
    f.reset()
    await server.dispatch({ method: 'worker.start', params: { ...params, chat, spec: 'other' } })
    assert.equal((await f.settled).status, 'done')
    assert.equal(wire().at(-1).approvalsReviewer, 'user')
  }
  f.reset()
  await workers.sendOwnerMessage(explicit, worker.id, 'explicit')
  assert.equal((await f.settled).status, 'done')
  assert.equal(wire().at(-1).approvalsReviewer, 'user')
  sessions.clearPermissionChoice(bot)
  assert.equal(status(), undefined)
  sessions.setPermissionChoice(bot, 'full-access')
  assert.equal(sessions.homeWorkerPermission(bot), undefined)
  sessions.setPermissionChoice(bot, 'auto')
  writeFileSync(join(home, 'mismatch'), '')
  f.reset()
  await follow('test mismatch')
  assert.match((await f.settled).errorMessage, /did not apply/)
  assert.equal(wire().at(-1).method, 'thread/resume')
  sessions.setPermissionChoice(bot, 'ask')
  assert.equal(workers.resolveWorkerDef(bot, '', coordinator).permissionMode, 'ask')
  sessions.setPermissionChoice(bot, 'auto')
  assert.equal(workers.resolveWorkerDef(bot, '', coordinator).permissionMode, 'ask')
})

test('CLI forwards process identity on start and send without accepting a permission flag', async t => {
  const { home } = fixture(t, true)
  // Capture the actual CLI's serialized request without opening a socket.
  const transport = `
    import net from 'node:net'
    import { EventEmitter } from 'node:events'
    import { syncBuiltinESMExports } from 'node:module'
    net.connect = () => {
      const socket = new EventEmitter()
      socket.setEncoding = socket.end = () => {}
      socket.write = line => socket.emit('data', JSON.stringify({ok:true, result:JSON.parse(line)}) + '\\n')
      queueMicrotask(() => socket.emit('connect'))
      return socket
    }
    syncBuiltinESMExports()
  `
  for (const args of [['worker-start', '--spec', 'test'], ['send', '--to', 'worker:w', '--body', 'test']]) {
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--import', 'data:text/javascript,' + encodeURIComponent(transport), 'cli/manta.mjs',
      'orchestration', ...args, '--json', '--permission', 'full-access'
    ], { env: { ...process.env, MANTA_HOME: home, MANTA_CHAT: 'home', MANTA_COORDINATOR: 'fixture' } })
    const { params } = JSON.parse(stdout)
    assert.equal(params.coordinator, 'fixture')
    assert.equal(params.permissionMode, undefined)
    if (args[0] === 'worker-start') assert.equal(params.chat, 'home')
  }
})

function limitFixture(t) {
  const f = fixture(t, true)
  const { getBotById, updateBotWorkerLimit } = f.load('../../src/main/bots.ts')
  const { setOrchestrationSettings } = f.load('../../src/main/settings.ts')
  const { workers, bot } = f
  // Hold at the provider boundary. Exercise the real admission, records,
  // live slots, prompts' queue and settlement callbacks without a CLI.
  const slots = new Map()
  workers.runTask = async (_, def, worker, record, model, run) => {
    const hold = Promise.withResolvers()
    slots.set(record.id, { ...hold, run, record })
    await hold.promise
    const save = (dir, id, fields) => {
      const file = join(f.home, 'bots/original-slug', dir, id + '.json')
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), ...fields }))
    }
    save('workers', worker.id, { status: 'idle', sessionId: 'fixture' })
    save('dispatches', record.id, { status: 'done' })
  }
  async function finish(task) {
    const slot = slots.get(task.id)
    const live = [...workers.liveRuns.values()].find(run => run === slot.run)
    slot.resolve()
    await live.settled
  }
  const start = (options = {}) => workers.startWorker(bot, {
    origin: 'ui', workerName: '', task: 'test', ...options
  })
  return { ...f, slots, start, finish, getBotById, setOrchestrationSettings,
    limit: (key, value) => updateBotWorkerLimit(bot.id, key, value) }
}

test('worker limits persist independently, validate bounds and inherit host depth', t => {
  const { bot, home, limit, getBotById, setOrchestrationSettings, start } = limitFixture(t)
  const read = () => JSON.parse(readFileSync(join(home, 'bots/original-slug/bot.json')))
  writeFileSync(join(home, 'bots/original-slug/bot.json'), JSON.stringify({
    ...bot, maxConcurrentWorkers: '5', maxWorkerDepth: -1
  }))
  assert.equal(getBotById(bot.id).maxConcurrentWorkers, undefined)
  assert.equal(getBotById(bot.id).maxWorkerDepth, undefined)
  setOrchestrationSettings({ maxWorkerDepth: 1 })
  const parent = start()
  const child = () => start({ parent: { workerId: parent.worker.id, taskId: parent.task.id } })
  assert.throws(child, /at most 1 deep/)
  for (const [key, max] of [['maxConcurrentWorkers', 16], ['maxWorkerDepth', 8]]) {
    limit(key, 1)
    for (const invalid of [0, -1, 1.5, NaN, Infinity, max + 1, '2', false, undefined]) {
      assert.throws(() => limit(key, invalid), /Invalid worker limit/)
      assert.equal(read()[key], 1)
    }
    limit(key, max)
    assert.equal(getBotById(bot.id)[key], max)
  }
  assert.throws(() => limit('account', null), /Unknown worker limit/)
  let last = parent
  for (let depth = 2; depth <= 8; depth++) {
    last = start({ parent: { workerId: last.worker.id, taskId: last.task.id } })
    assert.equal(last.worker.depth, depth)
  }
  assert.throws(() => start({ parent: { workerId: last.worker.id, taskId: last.task.id } }), /depth 9/)
  limit('maxWorkerDepth', null)
  assert.equal(read().maxWorkerDepth, undefined)
  assert.equal(read().maxConcurrentWorkers, 16)
  assert.throws(child, /at most 1 deep/)
  setOrchestrationSettings({ maxWorkerDepth: 2 })
  assert.equal(child().worker.depth, 2)
  for (let count = 9; count < 16; count++) start()
  assert.throws(start, /up to 16/)
  limit('maxConcurrentWorkers', null)
  assert.equal(read().maxConcurrentWorkers, undefined)
  assert.throws(start, /up to 4/)
})

test('worker limits count helpers, isolate bots and preserve live tasks on a decrease', async t => {
  const { start, bot, workers, slots, save, getBotById, limit, finish } = limitFixture(t)
  const first = start()
  const child = start({ parent: { workerId: first.worker.id, taskId: first.task.id } })
  start()
  start()
  assert.throws(() => workers.dispatch(bot, '', 'UI'), /up to 4/)
  save('bots/second', { ...bot, id: 'second', folder: 'second', name: 'Second', maxConcurrentWorkers: 1 })
  const other = getBotById('second')
  workers.dispatch(other, '', 'other')
  assert.throws(() => workers.dispatch(other, '', 'other'), /up to 1/)
  limit('maxConcurrentWorkers', 1)
  await assert.rejects(workers.sendToWorker(bot, first.worker.id, 'new', { interrupt: true }), /up to 1/)
  limit('maxWorkerDepth', 1)
  await assert.rejects(workers.sendToWorker(bot, child.worker.id, 'new', { interrupt: true }), /at most 1 deep/)
  assert.equal(workers.liveRuns.size, 5)
  for (const { run } of slots.values()) assert.equal(run.control.interrupted, false)
  await finish(child.task)
  assert.throws(() => start({ retryOf: child.task.id }), /at most 1 deep/)
  await assert.rejects(workers.sendOwnerMessage(bot, child.worker.id, 'again'), /at most 1 deep/)
  limit('maxWorkerDepth', 2)
  assert.throws(() => start({ retryOf: child.task.id }), /up to 1/)
  limit('maxConcurrentWorkers', 4)
  assert.equal(start({ retryOf: child.task.id }).worker.depth, 2)
})

test('worker limits guard held gates, restart claims and owner queue wakeups', async t => {
  const { start, bot, workers, limit, finish, slots, home } = limitFixture(t)
  const first = start()
  const nested = { parent: { workerId: first.worker.id, taskId: first.task.id } }
  const held = start({ ...nested, gate: { question: 'Proceed?' } })
  const resolve = () => workers.resolveGate(bot.name, held.gate.id, 'Yes', 'owner')
  limit('maxConcurrentWorkers', 1)
  assert.throws(resolve, /up to 1/)
  limit('maxConcurrentWorkers', 2)
  limit('maxWorkerDepth', 1)
  assert.throws(resolve, /at most 1 deep/)
  assert.equal(workers.listGates(bot.name)[0].status, 'pending')
  limit('maxWorkerDepth', 2)
  assert.ok(resolve().consumedAt)
  const second = [...slots.values()].at(-1).record
  assert.equal(second.workerId, held.worker.id)
  // The interrupted task belongs to another worker, not either live slot.
  const orphan = { ...held.worker, id: 'orphan', status: 'running', sessionId: 'session' }
  writeFileSync(join(home, 'bots/original-slug/workers/orphan.json'), JSON.stringify(orphan))
  const lost = { ...second, id: 'lost', workerId: orphan.id, sessionId: 'session' }
  writeFileSync(join(home, 'bots/original-slug/dispatches/lost.json'), JSON.stringify(lost))
  workers.resumeInterruptedWork([bot])
  assert.equal(slots.size, 2)
  limit('maxConcurrentWorkers', 3)
  limit('maxWorkerDepth', 1)
  workers.resumeInterruptedWork([bot])
  assert.equal(slots.size, 2)
  limit('maxWorkerDepth', 2)
  workers.resumeInterruptedWork([bot])
  assert.equal(slots.size, 3)
  const resumed = [...slots.values()].at(-1).record
  assert.equal(resumed.restartContinuation, true)
  await finish(resumed)
  await workers.sendOwnerMessage(bot, first.worker.id, 'queued')
  limit('maxConcurrentWorkers', 1)
  await finish(first.task)
  assert.equal(slots.size, 3)
  await finish(second)
  assert.equal(slots.size, 4)
  assert.equal([...slots.values()].at(-1).record.task, 'queued')
})

test('worker limits recheck queued depth and resume exactly once after raising it', async t => {
  const { start, bot, workers, limit, finish, slots } = limitFixture(t)
  const parent = start()
  const child = start({ parent: { workerId: parent.worker.id, taskId: parent.task.id } })
  await workers.sendOwnerMessage(bot, child.worker.id, 'next')
  limit('maxWorkerDepth', 1)
  await finish(child.task)
  await finish(parent.task)
  assert.equal(slots.size, 2)
  assert.throws(() => start({ retryOf: parent.task.id,
    parent: { workerId: child.worker.id, taskId: child.task.id } }), /depth 3/)
  const updated = limit('maxWorkerDepth', 2)
  workers.retryWaitingBriefs(updated)
  workers.retryWaitingBriefs(updated)
  assert.equal(slots.size, 3)
  assert.equal([...slots.values()].at(-1).record.task, 'next')
})
