import { gitBytes, readRegular } from './worker-git'
import { randomUUID } from 'node:crypto'
import {
  lstat,
  readdir,
  rename,
  rm,
  rmdir,
  realpath,
  stat
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

/**
 * Worker-worktree auto-cleanup (issue #118): the judgement and the
 * removal live here, in one independent module, so the launch sweep,
 * the periodic sweep and the settings panel all read the same
 * verdict — and so neighbouring work (#113/#116/#117) never has to
 * merge through this logic inside workers.ts.
 *
 * The shape follows Orca's workspace cleanup (registered locally at
 * ~/src/github.com/stablyai/orca): a pure evaluator
 * (src/shared/workspace-cleanup/workspace-cleanup-evaluation.ts)
 * decides delete/keep from evidence with protections first, a
 * merge proof (src/shared/git/branches/git-branch-target-proof.ts)
 * proves a branch landed in its target — squash and rebase included,
 * by tree/diff reflection rather than commit identity — and a
 * checked deletion (workspace-cleanup-checked-deletion.ts) re-verifies
 * right before removal. Broken registrations are removed the way
 * Orca's missing-worktree-registration-removal.ts does: stage the one
 * admin directory out, re-verify it, then dispose of the staged copy.
 * No blanket `git worktree prune` ever runs here — only the exact
 * worktree (or its exact admin entry) this module verified is touched.
 *
 * Manta's rules (the brief's six clauses):
 *  1. A tree whose every change — own commits, index, working tree,
 *     untracked files, deletions, mode changes — is reflected in the
 *     local `main` is removed (squash lands different SHAs; the trees
 *     match). Any missing piece, later edit on `main`, submodule or
 *     symlink ambiguity keeps the tree.
 *  2. A failed/cancelled task with no changes and no own commits is
 *     removed only 24h after it finished — the launch sweep's old
 *     immediate path now follows the same rule, so a fresh failure is
 *     never swept on the next restart.
 *  3. Finished-but-unlanded work stays, with the reason recorded once
 *     on the dispatch record (workers.ts writes it; repeated sweeps
 *     with the same verdict write nothing).
 *  4. Protections come first: running, waiting (queued/reserved),
 *     approval/question waits, recovery targets, kept-open, paused
 *     bots, shared trees and git locks all keep the tree.
 *  5. A registration whose checkout has vanished is removed only when
 *     Manta ownership is proven for that exact admin directory.
 *  6. Removal re-verifies at the last moment (fresh protections, HEAD,
 *     main, branch ref, owner record, lock) and never force-removes a
 *     tree whose contents were not proven reflected in `main` —
 *     except clause 7. Branches and history are always kept.
 *  7. Owner's completion exception (additional instruction):
 *     a Manta-managed dedicated worktree whose linked bot items
 *     (案件 — resolved from the item ledger through dispatch links
 *     to this worker and each of its dispatches) number at least one
 *     and are ALL done (canceled cases do NOT count as completed —
 *     a canceled case falls back to the ordinary rules and never
 *     earns this exception on its own; no question waiting) is
 *     removed even with unlanded commits or uncommitted/untracked
 *     diffs still in the tree — no diff evacuation, the branch is
 *     kept, and the tree's unlanded work is lost by the owner's
 *     explicit rule. A merely finished worker is NOT a completed
 *     case. Any linked item still open (planned/working/waiting/
 *     needs_you or a question waiting) protects the tree from EVERY
 *     deletion route, and an unreadable ledger does too; without
 *     linked items this exception never applies. Under a completed
 *     ledger, idle/retained state, a resumable past failure and
 *     ordinary ignored files (node_modules, build output) do not
 *     keep the tree forever — but explicit keep-open, running,
 *     resuming, recovering, reserved/waiting, approval waits,
 *     paused bots, shared trees, locks, unmanaged paths and the
 *     main checkout still protect it, and the ledger is re-read at
 *     the last moment so a reopened item aborts the removal.
 *     Outside this exception the unlanded-diff protections and the
 *     24-hour failed/cancelled rule stand unchanged — the
 *     integration judgement never shortens them.
 */

/** One hour: a just-landed tree may still be re-opened for a follow-up. */
export const CLEANUP_RECENT_GRACE_MS = 60 * 60 * 1000
/** Failed/cancelled, clean and commit-free trees go after this long. */
export const CLEANUP_FAILED_GRACE_MS = 24 * 60 * 60 * 1000
/** The local integration target, as the host commit path already uses. */
export const CLEANUP_MAIN_REF = 'refs/heads/main'

export type CleanupReasonCode =
  | 'merged'
  | 'expired-failed'
  | 'broken-registration'
  | 'items-completed'
  | 'items-open'
  | 'items-unknown'
  | 'not-landed'
  | 'dirty'
  | 'ignored-files'
  | 'ambiguous'
  | 'git-unknown'
  | 'unchanged'
  | 'waiting-24h'
  | 'recently-active'
  | 'running'
  | 'waiting'
  | 'approval-waiting'
  | 'recovery'
  | 'keep-open'
  | 'paused'
  | 'shared'
  | 'locked'
  | 'not-managed'
  | 'not-removable'
  | 'rules-off'
  | 'delete-failed'

export interface CleanupProtections {
  /** A run is executing, or a task record is still running. */
  running?: boolean
  /** Queued briefs, reserved/waiting briefs, or a gate-held first task. */
  waiting?: boolean
  /** A pending gate, an unconsumed decision, or a parked approval/question. */
  approvalWaiting?: boolean
  /**
   * Actively recovering right now: an unconfirmed restart
   * (needsConfirmation) or a durable resume claim with no
   * continuation yet. A merely resumable past failure is NOT this —
   * it is `resumableFailure` below, which the completion exception
   * (clause 7) does not treat as a permanent hold.
   */
  recovery?: boolean
  /** A past failure the owner could still manually resume. */
  resumableFailure?: boolean
  /** The owner's explicit keep-open hold on the worker. */
  keepOpen?: boolean
  /**
   * Retained addressable (an idle persistent worker). Holds every
   * ordinary route, but clause 7's completed ledger lifts it —
   * mere idleness is not a completed case, yet it also does not
   * keep a completed case's tree forever.
   */
  retained?: boolean
  /** The owning bot is paused. */
  paused?: boolean
  /** Another worker record owns the same tree (or a live run occupies it). */
  shared?: boolean
}

/**
 * The linked bot items (案件) of one tree, resolved from the bot's
 * item ledger (the full ledger, completed items included — clause 7).
 * `none` = no item links to this worker or any of its dispatches;
 * `completed` = at least one linked item and every linked item is
 * done (no question waiting; a canceled case is `canceled`, never
 * `completed`); `open` = at least one
 * linked item is still planned/working/waiting/needs_you or has a
 * question waiting; `unknown` = the ledger could not be read or
 * resolved (corrupt, unreadable, ambiguous). Fail-closed: anything
 * but `completed` never earns the exception, and `open`/`unknown`
 * protect the tree from every route.
 */
export type CleanupItemsEvidence =
  | { state: 'none' }
  | { state: 'completed'; count: number }
  | { state: 'open'; count: number }
  /**
   * Every linked case is closed, but at least one is canceled:
   * canceled is distinguished from done — the completion exception
   * never applies, and the ordinary rules judge the tree instead
   * (an unlanded tree stays, a landed one may still go as merged).
   */
  | { state: 'canceled'; count: number }
  | { state: 'unknown' }

/** One ledger row as the resolver needs it (items.ts's BotItem, trimmed). */
export interface CleanupItemFact {
  status: string
  /** A question is parked on the item (needs_you), even if status lagged. */
  hasQuestion?: boolean
  links: readonly { kind: string; ref: string }[]
}

/**
 * Resolve one worker's linked items from ledger facts: an item is
 * linked when a `dispatch` link names this worker or any of the
 * worker's dispatch ids (items.ts's viewItem resolution, id first,
 * then worker). Pure and git-free, so the judgement is testable
 * from ledger mocks alone; `null` items (ledger unreadable) resolve
 * to `unknown`, never to `none`.
 */
export function resolveCleanupItemsEvidence(
  items: readonly CleanupItemFact[] | null,
  workerId: string,
  dispatchIds: readonly string[]
): CleanupItemsEvidence {
  if (items === null) return { state: 'unknown' }
  const dispatchSet = new Set(dispatchIds)
  const linked = items.filter((item) =>
    item.links.some(
      (link) =>
        link.kind === 'dispatch' &&
        (link.ref === workerId || dispatchSet.has(link.ref))
    )
  )
  if (linked.length === 0) return { state: 'none' }
  const open = (item: CleanupItemFact): boolean =>
    item.hasQuestion === true ||
    (item.status !== 'done' && item.status !== 'canceled')
  if (linked.some(open)) return { state: 'open', count: linked.length }
  // All closed from here: the exception needs every case DONE.
  // Any canceled case keeps the exception off (ordinary rules).
  return linked.every((item) => item.status === 'done')
    ? { state: 'completed', count: linked.length }
    : { state: 'canceled', count: linked.length }
}

/**
 * The last-moment recheck (clause 7 + the checked-deletion rule):
 * given the verdict being removed under, the FRESH protections,
 * items evidence and settings flag must still allow it. The sharp
 * edge is `items-completed`: a ledger that slipped from
 * `completed` to `none`/`canceled` (links removed, store replaced)
 * must refuse — the stale assessment may not force-delete
 * unintegrated diffs on yesterday's evidence. Settings off and a
 * newly paused bot refuse every route.
 */
export function cleanupRecheckAllows(input: {
  reason: CleanupReasonCode
  enabled: boolean
  protections: CleanupProtections
  items: CleanupItemsEvidence
}): boolean {
  if (!input.enabled) return false
  const p = input.protections
  if (p.running || p.recovery || p.approvalWaiting || p.waiting ||
      p.keepOpen || p.paused || p.shared) {
    return false
  }
  if (input.items.state === 'open' || input.items.state === 'unknown') {
    return false
  }
  if (input.reason === 'items-completed') {
    return input.items.state === 'completed' && input.items.count > 0
  }
  if (input.items.state !== 'completed' && (p.resumableFailure || p.retained)) {
    return false
  }
  return true
}

/**
 * Per-worker exclusion for the removal window: while a sweep holds
 * a worker's tree for checked deletion, no send/resume may start a
 * task on that worker (workers.ts checks `isHeld` in its start
 * paths). Held from before the first recheck until after the
 * removal settles, so the async git execution cannot race a fresh
 * run into the tree being removed.
 */
export class CleanupExclusion {
  private held = new Set<string>()

  /** Take the hold; false when already held (another removal owns it). */
  tryAcquire(key: string): boolean {
    if (this.held.has(key)) return false
    this.held.add(key)
    return true
  }

  release(key: string): void {
    this.held.delete(key)
  }

  isHeld(key: string): boolean {
    return this.held.has(key)
  }
}

export interface CleanupTaskEvidence {
  status?: string
  finishedAt?: string | null
  updatedAt?: string | null
  createdAt?: string | null
}

export interface CleanupWorkingEvidence {
  /** No staged, unstaged, untracked or unmerged entries. */
  clean: boolean | null
  staged: boolean
  unstaged: boolean
  untracked: boolean
  ignored: boolean
  unmerged: boolean
  /** Index flags, symlinks or other shapes the proof cannot reason about. */
  ambiguous: boolean
}

export interface CleanupEvidence {
  enabled: boolean
  protections: CleanupProtections
  /** The workdir is exactly a Manta-managed root + this worker id, with a proven owner record. */
  managed: boolean
  /** The workdir is the repository's own main checkout. */
  notRemovable: boolean
  /** `git worktree lock` (or a `locked` admin file) holds it; null = unchecked. */
  locked: boolean | null
  exists: boolean
  /** The checkout is gone and its registration is proven Manta-owned (or absent). */
  brokenRegistration: boolean
  /** Every change (committed + index + working tree + untracked) is reflected in main. */
  landed: boolean | null
  /** The branch carries a net change over its merge-base with main. */
  hasChanges: boolean | null
  /** The branch carries own commits over that merge-base (working tree aside). */
  hasOwnCommits: boolean | null
  working: CleanupWorkingEvidence
  task: CleanupTaskEvidence
  /** Linked bot items (clause 7); absent evidence reads `unknown` (fail-closed). */
  items: CleanupItemsEvidence
  now: number
}

export interface CleanupVerdict {
  action: 'delete' | 'keep'
  reason: CleanupReasonCode
}

const UNKNOWN_WORKING: CleanupWorkingEvidence = {
  clean: null,
  staged: false,
  unstaged: false,
  untracked: false,
  ignored: false,
  unmerged: false,
  ambiguous: false
}

function stampMs(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function lastActivityMs(task: CleanupTaskEvidence): number | null {
  const stamps = [task.finishedAt, task.updatedAt, task.createdAt]
    .map(stampMs)
    .filter((ms): ms is number => ms !== null)
  return stamps.length ? Math.max(...stamps) : null
}

/**
 * The one decision every entry point shares (Orca's
 * evaluateWorkspaceCleanup shape): protections first, then the
 * destructive rules, fail-closed whenever evidence is missing.
 */
export function evaluateWorktreeCleanup(evidence: CleanupEvidence): CleanupVerdict {
  const keep = (reason: CleanupReasonCode): CleanupVerdict => ({ action: 'keep', reason })
  if (!evidence.enabled) return keep('rules-off')
  const p = evidence.protections
  if (p.running) return keep('running')
  if (p.recovery) return keep('recovery')
  if (p.approvalWaiting) return keep('approval-waiting')
  if (p.waiting) return keep('waiting')
  if (p.keepOpen) return keep('keep-open')
  if (p.paused) return keep('paused')
  if (p.shared) return keep('shared')
  // Clause 7's ledger guard covers EVERY route: one linked item
  // still open (or a question waiting on it), or a ledger whose
  // state cannot be confirmed, holds the tree even from the merged
  // and 24-hour paths. No linked items (`none`) leaves them alone.
  if (evidence.items.state === 'open') return keep('items-open')
  if (evidence.items.state === 'unknown') return keep('items-unknown')
  if (evidence.notRemovable) return keep('not-removable')
  if (!evidence.managed) return keep('not-managed')
  if (evidence.locked === null) return keep('git-unknown')
  if (evidence.locked) return keep('locked')
  if (evidence.brokenRegistration) {
    return { action: 'delete', reason: 'broken-registration' }
  }
  if (!evidence.exists) return keep('git-unknown')
  if (evidence.task.status === 'running') return keep('running')
  // Clause 7: every linked case completed — remove with whatever
  // unlanded diffs remain (branch kept; no evacuation). This is the
  // owner's rule, not an integration judgement, so it neither needs
  // nor shortens the 24-hour rule below. Explicit holds and active
  // recovery already returned above; mere idleness (retained), a
  // resumable past failure, and ignored build litter do not hold.
  if (evidence.items.state === 'completed') {
    if (!(evidence.items.count > 0)) return keep('items-unknown')
    return { action: 'delete', reason: 'items-completed' }
  }
  if (p.resumableFailure) return keep('recovery')
  if (p.retained) return keep('keep-open')
  const w = evidence.working
  if (w.ambiguous || w.unmerged) return keep('ambiguous')
  // Unknown ignored files are never deleted collaterally (brief ⑥);
  // Orca's bot cleanup holds the same strictly-lossless line.
  if (w.ignored) return keep('ignored-files')

  if (evidence.landed === true) {
    const last = lastActivityMs(evidence.task)
    if (last === null) return keep('git-unknown')
    if (evidence.now - last < CLEANUP_RECENT_GRACE_MS) return keep('recently-active')
    return { action: 'delete', reason: 'merged' }
  }

  if (evidence.task.status === 'failed') {
    if (w.clean === null) return keep('git-unknown')
    if (!w.clean) return keep('dirty')
    if (evidence.hasOwnCommits === null) return keep('git-unknown')
    if (evidence.hasOwnCommits) return keep('not-landed')
    const finished = stampMs(evidence.task.finishedAt)
    if (finished === null) return keep('git-unknown')
    return evidence.now - finished >= CLEANUP_FAILED_GRACE_MS
      ? { action: 'delete', reason: 'expired-failed' }
      : keep('waiting-24h')
  }

  if (w.clean === null) return keep('git-unknown')
  if (!w.clean) return keep('dirty')
  if (evidence.hasChanges === null) return keep('git-unknown')
  if (!evidence.hasChanges) return keep('unchanged')
  if (evidence.landed === null) return keep('git-unknown')
  return keep('not-landed')
}

// ---------------------------------------------------------------------------
// Evidence gathering (git reads only; nothing is mutated here).
// ---------------------------------------------------------------------------

async function gitText(cwd: string, args: string[], input?: Buffer): Promise<string> {
  return (await gitBytes(cwd, args, input)).toString('utf8')
}

async function gitOptional(cwd: string, args: string[]): Promise<string | null> {
  try {
    const out = await gitText(cwd, args)
    return out.trim() || null
  } catch {
    return null
  }
}

/** The canonical path of `path`, resolving its deepest existing prefix. */
async function canonical(path: string): Promise<string> {
  const absolute = resolve(path)
  let existing = absolute
  const rest: string[] = []
  for (;;) {
    try {
      const real = await realpath(existing)
      return rest.length ? join(real, ...rest.reverse()) : real
    } catch {
      const parent = dirname(existing)
      if (parent === existing) return absolute
      rest.push(basename(existing))
      existing = parent
    }
  }
}

/**
 * Lstat verdict distinguishing a truly vanished entity (ENOENT)
 * from an access error (EACCES/ENOTDIR/…). Clause 7: only ENOENT
 * may be read as "the checkout is gone" — any other failure is
 * unknown evidence and fails closed, never a broken-registration
 * removal.
 */
type MissingState = 'exists' | 'missing' | 'error'

async function missingState(path: string): Promise<MissingState> {
  try {
    await lstat(path)
    return 'exists'
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
      ? 'missing'
      : 'error'
  }
}

interface AdminProof {
  adminDir: string
  ownerRaw: string
}

/**
 * Prove one linked-worktree admin directory belongs to this exact
 * Manta worktree: its `gitdir`/`HEAD` point at the worker checkout and
 * branch, and its `manta-owner.json` (written by createWorkerTree at
 * creation) names the same repository, worktree and branch. The
 * recorded device/inode is checked only when the checkout
 * still exists; a vanished checkout cannot be inode-matched, so for
 * broken registrations the path/branch/owner triad is the proof.
 */
async function proveAdminDir(args: {
  adminDir: string
  root: string
  workdir: string
  branch: string
  existing?: boolean
  staged?: boolean
}): Promise<AdminProof | null> {
  const { adminDir, root, workdir, branch } = args
  try {
    const parent = args.staged ? join(root, '.git') : join(root, '.git', 'worktrees')
    if (dirname(adminDir) !== parent) return null
    if (readRegular(join(adminDir, 'commondir')).toString().trim() !== '../..') return null
    const info = await lstat(adminDir)
    if (!info.isDirectory() || info.isSymbolicLink()) return null
    const gitdir = (readRegular(join(adminDir, 'gitdir')).toString('utf8')).trim()
    if (gitdir !== join(workdir, '.git')) return null
    const head = (readRegular(join(adminDir, 'HEAD')).toString('utf8')).trim()
    if (head !== `ref: refs/heads/${branch}`) return null
    const ownerRaw = readRegular(join(adminDir, 'manta-owner.json')).toString('utf8')
    if (ownerRaw.length > 8192) return null
    const owner = JSON.parse(ownerRaw) as Record<string, unknown>
    if (
      owner['root'] !== root || owner['workdir'] !== workdir || owner['branch'] !== branch ||
      typeof owner['device'] !== 'string' || typeof owner['inode'] !== 'string'
    ) {
      return null
    }
    if (args.existing) {
      const tree = await lstat(workdir, { bigint: true })
      if (!tree.isDirectory() || String(tree.dev) !== owner['device'] ||
          String(tree.ino) !== owner['inode'] ||
          readRegular(join(workdir, '.git')).toString().trim() !== 'gitdir: ' + adminDir) {
        return null
      }
    }
    return { adminDir, ownerRaw }
  } catch {
    return null
  }
}

async function isLockedAdmin(adminDir: string): Promise<boolean> {
  // Fail-closed: an unreadable lock file counts as locked.
  return (await missingState(join(adminDir, 'locked'))) !== 'missing'
}

interface WorktreeListEntry {
  path: string
  head: string | null
  branch: string | null
  locked: boolean
}

/** `git worktree list --porcelain -z` entries, keyed by canonical path. */
async function listWorktrees(root: string): Promise<WorktreeListEntry[] | null> {
  try {
    const raw = await gitText(root, ['worktree', 'list', '--porcelain', '-z'])
    const entries: WorktreeListEntry[] = []
    for (const block of raw.split('\0\0')) {
      if (!block.trim()) continue
      const entry: WorktreeListEntry = { path: '', head: null, branch: null, locked: false }
      for (const line of block.split('\0')) {
        if (line.startsWith('worktree ')) entry.path = line.slice('worktree '.length)
        else if (line.startsWith('HEAD ')) entry.head = line.slice('HEAD '.length).trim()
        else if (line.startsWith('branch ')) entry.branch = line.slice('branch '.length).trim()
        else if (line.startsWith('locked')) entry.locked = true
      }
      if (entry.path) entries.push(entry)
    }
    return entries
  } catch {
    return null
  }
}

/** Repository config shapes that could steer diffs/hooks away from the proof (worker-git's safeConfig). */
async function hasSafeConfig(root: string): Promise<boolean> {
  try {
    const keys = (await gitText(root, ['config', '--null', '--name-only', '--list'])).split('\0')
    return !keys.some((key) =>
      /^(filter\.|include(if)?\.|core\.worktree$|extensions\.worktreeconfig$|remote\..*\.promisor$)/i.test(key)
    )
  } catch {
    return false
  }
}

interface TreeEntry {
  mode: string
  oid: string
}

async function fullTree(root: string, ref: string): Promise<Map<string, TreeEntry> | null> {
  try {
    const raw = await gitText(root, ['ls-tree', '-r', '-z', '--full-tree', ref])
    const records = raw.split('\0').filter(Boolean)
    if (records.length > 500_000) return null
    const tree = new Map<string, TreeEntry>()
    for (const record of records) {
      const match = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t([\s\S]*)$/.exec(record)
      if (!match) return null
      tree.set(match[4], { mode: match[1], oid: match[3] })
    }
    return tree
  } catch {
    return null
  }
}

/** `mode oid` pairs from a raw diff (`diff-tree --raw`), deletion = absent (000000). */
async function rawDiffChanges(
  root: string,
  fromRef: string,
  toRef: string
): Promise<Map<string, TreeEntry | null> | null> {
  try {
    const raw = await gitText(root, [
      'diff', '--raw', '-z', '--no-renames', '--no-abbrev', fromRef, toRef
    ])
    const fields = raw.split('\0')
    const changes = new Map<string, TreeEntry | null>()
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const match = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([A-Z])\d*$/.exec(fields[i])
      if (!match) return null
      const path = fields[i + 1]
      changes.set(path, match[2] === '000000' ? null : { mode: match[2], oid: match[4] })
    }
    return changes
  } catch {
    return null
  }
}

/** The final filesystem state of one worktree path as a tree entry; null = absent, 'ambiguous' = unprovable. */
async function worktreeEntry(
  workdir: string,
  path: string
): Promise<TreeEntry | null | 'ambiguous'> {
  let info
  try {
    info = await lstat(join(workdir, path))
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'ambiguous'
  }
  try {
    if (info.isSymbolicLink() || !info.isFile()) return 'ambiguous'
    const oid = (await gitText(workdir, ['hash-object', '--no-filters', '--', path])).trim()
    if (!/^[0-9a-f]{40,64}$/.test(oid)) return 'ambiguous'
    return { mode: info.mode & 0o100 ? '100755' : '100644', oid }
  } catch {
    return 'ambiguous'
  }
}

function sameEntry(a: TreeEntry | null, b: TreeEntry | null): boolean {
  if (a === null || b === null) return a === b
  return a.mode === b.mode && a.oid === b.oid
}

// Recheck flags as well as status: assume-unchanged can hide late edits.
async function indexFlagsSafe(workdir: string): Promise<boolean> {
  try {
    const tracked = await gitText(workdir, ['ls-files', '-v', '-z'])
    return tracked.split('\0').every((row) => !row || row.startsWith('H '))
  } catch {
    return false
  }
}

interface StatusEntry {
  code: string
  path: string
}

/** Porcelain v1 -z entries (no renames, all untracked, ignored marked), or null when git cannot say. */
async function readStatusEntries(workdir: string): Promise<StatusEntry[] | null> {
  try {
    const raw = await gitText(workdir, [
      'status', '--porcelain=v1', '-z', '--no-renames',
      '--untracked-files=all', '--ignored=matching', '--ignore-submodules=all'
    ])
    const entries: StatusEntry[] = []
    for (const entry of raw.split('\0')) {
      if (!entry) continue
      entries.push({
        code: entry.slice(0, 2),
        path: entry.slice(3).replace(/\/$/, '')
      })
    }
    return entries
  } catch {
    return null
  }
}

/**
 * The assessed working state's fingerprint: one sorted row per
 * status entry with its final tree entry (mode:oid, `-` absent,
 * `!` unprovable, `!!` ignored). Compared again immediately before
 * removal so post-judgement edits refuse (retryable) rather than
 * ride a forced removal. Built from the SAME per-path reads the
 * landed judgement consumed (one read pass — a file changing
 * between the fingerprint read and the reflection read can never
 * split the two proofs).
 */
export function fingerprintFromEntries(
  entries: readonly StatusEntry[],
  finalByPath: ReadonlyMap<string, TreeEntry | null | 'ambiguous'>
): string[] {
  const rows: string[] = []
  for (const { code, path } of entries) {
    if (code === '!!') {
      rows.push(`${code} ${path} ignored`)
      continue
    }
    const entry = finalByPath.get(path)
    rows.push(
      `${code} ${path} ${entry === 'ambiguous' || entry === undefined ? '!' : entry === null ? '-' : `${entry.mode}:${entry.oid}`}`
    )
  }
  return rows.sort()
}

/** One read pass over a worktree's final per-path entries (status paths only). */
async function readFinalEntries(
  workdir: string,
  entries: readonly StatusEntry[]
): Promise<Map<string, TreeEntry | null | 'ambiguous'>> {
  const finalByPath = new Map<string, TreeEntry | null | 'ambiguous'>()
  for (const { code, path } of entries) {
    if (code === '!!' || finalByPath.has(path)) continue
    finalByPath.set(path, await worktreeEntry(workdir, path))
  }
  return finalByPath
}

export interface CleanupSnapshot {
  root: string
  workdir: string
  branch: string
  adminDir: string | null
  ownerRaw: string | null
  head: string | null
  mainHead: string | null
  brokenRegistration: boolean
  /** The tree is dirty but every working change was proven reflected in main. */
  forceAllowed: boolean
  /**
   * Sorted `code path entry` rows of the assessed working state
   * (null when status could not be read). Non-completion removals
   * re-verify it immediately before `git worktree remove`, so a
   * change added after judgement refuses instead of being swept
   * away by a merged tree's --force. Absent on snapshots that never
   * reached a readable status (never deletable by ordinary routes).
   */
  workingFingerprint?: string[] | null
}

export interface CleanupAssessment {
  verdict: CleanupVerdict
  evidence: CleanupEvidence
  snapshot: CleanupSnapshot | null
}

export interface AssessWorktreeCleanupArgs {
  root: string
  workdir: string
  branch?: string | null
  workerId: string
  /** Absolute managed roots; the workdir must be exactly `<root>/<workerId>`. */
  managedRoots: string[]
  protections?: CleanupProtections
  task?: CleanupTaskEvidence
  /** Linked-items evidence (clause 7); omitted reads `unknown` (fail-closed). */
  items?: CleanupItemsEvidence
  enabled?: boolean
  now?: number
}

/**
 * Gather evidence for one worker worktree and judge it. Read-only:
 * the only writes are none — proof commands (`hash-object` without
 * `-w`, `ls-tree`, `diff-tree`, `merge-base`) never touch the object
 * store, the index or any checkout.
 */
export async function assessWorktreeCleanup(
  args: AssessWorktreeCleanupArgs
): Promise<CleanupAssessment> {
  const now = args.now ?? Date.now()
  const protections = args.protections ?? {}
  const task = args.task ?? {}
  const evidence: CleanupEvidence = {
    enabled: args.enabled ?? true,
    protections,
    managed: false,
    notRemovable: false,
    locked: null,
    exists: false,
    brokenRegistration: false,
    landed: null,
    hasChanges: null,
    hasOwnCommits: null,
    working: { ...UNKNOWN_WORKING },
    task,
    items: args.items ?? { state: 'unknown' },
    now
  }
  // Set once the working state is readable; snapshots returned
  // after that point carry the fingerprint for the removal-time
  // re-verification (see statusFingerprint).
  let assessedFingerprint: string[] | null = null
  const finish = (snapshot: CleanupSnapshot | null = null): CleanupAssessment => ({
    verdict: evaluateWorktreeCleanup(evidence),
    evidence,
    snapshot:
      snapshot &&
      snapshot.workingFingerprint === undefined &&
      assessedFingerprint !== null &&
      !snapshot.brokenRegistration
        ? { ...snapshot, workingFingerprint: assessedFingerprint }
        : snapshot
  })

  const rootCanon = await canonical(args.root)
  const workdirCanon = await canonical(args.workdir)
  evidence.notRemovable = workdirCanon === rootCanon
  const branch = typeof args.branch === 'string' && args.branch.length > 0 ? args.branch : null
  let shapeManaged = false
  if (branch && /^manta\/[a-z0-9-]+\/wk-\d{14}-[0-9a-f]{4}$/.test(branch) &&
      basename(branch) === args.workerId && basename(workdirCanon) === args.workerId &&
      args.workdir === workdirCanon && args.root === rootCanon) {
    for (const managedRoot of args.managedRoots) {
      if (join(managedRoot, args.workerId) === workdirCanon) {
        shapeManaged = true
        break
      }
    }
  }

  // Protections are judged before any git read (and before the managed
  // check in the evaluator's order except notRemovable): a protected
  // tree's verdict never depends on git state.
  if (
    protections.running || protections.recovery || protections.approvalWaiting ||
    protections.waiting || protections.keepOpen || protections.paused || protections.shared ||
    !evidence.enabled
  ) {
    evidence.managed = shapeManaged
    return finish()
  }

  let workdirStat = null
  let workdirAccessError = false
  try {
    workdirStat = await lstat(workdirCanon)
  } catch (error) {
    // ENOENT = the entity vanished (broken-registration path below);
    // any other access error is unknown evidence, never "gone".
    workdirAccessError =
      (error as NodeJS.ErrnoException)?.code !== 'ENOENT'
  }
  evidence.exists = workdirStat !== null
  if (workdirAccessError) {
    evidence.managed = shapeManaged
    return finish()
  }

  if (!evidence.exists) {
    // Clause ⑤: entity gone — prove the registration before touching it.
    if (!shapeManaged || !branch) return finish()
    const commonRaw = await gitOptional(args.root, ['rev-parse', '--git-common-dir'])
    if (!commonRaw || !(await hasSafeConfig(args.root))) return finish()
    const common = await canonical(resolve(args.root, commonRaw))
    const adminDir = join(common, 'worktrees', basename(workdirCanon))
    evidence.managed = shapeManaged
    const adminState = await missingState(adminDir)
    if (adminState === 'error') return finish()
    if (adminState === 'exists') {
      const proof = await proveAdminDir({ adminDir, root: rootCanon, workdir: workdirCanon, branch })
      if (!proof) return finish()
      if (await isLockedAdmin(adminDir)) {
        evidence.managed = true
        evidence.locked = true
        return finish()
      }
      evidence.brokenRegistration = true
      evidence.locked = false
      return finish({
        root: rootCanon,
        workdir: workdirCanon,
        branch,
        adminDir,
        ownerRaw: proof.ownerRaw,
        head: null,
        mainHead: null,
        brokenRegistration: true,
        forceAllowed: false
      })
    }
    const listed = await listWorktrees(args.root)
    if (listed === null) return finish()
    if (listed.some((entry) => entry.path === workdirCanon)) return finish()
    // No admin entry and git no longer lists it: the tree is simply gone.
    evidence.brokenRegistration = true
    evidence.locked = false
    return finish({
      root: rootCanon,
      workdir: workdirCanon,
      branch,
      adminDir: null,
      ownerRaw: null,
      head: null,
      mainHead: null,
      brokenRegistration: true,
      forceAllowed: false
    })
  }

  // The checkout exists: it must be a real directory inside a managed
  // root, registered for exactly this branch, with a proven owner.
  if (!shapeManaged || !branch || workdirStat!.isSymbolicLink() || !workdirStat!.isDirectory()) {
    return finish()
  }
  if (!(await hasSafeConfig(args.root))) {
    evidence.managed = true
    return finish()
  }
  const commonRaw = await gitOptional(args.root, ['rev-parse', '--git-common-dir'])
  if (!commonRaw) {
    evidence.managed = true
    return finish()
  }
  const common = await canonical(resolve(args.root, commonRaw))
  const adminDir = join(common, 'worktrees', basename(workdirCanon))
  const proof = await proveAdminDir({ adminDir, root: rootCanon, workdir: workdirCanon, branch, existing: true })
  if (!proof) return finish()
  evidence.managed = true

  const listed = await listWorktrees(args.root)
  const registration = listed?.find((entry) => entry.path === workdirCanon) ?? null
  if (!registration || registration.branch !== `refs/heads/${branch}`) {
    evidence.managed = false
    return finish()
  }
  evidence.locked = registration.locked || (await isLockedAdmin(adminDir))
  if (evidence.locked) {
    return finish({
      root: rootCanon, workdir: workdirCanon, branch, adminDir,
      ownerRaw: proof.ownerRaw, head: registration.head, mainHead: null,
      brokenRegistration: false, forceAllowed: false
    })
  }

  const head = registration.head
  const mainHead = await gitOptional(args.root, [
    'rev-parse', '--verify', '--quiet', `${CLEANUP_MAIN_REF}^{commit}`
  ])
  const mergeBase = head && mainHead
    ? await gitOptional(args.root, ['merge-base', mainHead, head])
    : null

  // Working-tree state (status -z: no quoting, literal pathspecs).
  const working: CleanupWorkingEvidence = { ...UNKNOWN_WORKING, clean: null }
  const dirtyPaths = new Set<string>()
  const statusEntries = await readStatusEntries(workdirCanon)
  if (statusEntries === null) {
    evidence.working = working
    evidence.hasChanges = null
    return finish({
      root: rootCanon, workdir: workdirCanon, branch, adminDir,
      ownerRaw: proof.ownerRaw, head, mainHead,
      brokenRegistration: false, forceAllowed: false
    })
  }
  for (const { code, path } of statusEntries) {
    if (code === '!!') {
      working.ignored = true
      continue
    }
    // A second edit can hide a distinct staged blob behind a landed file.
    if (code !== '??' && code[0] !== ' ' && code[1] !== ' ') working.ambiguous = true
    if (code.includes('U') || code === 'AA' || code === 'DD') working.unmerged = true
    if (code === '??') working.untracked = true
    else {
      if (code[0] !== ' ' && code[0] !== '?') working.staged = true
      if (code[1] !== ' ' && code[1] !== '?') working.unstaged = true
    }
    dirtyPaths.add(path)
  }
  // One read pass feeds both the fingerprint and the landed
  // reflection below (dirtyFinal), so a file changing mid-assessment
  // cannot split the two proofs.
  const dirtyFinal = await readFinalEntries(workdirCanon, statusEntries)
  if ([...dirtyFinal.values()].some((entry) => entry === 'ambiguous')) {
    working.ambiguous = true
  }
  assessedFingerprint = fingerprintFromEntries(statusEntries, dirtyFinal)
  working.clean =
    !working.staged && !working.unstaged && !working.untracked && !working.unmerged
  if (!(await indexFlagsSafe(workdirCanon))) working.ambiguous = true
  evidence.working = working

  if (!head || !mainHead || !mergeBase) {
    return finish({
      root: rootCanon, workdir: workdirCanon, branch, adminDir,
      ownerRaw: proof.ownerRaw, head, mainHead,
      brokenRegistration: false, forceAllowed: false
    })
  }

  const committed = await rawDiffChanges(args.root, mergeBase, head)
  if (committed === null) {
    evidence.working = working
    return finish({
      root: rootCanon, workdir: workdirCanon, branch, adminDir,
      ownerRaw: proof.ownerRaw, head, mainHead,
      brokenRegistration: false, forceAllowed: false
    })
  }
  evidence.hasOwnCommits = head !== mergeBase

  // Final desired state of every path changed anywhere (committed,
  // staged, unstaged, untracked), then compare against base and main.
  const baseTree = await fullTree(args.root, mergeBase)
  const mainTree = await fullTree(args.root, mainHead)
  if (!baseTree || !mainTree) {
    return finish({
      root: rootCanon, workdir: workdirCanon, branch, adminDir,
      ownerRaw: proof.ownerRaw, head, mainHead,
      brokenRegistration: false, forceAllowed: false
    })
  }
  const finalState = new Map<string, TreeEntry | null>()
  for (const [path, entry] of committed) finalState.set(path, entry)
  for (const path of dirtyPaths) {
    // Reuses the single read pass above — no second hash of the file.
    const entry = dirtyFinal.get(path)
    if (entry === 'ambiguous' || entry === undefined) {
      working.ambiguous = true
      evidence.working = working
      return finish({
        root: rootCanon, workdir: workdirCanon, branch, adminDir,
        ownerRaw: proof.ownerRaw, head, mainHead,
        brokenRegistration: false, forceAllowed: false
      })
    }
    finalState.set(path, entry)
  }
  evidence.working = working

  const netChanges = [...finalState.entries()].filter(
    ([path, entry]) => !sameEntry(entry, baseTree.get(path) ?? null)
  )
  evidence.hasChanges = netChanges.length > 0
  // A fast-forward makes HEAD itself the merge base. Only a successful,
  // clean task may take this route, preserving the failed-task grace.
  evidence.landed =
    (task.status === 'done' && working.clean && head === mergeBase) ||
    (netChanges.length > 0 &&
      [...finalState].every(([path, entry]) => sameEntry(entry, mainTree.get(path) ?? null)))

  return finish({
    root: rootCanon,
    workdir: workdirCanon,
    branch,
    adminDir,
    ownerRaw: proof.ownerRaw,
    head,
    mainHead,
    brokenRegistration: false,
    // Only a dirty tree whose every change landed may be force-removed;
    // a clean landed tree goes through plain `git worktree remove`.
    forceAllowed: evidence.landed === true && working.clean === false
  })
}

// ---------------------------------------------------------------------------
// Checked removal. Re-verification happens here, immediately before
// the destructive step; any drift refuses and leaves the tree intact
// for the next sweep (never marked cleaned on failure).
// ---------------------------------------------------------------------------

async function verifySnapshotUnchanged(
  snapshot: CleanupSnapshot
): Promise<boolean> {
  if (!(await hasSafeConfig(snapshot.root))) return false
  if (snapshot.adminDir && snapshot.ownerRaw !== null) {
    const proof = await proveAdminDir({
      adminDir: snapshot.adminDir,
      root: snapshot.root,
      workdir: snapshot.workdir,
      branch: snapshot.branch,
      existing: true
    })
    if (!proof || proof.ownerRaw !== snapshot.ownerRaw) return false
    if (await isLockedAdmin(snapshot.adminDir)) return false
  }
  if (snapshot.brokenRegistration) return true
  const listed = await listWorktrees(snapshot.root)
  const registration = listed?.find((entry) => entry.path === snapshot.workdir) ?? null
  if (!registration) return false
  if (registration.branch !== `refs/heads/${snapshot.branch}`) return false
  if (registration.locked) return false
  if (!snapshot.head || registration.head !== snapshot.head) return false
  const mainHead = await gitOptional(snapshot.root, [
    'rev-parse', '--verify', '--quiet', `${CLEANUP_MAIN_REF}^{commit}`
  ])
  if (mainHead !== snapshot.mainHead) return false
  return true
}

/**
 * Re-verify the assessed working state immediately before removal:
 * any entry added, dropped or edited since judgement refuses (the
 * caller keeps the tree un-cleaned and the next sweep re-judges).
 * Only ordinary routes take this check — clause 7's completed
 * ledger may remove whatever diffs remain, by the owner's rule.
 */
async function verifyWorkingFingerprint(snapshot: CleanupSnapshot): Promise<boolean> {
  if (snapshot.workingFingerprint == null || !(await indexFlagsSafe(snapshot.workdir))) return false
  const entries = await readStatusEntries(snapshot.workdir)
  if (entries === null) return false
  const current = fingerprintFromEntries(
    entries,
    await readFinalEntries(snapshot.workdir, entries)
  )
  return (
    current.length === snapshot.workingFingerprint.length &&
    current.every((row, index) => row === snapshot.workingFingerprint![index])
  )
}

/**
 * Remove a proven worktree. `recheck` is the caller's fresh
 * protection probe (live runs, gates, prompts, queued briefs, disk
 * state) run at the last moment; `false` aborts without touching
 * anything. Returns false on any drift or git refusal — the caller
 * keeps the record un-cleaned so a later sweep retries.
 */
export async function removeAssessedWorktree(args: {
  assessment: CleanupAssessment
  recheck: () => Promise<boolean>
}): Promise<boolean> {
  const { snapshot } = args.assessment
  if (!snapshot || args.assessment.verdict.action !== 'delete') return false
  if (!(await args.recheck())) return false
  if (snapshot.brokenRegistration) {
    return removeBrokenRegistration(snapshot, args.recheck)
  }
  if (!(await verifySnapshotUnchanged(snapshot))) return false
  if (args.assessment.verdict.reason !== 'items-completed' &&
      !(await verifyWorkingFingerprint(snapshot))) {
    return false
  }
  if (args.assessment.verdict.reason !== 'items-completed' &&
      !(await verifySnapshotUnchanged(snapshot))) return false
  // Final recheck AFTER the fingerprint's async reads: protections,
  // settings and the ledger may all have flipped while it ran.
  if (!(await args.recheck())) return false
  // Clause 7's completed-ledger trees are removed with their
  // unlanded diffs (--force, no evacuation; the branch is kept by
  // `git worktree remove` itself). Every other route keeps the
  // landed-proof requirement above.
  const force =
    snapshot.forceAllowed || args.assessment.verdict.reason === 'items-completed'
  try {
    await gitBytes(snapshot.root, [
      'worktree', 'remove',
      ...(force ? ['--force'] : []),
      snapshot.workdir
    ])
  } catch {
    return false
  }
  // Gone means ENOENT specifically — an access error is not proof.
  return (await missingState(snapshot.workdir)) === 'missing'
}

/**
 * Dispose of one proven-broken registration: stage its admin directory
 * out of `<common>/worktrees/` (so git stops listing it), re-verify
 * the staged copy, then delete only the staged copy. A concurrent
 * lock/repair/checkout racing the stage puts the entry back untouched.
 * Files at the (already vanished) worktree path are never touched.
 */
async function removeBrokenRegistration(
  snapshot: CleanupSnapshot,
  recheck: () => Promise<boolean>
): Promise<boolean> {
  // Only a proven ENOENT reads as "the entity vanished".
  if ((await missingState(snapshot.workdir)) !== 'missing') return false
  if (!snapshot.adminDir) {
    const listed = await listWorktrees(snapshot.root)
    return listed !== null && !listed.some((entry) => entry.path === snapshot.workdir)
  }
  const proof = await proveAdminDir({
    adminDir: snapshot.adminDir,
    root: snapshot.root,
    workdir: snapshot.workdir,
    branch: snapshot.branch
  })
  if (!proof || proof.ownerRaw !== snapshot.ownerRaw) return false
  if (await isLockedAdmin(snapshot.adminDir)) return false
  if (!(await recheck())) return false

  const common = dirname(dirname(snapshot.adminDir))
  const staged = join(common, `.manta-pruning-${randomUUID()}`)
  try {
    await rename(snapshot.adminDir, staged)
  } catch {
    return false
  }
  try {
    const stagedProof = await proveAdminDir({
      adminDir: staged,
      staged: true,
      root: snapshot.root,
      workdir: snapshot.workdir,
      branch: snapshot.branch
    })
    if (!stagedProof || stagedProof.ownerRaw !== snapshot.ownerRaw) throw new Error('drift')
    if (await isLockedAdmin(staged)) throw new Error('drift')
    if ((await missingState(snapshot.workdir)) !== 'missing') throw new Error('drift')
    if (!(await recheck())) throw new Error('drift')
    const listed = await listWorktrees(snapshot.root)
    if (!listed || listed.some((entry) => entry.path === snapshot.workdir)) {
      throw new Error('drift')
    }
  } catch {
    await rename(staged, snapshot.adminDir).catch(() => undefined)
    return false
  }
  await rm(staged, { recursive: true, force: true })
  await rmdir(join(common, 'worktrees')).catch(() => undefined)
  const listed = await listWorktrees(snapshot.root)
  return listed !== null && !listed.some((entry) => entry.path === snapshot.workdir)
}

// ---------------------------------------------------------------------------
// Size accounting (settings panel): never follows symlinks, never
// blocks the event loop for long — every step is an awaited fs call.
// ---------------------------------------------------------------------------

/**
 * Total bytes under `rootPath`, counting regular files only. Symlinks
 * (to files or directories, inside or outside the tree) are neither
 * counted nor followed; unreadable entries are skipped. Bounded by
 * `maxEntries` so a pathological tree cannot make the scan endless.
 */
export async function directorySizeBytes(
  rootPath: string,
  maxEntries = 250_000
): Promise<number> {
  let total = 0
  let seen = 0
  const stack = [rootPath]
  while (stack.length > 0 && seen < maxEntries) {
    const current = stack.pop()!
    let info
    try {
      info = await lstat(current)
    } catch {
      continue
    }
    seen += 1
    if (info.isSymbolicLink()) continue
    if (info.isFile()) {
      total += info.size
      continue
    }
    if (!info.isDirectory()) continue
    let names: string[]
    try {
      names = await readdir(current)
    } catch {
      continue
    }
    for (const name of names) stack.push(join(current, name))
  }
  return total
}

/** Whether anything exists at `path` (the panel's per-row size probe). */
export async function pathSizeBytes(path: string): Promise<number> {
  try {
    const info = await stat(path)
    if (!info.isDirectory()) return 0
  } catch {
    return 0
  }
  return directorySizeBytes(path)
}

// ---------------------------------------------------------------------------
// Periodic scheduling with in-flight joining: launch, the hourly tick
// and the owner's manual run all funnel through `runNow`, and a tick
// arriving while a sweep runs joins that sweep instead of starting a
// second one (brief: 非同期・重複実行なし).
// ---------------------------------------------------------------------------

export class WorktreeCleanupScheduler {
  private timer: ReturnType<typeof setInterval> | null = null
  private inFlight: Promise<void> | null = null

  constructor(private task: () => Promise<void>) {}

  /** Run the task now, joining the in-flight run when one is active. */
  runNow(): Promise<void> {
    if (this.inFlight) return this.inFlight
    this.inFlight = (async () => {
      try {
        await this.task()
      } catch {
        // A failed sweep keeps every record un-cleaned; the next tick retries.
      } finally {
        this.inFlight = null
      }
    })()
    return this.inFlight
  }

  start(intervalMs: number): void {
    if (this.timer !== null) return
    this.timer = setInterval(() => {
      void this.runNow()
    }, intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  get running(): boolean {
    return this.inFlight !== null
  }
}
