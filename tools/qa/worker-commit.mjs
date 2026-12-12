// node --test tools/qa/worker-commit.mjs — disposable local repositories only.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, linkSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const { offerLocalCommit, createWorkerTree, integrateLocalCommit } = load('../../src/main/worker-git.ts')
const git = (cwd, ...args) => execFileSync('/usr/bin/git', [
  '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args
], { cwd, stdio: 'pipe', encoding: 'utf8', env: {
  PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'
} }).trim()

function fixture(t) {
  const home = mkdtempSync(resolve('.commit-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'repo')
  const base = join(home, 'worktrees', 'test-bot')
  mkdirSync(root)
  mkdirSync(base, { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'one.txt'), 'initial')
  git(root, 'add', 'one.txt')
  git(root, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'initial')
  const initial = git(root, 'rev-parse', 'HEAD')
  const marker = join(home, 'hook-ran')
  const hook = join(root, '.git', 'hooks')
  mkdirSync(hook, { recursive: true })
  for (const name of ['post-checkout', 'pre-commit', 'reference-transaction', 'post-index-change', 'watch']) {
    writeFileSync(join(hook, name), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 })
  }
  git(root, 'config', 'core.fsmonitor', join(hook, 'watch'))
  git(root, 'config', 'commit.gpgSign', 'true')
  git(root, 'config', 'gpg.program', join(hook, 'watch'))
  const scope = {
    home, root, child: false, botId: 'test-bot', project: 'bound', worker: 'default', folder: 'dev',
    id: 'wk-20261212011628-8236'
  }
  scope.workdir = join(base, scope.id)
  scope.branch = 'manta/dev/' + scope.id
  const rule = {
    botId: scope.botId, project: scope.project, worker: scope.worker, root,
    files: ['one.txt', 'two.txt', 'sub/item.txt']
  }
  const allow = (patch = {}) => writeFileSync(join(home, 'worker-commits.json'),
    JSON.stringify({ ...rule, ...patch }), { mode: 0o600 })
  const create = () => createWorkerTree(root, scope.workdir, scope.branch, 'HEAD')
  return { scope, root, home, allow, initial, marker, create, cwd: scope.workdir }
}

function finish(ticket, files = ['one.txt'], extra = {}, active = () => true) {
  const marker = ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
  return ticket.finish('Summary\n' + marker + JSON.stringify({ message: 'local only', files, ...extra }), active)
}

test('dedicated worktree and exact file commit without shell, hooks or signing', async t => {
  const { scope, root, allow, initial, marker, create, cwd } = fixture(t)
  await create()
  allow()
  const ticket = await offerLocalCommit(scope)
  assert.ok(ticket)
  writeFileSync(join(cwd, 'one.txt'), 'changed')
  writeFileSync(join(cwd, 'two.txt'), 'added')
  writeFileSync(join(cwd, 'unrelated'), 'leave out')
  const receipt = await finish(ticket, ['one.txt', 'two.txt'])
  const head = git(cwd, 'rev-parse', 'HEAD')
  assert.equal(receipt, 'Summary\nManta local commit ' + head + '\none.txt\ntwo.txt')
  assert.equal(git(root, 'rev-parse', 'main'), initial)
  assert.equal(git(cwd, 'rev-parse', 'HEAD^'), initial)
  assert.equal(git(cwd, 'show', 'HEAD:one.txt'), 'changed')
  assert.equal(git(cwd, 'status', '--porcelain'), '?? unrelated')
  assert.equal(git(root, 'status', '--porcelain'), '')
  assert.equal(existsSync(marker), false)
  await assert.rejects(finish(ticket), /stale/)
})

test('reject foreign identity, unsafe paths, extra operations, stale grants and staged changes', async t => {
  const { scope, root, allow, initial, marker, create, cwd } = fixture(t)
  await create()
  allow()
  for (const patch of [
    { worker: 'review' }, { project: 'other' }, { botId: 'other' }, { workdir: root },
    { id: 'wk-20261212011628-aaaa' }, { branch: 'main' }, { folder: 'other' }
  ]) assert.equal(await offerLocalCommit({ ...scope, ...patch }), undefined)
  const ticket = await offerLocalCommit(scope)
  writeFileSync(join(cwd, 'one.txt'), 'changed')
  for (const path of ['../one.txt', '/etc/passwd', '.git/config', 'unlisted', '*', '--all', 'one.txt\n']) {
    await assert.rejects(finish(ticket, [path]))
  }
  for (const code of [0, 9, 10, 31, 127]) {
    const message = 'before' + String.fromCharCode(code) + 'after'
    await assert.rejects(finish(ticket, ['one.txt'], { message }), /invalid commit request/)
  }
  for (const key of ['args', 'push', 'merge', 'branch', 'cwd', 'command']) {
    await assert.rejects(finish(ticket, ['one.txt'], { [key]: 'main' }))
  }
  await assert.rejects(finish(ticket, ['one.txt'], {}, () => false), /stale/)
  symlinkSync(join(root, 'one.txt'), join(cwd, 'two.txt'))
  await assert.rejects(finish(ticket, ['two.txt']))
  symlinkSync(root, join(cwd, 'sub'))
  await assert.rejects(finish(ticket, ['sub/item.txt']))
  rmSync(join(cwd, 'two.txt'))
  linkSync(join(root, 'one.txt'), join(cwd, 'two.txt'))
  await assert.rejects(finish(ticket, ['two.txt']))
  allow({ files: ['two.txt'] })
  await assert.rejects(finish(ticket), /revoked/)
  allow()
  git(cwd, 'add', 'one.txt')
  await assert.rejects(finish(ticket))
  assert.equal(git(cwd, 'diff', '--cached', '--name-only'), 'one.txt')
  git(cwd, 'switch', '-qc', 'foreign')
  await assert.rejects(finish(ticket), /metadata mismatch/)
  assert.equal(git(root, 'rev-parse', scope.branch), initial)
  assert.equal(git(root, 'rev-parse', 'main'), initial)
  assert.equal(existsSync(marker), false)
})

test('local filter drivers are refused before checkout or publication', async t => {
  const { scope, root, allow, initial, marker, create, cwd } = fixture(t)
  const driver = 'touch "' + marker + '"'
  git(root, 'config', 'filter.trap.smudge', driver)
  await assert.rejects(create(), /filter/)
  assert.equal(existsSync(cwd), false)
  git(root, 'config', '--unset', 'filter.trap.smudge')
  await create()
  allow()
  const ticket = await offerLocalCommit(scope)
  writeFileSync(join(cwd, 'one.txt'), 'changed')
  writeFileSync(join(cwd, '.gitattributes'), '*.txt filter=trap\n')
  git(root, 'config', 'filter.trap.clean', driver)
  await assert.rejects(finish(ticket), /filter/)
  assert.equal(git(root, 'rev-parse', scope.branch), initial)
  assert.equal(existsSync(marker), false)
})

function requestAll(ticket) {
  return finish(ticket, [], { files: undefined })
}

test('without configuration only task changes are selected on explicit request', async t => {
  const { scope, initial, create, cwd } = fixture(t)
  await create()
  const put = (name, text) => writeFileSync(join(cwd, name), text)
  put('one.txt', 'previous tracked edit')
  put('before.txt', 'previous untracked edit')
  put('.gitignore', 'ignored/\n')
  mkdirSync(join(cwd, 'ignored'))
  put('ignored/old.txt', 'existing ignored content')
  const ticket = await offerLocalCommit(scope)
  assert.ok(ticket)
  put('one.txt', 'also touched during task')
  put('before.txt', 'edited again')
  put('.gitignore', 'ignored-now.txt\n')
  put('ignored-now.txt', 'ignored')
  put('.env', 'do not commit')
  put('id_ed25519', 'key')
  put('credentials.json', '{}')
  put('service.pem', 'certificate')
  symlinkSync(join(cwd, 'before.txt'), join(cwd, 'linked.txt'))
  put('new.txt', 'only this file')
  assert.equal(await ticket.finish('No commit requested', () => true), 'No commit requested')
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), initial)
  for (const name of ['one.txt', 'before.txt', 'ignored/old.txt', 'ignored-now.txt', '.env', 'credentials.json']) {
    await assert.rejects(finish(ticket, [name]), /selection/)
  }
  await requestAll(ticket)
  assert.equal(git(cwd, 'diff', '--name-only', initial, 'HEAD'), 'new.txt')
  assert.equal(git(cwd, 'show', 'HEAD:one.txt'), 'initial')
  assert.equal(git(cwd, 'diff', '--name-only'), 'one.txt')
})

test('clean tracked edits are eligible, unknown content containing secrets is refused', async t => {
  const { scope, initial, create, cwd } = fixture(t)
  await create()
  const ticket = await offerLocalCommit({ ...scope, secrets: ['fixture-private-value'] })
  for (const value of ['-----BEGIN PRIVATE KEY-----', 'fixture-private-value', 'api_key=123456789', 'a\0b']) {
    writeFileSync(join(cwd, 'one.txt'), value)
    await assert.rejects(requestAll(ticket), /secret or binary/)
    assert.equal(git(cwd, 'rev-parse', 'HEAD'), initial)
  }
  writeFileSync(join(cwd, 'one.txt'), 'safe')
  await requestAll(ticket)
  assert.equal(git(cwd, 'show', 'HEAD:one.txt'), 'safe')
})

test('explicit restrictions, invalid files and revocation never broaden a live ticket', async t => {
  const { scope, allow, home, create, cwd, initial } = fixture(t)
  await create()
  const policy = join(home, 'worker-commits.json')
  const original = await offerLocalCommit(scope)
  allow({ enabled: false })
  assert.equal(await offerLocalCommit(scope), undefined)
  await assert.rejects(requestAll(original))
  allow({ files: [] })
  assert.equal(await offerLocalCommit(scope), undefined)
  writeFileSync(policy, '{')
  assert.equal(await offerLocalCommit(scope), undefined)
  allow({ files: ['one.txt'] })
  const limited = await offerLocalCommit(scope)
  const revoked = await offerLocalCommit(scope)
  writeFileSync(join(cwd, 'one.txt'), 'safe')
  writeFileSync(join(cwd, 'other.txt'), 'outside grant')
  rmSync(policy)
  await assert.rejects(requestAll(revoked), /revoked/)
  allow({ files: ['one.txt'] })
  await requestAll(limited)
  assert.equal(git(cwd, 'diff', '--name-only', initial, 'HEAD'), 'one.txt')
})

test('a matching manually created checkout has no host proof, and a staged index is preserved', async t => {
  const { scope, root, cwd, create, initial } = fixture(t)
  const id = 'wk-20261212011628-1234'
  const other = { ...scope, id, workdir: join(cwd, '..', id), branch: 'manta/dev/' + id }
  git(root, 'worktree', 'add', '-qb', other.branch, other.workdir, initial)
  assert.equal(await offerLocalCommit(other), undefined)
  await create()
  writeFileSync(join(cwd, 'one.txt'), 'staged')
  git(cwd, 'add', 'one.txt')
  assert.equal(await offerLocalCommit(scope), undefined)
  assert.equal(git(cwd, 'show', ':one.txt'), 'staged')
  assert.equal(git(root, 'rev-parse', other.branch), initial)
})

test('local integration preserves other branches, dirty files and restrictions', async t => {
  const { scope, root, allow, initial, marker, create, cwd } = fixture(t)
  git(root, 'branch', 'other')
  await create()
  let receipt
  const ticket = await offerLocalCommit(scope, value => { receipt = value })
  writeFileSync(join(cwd, 'one.txt'), 'approved')
  writeFileSync(join(cwd, 'two.txt'), 'new')
  await finish(ticket, ['one.txt', 'two.txt'])
  const integrate = (active = true) => integrateLocalCommit(scope, receipt, () => active)
  await assert.rejects(integrate(false), /inactive/)
  await assert.rejects(integrateLocalCommit(scope, { ...receipt, files: ['one.txt'] }, () => true), /paths/)
  writeFileSync(join(cwd, 'untracked'), 'other work')
  await assert.rejects(integrate(), /local changes/)
  rmSync(join(cwd, 'untracked'))
  await assert.rejects(integrateLocalCommit(scope, { ...receipt, project: 'other' }, () => true), /approved/)
  git(root, 'switch', 'other')
  await assert.rejects(integrate(), /unique main checkout/)
  git(root, 'switch', 'main')
  writeFileSync(join(root, 'one.txt'), 'mine')
  await assert.rejects(integrate(), /local changes/)
  git(root, 'add', 'one.txt')
  await assert.rejects(integrate(), /local changes/)
  assert.equal(git(root, 'show', ':one.txt'), 'mine')
  git(root, 'restore', '--staged', '--worktree', 'one.txt')
  writeFileSync(join(root, '.git', 'info', 'exclude'), 'two.txt\n')
  writeFileSync(join(root, 'two.txt'), 'ignored')
  await assert.rejects(integrate())
  assert.equal(git(root, 'rev-parse', 'main'), initial)
  assert.equal(readFileSync(join(root, 'two.txt'), 'utf8'), 'ignored')
  rmSync(join(root, 'two.txt'))
  writeFileSync(join(root, '.git', 'info', 'exclude'), '')
  allow({ files: ['one.txt'] })
  await assert.rejects(integrate(), /revoked/)
  allow({ enabled: false })
  await assert.rejects(integrate(), /grant/)
  allow()
  assert.equal(git(root, 'rev-parse', 'main'), initial)
  await integrate()
  await assert.rejects(integrate(), /branch changed/)
  assert.equal(git(root, 'rev-parse', 'other'), initial)
  assert.equal(git(root, 'rev-parse', 'main'), receipt.sha)
  assert.equal(git(root, 'status', '--porcelain'), '')
  assert.equal(existsSync(marker), false)
})
