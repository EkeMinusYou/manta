// Real-git regression for #131: a resumed worker whose dedicated
// branch already carries a previous task's commits must be able to
// create its pull request, judged by the substantive diff from the
// common ancestor of the target base and the branch head — including
// when the base advanced past the fork point (#128 shape: main +1,
// worker +2, clean tree, verification-only follow-up task).
//
// The ticket (offerWorkerChanges) and the host port's target /
// preview / commit / headSha / checkHistory all run for real against
// a temporary repository; only push / findPr / createPr are test
// doubles (no network, no remote, no credentials). Where the parent
// Seatbelt denies creating a temporary `.git` (the same constraint
// recorded for worker-git-commit.test.mjs), setup skips with the
// reason instead of failing — rerun on the host for the full pass.
// Run: node --test tools/qa/pull-request-history.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const { createWorkerTree, offerWorkerChanges } = load('../../src/main/worker-git.ts')
const { createPullRequest, hostPullRequestPort } = load('../../src/main/pull-request.ts')

const gitEnv = {
  ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null'
}
const gitAny = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv }).trim()
const git = (cwd, ...args) =>
  gitAny(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args)

async function setupRepo(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'manta-pr-history-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const botId = 'fixture-bot'
  const folder = 'sample'
  const id = 'wk-20261212120000-abcd'
  const root = join(home, 'repo')
  mkdirSync(root, { recursive: true })
  gitAny(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'seed.txt'), 'seed\n')
  gitAny(root, 'add', 'seed.txt')
  git(root, 'commit', '--no-gpg-sign', '-qm', 'seed')
  const fork = gitAny(root, 'rev-parse', 'HEAD')
  gitAny(root, 'remote', 'add', 'origin', 'https://github.com/EkeMinusYou/manta.git')
  const workdir = join(home, 'worktrees', botId, id)
  mkdirSync(dirname(workdir), { recursive: true })
  const branch = `manta/${folder}/${id}`
  await createWorkerTree(root, workdir, branch, 'HEAD')
  const scope = {
    home, botId, folder, project: 'repo', root, worker: 'default', id, workdir, branch,
    child: false, secrets: []
  }
  return { home, root, workdir, branch, fork, scope }
}

// The sandbox Seatbelt denies `.git` creation in temporary dirs (and
// the system gitconfig read); that denial alone skips, anything else
// is a real fixture failure and must stay loud on the host.
async function setup(t) {
  try {
    return await setupRepo(t)
  } catch (error) {
    const text = `${error?.stderr ?? ''}\n${error?.message ?? ''}`
    if (/operation not permitted/i.test(text)) {
      t.skip('temporary git repository unavailable in this sandbox (host rerun needed)')
      return null
    }
    throw error
  }
}

function write(workdir, name, data) {
  const path = join(workdir, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

function workerCommit(workdir, files, message) {
  for (const [name, data] of Object.entries(files)) write(workdir, name, data)
  git(workdir, 'add', '--', ...Object.keys(files))
  git(workdir, 'commit', '--no-gpg-sign', '-qm', message)
  return gitAny(workdir, 'rev-parse', 'HEAD')
}

function advanceMain(root, name = 'main-advance.txt') {
  writeFileSync(join(root, name), 'main moved\n')
  gitAny(root, 'add', '--', name)
  git(root, 'commit', '--no-gpg-sign', '-qm', 'main advance')
  return gitAny(root, 'rev-parse', 'HEAD')
}

// The real host port (real target/preview/commit/checkHistory) with
// the network-facing three replaced by recording doubles.
function wrappedPort(f, ticket, overrides = {}) {
  const real = hostPullRequestPort(f.scope, ticket, () => true)
  const calls = { push: [], createPr: [] }
  const host = {
    target: () => real.target(),
    preview: (files) => real.preview(files),
    commit: (message, files) => real.commit(message, files),
    headSubject: () => real.headSubject(),
    headSha: () => real.headSha(),
    checkHistory: (sha, baseSha) => real.checkHistory(sha, baseSha),
    push: async (sha) => { calls.push.push(sha) },
    findPr: async () => overrides.findPr ? overrides.findPr() : null,
    createPr: async (args) => {
      calls.createPr.push(args)
      return { url: 'https://github.com/EkeMinusYou/manta/pull/42' }
    }
  }
  return { host, calls }
}

const ctxFor = (f) => ({ branch: f.branch, explicit: true, active: () => true, recordPr: () => true })

test('resumed task: branch commits from a previous task PR against an advanced base (#128 shape)', { timeout: 60000 }, async t => {
  const f = await setup(t)
  if (!f) return
  workerCommit(f.workdir, { 'a.ts': 'export const a = 1\n', 'b.ts': 'export const b = 2\n' }, 'worker first commit')
  const branchHead = workerCommit(f.workdir, {
    'c.ts': 'export const c = 3\n', 'd.ts': 'export const d = 4\n', 'e.ts': 'export const e = 5\n'
  }, 'worker second commit')
  const mainTip = advanceMain(f.root)
  // Fixture sanity: diverged exactly like #128 — main +1, worker +2.
  assert.equal(gitAny(f.root, 'merge-base', mainTip, branchHead), f.fork)
  assert.equal(gitAny(f.root, 'rev-list', '--left-right', '--count', mainTip + '...' + branchHead), '1\t2')

  // The follow-up (verification-only) task starts at branchHead.
  const ticket = await offerWorkerChanges(f.scope)
  assert.ok(ticket, 'worker-changes ticket offered')
  const preview = await ticket.preview()
  assert.equal(preview.head, branchHead)
  assert.equal(preview.base, branchHead, 'task-start head already is the committed head')
  assert.equal(preview.ahead, false, 'task-relative ahead stays false in a resumed task (the old gate)')
  assert.deepEqual(preview.files, [])
  assert.deepEqual(preview.blocked, [])

  const { host, calls } = wrappedPort(f, ticket)
  const result = await createPullRequest(host, ctxFor(f), {})
  assert.deepEqual(
    { ok: result.ok, created: result.created, sha: result.sha, title: result.title },
    { ok: true, created: true, sha: branchHead, title: 'worker second commit' },
    JSON.stringify(result))
  assert.deepEqual(calls.push, [branchHead], 'pushes exactly the resumed branch head')
  assert.deepEqual(calls.createPr, [{
    repo: 'EkeMinusYou/manta', branch: f.branch, base: 'main',
    title: 'worker second commit', body: '', draft: false
  }])
})

test('base only advanced: no branch-side divergence is no_changes, not a PR', { timeout: 60000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const mainTip = advanceMain(f.root)
  const ticket = await offerWorkerChanges(f.scope)
  assert.ok(ticket)
  const real = hostPullRequestPort(f.scope, ticket, () => true)
  await assert.rejects(real.checkHistory(f.fork, mainTip),
    (error) => error.code === 'no_changes' && error.stage === 'history')

  const { host, calls } = wrappedPort(f, ticket)
  const result = await createPullRequest(host, ctxFor(f), {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'no_changes')
  assert.deepEqual(calls.push, [])
  assert.deepEqual(calls.createPr, [])
})

test('branch commits netting to an empty tree diff are no substantive changes', { timeout: 60000 }, async t => {
  const f = await setup(t)
  if (!f) return
  workerCommit(f.workdir, { 'temp.ts': 'export const t = 1\n' }, 'worker adds then removes')
  rmSync(join(f.workdir, 'temp.ts'))
  git(f.workdir, 'add', '-A', '--', 'temp.ts')
  git(f.workdir, 'commit', '--no-gpg-sign', '-qm', 'worker removes it again')
  const branchHead = gitAny(f.workdir, 'rev-parse', 'HEAD')
  assert.equal(gitAny(f.root, 'rev-list', '--count', f.fork + '..' + branchHead), '2')
  advanceMain(f.root)

  const ticket = await offerWorkerChanges(f.scope)
  assert.ok(ticket)
  const { host, calls } = wrappedPort(f, ticket)
  const result = await createPullRequest(host, ctxFor(f), {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'no_changes')
  assert.deepEqual(calls.push, [])
  assert.deepEqual(calls.createPr, [])
})

test('a merge commit on the branch side is refused before push', { timeout: 60000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const first = workerCommit(f.workdir, { 'a.ts': 'export const a = 1\n' }, 'worker first commit')
  git(f.workdir, 'branch', 'fixture-side')
  workerCommit(f.workdir, { 'b.ts': 'export const b = 2\n' }, 'worker second commit')
  git(f.workdir, 'checkout', '-q', 'fixture-side')
  workerCommit(f.workdir, { 'c.ts': 'export const c = 3\n' }, 'side commit')
  git(f.workdir, 'checkout', '-q', f.branch)
  git(f.workdir, 'merge', '--no-ff', '--no-edit', '-m', 'merge side', 'fixture-side')
  const branchHead = gitAny(f.workdir, 'rev-parse', 'HEAD')
  assert.notEqual(branchHead, first)

  const ticket = await offerWorkerChanges(f.scope)
  assert.ok(ticket)
  const real = hostPullRequestPort(f.scope, ticket, () => true)
  await assert.rejects(real.checkHistory(branchHead, f.fork),
    (error) => error.code === 'target_mismatch' && error.stage === 'history')

  const { host, calls } = wrappedPort(f, ticket)
  const result = await createPullRequest(host, ctxFor(f), {})
  assert.equal(result.ok, false)
  assert.equal(result.code, 'target_mismatch')
  assert.deepEqual(calls.push, [])
  assert.deepEqual(calls.createPr, [])
})

test('a file already dirty at task start is never swept into the PR (#127 shape)', { timeout: 60000 }, async t => {
  const f = await setup(t)
  if (!f) return
  workerCommit(f.workdir, { 'a.ts': 'export const a = 1\n' }, 'worker commit')
  // Written before the follow-up task (and its ticket) starts: the
  // dirty baseline must exclude it from every selection of that task.
  write(f.workdir, 'leftover.ts', 'export const leftover = true\n')
  advanceMain(f.root)

  const ticket = await offerWorkerChanges(f.scope)
  assert.ok(ticket)
  const implicit = await ticket.preview()
  assert.deepEqual(implicit.files, [], 'implicit selection leaves the pre-existing file out')
  assert.deepEqual(implicit.blocked, [])
  const explicit = await ticket.preview(['leftover.ts'])
  assert.deepEqual(explicit.files, [])
  assert.deepEqual(explicit.blocked, [{ reason: 'pre-existing change', files: ['leftover.ts'] }])

  const { host, calls } = wrappedPort(f, ticket)
  const result = await createPullRequest(host, ctxFor(f), { files: ['leftover.ts'] })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'blocked_files')
  assert.deepEqual(calls.push, [])
  assert.deepEqual(calls.createPr, [])
})

test('pending work in a resumed task is host-committed on the branch head, then passes the gate', { timeout: 60000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const branchHead = workerCommit(f.workdir, { 'a.ts': 'export const a = 1\n' }, 'worker commit')
  const mainTip = advanceMain(f.root)
  assert.equal(gitAny(f.root, 'merge-base', mainTip, branchHead), f.fork)

  const ticket = await offerWorkerChanges(f.scope)
  assert.ok(ticket)
  write(f.workdir, 'follow-up.ts', 'export const followUp = true\n')
  const preview = await ticket.preview()
  assert.deepEqual(preview.files, ['follow-up.ts'])

  const { host, calls } = wrappedPort(f, ticket)
  const result = await createPullRequest(host, ctxFor(f), { title: 'follow-up work' })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.created, true)
  assert.notEqual(result.sha, branchHead)
  assert.equal(gitAny(f.root, 'rev-list', '--parents', '-1', result.sha), result.sha + ' ' + branchHead,
    'the host commit sits directly on the previous task\'s branch head')
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', result.sha)
  assert.ok(tree.includes('follow-up.ts') && tree.includes('a.ts') && tree.includes('seed.txt'), tree)
  assert.deepEqual(calls.push, [result.sha])
  assert.equal(calls.createPr.length, 1)
  assert.equal(calls.createPr[0].base, 'main')
})
