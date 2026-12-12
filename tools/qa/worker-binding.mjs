// Run from the repository root with node --test tools/qa/worker-binding.mjs.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createJiti } from 'jiti'

function fixture(t) {
  const home = mkdtempSync(resolve('.worker-test-'))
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
  git(repo, 'init', '-q')
  git(repo, '-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '--no-gpg-sign', '-qm', 'seed', '--allow-empty')
  function save(path, value) {
    const dir = join(home, path)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, path.startsWith('bots/') ? 'bot.json' : 'project.json'), JSON.stringify(value))
  }
  const project = { name: 'bound', displayName: 'Bound Project', path: repo, kind: 'git' }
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
  const f = fixture(t)
  const { load, hooks, workers, home, server } = f
  const { SessionManager } = load('../../src/main/sessions.ts')
  const { getBotById } = load('../../src/main/bots.ts')
  const { setChatPermissionChoice, setOrchestrationSettings } = load('../../src/main/settings.ts')
  const bot = getBotById(f.bot.id)
  setChatPermissionChoice('ask')
  setOrchestrationSettings({ coordinatorApproveWorkerPrompts: true })
  const events = []
  const sessions = new SessionManager((_, event) => events.push(event))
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
  const explicit = { ...bot, workers: [{ name: 'default', permissionMode: 'ask' }] }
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
  const { home } = fixture(t)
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
