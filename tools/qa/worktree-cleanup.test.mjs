// Issue #118 regression tests for src/main/worktree-cleanup.ts.
// Run from the repository root:
//   node --test tools/qa/worktree-cleanup.test.mjs
//
// Every repository below is a disposable fixture under a fresh temp
// home (seeded from scratch, never a real project), and the module
// only ever removes fixture worktrees. Covered: squash/ancestor
// landing proofs by tree reflection, uncommitted changes integrated
// by another route (committed + staged + unstaged + untracked +
// deletions + mode changes), the 24-hour failed/cancelled boundary,
// protections outranking every rule, ignored files, broken git
// registrations, last-moment re-verification, symlink-safe sizing,
// and the scheduler's in-flight joining.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const {
  assessWorktreeCleanup, CleanupExclusion, cleanupRecheckAllows,
  directorySizeBytes, evaluateWorktreeCleanup, fingerprintFromEntries,
  removeAssessedWorktree, resolveCleanupItemsEvidence, WorktreeCleanupScheduler,
  CLEANUP_FAILED_GRACE_MS
} = load('../../src/main/worktree-cleanup.ts')

const NOW = Date.parse('2026-12-13T12:00:00Z')
const HOUR = 60 * 60 * 1000
const iso = (ms) => new Date(ms).toISOString()

const gitEnv = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  HOME: '/dev/null',
  LC_ALL: 'C'
}
const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv }).trim()

/**
 * Git-fixture tests register through testGit: the sandboxed shell
 * denies creating any path named `.git` (EPERM), so fixture setup
 * there throws a marked skip instead of a false failure — the same
 * tests run at full strength on the host. Real errors rethrow.
 */
const testGit = (name, fn) =>
  test(name, async (t) => {
    try {
      await fn(t)
    } catch (error) {
      if (error && error.sandboxSkip) {
        t.skip(error.message)
        return
      }
      throw error
    }
  })
const gitOk = (cwd, ...args) => {
  try {
    git(cwd, ...args)
    return true
  } catch {
    return false
  }
}

const homes = []
after(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true })
})

let counter = 0
/** A disposable repo + managed-root layout; one per test. */
function setup(t) {
  counter += 1
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'manta-wt-cleanup-'))
  homes.push(home)
  const root = join(home, 'repo')
  const gitDir = join(root, '.git')
  mkdirSync(root, { recursive: true })
  try {
    git(root, 'init', '-q', '-b', 'main')
  } catch (error) {
    const text = `${error?.stderr ?? ''}${error?.message ?? ''}`
    if (/Operation not permitted/.test(text) && /\.git/.test(text)) {
      throw Object.assign(
        new Error('sandbox denies creating .git paths (EPERM); git fixture tests run on the host'),
        { sandboxSkip: true }
      )
    }
    throw error
  }
  git(root, 'config', 'user.name', 'Fixture')
  git(root, 'config', 'user.email', 'fixture@example.invalid')
  writeFileSync(join(root, 'a.txt'), 'base-a\n')
  writeFileSync(join(root, 'b.txt'), 'base-b\n')
  writeFileSync(join(root, 'script.sh'), '#!/bin/sh\necho hi\n')
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', 'seed')
  const botId = 'fixture-bot'
  const managedRoots = [join(home, 'worktrees', botId)]
  mkdirSync(managedRoots[0], { recursive: true })
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return { home, root, gitDir, botId, managedRoots }
}

/** A Manta-shaped linked worktree: git registration + owner record. */
function addWorktree(f, mutate) {
  const id = `wk-20261212120000-${(++counter).toString(16).padStart(4, '0')}`
  const workdir = join(f.managedRoots[0], id)
  const branch = `manta/sample/${id}`
  git(f.root, 'worktree', 'add', '-q', '-b', branch, '--', workdir, 'HEAD')
  const { dev, ino } = lstatSync(workdir, { bigint: true })
  const adminDir = join(f.gitDir, 'worktrees', id)
  writeFileSync(
    join(adminDir, 'manta-owner.json'),
    JSON.stringify({ root: f.root, workdir, branch, device: String(dev), inode: String(ino) })
  )
  const ctx = { ...f, id, workdir, branch, adminDir }
  if (mutate) mutate(ctx)
  return ctx
}

function commitIn(workdir, message) {
  git(workdir, 'config', 'user.name', 'Fixture')
  git(workdir, 'config', 'user.email', 'fixture@example.invalid')
  git(workdir, 'add', '-A')
  git(workdir, 'commit', '-qm', message)
}

function assess(ctx, task = {}, protections = {}, items = { state: 'none' }) {
  return assessWorktreeCleanup({
    root: ctx.root,
    workdir: ctx.workdir,
    branch: ctx.branch,
    workerId: basename(ctx.workdir),
    managedRoots: ctx.managedRoots,
    protections,
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR), ...task },
    items,
    now: NOW
  })
}

testGit('squash-merged branch (different SHA, same net tree) is removed, branch kept', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'changed-a\n')
    writeFileSync(join(c.workdir, 'c.txt'), 'new-c\n')
    chmodSync(join(c.workdir, 'script.sh'), 0o755)
    commitIn(c.workdir, 'part one')
    writeFileSync(join(c.workdir, 'a.txt'), 'changed-a-final\n')
    commitIn(c.workdir, 'part two')
  })
  // Land it on main as one squash commit (the branch SHA never lands).
  git(f.root, 'merge', '-q', '--squash', ctx.branch)
  git(f.root, 'commit', '-qm', 'squashed feature')
  assert.notEqual(git(f.root, 'rev-parse', ctx.branch), git(f.root, 'rev-parse', 'main'))

  const assessment = await assess(ctx)
  assert.deepEqual(assessment.verdict, { action: 'delete', reason: 'merged' })
  assert.equal(assessment.evidence.landed, true)
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), true)
  assert.equal(existsSync(ctx.workdir), false, 'tree removed')
  assert.equal(gitOk(f.root, 'branch', '--list', ctx.branch), true)
  assert.notEqual(git(f.root, 'rev-parse', ctx.branch).trim(), '', 'branch history kept')
})

testGit('fast-forward landed branch is removed through plain git worktree remove', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'ff-a\n')
    commitIn(c.workdir, 'ff change')
  })
  git(f.root, 'merge', '-q', '--ff-only', ctx.branch)
  const assessment = await assess(ctx)
  assert.equal(assessment.verdict.action, 'delete')
  assert.equal(assessment.snapshot.forceAllowed, false)
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), true)
  assert.equal(existsSync(ctx.workdir), false)
})

testGit('unlanded own commits keep the tree (not-landed), nothing removed', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'unlanded\n')
    commitIn(c.workdir, 'not merged')
  })
  const assessment = await assess(ctx)
  assert.deepEqual(assessment.verdict, { action: 'keep', reason: 'not-landed' })
  assert.equal(assessment.evidence.landed, false)
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), false)
  assert.equal(existsSync(ctx.workdir), true)
})

testGit('uncommitted changes integrated by another route are verified whole, then removed', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'integrated-a\n') // unstaged edit
    rmSync(join(c.workdir, 'b.txt')) // deletion
    writeFileSync(join(c.workdir, 'new.txt'), 'integrated-new\n') // untracked
    chmodSync(join(c.workdir, 'script.sh'), 0o755) // mode change
    writeFileSync(join(c.workdir, 'staged.txt'), 'staged\n')
    git(c.workdir, 'add', 'staged.txt') // staged addition
  })
  // The identical final state lands on main by an independent route.
  writeFileSync(join(f.root, 'a.txt'), 'integrated-a\n')
  rmSync(join(f.root, 'b.txt'))
  writeFileSync(join(f.root, 'new.txt'), 'integrated-new\n')
  chmodSync(join(f.root, 'script.sh'), 0o755)
  writeFileSync(join(f.root, 'staged.txt'), 'staged\n')
  git(f.root, 'add', '-A')
  git(f.root, 'commit', '-qm', 'integrated by hand')

  const assessment = await assess(ctx)
  assert.equal(assessment.evidence.landed, true, JSON.stringify(assessment.evidence))
  assert.equal(assessment.verdict.action, 'delete')
  assert.equal(assessment.snapshot.forceAllowed, true, 'dirty but proven: forced removal')
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), true)
  assert.equal(existsSync(ctx.workdir), false)
})

testGit('uncommitted change missing from main keeps the tree; a later main edit also keeps it', async (t) => {
  const f = setup(t)
  const missing = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'only-in-worktree\n')
  })
  let assessment = await assess(missing)
  assert.equal(assessment.evidence.landed, false)
  assert.deepEqual(assessment.verdict, { action: 'keep', reason: 'dirty' })
  assert.equal(existsSync(missing.workdir), true)

  const later = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'integrated-then-edited\n')
  })
  writeFileSync(join(f.root, 'a.txt'), 'integrated-then-edited\n')
  git(f.root, 'add', '-A')
  git(f.root, 'commit', '-qm', 'integrated')
  writeFileSync(join(f.root, 'a.txt'), 'integrated-then-edited\nplus a later main-only line\n')
  git(f.root, 'add', '-A')
  git(f.root, 'commit', '-qm', 'later main edit')
  assessment = await assess(later)
  assert.equal(assessment.evidence.landed, false, 'later change makes the proof ambiguous')
  assert.equal(assessment.verdict.action, 'keep')
  assert.equal(existsSync(later.workdir), true)
})

testGit('ignored files keep even a landed tree', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'landed-a\n')
    commitIn(c.workdir, 'landed')
    mkdirSync(join(c.workdir, 'node_modules'), { recursive: true })
    writeFileSync(join(c.workdir, 'node_modules', 'pkg.js'), 'ignored\n')
  })
  git(f.root, 'merge', '-q', '--ff-only', ctx.branch)
  const assessment = await assess(ctx)
  assert.deepEqual(assessment.verdict, { action: 'keep', reason: 'ignored-files' })
  assert.equal(existsSync(ctx.workdir), true)
})

testGit('failed clean commit-free trees go only at 24h (boundary both sides)', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f)
  const before = await assess(ctx, {
    status: 'failed',
    finishedAt: iso(NOW - CLEANUP_FAILED_GRACE_MS + 1000)
  })
  assert.deepEqual(before.verdict, { action: 'keep', reason: 'waiting-24h' })
  const at = await assess(ctx, {
    status: 'failed',
    finishedAt: iso(NOW - CLEANUP_FAILED_GRACE_MS)
  })
  assert.deepEqual(at.verdict, { action: 'delete', reason: 'expired-failed' })
  assert.equal(await removeAssessedWorktree({ assessment: at, recheck: async () => true }), true)
  assert.equal(existsSync(ctx.workdir), false)

  const withCommits = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'own work\n')
    commitIn(c.workdir, 'own commit')
  })
  const kept = await assess(withCommits, {
    status: 'failed',
    finishedAt: iso(NOW - 30 * 24 * HOUR)
  })
  assert.deepEqual(kept.verdict, { action: 'keep', reason: 'not-landed' })
  assert.equal(existsSync(withCommits.workdir), true)

  const dirtyFailed = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'partial\n')
  })
  const dirty = await assess(dirtyFailed, {
    status: 'failed',
    finishedAt: iso(NOW - 30 * 24 * HOUR)
  })
  assert.deepEqual(dirty.verdict, { action: 'keep', reason: 'dirty' })
})

test('protections outrank every deletion rule (pure evaluator)', async () => {
  const base = {
    enabled: true,
    protections: {},
    managed: true,
    notRemovable: false,
    locked: false,
    exists: true,
    brokenRegistration: false,
    landed: true,
    hasChanges: true,
    hasOwnCommits: true,
    working: { clean: true, staged: false, unstaged: false, untracked: false, ignored: false, unmerged: false, ambiguous: false },
    items: { state: 'none' },
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR), updatedAt: iso(NOW - 2 * HOUR) },
    now: NOW
  }
  assert.deepEqual(evaluateWorktreeCleanup(base), { action: 'delete', reason: 'merged' })
  for (const [protections, reason] of [
    [{ running: true }, 'running'],
    [{ recovery: true }, 'recovery'],
    [{ approvalWaiting: true }, 'approval-waiting'],
    [{ waiting: true }, 'waiting'],
    [{ keepOpen: true }, 'keep-open'],
    [{ paused: true }, 'paused'],
    [{ shared: true }, 'shared']
  ]) {
    assert.deepEqual(
      evaluateWorktreeCleanup({ ...base, protections }),
      { action: 'keep', reason },
      JSON.stringify(protections)
    )
  }
  assert.deepEqual(
    evaluateWorktreeCleanup({ ...base, enabled: false }),
    { action: 'keep', reason: 'rules-off' }
  )
  assert.deepEqual(
    evaluateWorktreeCleanup({ ...base, task: { ...base.task, finishedAt: iso(NOW - 5 * 60 * 1000) } }),
    { action: 'keep', reason: 'recently-active' },
    'a just-landed tree keeps the one-hour grace'
  )
})

test('ledger resolution: links by worker and dispatch, mixed states, unknown', () => {
  const item = (status, refs, extra = {}) => ({
    status,
    links: refs.map((ref) => ({ kind: 'dispatch', ref })),
    ...extra
  })
  const ids = ['d1', 'd2']
  // No link to this worker / its dispatches -> none (exception off).
  assert.deepEqual(resolveCleanupItemsEvidence([], 'wk1', ids), { state: 'none' })
  assert.deepEqual(
    resolveCleanupItemsEvidence([item('done', ['other-worker'])], 'wk1', ids),
    { state: 'none' }
  )
  // Linked by worker id: all done is completed.
  assert.deepEqual(
    resolveCleanupItemsEvidence(
      [item('done', ['wk1']), item('done', ['d2'])],
      'wk1', ids
    ),
    { state: 'completed', count: 2 }
  )
  // Canceled is distinguished from done: done+canceled (and
  // canceled-only) never earns the completion exception.
  assert.deepEqual(
    resolveCleanupItemsEvidence(
      [item('done', ['wk1']), item('canceled', ['d2'])],
      'wk1', ids
    ),
    { state: 'canceled', count: 2 }
  )
  assert.deepEqual(
    resolveCleanupItemsEvidence([item('canceled', ['wk1'])], 'wk1', ids),
    { state: 'canceled', count: 1 }
  )
  // Any open state (or a parked question) anywhere holds everything.
  for (const open of ['planned', 'working', 'waiting', 'needs_you']) {
    assert.deepEqual(
      resolveCleanupItemsEvidence([item('done', ['wk1']), item(open, ['d1'])], 'wk1', ids),
      { state: 'open', count: 2 },
      open
    )
  }
  assert.deepEqual(
    resolveCleanupItemsEvidence([item('done', ['wk1'], { hasQuestion: true })], 'wk1', ids),
    { state: 'open', count: 1 }
  )
  // Non-dispatch links never link a case to the worker.
  assert.deepEqual(
    resolveCleanupItemsEvidence(
      [{ status: 'done', links: [{ kind: 'url', ref: 'wk1' }] }],
      'wk1', ids
    ),
    { state: 'none' }
  )
  // Unreadable ledger (null) is unknown — never none, never completed.
  assert.deepEqual(resolveCleanupItemsEvidence(null, 'wk1', ids), { state: 'unknown' })
})

test('completion exception: completed ledger removes unlanded trees, holds still win', () => {
  const base = {
    enabled: true,
    protections: {},
    managed: true,
    notRemovable: false,
    locked: false,
    exists: true,
    brokenRegistration: false,
    landed: false,
    hasChanges: true,
    hasOwnCommits: true,
    working: { clean: false, staged: true, unstaged: true, untracked: true, ignored: true, unmerged: true, ambiguous: true },
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR), updatedAt: iso(NOW - 2 * HOUR) },
    items: { state: 'completed', count: 2 },
    now: NOW
  }
  // Unlanded commits + dirty + ignored litter all go (branch kept by git).
  assert.deepEqual(evaluateWorktreeCleanup(base), { action: 'delete', reason: 'items-completed' })
  // Mere idle-retained / resumable past failure do not hold it forever.
  assert.deepEqual(
    evaluateWorktreeCleanup({
      ...base,
      protections: { retained: true, resumableFailure: true }
    }),
    { action: 'delete', reason: 'items-completed' }
  )
  // Without a completed ledger those same holds apply normally.
  const noItems = { ...base, items: { state: 'none' }, landed: false }
  assert.deepEqual(
    evaluateWorktreeCleanup({
      ...noItems,
      protections: { resumableFailure: true },
      working: { ...base.working, ignored: false, unmerged: false, ambiguous: false }
    }),
    { action: 'keep', reason: 'recovery' }
  )
  assert.deepEqual(
    evaluateWorktreeCleanup({
      ...noItems,
      protections: { retained: true },
      working: { ...base.working, ignored: false, unmerged: false, ambiguous: false }
    }),
    { action: 'keep', reason: 'keep-open' }
  )
  // Hard holds beat the exception.
  for (const protections of [
    { running: true }, { recovery: true }, { approvalWaiting: true },
    { waiting: true }, { keepOpen: true }, { paused: true }, { shared: true }
  ]) {
    assert.equal(
      evaluateWorktreeCleanup({ ...base, protections }).action,
      'keep',
      JSON.stringify(protections)
    )
  }
  assert.equal(evaluateWorktreeCleanup({ ...base, locked: true }).reason, 'locked')
  assert.equal(evaluateWorktreeCleanup({ ...base, managed: false }).reason, 'not-managed')
  assert.equal(evaluateWorktreeCleanup({ ...base, notRemovable: true }).reason, 'not-removable')
  assert.equal(evaluateWorktreeCleanup({ ...base, locked: null }).reason, 'git-unknown')

  // One open linked case protects even the merged route…
  assert.deepEqual(
    evaluateWorktreeCleanup({ ...base, items: { state: 'open', count: 1 }, landed: true }),
    { action: 'keep', reason: 'items-open' }
  )
  // …and an unreadable ledger protects even the 24-hour route.
  assert.deepEqual(
    evaluateWorktreeCleanup({
      ...base,
      items: { state: 'unknown' },
      landed: false,
      hasOwnCommits: false,
      working: { clean: true, staged: false, unstaged: false, untracked: false, ignored: false, unmerged: false, ambiguous: false },
      task: { status: 'failed', finishedAt: iso(NOW - 30 * 24 * HOUR) }
    }),
    { action: 'keep', reason: 'items-unknown' }
  )
  // The 24-hour rule is not shortened by integration judgement:
  // an unchanged failed tree with no ledger still waits its 24h.
  assert.deepEqual(
    evaluateWorktreeCleanup({
      ...base,
      items: { state: 'none' },
      landed: false,
      hasOwnCommits: false,
      hasChanges: false,
      working: { clean: true, staged: false, unstaged: false, untracked: false, ignored: false, unmerged: false, ambiguous: false },
      task: { status: 'failed', finishedAt: iso(NOW - HOUR) }
    }),
    { action: 'keep', reason: 'waiting-24h' }
  )
})

test('review regressions: canceled falls to ordinary rules; recheck re-demands done; exclusion holds', () => {
  const dirtyUnlanded = {
    enabled: true,
    protections: {},
    managed: true,
    notRemovable: false,
    locked: false,
    exists: true,
    brokenRegistration: false,
    landed: false,
    hasChanges: true,
    hasOwnCommits: true,
    working: { clean: false, staged: true, unstaged: true, untracked: true, ignored: true, unmerged: false, ambiguous: false },
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR), updatedAt: iso(NOW - 2 * HOUR) },
    items: { state: 'canceled', count: 2 },
    now: NOW
  }
  // Canceled-mixed ledger: no force-delete of unlanded diffs —
  // the ordinary dirty protection answers instead.
  assert.deepEqual(
    evaluateWorktreeCleanup({ ...dirtyUnlanded, working: { ...dirtyUnlanded.working, ignored: false } }),
    { action: 'keep', reason: 'dirty' }
  )
  // …but a landed tree with canceled cases still goes as merged.
  assert.deepEqual(
    evaluateWorktreeCleanup({
      ...dirtyUnlanded,
      landed: true,
      working: { clean: true, staged: false, unstaged: false, untracked: false, ignored: false, unmerged: false, ambiguous: false }
    }),
    { action: 'delete', reason: 'merged' }
  )

  // The last-moment predicate: an items-completed verdict whose
  // ledger slipped to none/canceled (closed worker, no other holds)
  // must refuse — this is the reviewed stale-verdict hole.
  const completedVerdict = { reason: 'items-completed', enabled: true, protections: {} }
  assert.equal(
    cleanupRecheckAllows({ ...completedVerdict, items: { state: 'none' } }),
    false,
    'links vanished (completed -> none) refuses'
  )
  assert.equal(
    cleanupRecheckAllows({ ...completedVerdict, items: { state: 'canceled', count: 1 } }),
    false,
    'completed -> canceled refuses'
  )
  assert.equal(
    cleanupRecheckAllows({ ...completedVerdict, items: { state: 'completed', count: 1 } }),
    true
  )
  // Ordinary verdicts ride the same predicate for settings/pause.
  assert.equal(
    cleanupRecheckAllows({ reason: 'merged', enabled: false, protections: {}, items: { state: 'none' } }),
    false,
    'settings toggled off after assessment refuses'
  )
  assert.equal(
    cleanupRecheckAllows({ reason: 'merged', enabled: true, protections: { paused: true }, items: { state: 'none' } }),
    false,
    'bot paused after assessment refuses'
  )
  assert.equal(
    cleanupRecheckAllows({ reason: 'merged', enabled: true, protections: {}, items: { state: 'open', count: 1 } }),
    false,
    'a case opened after assessment refuses every route'
  )
  assert.equal(
    cleanupRecheckAllows({
      reason: 'merged', enabled: true,
      protections: { resumableFailure: true }, items: { state: 'none' }
    }),
    false
  )
  assert.equal(
    cleanupRecheckAllows({
      reason: 'merged', enabled: true,
      protections: { resumableFailure: true, retained: true },
      items: { state: 'completed', count: 1 }
    }),
    true,
    'completed ledger still lifts retained/resumable for ordinary routes'
  )

  // Exclusion: one holder at a time per worker key.
  const exclusion = new CleanupExclusion()
  assert.equal(exclusion.tryAcquire('bot/wk1'), true)
  assert.equal(exclusion.tryAcquire('bot/wk1'), false)
  assert.equal(exclusion.isHeld('bot/wk1'), true)
  assert.equal(exclusion.tryAcquire('bot/wk2'), true, 'other workers unaffected')
  exclusion.release('bot/wk1')
  assert.equal(exclusion.isHeld('bot/wk1'), false)
  assert.equal(exclusion.tryAcquire('bot/wk1'), true)
})

test('fingerprint builder: one sorted row per entry from the single read pass', () => {
  const oid = 'a'.repeat(40)
  const rows = fingerprintFromEntries(
    [
      { code: ' M', path: 'a.txt' },
      { code: '??', path: 'new.txt' },
      { code: ' D', path: 'gone.txt' },
      { code: '!!', path: 'node_modules' },
      { code: 'UU', path: 'conflicted.txt' }
    ],
    new Map([
      ['a.txt', { mode: '100644', oid }],
      ['new.txt', { mode: '100755', oid }],
      ['gone.txt', null],
      ['conflicted.txt', 'ambiguous']
    ])
  )
  assert.deepEqual(rows, [
    ' D gone.txt -',
    ` M a.txt 100644:${oid}`,
    '!! node_modules ignored',
    `?? new.txt 100755:${oid}`,
    'UU conflicted.txt !'
  ])
})

test('vanished vs access-error: only ENOENT may enter the broken-registration path', async (t) => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'manta-wt-access-'))
  homes.push(home)
  t.after(() => rmSync(home, { recursive: true, force: true }))
  // The managed root itself is a file: lstat of the workdir fails
  // ENOTDIR (an access error), not ENOENT.
  const fileRoot = join(home, 'not-a-dir')
  writeFileSync(fileRoot, 'x\n')
  const workerId = 'wk-20261212120000-abcd'
  const accessError = await assessWorktreeCleanup({
    root: join(home, 'repo'),
    workdir: join(fileRoot, workerId),
    branch: 'manta/sample/' + workerId,
    workerId,
    managedRoots: [fileRoot],
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR) },
    items: { state: 'none' },
    now: NOW
  })
  assert.equal(accessError.evidence.brokenRegistration, false)
  assert.equal(accessError.snapshot, null)
  assert.equal(accessError.verdict.action, 'keep')

  // A cleanly missing workdir with no provable registration is also
  // kept (git cannot prove ownership) — never assumed gone-and-safe.
  const missing = await assessWorktreeCleanup({
    root: join(home, 'no-repo'),
    workdir: join(home, 'worktrees', 'bot', workerId),
    branch: 'manta/sample/' + workerId,
    workerId,
    managedRoots: [join(home, 'worktrees', 'bot')],
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR) },
    items: { state: 'none' },
    now: NOW
  })
  assert.equal(missing.evidence.exists, false)
  assert.equal(missing.verdict.action, 'keep')
})

testGit('completed ledger removes a dirty unlanded tree (ignored litter included), branch kept', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'own-commit-a\n')
    commitIn(c.workdir, 'unlanded own commit')
    writeFileSync(join(c.workdir, 'a.txt'), 'uncommitted-edit\n')
    writeFileSync(join(c.workdir, 'untracked.txt'), 'untracked\n')
    mkdirSync(join(c.workdir, 'node_modules'), { recursive: true })
    writeFileSync(join(c.workdir, 'node_modules', 'pkg.js'), 'ignored dep\n')
  })
  const items = { state: 'completed', count: 2 }
  const assessment = await assess(ctx, {}, {}, items)
  assert.deepEqual(assessment.verdict, { action: 'delete', reason: 'items-completed' })
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), true)
  assert.equal(existsSync(ctx.workdir), false)
  assert.equal(git(f.root, 'rev-parse', ctx.branch).length > 0, true, 'branch history kept')
})

testGit('one open linked case protects even a merged tree; recheck flip aborts removal', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'merged-a\n')
    commitIn(c.workdir, 'merged change')
  })
  git(f.root, 'merge', '-q', '--ff-only', ctx.branch)
  const open = await assess(ctx, {}, {}, { state: 'open', count: 1 })
  assert.deepEqual(open.verdict, { action: 'keep', reason: 'items-open' })
  assert.equal(existsSync(ctx.workdir), true)

  const done = await assess(ctx, {}, {}, { state: 'completed', count: 1 })
  assert.equal(done.verdict.action, 'delete')
  // A case reopened between assessment and removal flips the recheck.
  assert.equal(await removeAssessedWorktree({ assessment: done, recheck: async () => false }), false)
  assert.equal(existsSync(ctx.workdir), true)
})

testGit('a change added after judgement refuses the forced merged removal', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'landed-dirty-a\n')
  })
  writeFileSync(join(f.root, 'a.txt'), 'landed-dirty-a\n')
  commitIn(f.root, 'integrated independently')
  const assessment = await assess(ctx)
  assert.equal(assessment.snapshot.forceAllowed, true)
  assert.equal(assessment.evidence.landed, true)
  assert.equal(assessment.verdict.action, 'delete')
  // A new unlanded change appears after judgement.
  writeFileSync(join(ctx.workdir, 'late.txt'), 'added after judgement\n')
  assert.equal(
    await removeAssessedWorktree({ assessment, recheck: async () => true }),
    false,
    'post-judgement change refuses the removal'
  )
  assert.equal(existsSync(ctx.workdir), true)
})

testGit('a git-locked landed tree is kept until unlocked', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'locked-a\n')
    commitIn(c.workdir, 'locked change')
  })
  git(f.root, 'merge', '-q', '--ff-only', ctx.branch)
  git(f.root, 'worktree', 'lock', ctx.workdir)
  const assessment = await assess(ctx)
  assert.deepEqual(assessment.verdict, { action: 'keep', reason: 'locked' })
  git(f.root, 'worktree', 'unlock', ctx.workdir)
})

testGit('unlanded-symlink and outside-root trees are never touched', async (t) => {
  const f = setup(t)
  const outside = join(f.home, 'elsewhere')
  mkdirSync(outside, { recursive: true })
  const outsider = addWorktree(f)
  git(f.root, 'worktree', 'move', outsider.workdir, join(outside, outsider.id))
  const stray = await assessWorktreeCleanup({
    root: f.root,
    workdir: join(outside, basename(outsider.workdir)),
    branch: outsider.branch,
    workerId: basename(outsider.workdir),
    managedRoots: f.managedRoots,
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR) },
    items: { state: 'none' },
    now: NOW
  })
  assert.deepEqual(stray.verdict, { action: 'keep', reason: 'not-managed' })

  const symlinked = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'link-target.txt'), 'real\n')
    git(c.workdir, 'add', 'link-target.txt')
    git(c.workdir, 'commit', '-qm', 'seed link target')
    rmSync(join(c.workdir, 'link-target.txt'))
    symlinkSync('/etc/hosts', join(c.workdir, 'link-target.txt'))
  })
  const assessment = await assess(symlinked)
  assert.equal(assessment.verdict.action, 'keep', 'symlink state cannot be proven')
  assert.equal(existsSync(symlinked.workdir), true)
})

testGit('broken registration: proven admin entry removed alone, siblings and branch intact', async (t) => {
  const f = setup(t)
  const sibling = addWorktree(f)
  const ctx = addWorktree(f)
  const branch = ctx.branch
  rmSync(ctx.workdir, { recursive: true, force: true })

  const assessment = await assess(ctx)
  assert.deepEqual(assessment.verdict, { action: 'delete', reason: 'broken-registration' })
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), true)
  assert.equal(existsSync(ctx.adminDir), false, 'only its admin entry went')
  assert.equal(existsSync(sibling.workdir), true, 'sibling checkout untouched')
  assert.match(git(f.root, 'worktree', 'list', '--porcelain'), new RegExp(sibling.workdir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(git(f.root, 'rev-parse', branch).length > 0, true, 'branch kept')

  // An owner record that does not match is never removed.
  const impostor = addWorktree(f)
  const ownerPath = join(impostor.adminDir, 'manta-owner.json')
  const owner = JSON.parse((await import('node:fs')).readFileSync(ownerPath, 'utf8'))
  writeFileSync(ownerPath, JSON.stringify({ ...owner, branch: 'manta/sample/other' }))
  rmSync(impostor.workdir, { recursive: true, force: true })
  const kept = await assess(impostor)
  assert.equal(kept.verdict.action, 'keep')
  assert.equal(existsSync(impostor.adminDir), true)
})

testGit('last-moment re-verification refuses drift and protection flips (retryable)', async (t) => {
  const f = setup(t)
  const ctx = addWorktree(f, (c) => {
    writeFileSync(join(c.workdir, 'a.txt'), 'race-a\n')
    commitIn(c.workdir, 'race change')
  })
  git(f.root, 'merge', '-q', '--ff-only', ctx.branch)
  const assessment = await assess(ctx)
  assert.equal(assessment.verdict.action, 'delete')
  assert.equal(
    await removeAssessedWorktree({ assessment, recheck: async () => false }),
    false,
    'a resume/protection flip at the last moment aborts'
  )
  assert.equal(existsSync(ctx.workdir), true)

  // HEAD moves after assessment: the snapshot no longer matches.
  writeFileSync(join(ctx.workdir, 'a.txt'), 'race-a-v2\n')
  commitIn(ctx.workdir, 'one more commit')
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), false)
  assert.equal(existsSync(ctx.workdir), true)

  const fresh = await assess(ctx)
  assert.deepEqual(fresh.verdict, { action: 'keep', reason: 'not-landed' })
})

test('size accounting counts real files only and never follows symlinks', async (t) => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'manta-wt-size-'))
  homes.push(home)
  const dir = join(home, 'usage')
  mkdirSync(join(dir, 'sub'), { recursive: true })
  writeFileSync(join(dir, 'real.bin'), Buffer.alloc(100))
  writeFileSync(join(dir, 'sub', 'nested.bin'), Buffer.alloc(50))
  writeFileSync(join(home, 'outside.bin'), Buffer.alloc(10_000))
  try {
    symlinkSync(join(home, 'outside.bin'), join(dir, 'file-link'))
    symlinkSync(home, join(dir, 'dir-link'))
  } catch (error) {
    if (error?.code === 'EPERM') {
      t.skip('sandbox denies symlink creation (EPERM); runs on the host')
      return
    }
    throw error
  }
  assert.equal(await directorySizeBytes(dir), 150)
})

test('scheduler joins concurrent runs and recovers after a failure', async () => {
  let calls = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const scheduler = new WorktreeCleanupScheduler(async () => {
    calls += 1
    await gate
  })
  const first = scheduler.runNow()
  const second = scheduler.runNow()
  assert.equal(first, second, 'concurrent callers share one in-flight run')
  assert.equal(scheduler.running, true)
  release()
  await first
  assert.equal(calls, 1)
  await scheduler.runNow()
  assert.equal(calls, 2, 'after settling, the next run starts fresh')

  let attempts = 0
  const flaky = new WorktreeCleanupScheduler(async () => {
    attempts += 1
    if (attempts === 1) throw new Error('sweep failed')
  })
  await flaky.runNow()
  await flaky.runNow()
  assert.equal(attempts, 2, 'a failed run is retryable on the next tick')
  flaky.start(60 * 60 * 1000)
  flaky.stop()
})

testGit('dirname sanity: managed root is the worker-id parent, main checkout is not removable', async (t) => {
  const f = setup(t)
  assert.equal(dirname(f.managedRoots[0]).endsWith('worktrees'), true)
  const assessment = await assessWorktreeCleanup({
    root: f.root,
    workdir: f.root,
    branch: 'main',
    workerId: basename(f.root),
    managedRoots: [dirname(f.root)],
    task: { status: 'done', finishedAt: iso(NOW - 2 * HOUR) },
    items: { state: 'none' },
    now: NOW
  })
  assert.deepEqual(assessment.verdict, { action: 'keep', reason: 'not-removable' })
})

testGit('completed ledger cannot delete a replacement checkout with copied metadata', async (t) => {
  const ctx = addWorktree(setup(t))
  const completed = { state: 'completed', count: 1 }
  const assessment = await assess(ctx, {}, {}, completed)
  assert.equal(assessment.verdict.action, 'delete')
  const original = join(ctx.home, 'original')
  renameSync(ctx.workdir, original)
  mkdirSync(ctx.workdir)
  renameSync(join(original, '.git'), join(ctx.workdir, '.git'))
  writeFileSync(join(ctx.workdir, 'mine.txt'), 'unrelated')
  assert.equal((await assess(ctx, {}, {}, completed)).verdict.action, 'keep')
  assert.equal(await removeAssessedWorktree({ assessment, recheck: async () => true }), false)
  assert.ok(existsSync(join(ctx.workdir, 'mine.txt')))
})

testGit('an unlanded index version behind an integrated working file is protected', async (t) => {
  const ctx = addWorktree(setup(t))
  writeFileSync(join(ctx.workdir, 'a.txt'), 'index-only')
  git(ctx.workdir, 'add', 'a.txt')
  writeFileSync(join(ctx.workdir, 'a.txt'), 'integrated')
  writeFileSync(join(ctx.root, 'a.txt'), 'integrated')
  commitIn(ctx.root, 'land final file only')
  assert.equal((await assess(ctx)).verdict.action, 'keep')
})
