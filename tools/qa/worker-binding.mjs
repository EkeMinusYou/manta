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
  const server = new OrchestrationServer(new WorkerManager((_, task) => {
    if (task.status !== 'running') settled.resolve(task)
  }))
  return {
    home, server, bot, saveBot, save, repo, project, git,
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

test('host prepares and commits an opted-in worker response', { timeout: 30000 }, async t => {
  const f = fixture(t)
  const { home, repo, bot, server, git } = f
  const initial = git(repo, 'rev-parse', 'HEAD')
  writeFileSync(join(home, 'worker-commits.json'), JSON.stringify({
    botId: bot.id, worker: 'default', project: 'bound', root: repo, files: ['result.txt']
  }), { mode: 0o600 })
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
      const text = marker + JSON.stringify({ message: 'fixture', files: ['result.txt'] })
      send({ id, result: { turn: { id: 'turn' } } })
      send({ method: 'item/completed', params: { item: { id: 'item', type: 'agentMessage', text } } })
      send({ method: 'turn/completed', params: { turn: { id: 'turn', status: 'completed' } } })
    })
  `)
  await server.dispatch({ method: 'worker.start', params: { botId: bot.id, spec: 'Commit result.txt locally' } })
  const result = await f.settled
  assert.equal(result.status, 'done', result.errorMessage)
  assert.equal(result.resultText, 'Manta local commit ' + git(result.workdir, 'rev-parse', 'HEAD'))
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
