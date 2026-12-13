// Exercise offerLocalCommit -> commit on a synthetic repository and
// worktree. If any selected file looks like a secret or binary, is
// unsafe or oversized, or an explicit selection names ineligible
// files, the whole commit must be blocked atomically: no receipt, no
// partial commit, all changes preserved uncommitted, and the blocked
// files named (path and reason only, never content) with a recovery.
// Run from the repository root with: node --test tools/qa/worker-git-commit.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const { offerLocalCommit, offerWorkerChanges, createWorkerTree, verifyWorkerScope } = load('../../src/main/worker-git.ts')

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
// The recordWork() call mirrors workers.ts's settle `finally`, which
// records this task's own uncommitted work for the next task (#146)
// whether the run finished, failed or was interrupted in-process.
async function runTask(f, edits, files) {
  const receipts = []
  const ticket = await offerLocalCommit(f.scope, receipt => receipts.push(receipt))
  assert.ok(ticket, 'host commit ticket offered')
  edits()
  const marker = ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
  const request = { message: 'fixture change', ...(files ? { files } : {}) }
  const result = await ticket.finish(`worker done\n${marker}${JSON.stringify(request)}`, () => true)
  await ticket.recordWork()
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
  // Recovery per the blocked notice: remove the blocked (secret/binary)
  // files and save the corrected work under a new path in the follow-up
  // task. The blocked task's SAFE work, recorded at its settle (#146),
  // is carried over unchanged into this task's selection instead of
  // being swept in silently or lost — safe.ts commits alongside fixed.ts.
  const second = await runTask(f, () => {
    rmSync(join(f.workdir, 'settings.ts'))
    rmSync(join(f.workdir, 'scan.png'))
    write(f.workdir, 'fixed.ts', safeSource)
  })
  assert.equal(second.receipts.length, 1)
  assert.deepEqual([...second.receipts[0].files].sort(), ['fixed.ts', 'safe.ts'])
  assert.equal(second.receipts[0].base, f.base)
  assert.equal(gitAny(f.root, 'rev-list', '--parents', '-1', second.receipts[0].sha),
    second.receipts[0].sha + ' ' + f.base)
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', second.receipts[0].sha)
  assert.ok(tree.includes('fixed.ts') && tree.includes('safe.ts') && tree.includes('seed.txt'), tree)
  assert.ok(!tree.includes('settings.ts') && !tree.includes('scan.png'), tree)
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

test('previous task work recorded at settle carries into the next task after a restart (#146)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  // Task 1 settles WITHOUT a commit (a failure/interruption settle:
  // recordWork runs from the settle finally, no marker is consumed).
  const first = await offerLocalCommit(f.scope)
  assert.ok(first)
  write(f.workdir, 'carried.ts', safeSource)
  write(f.workdir, 'seed.txt', 'seed changed by the previous task\n')
  assert.equal(await first.recordWork(), true)
  // "Restart": a fresh ticket re-reads the record from the admin dir
  // and adopts exactly the recorded, unchanged paths alongside the
  // new task's own work — no re-edit, no rewrite under a new path.
  const { result, receipts } = await runTask(f, () => {
    write(f.workdir, 'new.ts', safeSource)
  })
  assert.equal(receipts.length, 1)
  assert.deepEqual([...receipts[0].files].sort(), ['carried.ts', 'new.ts', 'seed.txt'])
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', receipts[0].sha)
  assert.ok(tree.includes('carried.ts') && tree.includes('new.ts'), tree)
  assert.equal(gitAny(f.root, 'show', receipts[0].sha + ':seed.txt'), 'seed changed by the previous task')
  assert.ok(!result.includes('pre-existing changes excluded'), result)
})

test('recorded work changed after the previous task is not adopted and is named in both selections (#146)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const first = await offerLocalCommit(f.scope)
  assert.ok(first)
  write(f.workdir, 'a.ts', safeSource)
  assert.equal(await first.recordWork(), true)
  // Something else edits the recorded file before the next task: its
  // provenance is no longer certain, so adoption must refuse it.
  write(f.workdir, 'a.ts', 'export const changedElsewhere = true\n')
  const explicit = await runTask(f, () => {}, ['a.ts'])
  assertBlocked(explicit.result, explicit.receipts, f)
  assert.match(explicit.result, /Manta blocked files not committed \(changed since previous task\): \["a\.ts"\]/)
  // Implicit selection commits only the new task's work and NAMES the
  // excluded file (plus the next step) instead of dropping it silently.
  const second = await runTask(f, () => {
    write(f.workdir, 'b.ts', safeSource)
  })
  assert.equal(second.receipts.length, 1)
  assert.deepEqual(second.receipts[0].files, ['b.ts'])
  assert.ok(second.result.includes('Manta pre-existing changes excluded and not committed: ["a.ts"]'), second.result)
  assert.ok(second.result.includes('Recovery: '), second.result)
  assert.ok(existsSync(join(f.workdir, 'a.ts')), 'excluded file remains uncommitted in the worktree')
})

test('unknown-origin changes are never adopted and are named, not silently dropped (#146)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  // Written before any ticket exists: no settle ever recorded it.
  write(f.workdir, 'leftover.ts', safeSource)
  const first = await runTask(f, () => {
    write(f.workdir, 'new.ts', safeSource)
  })
  assert.equal(first.receipts.length, 1)
  assert.deepEqual(first.receipts[0].files, ['new.ts'])
  assert.ok(first.result.includes('Manta pre-existing changes excluded and not committed: ["leftover.ts"]'), first.result)
  const explicit = await runTask(f, () => {}, ['leftover.ts'])
  assertBlocked(explicit.result, explicit.receipts, f)
  assert.match(explicit.result, /Manta blocked files not committed \(pre-existing change\): \["leftover\.ts"\]/)
})

test('a work record written for another branch adopts nothing (#146)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const first = await offerLocalCommit(f.scope)
  assert.ok(first)
  write(f.workdir, 'a.ts', safeSource)
  assert.equal(await first.recordWork(), true)
  const recordPath = join(f.root, '.git', 'worktrees', f.scope.id, 'manta-work.json')
  const record = JSON.parse(readFileSync(recordPath, 'utf8'))
  record.branch = 'manta/sample/wk-20261212120000-9999'
  writeFileSync(recordPath, JSON.stringify(record))
  const explicit = await runTask(f, () => {}, ['a.ts'])
  assertBlocked(explicit.result, explicit.receipts, f)
  assert.match(explicit.result, /Manta blocked files not committed \(pre-existing change\): \["a\.ts"\]/)
})

test('the pull-request ticket carries recorded work over and previews excluded pre-existing files (#146)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const first = await offerWorkerChanges(f.scope)
  assert.ok(first)
  write(f.workdir, 'prev.ts', safeSource)
  assert.equal(await first.recordWork(), true)
  // Unknown-origin leftover, present before the next task starts.
  write(f.workdir, 'leftover.ts', safeSource)

  const ticket = await offerWorkerChanges(f.scope)
  assert.ok(ticket)
  const implicit = await ticket.preview()
  assert.deepEqual(implicit.files, ['prev.ts'], 'recorded previous work is selected implicitly')
  assert.deepEqual(implicit.blocked, [])
  assert.deepEqual(implicit.preExisting, ['leftover.ts'], 'excluded pre-existing work is named, not silent')
  const explicit = await ticket.preview(['prev.ts'])
  assert.deepEqual(explicit.files, ['prev.ts'])
  assert.deepEqual(explicit.blocked, [])

  const outcome = await ticket.commit('carry-over work', undefined, () => true)
  assert.ok(outcome.sha, JSON.stringify(outcome))
  assert.deepEqual(outcome.files, ['prev.ts'])
  assert.deepEqual(outcome.blocked, [])
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', outcome.sha)
  assert.ok(tree.includes('prev.ts') && tree.includes('seed.txt'), tree)
  assert.ok(!tree.includes('leftover.ts'), tree)
  assert.ok(existsSync(join(f.workdir, 'leftover.ts')), 'excluded file remains in the worktree')
})

test('recorded work for a different item is not swept into this task (#146 follow-up)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const first = await offerLocalCommit({ ...f.scope, taskId: 'task-1', itemNumber: 7 })
  assert.ok(first)
  write(f.workdir, 'prev-item.ts', safeSource)
  assert.equal(await first.recordWork(), true)

  // Same worker, next item: even as the immediate predecessor task, the
  // previous item's recorded work must not enter this task's selection.
  const receipts = []
  const scope = { ...f.scope, taskId: 'task-2', itemNumber: 9, previousTaskId: 'task-1' }
  const ticket = await offerLocalCommit(scope, receipt => receipts.push(receipt))
  assert.ok(ticket)
  write(f.workdir, 'new.ts', safeSource)
  const marker = ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
  const result = await ticket.finish(`worker done\n${marker}${JSON.stringify({ message: 'fixture change' })}`, () => true)
  assert.equal(receipts.length, 1)
  assert.deepEqual(receipts[0].files, ['new.ts'])
  assert.ok(result.includes('Manta pre-existing changes excluded and not committed: ["prev-item.ts"]'), result)
  const tree = gitAny(f.root, 'ls-tree', '-r', '--name-only', receipts[0].sha)
  assert.ok(!tree.includes('prev-item.ts'), tree)
  assert.ok(existsSync(join(f.workdir, 'prev-item.ts')), 'excluded file remains in the worktree')
})

test('an explicit selection omitting carried-over work names it instead of dropping it (#146 follow-up)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  const first = await offerLocalCommit({ ...f.scope, taskId: 'task-1', itemNumber: 7 })
  assert.ok(first)
  write(f.workdir, 'carried.ts', safeSource)
  assert.equal(await first.recordWork(), true)

  // Same item follow-up: carried.ts is adopted, but the explicit list
  // names only the new file — the omission must be reported, not silent.
  const receipts = []
  const scope = { ...f.scope, taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' }
  const ticket = await offerLocalCommit(scope, receipt => receipts.push(receipt))
  assert.ok(ticket)
  write(f.workdir, 'new.ts', safeSource)
  const marker = ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
  const result = await ticket.finish(
    `worker done\n${marker}${JSON.stringify({ message: 'fixture change', files: ['new.ts'] })}`, () => true)
  assert.equal(receipts.length, 1)
  assert.deepEqual(receipts[0].files, ['new.ts'])
  assert.ok(result.includes('Manta pre-existing changes excluded and not committed: ["carried.ts"]'), result)
  assert.ok(existsSync(join(f.workdir, 'carried.ts')), 'omitted carried work remains in the worktree')
})
