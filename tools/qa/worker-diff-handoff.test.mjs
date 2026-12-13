// Exercise transplantVerifiedDiff (#86/#95) on a synthetic repository
// with two host-created worker worktrees of the same bot. The source
// worker's host commit is produced by the real offerLocalCommit
// ticket; tampered, secret, protected and non-host commits are built
// with plumbing so the transplant's own re-verification (not the
// commit path's) is what must refuse them. Every refusal must leave
// the target branch, index and files exactly as they were.
// Run from the repository root with: node --test tools/qa/worker-diff-handoff.test.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const { offerLocalCommit, createWorkerTree } = load('../../src/main/worker-git.ts')
const { transplantVerifiedDiff, parseDiffHandoffSpec, verifyHandoffParentChain } = load('../../src/main/worker-diff-handoff.ts')

const gitAny = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const git = (cwd, ...args) =>
  gitAny(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args)

const planted = 'synthetic-' + 'planted-' + 'value'
const secretSource = 'const key = ' + JSON.stringify(planted) + '\n'

async function setup(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'manta-diff-handoff-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const botId = 'fixture-bot'
  const folder = 'sample'
  const root = join(home, 'repo')
  mkdirSync(root, { recursive: true })
  gitAny(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'seed.txt'), 'seed\n')
  gitAny(root, 'add', 'seed.txt')
  git(root, 'commit', '--no-gpg-sign', '-qm', 'seed')
  const base = gitAny(root, 'rev-parse', 'HEAD')
  const makeScope = async (id) => {
    const workdir = join(home, 'worktrees', botId, id)
    mkdirSync(dirname(workdir), { recursive: true })
    const branch = `manta/${folder}/${id}`
    await createWorkerTree(root, workdir, branch, 'HEAD')
    return {
      home, botId, folder, project: 'repo', root, worker: 'default', id, workdir, branch,
      child: false, secrets: [planted]
    }
  }
  const source = await makeScope('wk-20261212120000-abcd')
  const target = await makeScope('wk-20261212120001-abce')
  return { home, root, base, source, target }
}

function write(workdir, name, data) {
  const path = join(workdir, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

async function sourceReceipt(f, edits) {
  const receipts = []
  const ticket = await offerLocalCommit(f.source, receipt => receipts.push(receipt))
  assert.ok(ticket, 'host commit ticket offered')
  edits()
  const marker = ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
  await ticket.finish(`worker done\n${marker}${JSON.stringify({ message: 'fixture change' })}`, () => true)
  assert.equal(receipts.length, 1)
  assert.equal(receipts[0].base, f.base)
  return receipts[0]
}

const statusOf = (scope) => gitAny(scope.workdir, 'status', '--porcelain')
const headOf = (scope) => gitAny(scope.workdir, 'rev-parse', 'HEAD')

function assertTargetUntouched(f, head = f.base) {
  assert.equal(headOf(f.target), head, 'target branch unchanged')
  assert.equal(statusOf(f.target), '', 'target worktree unchanged')
}

// Build a commit by plumbing, optionally wearing the host identity,
// so transplant's own checks (not offerLocalCommit's) are exercised.
function plumbingCommit(f, entries, hostAuthor = true) {
  const index = join(f.home, 'plumbing-index-' + randomUUID())
  const env = {
    ...process.env, GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: hostAuthor ? 'Manta Worker' : 'Fixture',
    GIT_AUTHOR_EMAIL: hostAuthor ? 'worker@manta.invalid' : 'fixture@example.invalid',
    GIT_COMMITTER_NAME: hostAuthor ? 'Manta Worker' : 'Fixture',
    GIT_COMMITTER_EMAIL: hostAuthor ? 'worker@manta.invalid' : 'fixture@example.invalid'
  }
  const run = (args, input) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8', env, input }).trim()
  run(['read-tree', f.base])
  for (const { mode, path, content } of entries) {
    const oid = run(['hash-object', '-w', '--stdin'], content)
    run(['update-index', '--add', '--cacheinfo', `${mode},${oid},${path}`])
  }
  const tree = run(['write-tree'])
  const sha = run(['commit-tree', tree, '-p', f.base], 'handmade\n')
  // Point the source branch at the handmade commit, as a real receipt
  // would require, so later checks (diff, blobs) are what is exercised.
  gitAny(f.root, 'update-ref', 'refs/heads/' + f.source.branch, sha)
  return { sha, base: f.base, project: 'repo', files: entries.map(e => e.path) }
}

test('spec parsing accepts only the exact owner line', () => {
  const sha = 'a'.repeat(40)
  assert.deepEqual(parseDiffHandoffSpec(`/diff-handoff wk-20261212120000-abcd ${sha}`),
    { sourceWorkerId: 'wk-20261212120000-abcd', sha })
  assert.equal(parseDiffHandoffSpec(`/diff-handoff wk-x ${sha} extra`), undefined)
  assert.equal(parseDiffHandoffSpec(`/diff-handoff ../etc ${sha}`), undefined)
  assert.equal(parseDiffHandoffSpec(`/diff-handoff wk-x ${sha.slice(0, 39)}`), undefined)
})

test('a verified diff transplants onto the target base as one new commit', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => {
    write(f.source.workdir, 'seed.txt', 'seed\nchanged\n')
    write(f.source.workdir, 'sub/added.ts', 'export const answer = 42\n')
    chmodSync(join(f.source.workdir, 'sub/added.ts'), 0o755)
  })
  const result = await transplantVerifiedDiff(f.target, receipt, f.source.branch)
  assert.deepEqual([...result.files].sort(), [...receipt.files].sort())
  assert.equal(result.base, f.base)
  assert.equal(result.sourceSha, receipt.sha)
  assert.notEqual(result.sha, receipt.sha)
  assert.equal(gitAny(f.root, 'rev-list', '--parents', '-1', result.sha), result.sha + ' ' + f.base)
  assert.equal(gitAny(f.root, 'ls-tree', '-r', '--name-only', result.sha),
    gitAny(f.root, 'ls-tree', '-r', '--name-only', receipt.sha))
  const author = gitAny(f.root, 'show', '-s', '--format=%an <%ae>', result.sha)
  assert.equal(author, 'Manta Worker <worker@manta.invalid>')
  assert.equal(readFileSync(join(f.target.workdir, 'seed.txt'), 'utf8'), 'seed\nchanged\n')
  assert.equal(readFileSync(join(f.target.workdir, 'sub/added.ts'), 'utf8'), 'export const answer = 42\n')
  assert.notEqual(statSync(join(f.target.workdir, 'sub/added.ts')).mode & 0o100, 0)
  assert.equal(statusOf(f.target), '', 'target index and worktree are clean at the new head')
  assert.equal(headOf(f.source), receipt.sha, 'source branch untouched')
  assert.equal(statusOf(f.source), '', 'source worktree untouched')
})

test('a target whose HEAD is not the receipt base is refused untouched', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => write(f.source.workdir, 'added.ts', 'export {}\n'))
  write(f.target.workdir, 'own.txt', 'own\n')
  git(f.target.workdir, 'add', 'own.txt')
  git(f.target.workdir, 'commit', '--no-gpg-sign', '-qm', 'target own')
  const ownHead = headOf(f.target)
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /not the receipt base/)
  assertTargetUntouched(f, ownHead)
  assert.ok(!existsSync(join(f.target.workdir, 'added.ts')))
})

test('a tampered receipt file list is refused', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => {
    write(f.source.workdir, 'a.ts', 'export const a = 1\n')
    write(f.source.workdir, 'b.ts', 'export const b = 2\n')
  })
  const tampered = { ...receipt, files: receipt.files.filter(file => file !== 'b.ts') }
  await assert.rejects(transplantVerifiedDiff(f.target, tampered, f.source.branch), /differ from the commit diff/)
  assertTargetUntouched(f)
})

test('a receipt commit not created by the host is refused', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = plumbingCommit(f, [{ mode: '100644', path: 'added.ts', content: 'export {}\n' }], false)
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /not created by the host/)
  assertTargetUntouched(f)
})

test('a secret in the receipt commit refuses the whole handoff', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = plumbingCommit(f, [
    { mode: '100644', path: 'ok.ts', content: 'export {}\n' },
    { mode: '100644', path: 'settings.ts', content: secretSource }
  ])
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /secret or binary/)
  assertTargetUntouched(f)
  assert.ok(!existsSync(join(f.target.workdir, 'ok.ts')))
})

test('a protected path in the receipt commit is refused', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = plumbingCommit(f, [
    { mode: '100644', path: 'notes.env', content: 'GREETING=hello\n' }
  ])
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /invalid or protected/)
  assertTargetUntouched(f)
})

test('unsaved target changes refuse the handoff', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => write(f.source.workdir, 'added.ts', 'export {}\n'))
  write(f.target.workdir, 'seed.txt', 'seed\nunsaved\n')
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /unsaved changes/)
  assert.equal(headOf(f.target), f.base)
  assert.equal(readFileSync(join(f.target.workdir, 'seed.txt'), 'utf8'), 'seed\nunsaved\n',
    'the unsaved edit is preserved exactly')
  assert.ok(!existsSync(join(f.target.workdir, 'added.ts')))
})

test('an untracked file sitting on an added path refuses the handoff', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => write(f.source.workdir, 'added.ts', 'export {}\n'))
  write(f.target.workdir, 'added.ts', 'someone else\n')
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /unsaved file at a handoff path/)
  assert.equal(headOf(f.target), f.base)
  assert.equal(readFileSync(join(f.target.workdir, 'added.ts'), 'utf8'), 'someone else\n')
})

test('the owner restriction for the target bounds the transplant', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => {
    write(f.source.workdir, 'seed.txt', 'seed\nchanged\n')
    write(f.source.workdir, 'added.ts', 'export {}\n')
  })
  const grantPath = join(f.home, 'worker-commits.json')
  writeFileSync(grantPath, JSON.stringify({
    botId: f.target.botId, project: 'repo', root: f.root, worker: 'default', files: ['seed.txt']
  }))
  chmodSync(grantPath, 0o600)
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /outside the owner restriction/)
  assertTargetUntouched(f)
})

test('a moved source branch refuses even when the commit still exists', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => write(f.source.workdir, 'added.ts', 'export {}\n'))
  write(f.source.workdir, 'later.ts', 'export {}\n')
  git(f.source.workdir, 'add', 'later.ts')
  git(f.source.workdir, 'commit', '--no-gpg-sign', '-qm', 'source moved on')
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /no longer points/)
  assertTargetUntouched(f)
})

test('parent chains are verified root-down, including above not-yet-created directories', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const workdir = f.target.workdir
  // Normal case: still-missing directories under a verified root are
  // exactly what ensureHandoffParent creates during a transplant.
  assert.doesNotThrow(() => verifyHandoffParentChain(workdir, 'new/deep/file.ts'))
  assert.doesNotThrow(() => verifyHandoffParentChain(workdir, 'seed.txt'))
  // A symlink ancestor sitting above a missing directory must be
  // refused: an upward walk would stop at the missing directory and
  // never inspect the link.
  const outside = join(f.home, 'outside')
  mkdirSync(outside, { recursive: true })
  symlinkSync(outside, join(workdir, 'linkd'))
  assert.throws(() => verifyHandoffParentChain(workdir, 'linkd/deep/file.ts'), /unsafe parent directory/)
  // A nested checkout marker above a missing directory is refused too.
  mkdirSync(join(workdir, 'nested', '.git'), { recursive: true })
  assert.throws(() => verifyHandoffParentChain(workdir, 'nested/deep/file.ts'), /unsafe parent directory/)
  // A regular file where a directory is needed is refused.
  assert.throws(() => verifyHandoffParentChain(workdir, 'seed.txt/sub/file.ts'), /unsafe parent directory/)
})

test('a transplant through a symlinked target directory writes nothing outside', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const outside = join(f.home, 'outside')
  mkdirSync(outside, { recursive: true })
  symlinkSync(outside, join(f.target.workdir, 'linkd'))
  const receipt = plumbingCommit(f, [
    { mode: '100644', path: 'linkd/evil.ts', content: 'export {}\n' }
  ])
  await assert.rejects(transplantVerifiedDiff(f.target, receipt, f.source.branch), /unsaved file|unsafe parent/)
  assert.ok(!existsSync(join(outside, 'evil.ts')), 'nothing was written through the link')
  assert.equal(headOf(f.target), f.base)
})

test('an index replacement failure after the ref update recovers to the base state', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const receipt = await sourceReceipt(f, () => write(f.source.workdir, 'seed.txt', 'seed\nchanged\n'))
  // Make the target's real index immutable so installing the prepared
  // index (rename over it) fails AFTER update-ref has moved the
  // branch. Recovery must move the ref back and restore the base
  // file, never leave ref-new with files-old.
  const indexPath = join(f.root, '.git', 'worktrees', f.target.id, 'index')
  execFileSync('chflags', ['uchg', indexPath])
  let failure
  try {
    await transplantVerifiedDiff(f.target, receipt, f.source.branch)
  } catch (err) {
    failure = err
  } finally {
    try { execFileSync('chflags', ['nouchg', indexPath]) } catch { /* already clear */ }
  }
  assert.ok(failure, 'the transplant is refused when the index cannot be installed')
  assert.equal(headOf(f.target), f.base, 'the ref was moved back to the base')
  assert.equal(readFileSync(join(f.target.workdir, 'seed.txt'), 'utf8'), 'seed\n',
    'the written file was restored to its base content')
  assert.equal(statusOf(f.target), '', 'branch, index and tree agree again')
})
