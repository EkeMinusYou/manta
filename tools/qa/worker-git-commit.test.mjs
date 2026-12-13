// Exercise offerLocalCommit -> commit on a synthetic repository and
// worktree. If any selected file looks like a secret or binary, is
// unsafe or oversized, or an explicit selection names ineligible
// files, the whole commit must be blocked atomically: no receipt, no
// partial commit, all changes preserved uncommitted, and the blocked
// files named (path and reason only, never content) with a recovery.
// Run from the repository root with: node --test tools/qa/worker-git-commit.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const { offerLocalCommit, createWorkerTree, verifyWorkerScope } = load('../../src/main/worker-git.ts')

const gitAny = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const git = (cwd, ...args) =>
  gitAny(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args)

// Fixture contents are built so this test file itself contains no
// literal assignment of the planted value.
const planted = 'synthetic-' + 'planted-' + 'value'
const keyName = 'api' + 'Key'
const settingsSource = `const ${keyName} = ${JSON.stringify(planted)}\n`
const readerSource = 'const ' + 'token' + ' = tokens[index] ?? ' + JSON.stringify('') + '\nexport { token }\n'
const safeSource = 'export const answer = 42\n'
const binaryBytes = Buffer.from([0x89, 0x50, 0x00, 0x0d, 0x0a])

async function setup(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'manta-worker-git-'))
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
  const base = gitAny(root, 'rev-parse', 'HEAD')
  const workdir = join(home, 'worktrees', botId, id)
  mkdirSync(dirname(workdir), { recursive: true })
  const branch = `manta/${folder}/${id}`
  await createWorkerTree(root, workdir, branch, 'HEAD')
  const scope = {
    home, botId, folder, project: 'repo', root, worker: 'default', id, workdir, branch,
    child: false, secrets: [planted]
  }
  return { home, root, workdir, branch, base, scope }
}

function write(workdir, name, data) {
  const path = join(workdir, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

// Mirrors the host flow: the ticket (and its dirty baseline) is taken
// before the worker edits, then finish() consumes the marker line.
async function runTask(f, edits, files) {
  const receipts = []
  const ticket = await offerLocalCommit(f.scope, receipt => receipts.push(receipt))
  assert.ok(ticket, 'host commit ticket offered')
  edits()
  const marker = ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
  const request = { message: 'fixture change', ...(files ? { files } : {}) }
  const result = await ticket.finish(`worker done\n${marker}${JSON.stringify(request)}`, () => true)
  return { result, receipts }
}

function assertBlocked(result, receipts, f) {
  assert.deepEqual(receipts, [], 'no commit receipt is issued')
  assert.ok(result.startsWith('worker done\n'), 'worker report is preserved: ' + result)
  assert.ok(result.includes('Manta local commit blocked: no files were committed.'), result)
  assert.ok(!/Manta local commit [0-9a-f]{40}\n/.test(result), 'no success claim: ' + result)
  assert.match(result, /Recovery: /)
  assert.ok(!result.includes(planted), result)
  assert.equal(gitAny(f.workdir, 'rev-parse', 'HEAD'), f.base, 'branch head unchanged')
}

test('a retry worker scope verifies its source tree only through the stamped owner (#133)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const retryId = 'wk-20261212120100-ef01'
  // Without the tree owner the scope refuses the tree exactly as
  // before — this refusal, landing after a task record existed, is
  // what minted a fresh failure on every retry of a retry worker.
  await assert.rejects(
    verifyWorkerScope({ ...f.scope, id: retryId }),
    /unexpected worker identity or path/
  )
  // Naming the stamped owner (the id the caller traced through the
  // validated retry lineage) verifies the same tree with every
  // other proof unchanged: path, branch, admin dir, owner record.
  const verified = await verifyWorkerScope({ ...f.scope, id: retryId, treeId: f.scope.id })
  assert.equal(verified.head, f.base)
  assert.ok(verified.dir.endsWith(f.scope.id))
  // A wrong owner still refuses — the relaxation is ownership
  // tracing, never a weaker check.
  await assert.rejects(
    verifyWorkerScope({ ...f.scope, id: retryId, treeId: 'wk-20261212120200-9999' }),
    /unexpected worker identity or path|worktree metadata mismatch/
  )
})

test('mixed safe, secret, binary and oversized changes block the whole commit and preserve everything', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const { result, receipts } = await runTask(f, () => {
    write(f.workdir, 'safe.ts', safeSource)
    write(f.workdir, 'reader.ts', readerSource)
    write(f.workdir, 'settings.ts', settingsSource)
    write(f.workdir, 'scan.png', binaryBytes)
    write(f.workdir, 'artifact.bin', Buffer.alloc(4 * 1024 * 1024 + 1, 65))
  })
  assertBlocked(result, receipts, f)
  assert.match(result, /Manta blocked files not committed \(possible secret or binary file\): /)
  assert.ok(result.includes('"settings.ts"') && result.includes('"scan.png"'), result)
  assert.match(result, /Manta blocked files not committed \(unsafe, oversized or unreadable file\): \["artifact\.bin"\]/)
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', f.base)
  assert.equal(tree, 'seed.txt')
  for (const name of ['safe.ts', 'reader.ts', 'settings.ts', 'scan.png', 'artifact.bin']) {
    assert.ok(existsSync(join(f.workdir, name)), name + ' remains uncommitted in the worktree')
  }
})

test('a secret-only change blocks the commit, still finishes, and names the blocked file', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const { result, receipts } = await runTask(f, () => {
    write(f.workdir, 'settings.ts', settingsSource)
  })
  assertBlocked(result, receipts, f)
  assert.match(result, /Manta blocked files not committed \(possible secret or binary file\): \["settings\.ts"\]/)
  assert.ok(existsSync(join(f.workdir, 'settings.ts')))
})

test('normal source changes commit under an explicit selection without a blocked notice', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const { result, receipts } = await runTask(f, () => {
    write(f.workdir, 'safe.ts', safeSource)
    write(f.workdir, 'reader.ts', readerSource)
  }, ['safe.ts', 'reader.ts'])
  assert.equal(receipts.length, 1)
  assert.deepEqual([...receipts[0].files].sort(), ['reader.ts', 'safe.ts'])
  assert.ok(result.includes('Manta local commit ' + receipts[0].sha), result)
  assert.ok(!result.includes('blocked'), result)
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', receipts[0].sha)
  assert.ok(tree.includes('safe.ts') && tree.includes('reader.ts'), tree)
})

test('an explicit selection mixing in a protected file blocks the whole commit', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const { result, receipts } = await runTask(f, () => {
    write(f.workdir, 'safe.ts', safeSource)
    write(f.workdir, 'settings.ts', settingsSource)
    write(f.workdir, 'notes.env', 'GREETING=hello-from-fixture\n')
  }, ['safe.ts', 'settings.ts', 'notes.env'])
  assertBlocked(result, receipts, f)
  assert.match(result, /Manta blocked files not committed \(protected path\): \["notes\.env"\]/)
  for (const name of ['safe.ts', 'settings.ts', 'notes.env']) {
    assert.ok(existsSync(join(f.workdir, name)), name + ' remains uncommitted in the worktree')
  }
})

test('resumed follow-up after a blocked commit commits only new work on the unchanged base', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const first = await runTask(f, () => {
    write(f.workdir, 'safe.ts', safeSource)
    write(f.workdir, 'settings.ts', settingsSource)
    write(f.workdir, 'scan.png', binaryBytes)
  })
  assertBlocked(first.result, first.receipts, f)
  // Recovery per the blocked notice: remove the blocked files and save
  // the corrected work under a new path in the follow-up task. Paths
  // already changed before this task starts stay excluded as
  // pre-existing, so safe.ts from the blocked task is not swept in.
  const second = await runTask(f, () => {
    rmSync(join(f.workdir, 'settings.ts'))
    rmSync(join(f.workdir, 'scan.png'))
    write(f.workdir, 'fixed.ts', safeSource)
  })
  assert.equal(second.receipts.length, 1)
  assert.deepEqual(second.receipts[0].files, ['fixed.ts'])
  assert.equal(second.receipts[0].base, f.base)
  assert.equal(gitAny(f.root, 'rev-list', '--parents', '-1', second.receipts[0].sha),
    second.receipts[0].sha + ' ' + f.base)
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', second.receipts[0].sha)
  assert.ok(tree.includes('fixed.ts') && tree.includes('seed.txt'), tree)
  assert.ok(!tree.includes('safe.ts') && !tree.includes('settings.ts') && !tree.includes('scan.png'), tree)
  assert.ok(existsSync(join(f.workdir, 'safe.ts')), 'blocked-task change remains in the worktree')
  assert.ok(!existsSync(join(f.workdir, 'settings.ts')) && !existsSync(join(f.workdir, 'scan.png')))
  assert.ok(!second.result.includes(planted), second.result)
})

test('a worker self-commit makes the host marker skip instead of creating a second commit', { timeout: 30000 }, async t => {
  const f = await setup(t)
  let workerSha = ''
  const { result, receipts } = await runTask(f, () => {
    write(f.workdir, 'safe.ts', safeSource)
    git(f.workdir, 'add', 'safe.ts')
    git(f.workdir, 'commit', '--no-gpg-sign', '-qm', 'worker own commit')
    workerSha = gitAny(f.workdir, 'rev-parse', 'HEAD')
  })
  assert.deepEqual(receipts, [], 'no host receipt when the worker committed itself')
  assert.ok(result.startsWith('worker done\n'), 'worker report is preserved: ' + result)
  assert.match(result, /Manta local commit skipped: this branch already moved past the task start/)
  assert.ok(result.includes('(HEAD ' + workerSha + ')'), result)
  assert.ok(!/Manta local commit [0-9a-f]{40}\n/.test(result), 'no host-commit success claim: ' + result)
  assert.equal(gitAny(f.workdir, 'rev-parse', 'HEAD'), workerSha, 'host created no second commit')
  assert.equal(gitAny(f.workdir, 'rev-list', '--count', f.base + '..HEAD'), '1', 'exactly the worker commit sits on the base')
  assert.equal(gitAny(f.root, 'rev-list', '--parents', '-1', workerSha), workerSha + ' ' + f.base)
})
