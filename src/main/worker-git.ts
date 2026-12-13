import { testLocalTypescript } from './integration-local'
import { catalogPath, testCatalog, verifyTestPass } from './integration-tests'
import { sensitive } from './worker-content'
import { ASCII_CONTROLS } from './ascii-controls'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, dirname, join } from 'node:path'
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync,
  realpathSync, renameSync, unlinkSync, writeFileSync
} from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'

const execute = promisify(execFile)

// Only the host supplies arguments. Never use a provider's PATH, Git overrides,
// credentials, signing tools or template directory for workspace operations.
async function git(cwd: string, args: string[], input?: Buffer, index?: string): Promise<string> {
  return (await gitBytes(cwd, args, input, index)).toString('utf8')
}

async function gitBytesNative(cwd: string, args: string[], input?: Buffer, index?: string): Promise<Buffer> {
  const pending = execute('/usr/bin/git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '-c', 'submodule.recurse=false',
    '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args
  ], {
    cwd, encoding: 'buffer', timeout: 30000, maxBuffer: 8 * 1024 * 1024,
    env: {
      PATH: '/usr/bin:/bin', LC_ALL: 'C', HOME: '/dev/null',
      GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_LITERAL_PATHSPECS: '1',
      GIT_AUTHOR_NAME: 'Manta Worker', GIT_AUTHOR_EMAIL: 'worker@manta.invalid',
      GIT_COMMITTER_NAME: 'Manta Worker', GIT_COMMITTER_EMAIL: 'worker@manta.invalid',
      ...(index ? { GIT_INDEX_FILE: index } : {})
    }
  })
  pending.child.stdin?.on('error', () => {}).end(input)
  return (await pending).stdout
}

// The Git boundary, swappable for mock-I/O tests (#146 review): the
// ticket tests drive the real recordWork -> finish/preview paths with a
// fake runner instead of a real repository, which some sandboxes cannot
// create. Production always uses gitBytesNative; resetting with null
// restores it. Never set from any caller-supplied input.
type GitRunner = (cwd: string, args: string[], input?: Buffer, index?: string) => Promise<Buffer>
let gitRunner: GitRunner = gitBytesNative

export function gitBytes(cwd: string, args: string[], input?: Buffer, index?: string): Promise<Buffer> {
  return gitRunner(cwd, args, input, index)
}

export function setGitRunnerForTest(runner: GitRunner | null): void {
  gitRunner = runner ?? gitBytesNative
}

function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error('Worker Git: ' + why)
}

async function safeConfig(root: string): Promise<void> {
  // A conditional include could enable a driver only on the new branch.
  const keys = (await git(root, ['config', '--null', '--name-only', '--list'])).split('\0')
  check(!keys.some(key => /^(filter\.|include(if)?\.|core\.worktree$|extensions\.worktreeconfig$|remote\..*\.promisor$)/i.test(key)),
    'unsupported repository filter, include, custom worktree or partial clone')
}

export async function workerTreeMaintenance(cwd: string, args:
  ['status', '--porcelain'] | ['branch', '-D', string] |
  ['worktree', 'remove', string] | ['worktree', 'remove', '--force', string]
): Promise<string> {
  await safeConfig(cwd)
  return git(cwd, args)
}

export async function createWorkerTree(root: string, workdir: string, branch: string, base: string): Promise<void> {
  const parent = dirname(workdir)
  check(realpathSync.native(parent) === parent && lstatSync(parent).uid === process.getuid!() &&
    /^manta\/[a-z0-9-]+\/wk-\d{14}-[0-9a-f]{4}$/.test(branch) &&
    basename(branch) === basename(workdir), 'invalid worktree destination')
  await safeConfig(root)
  const oid = (await git(root, ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'])).trim()
  check(/^[0-9a-f]{40,64}$/.test(oid), 'invalid base commit')
  await git(root, ['worktree', 'add', '-b', branch, '--', workdir, oid])
  // Only the creation path can issue proof. Never adopt a pre-existing
  // checkout based solely on its path and branch name.
  const dir = join(root, '.git', 'worktrees', basename(workdir))
  if ((await git(workdir, ['rev-parse', '--absolute-git-dir'])).trim() === dir) {
    writeFileSync(join(dir, 'manta-owner.json'), ownership(root, workdir, branch), {
      flag: 'wx', mode: 0o600
    })
  }
}

function ownership(root: string, workdir: string, branch: string): string {
  const { dev, ino } = lstatSync(workdir, { bigint: true })
  return JSON.stringify({ root, workdir, branch, device: String(dev), inode: String(ino) })
}

export async function verifyWorkerTree(root: string, workdir: string, branch?: string): Promise<void> {
  const path = realpathSync.native(workdir)
  const entries = (await git(root, ['worktree', 'list', '--porcelain', '-z'])).split('\0\0')
  const linked = entries.slice(1).find(entry => entry.startsWith(`worktree ${path}\0`))
  check(path === workdir && path !== realpathSync.native(root) && linked, 'expected a separate registered worktree')
  if (branch) {
    const ref = 'branch refs/heads/' + branch
    check(linked.split('\0').includes(ref) && entries.filter(e => e.split('\0').includes(ref)).length === 1,
      'branch mismatch or shared checkout')
  }
}

export interface Scope {
  home: string
  botId: string
  folder: string
  project: string
  root: string
  worker: string
  id: string
  /**
   * The dedicated tree's owning worker id when a retry worker
   * (a NEW worker id from a legitimate --retry-of chain, #133)
   * reuses the original worker's tree. Absent means the tree is
   * this worker's own (`id`). The host caller sets it only after
   * tracing the retry lineage back to that owner; verification
   * below then holds the tree to exactly the same path, branch,
   * admin-dir and owner-record proof as a first-party tree.
   */
  treeId?: string
  /**
   * This task's identity for previous-task work carry-over (#146):
   * the dispatch record id, its linked item (案件) number when the
   * host can resolve one, the worker's immediately preceding task
   * (recorded for context; predecessor alone is NOT carry-over
   * evidence), and its continuation lineage (retry-of / parent
   * task). The host caller (workers.ts) stamps these from its own
   * records; absent identity means the caller predates carry-over
   * and selection falls back to content-hash matching alone.
   */
  taskId?: string
  itemNumber?: number | null
  /** True when item resolution found several candidate items for this
   * dispatch — item identity is then ambiguous, not merely unknown. */
  itemAmbiguous?: boolean
  previousTaskId?: string
  lineageTaskIds?: string[]
  workdir: string
  branch: string
  child: boolean
  secrets?: string[]
}

export function validPath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 512 &&
    path.split('/').every(part => /^[a-zA-Z0-9_@][a-zA-Z0-9_@. +()-]*$/.test(part) && !/[. ]$/.test(part))
}

// Read one bounded, single-link file. Check the opened inode against the
// canonical path before using any bytes, including the owner's grant.
export function readRegular(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    const current = lstatSync(path)
    check(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid!() &&
      stat.size <= 4 * 1024 * 1024 && current.dev === stat.dev && current.ino === stat.ino &&
      realpathSync.native(path) === path, 'unsafe or oversized file')
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}

// Only absence selects the default. An unreadable, invalid, mismatched or
// disabled policy never falls back to an unrestricted task.
export function grant(s: Scope): string[] | null {
  const path = join(s.home, 'worker-commits.json')
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return null
  check((stat.mode & 0o777) === 0o600, 'grant must have mode 0600')
  const rule = JSON.parse(readRegular(path).toString('utf8'))
  check(rule && Object.keys(rule).every(k => ['botId', 'project', 'root', 'worker', 'files', 'enabled'].includes(k)) &&
    (!('enabled' in rule) || rule.enabled === true) && rule.botId === s.botId && rule.project === s.project && rule.root === s.root &&
    rule.worker === s.worker && Array.isArray(rule.files) && rule.files.length > 0 &&
    rule.files.length <= 64 && rule.files.every(validPath), 'no matching grant')
  return rule.files
}

/**
 * The owner-record half of scope proof, shared by the async
 * verification and the synchronous reuse judgements (#133): the
 * admin directory's `manta-owner.json` (written only by
 * createWorkerTree), the checkout's `.git` file, the back-links
 * and HEAD must all name exactly this root/workdir/branch, with
 * the checkout's device/inode matching the record. Throws like
 * `check` on any mismatch; callers that only judge reusability
 * catch it into a boolean (`workerTreeOwnershipOk`).
 */
function checkWorkerTreeFiles(root: string, workdir: string, branch: string, dir: string): void {
  const common = join(root, '.git')
  check(realpathSync.native(dir) === dir && lstatSync(dir).isDirectory() &&
    [dir, workdir, common].every(path => lstatSync(path).uid === process.getuid!()) &&
    readRegular(join(dir, 'manta-owner.json')).toString() === ownership(root, workdir, branch) &&
    readRegular(join(workdir, '.git')).toString().trim() === 'gitdir: ' + dir &&
    readRegular(join(dir, 'gitdir')).toString().trim() === join(workdir, '.git') &&
    readRegular(join(dir, 'commondir')).toString().trim() === '../..' &&
    readRegular(join(dir, 'HEAD')).toString().trim() === 'ref: refs/heads/' + branch,
    'worktree metadata mismatch')
}

/**
 * Synchronous owner-record proof for a dedicated tree (#133):
 * true only when the exact admin files verifyWorkerScope checks
 * all reconcile for this root/workdir/branch/tree. Never a
 * substitute for the async verification — it only decides
 * whether a retry worker may be offered the tree at all.
 */
export function workerTreeOwnershipOk(input: {
  root: string; workdir: string; branch: string; treeId: string
}): boolean {
  try {
    checkWorkerTreeFiles(
      input.root, input.workdir, input.branch,
      join(input.root, '.git', 'worktrees', input.treeId))
    return true
  } catch {
    return false
  }
}

export async function verifyWorkerScope(s: Scope): Promise<{ dir: string; head: string }> {
  const base = s.child
    ? join(s.home, 'bots', s.folder, 'worktrees')
    : join(s.home, 'worktrees', s.botId)
  // #133: a retry worker keeps the ORIGINAL tree (its branch and
  // workdir end in the source worker's id), so the identity the
  // path/branch must match is the tree's owner (`treeId`, traced
  // by the host caller through the retry lineage), not the live
  // worker id. Every other proof — managed base, owner record,
  // gitdir links, HEAD, registered-worktree and unique-branch
  // checks below — is unchanged and still exact for that tree.
  const treeId = s.treeId ?? s.id
  check(/^[a-zA-Z0-9-]+$/.test(s.botId) && /^wk-\d{14}-[0-9a-f]{4}$/.test(s.id) &&
    /^wk-\d{14}-[0-9a-f]{4}$/.test(treeId) && /^[a-z0-9-]+$/.test(s.folder) &&
    s.branch === `manta/${s.folder}/${treeId}` && s.workdir === join(base, treeId) &&
    realpathSync.native(s.workdir) === s.workdir && realpathSync.native(s.root) === s.root,
    'unexpected worker identity or path')
  const dir = join(s.root, '.git', 'worktrees', treeId)
  checkWorkerTreeFiles(s.root, s.workdir, s.branch, dir)
  await safeConfig(s.root)
  await verifyWorkerTree(s.root, s.workdir, s.branch)
  // Refuse symbolic aliases even when their target happens to have the same tip.
  const ref = 'refs/heads/' + s.branch
  const exact = (await git(s.root, ['rev-parse', '--symbolic-full-name', '--verify', ref])).trim()
  check(exact === ref, 'branch is not a direct ref')
  const head = (await git(s.root, ['rev-parse', '--verify', ref + '^{commit}'])).trim()
  return { dir, head }
}

// The workspace belongs to a single live task. Treat every dirty or
// ignored path at launch as pre-existing, even if it is edited again.
async function changes(s: Scope, dir: string) {
  const run = (args: string[]) =>
    git(s.workdir, ['--git-dir=' + dir, '--work-tree=' + s.workdir, ...args])
  const status = await run(['status', '--porcelain=v1', '-z', '--no-renames',
    '--untracked-files=all', '--ignored=matching', '--ignore-submodules=all'])
  const dirty = new Set<string>()
  const candidates = new Set<string>()
  for (const entry of status.split('\0')) {
    if (!entry) continue
    const code = entry.slice(0, 2)
    check(code === '??' || code === '!!' || code[0] === ' ', 'staged or unresolved changes')
    const path = entry.slice(3)
    dirty.add(path.replace(/\/$/, '').toLowerCase())
    if (code === ' M' || code === '??') candidates.add(path)
  }
  // Tracked files may also match ignore rules. Reject index flags that can
  // conceal existing edits from Git's normal working-tree comparison.
  const tracked = await run(['ls-files', '-v', '-z'])
  check(tracked.split('\0').every(row => !row || row.startsWith('H ')), 'unsupported index flags')
  const ignored = await run(['ls-files', '--cached', '--ignored', '--exclude-standard', '-z'])
  for (const path of ignored.split('\0')) {
    if (!path) continue
    dirty.add(path.toLowerCase())
    candidates.delete(path)
  }
  return { dirty, candidates }
}

export function protectedPath(path: string): boolean {
  return /(?:^|[/._ -])(?:secrets?|credentials?|passwords?|passwd|tokens?|api[-_]?keys?|private[-_]?keys?|auth|oauth|service[-_]?accounts?|google-services|GoogleService-Info|keytab|id_(?:rsa|dsa|ecdsa|ed25519)|kubeconfig|keychain|env)(?:[/._ -]|$)/i.test(path) ||
    /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|der|crt|cer|mobileprovision|sqlite3?|db|kubeconfig|tfstate|tfvars)$/i.test(path)
}

// A selected file that cannot be committed blocks the whole commit: a
// partial commit would later integrate with required files missing. The
// blocked files are named in the result (path and reason only, never
// content), no receipt is issued, and the finished task's report is kept.
type ExcludedFiles = Map<string, string[]>

const BLOCKED_RECOVERY = 'Recovery: fix or remove the blocked files (omit them from an explicit files list), ' +
  'keep each file at most 4 MiB with no secret or binary content, then request the commit again in a follow-up ' +
  'task. Paths already changed before that task starts stay excluded as pre-existing, so rewrites of blocked ' +
  'work under a new path are needed — except work the host recorded at the previous task\'s settle on this ' +
  'tree, which is carried over while its content is unchanged. All changes remain uncommitted in the worktree.'

// Paths dirty at a task's start that the host did not adopt are named, never
// silently dropped: the worker learns what was left out and the next step.
function preExistingLines(preExisting: string[]): string[] {
  return preExisting.length
    ? [`Manta pre-existing changes excluded and not committed: ${JSON.stringify(preExisting)}`,
       'Recovery: these paths were already changed before this task and were not part of the previous task\'s recorded work (or their content changed after it ended), so the host did not adopt them. Save such work under a new path in a follow-up task to commit it.']
    : []
}

function excludeFile(excluded: ExcludedFiles, file: string, reason: string): void {
  const list = excluded.get(reason)
  if (list) list.push(file)
  else excluded.set(reason, [file])
}

function excludedLines(excluded: ExcludedFiles): string[] {
  return [...excluded.entries()].map(([reason, files]) =>
    `Manta blocked files not committed (${reason}): ${JSON.stringify(files)}`)
}

// ---------------------------------------------------------------------------
// Previous-task work carry-over (#146)
//
// Orca's workers commit and open PRs themselves inside the same worktree
// (`git worktree add -b`, then the agent's own git/gh), so a follow-up task
// on that tree naturally sees and can commit everything left dirty. Manta's
// Seatbelt-isolated Go workers cannot run git, so the host commits for them
// — and the task-start dirty baseline that protects against adopting
// unknown-origin changes would otherwise exclude a previous task's
// uncommitted work forever, one task after another (the #37 silent drop).
//
// The bridge is provenance, recorded by the host at task settle: the paths
// this task itself changed (relative to the baseline it started from, plus
// anything it adopted), each with a content hash, in the tree's admin dir
// beside `manta-owner.json`. The next task on the SAME tree adopts a
// recorded path only while the file still hashes exactly as recorded;
// changed content, unknown-origin changes and records for another branch
// are never adopted (they stay excluded, and are named in the result).
// Adoption never relaxes validPath/protectedPath/grant/secret checks —
// those re-run at selection and commit exactly as before.
// ---------------------------------------------------------------------------

const WORK_RECORD = 'manta-work.json'
const WORK_RECORD_LIMIT = 256

interface WorkEntry {
  path: string
  sha256: string
  size: number
  /** The task that recorded this work, when the recording task carried an identity. */
  taskId?: string
  /** The item (案件) the recording task belonged to, when resolved. */
  item?: number | null
}

type StoredWorkEntry = Omit<WorkEntry, 'path'>

/** The identity a task presents when adopting recorded work (#146). */
export interface WorkIdentity {
  taskId?: string
  itemNumber?: number | null
  itemAmbiguous?: boolean
  previousTaskId?: string
  lineageTaskIds?: string[]
}

function workHash(path: string): { sha256: string; size: number } | null {
  try {
    const data = readRegular(path)
    return { sha256: createHash('sha256').update(data).digest('hex'), size: data.length }
  } catch {
    return null
  }
}

// Read and strictly validate the previous task's work record. Anything
// unexpected (missing, corrupt, wrong branch, oversized) yields no
// adoption at all — the paths simply stay pre-existing, as before #146.
// Entries are exported for the mock-I/O decision tests: this read touches
// one plain file and no Git state.
export function recordedWork(dir: string, branch: string): Map<string, WorkEntry> {
  const out = new Map<string, WorkEntry>()
  try {
    const stat = lstatSync(join(dir, WORK_RECORD), { throwIfNoEntry: false })
    if (!stat || (stat.mode & 0o777) !== 0o600) return out
    const record = JSON.parse(readRegular(join(dir, WORK_RECORD)).toString('utf8'))
    check(record && Object.keys(record).every(key => ['v', 'branch', 'head', 'files'].includes(key)) &&
      record.v === 1 && record.branch === branch && typeof record.head === 'string' &&
      /^[0-9a-f]{40,64}$/.test(record.head) && record.files && typeof record.files === 'object' &&
      !Array.isArray(record.files), 'invalid work record')
    const entries = Object.entries(record.files) as [string, {
      sha256?: unknown; size?: unknown; taskId?: unknown; item?: unknown
    }][]
    if (entries.length > WORK_RECORD_LIMIT) return new Map()
    for (const [path, entry] of entries) {
      if (validPath(path) && !protectedPath(path) && entry && typeof entry.sha256 === 'string' &&
        /^[0-9a-f]{64}$/.test(entry.sha256) && Number.isSafeInteger(entry.size) &&
        (entry.size as number) >= 0 && (entry.size as number) <= 4 * 1024 * 1024) {
        const taskId = typeof entry.taskId === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(entry.taskId)
          ? entry.taskId : undefined
        const item = entry.item === null || entry.item === undefined ? entry.item ?? null
          : Number.isSafeInteger(entry.item) && (entry.item as number) >= 1 ? entry.item as number : null
        out.set(path.toLowerCase(), {
          path, sha256: entry.sha256, size: entry.size as number, taskId, item
        })
      }
    }
  } catch {
    return new Map()
  }
  return out
}

export function writeWorkRecord(dir: string, branch: string, head: string,
  files: Map<string, StoredWorkEntry>): void {
  const tmp = join(dir, 'manta-work-' + randomUUID() + '.tmp')
  try {
    writeFileSync(tmp, JSON.stringify({
      v: 1, branch, head,
      files: Object.fromEntries([...files.entries()].sort(([a], [b]) => a.localeCompare(b)))
    }), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, join(dir, WORK_RECORD))
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* already gone */ }
    throw error
  }
}

// May this task adopt work recorded by another task? Identity rules
// (#146 follow-up, review fix): automatic carry-over requires positive
// evidence of the SAME work — either both sides resolve the same item
// (案件) number, or the recording task is an explicit ancestor of this
// task (retry-of, restart continuation, parent). Merely being the
// immediately preceding task on this worker is NOT evidence: workers
// are reused across items, and an unresolved item on either side then
// has unknown provenance, so it is excluded (and named) rather than
// swept in. Contradictory items likewise never carry over. A caller
// that supplies no identity at all (legacy scopes, tests) keeps the
// hash-only behaviour from the first #146 cut.
export function workIdentityCompatible(
  recorded: { taskId?: string; item?: number | null }, current: WorkIdentity
): boolean {
  if (!current.taskId) return true
  const lineage = recorded.taskId && (current.lineageTaskIds?.includes(recorded.taskId) ?? false)
  // Ambiguous current item (several items link this dispatch): a
  // recorded item claim cannot be told apart from the wrong item, so
  // even lineage evidence must not pick one up — only recorded work
  // with no item claim of its own carries over, via lineage.
  if (current.itemAmbiguous) return recorded.item == null && !!lineage
  if (recorded.item != null && current.itemNumber != null) return recorded.item === current.itemNumber
  return !!lineage
}

// The adopted subset of a work record: identity-compatible entries whose
// current content still hashes exactly as recorded. `hashOf` is injected
// so the decision runs under mock I/O in tests (no Git repository needed).
export function adoptedPaths(recorded: Map<string, WorkEntry>,
  hashOf: (path: string) => { sha256: string; size: number } | null,
  current: WorkIdentity): Set<string> {
  // Snapshot the identity ONCE, before the loop: callers may back
  // itemNumber/itemAmbiguous with a getter that re-resolves the item
  // ledger on every read, and per-file reads of that getter are the
  // #152-style blow-up this avoids. The loop then only ever touches
  // these plain locals.
  const snapshot: WorkIdentity = {
    taskId: current.taskId,
    itemNumber: current.itemNumber ?? null,
    itemAmbiguous: current.itemAmbiguous ?? false,
    previousTaskId: current.previousTaskId,
    lineageTaskIds: current.lineageTaskIds
  }
  const adopted = new Set<string>()
  for (const [lower, entry] of recorded) {
    if (!workIdentityCompatible(entry, snapshot)) continue
    const now = hashOf(entry.path)
    if (now && now.sha256 === entry.sha256 && now.size === entry.size) adopted.add(lower)
  }
  return adopted
}

// Merge a settling task's own entries with entries recorded by earlier
// tasks of the same tree (#146 review fix): an earlier entry survives
// only while its path is STILL an uncommitted candidate and its content
// still hashes exactly as recorded — i.e. this task neither committed,
// deleted nor replaced it. Entries for paths that left the candidate
// set (committed, deleted, restored to HEAD) or whose content moved on
// are dropped, so stale provenance cannot resurrect later; untouched
// entries keep their original task/item identity, so alternating items
// on one worker (A -> B -> A) do not erase each other's carry-over.
// `hashOf` is injected (the real workHash in production, a fake in
// tests). Pure apart from that callback; exercised by the mock tests.
export function mergeWorkEntries(existing: Map<string, WorkEntry>,
  own: Map<string, StoredWorkEntry>, candidates: Set<string>,
  hashOf: (path: string) => { sha256: string; size: number } | null): Map<string, StoredWorkEntry> {
  const merged = new Map(own)
  for (const entry of existing.values()) {
    if (merged.has(entry.path) || !candidates.has(entry.path)) continue
    const now = hashOf(entry.path)
    if (now && now.sha256 === entry.sha256 && now.size === entry.size) {
      merged.set(entry.path, { sha256: entry.sha256, size: entry.size, taskId: entry.taskId, item: entry.item })
    }
  }
  return merged
}

// Adopted previous work an explicit selection left out, by exact path.
// Named in the result so a partial explicit list never drops carried-over
// work silently (#37 shape).
export function omittedCarriedWork(explicitFiles: string[], candidates: Set<string>,
  adopted: Set<string>): string[] {
  const listed = new Set(explicitFiles)
  return [...candidates].filter(path => adopted.has(path.toLowerCase()) && !listed.has(path))
}

// Reasons that keep a path out of an implicit selection while naming it
// as excluded pre-existing work (never silently dropped).
export const PREEXISTING_REASONS = new Set([
  'pre-existing change', 'changed since previous task', 'previous task work not carried over'
])

// Name why a selected file cannot be committed (invalid or protected path,
// outside the owner restriction, or a pre-existing change), instead of
// rejecting the whole request. A path the previous task recorded and whose
// content is unchanged (`adopted`, #146) is this tree's own carried-over
// work, not a pre-existing change; a recorded path whose content moved on
// — or whose task/item identity does not carry over to this task — is
// named as such so the exclusion is never silent. Pure decision logic,
// exported for the mock-I/O tests.
export function ineligibleReason(file: string, candidates: Set<string>, dirty: Set<string>, rule: string[] | null,
  adopted: Set<string> = new Set(), recordedPaths: Map<string, WorkEntry> = new Map(),
  identity: WorkIdentity = {}): string | null {
  if (!candidates.has(file)) return 'not a current change'
  if (!validPath(file)) return 'invalid path'
  if (protectedPath(file)) return 'protected path'
  if (rule && !rule.includes(file)) return 'outside owner restriction'
  const lower = file.toLowerCase()
  if (adopted.has(lower)) return null
  const recorded = recordedPaths.get(lower)
  if (recorded) {
    return workIdentityCompatible(recorded, identity)
      ? 'changed since previous task'
      : 'previous task work not carried over'
  }
  for (let p = lower; p !== '.'; p = dirname(p)) {
    if (dirty.has(p)) return 'pre-existing change'
  }
  return null
}

// The ticket lives in the host's run closure. No RPC accepts a checkout,
// branch, worker id, Git arguments or executable from the model.
export interface LocalCommitReceipt {
  project: string
  base: string
  sha: string
  files: string[]
}

export function localCommitInstruction(marker: string, rule: string[] | null): string {
  const restriction = rule ? ' Owner restriction: ' + JSON.stringify(rule) + '.' : ''
  return [
    'Only if explicitly asked to commit and eligible changes are ready, request a host commit instead of committing yourself. Choose exactly one commit path for this task: this host request, or a commit you make yourself — never both, because the host refuses a second commit once the branch head has moved. Do not ask again or open a gate for this request.',
    'The host selects eligible regular files added or modified during this task. You may narrow the request with an optional "files" array of exact relative paths.',
    `Pre-existing edits are excluded — unless the host recorded them as work for this same item/continuation on this tree and their content is unchanged, in which case they are carried over and selected like new work. Ignored files, secrets and deletions are excluded, and excluded pre-existing paths are named in the result. If any selected file is not eligible, or looks like a possible secret or binary, unsafe or oversized file, nothing is committed: the result names the blocked files and reasons without their contents, no commit receipt is issued, and this task still finishes with your report. Fix or remove the blocked files and request again in a follow-up task.${restriction} Leave the index untouched.`,
    'Report the request as pending. Never claim success before the receipt. The host processes it only after your turn ends successfully.',
    'For this request only, put the following on the last line of your final answer with a short subject, no Markdown and no trailing punctuation.',
    `${marker}{"message":"short subject"}`
  ].join('\n')
}

// The shared change-selection context behind the local-commit ticket
// and the pull-request ticket (#105): the owner's grant, the verified
// scope at task start, and the pre-existing-change baseline captured
// before the worker edits. Selection never reads file content for
// secrets — the commit step re-inspects every selected blob — so a
// preview can name the files an approval card will show.
interface ChangeContext {
  rule: string[] | null
  initial: { dir: string; head: string }
  dirty: Set<string>
  policyUnchanged(): void
  select(explicitFiles: string[] | undefined, dir: string): Promise<{ files: string[]; excluded: ExcludedFiles; preExisting: string[] }>
  /** Record this task's own uncommitted work for the next task (#146). */
  recordWork(): Promise<boolean>
}

async function changeContext(s: Scope): Promise<ChangeContext | undefined> {
  let rule: string[] | null
  let initial: { dir: string; head: string }
  let dirty: Set<string>
  try {
    rule = grant(s)
    initial = await verifyWorkerScope(s)
    dirty = (await changes(s, initial.dir)).dirty
  } catch {
    return
  }
  // #146 adoption, judged once at task start: a path recorded by an
  // earlier task's settle is adopted only while the file on disk still
  // hashes exactly as recorded AND the recording task's identity (same
  // item, or predecessor/lineage) carries over to this task. Everything
  // else dirty at start stays pre-existing — named at selection, never
  // swept in.
  const recordedPaths = recordedWork(initial.dir, s.branch)
  // Resolve this task's identity exactly once per stage (#146 review):
  // adoption/selection below use this snapshot, never the scope's
  // possibly-getter-backed fields per file. recordWork re-reads the
  // scope once at settle so a late-landing item link is still recorded.
  const identity: WorkIdentity = {
    taskId: s.taskId,
    itemNumber: s.itemNumber ?? null,
    itemAmbiguous: s.itemAmbiguous ?? false,
    previousTaskId: s.previousTaskId,
    lineageTaskIds: s.lineageTaskIds
  }
  const adopted = adoptedPaths(recordedPaths, path => workHash(join(s.workdir, path)), identity)
  return {
    rule,
    initial,
    dirty,
    policyUnchanged(): void {
      check(JSON.stringify(grant(s)) === JSON.stringify(rule), 'changed or revoked grant')
    },
    async select(explicitFiles: string[] | undefined, dir: string) {
      const { candidates } = await changes(s, dir)
      const excluded: ExcludedFiles = new Map()
      const files: string[] = []
      const preExisting: string[] = []
      if (explicitFiles !== undefined) {
        for (const path of explicitFiles) {
          const reason = ineligibleReason(path, candidates, dirty, rule, adopted, recordedPaths, identity)
          if (reason) excludeFile(excluded, path, reason)
          else files.push(path)
        }
        // Carried-over work the explicit list left out is named, never
        // silently dropped with the rest of the partial selection.
        preExisting.push(...omittedCarriedWork(explicitFiles, candidates, adopted))
        return { files, excluded, preExisting }
      }
      for (const path of candidates) {
        let reason = ineligibleReason(path, candidates, dirty, rule, adopted, recordedPaths, identity)
        if (!reason) {
          try {
            const stat = lstatSync(join(s.workdir, path))
            if (!stat.isFile() || stat.nlink !== 1) reason = 'unsafe or unreadable file'
          } catch {
            reason = 'unsafe or unreadable file'
          }
        }
        // Pre-existing changes (unknown origin, or recorded work whose
        // content changed after the previous task) and paths outside the
        // owner's grant never enter the implicit selection — but the
        // pre-existing ones are named in `preExisting` so their omission
        // is explicit, never silent. A new unsafe path blocks the batch.
        if (reason && PREEXISTING_REASONS.has(reason)) {
          preExisting.push(path)
          continue
        }
        if (rule && !rule.includes(path)) continue
        if (reason) excludeFile(excluded, path, reason)
        else files.push(path)
      }
      if (files.length > 64) excludeFile(excluded, '(batch)', 'more than 64 files')
      return { files, excluded, preExisting }
    },
    async recordWork(): Promise<boolean> {
      try {
        check(JSON.stringify(grant(s)) === JSON.stringify(rule), 'changed or revoked grant')
        const { dir, head } = await verifyWorkerScope(s)
        const { candidates } = await changes(s, dir)
        // Re-resolve the item once at settle (a link written after this
        // task started is picked up), then loop over the fixed value —
        // never a per-file getter read.
        const settledItem = s.itemNumber ?? null
        const own = new Map<string, StoredWorkEntry>()
        for (const path of candidates) {
          // Only this task's own work is recorded: paths created or
          // modified during the task, plus anything adopted at its start
          // (carried forward even when untouched this task). Unknown
          // pre-existing paths are never recorded, however they were
          // edited meanwhile.
          if (dirty.has(path.toLowerCase()) && !adopted.has(path.toLowerCase())) continue
          if (!validPath(path) || protectedPath(path)) continue
          const entry = workHash(join(s.workdir, path))
          if (!entry) continue
          own.set(path, s.taskId
            ? { ...entry, taskId: s.taskId, item: settledItem }
            : entry)
          if (own.size > WORK_RECORD_LIMIT) return false
        }
        // Earlier tasks' entries survive only while still uncommitted
        // and unchanged (another item's carry-over is not erased by
        // this task's settle, and stale entries are pruned); see
        // mergeWorkEntries.
        const files = mergeWorkEntries(recordedPaths, own, candidates,
          path => workHash(join(s.workdir, path)))
        if (files.size > WORK_RECORD_LIMIT) return false
        writeWorkRecord(dir, s.branch, head, files)
        return true
      } catch {
        return false
      }
    }
  }
}

export async function offerLocalCommit(s: Scope, record?: (receipt: LocalCommitReceipt) => void) {
  const ctx = await changeContext(s)
  if (!ctx) return
  const { rule, initial } = ctx
  const policyUnchanged = ctx.policyUnchanged
  const marker = 'MANTA_COMMIT_' + randomUUID() + ' '
  return {
    instruction: localCommitInstruction(marker, rule),
    recordWork: () => ctx.recordWork(),
    async finish(text: string, active: () => boolean): Promise<string> {
      const line = text.trimEnd().split('\n').at(-1)!
      if (!line.startsWith(marker)) return text
      const prefix = text.slice(0, text.lastIndexOf(marker))
      try {
        check(line.length <= 32768, 'request too long')
        const request = JSON.parse(line.slice(marker.length))
        check(request && Object.keys(request).every(key => key === 'message' || key === 'files') &&
          typeof request.message === 'string' && request.message.trim() && request.message.length <= 200 &&
          request.message.search(ASCII_CONTROLS) === -1 && !sensitive(Buffer.from(request.message), s.secrets),
          'invalid commit request')
        policyUnchanged()
        const { dir, head } = await verifyWorkerScope(s)
        // A worker that committed itself must not get a second, host-made
        // commit on top: the marker path is one of two mutually exclusive
        // commit paths per task, so a moved head ends the request here.
        if (dir !== initial.dir || head !== initial.head) {
          return prefix + 'Manta local commit skipped: this branch already moved past the task start (HEAD ' + head + '), so the host did not create a second commit. Keep the existing commit and do not request another host commit for this task.'
        }
        check(active(), 'stale worker or HEAD')
        const explicit = request.files !== undefined
        const blockedResult = (excluded: ExcludedFiles, preExisting: string[] = []): string =>
          [prefix + 'Manta local commit blocked: no files were committed.', ...excludedLines(excluded),
            ...preExistingLines(preExisting), BLOCKED_RECOVERY].join('\n')
        let files: string[]
        let preExisting: string[] = []
        if (explicit) {
          check(Array.isArray(request.files) && request.files.length > 0 && request.files.length <= 64 &&
            new Set(request.files).size === request.files.length &&
            request.files.every((path: unknown) => typeof path === 'string'), 'invalid file selection')
          const selected = await ctx.select(request.files as string[], dir)
          files = selected.files
          preExisting = selected.preExisting
          // An explicit list naming ineligible files blocks the whole
          // commit instead of silently committing the rest.
          if (selected.excluded.size > 0) return blockedResult(selected.excluded, preExisting)
        } else {
          const selected = await ctx.select(undefined, dir)
          files = selected.files
          preExisting = selected.preExisting
          if (selected.excluded.size > 0 || files.length === 0) return blockedResult(selected.excluded, preExisting)
        }
        const outcome = await commit(s, dir, head, request.message, files, active, policyUnchanged)
        const sha = outcome.sha
        if (outcome.excluded.size > 0 || !sha) return blockedResult(outcome.excluded, preExisting)
        record?.({ project: s.project, base: head, sha, files: outcome.files })
        return [prefix + 'Manta local commit ' + sha, outcome.files.join('\n'),
          ...preExistingLines(preExisting)].join('\n')
      } catch {
        // A malformed request, stale policy or Git error must not discard
        // the completed report or echo arbitrary command output.
        return prefix + 'Manta could not confirm the local commit. Check the worktree and request status before retrying.'
      }
    }
  }
}

// The pull-request ticket (#105): the same grant, baseline and
// selection as the local-commit ticket, but usable mid-run — preview
// the eligible files for an approval, then commit them on the
// current dedicated-branch head (a worker's own earlier commit on
// the branch is a fine parent). Returns undefined exactly when the
// local-commit ticket would: no verified scope, or the owner's
// grant absent/mismatched/disabled. The preview's task-start
// baseline (initial.head) governs only which uncommitted files are
// this task's to select — pre-existing changes stay excluded in
// every task, except previous-task work recorded at that task's
// settle and unchanged since (#146) — never whether the branch
// already carries commits worth a pull request (#131).
export interface WorkerChangePreview {
  head: string
  /** This task's start head. Named `base` for the local-commit
   * receipt shape; it is NOT the pull-request target base. */
  base: string
  /** The head moved since this task started — task-relative only.
   * Commits a previous task left on the branch make this false in a
   * resumed task, so PR creation must never gate on it (#131): the
   * pull-request flow judges the substantive diff from the common
   * ancestor of the target base and the branch head instead. */
  ahead: boolean
  files: string[]
  blocked: { reason: string; files: string[] }[]
  /** Paths already changed at this task's start that stay excluded —
   * unknown-origin changes and recorded work whose content changed
   * after the previous task (#146). Named so an implicit selection
   * never silently leaves previous work behind; unlike `blocked`
   * they do not stop the PR, they are simply not in it. */
  preExisting: string[]
}

export interface WorkerChangesTicket {
  preview(files?: string[]): Promise<WorkerChangePreview>
  commit(message: string, files: string[] | undefined, active: () => boolean):
    Promise<{ sha: string | null; files: string[]; blocked: { reason: string; files: string[] }[] }>
  /** Record this task's own uncommitted work for the next task (#146). */
  recordWork(): Promise<boolean>
}

export async function offerWorkerChanges(s: Scope): Promise<WorkerChangesTicket | undefined> {
  const maybeCtx = await changeContext(s)
  if (!maybeCtx) return undefined
  const ctx = maybeCtx
  const blockedOf = (excluded: ExcludedFiles): { reason: string; files: string[] }[] =>
    [...excluded.entries()].map(([reason, files]) => ({ reason, files }))
  async function selected(files?: string[]) {
    ctx.policyUnchanged()
    const { dir, head } = await verifyWorkerScope(s)
    const sel = await ctx.select(files, dir)
    // Task-relative movement only (see WorkerChangePreview.ahead):
    // in a resumed task initial.head already is the previous task's
    // committed head, so this stays false however far the branch
    // sits ahead of the target base's common ancestor.
    const count = Number((await git(s.root, ['rev-list', '--count', ctx.initial.head + '..' + head])).trim())
    return { dir, head, sel, ahead: Number.isSafeInteger(count) && count > 0 }
  }
  return {
    recordWork: () => ctx.recordWork(),
    async preview(files?: string[]): Promise<WorkerChangePreview> {
      const r = await selected(files)
      return { head: r.head, base: ctx.initial.head, ahead: r.ahead, files: r.sel.files, blocked: blockedOf(r.sel.excluded), preExisting: r.sel.preExisting }
    },
    async commit(message: string, files: string[] | undefined, active: () => boolean) {
      const r = await selected(files)
      if (r.sel.excluded.size > 0) return { sha: null, files: [], blocked: blockedOf(r.sel.excluded) }
      if (r.sel.files.length === 0) return { sha: r.head, files: [], blocked: [] }
      const outcome = await commit(s, r.dir, r.head, message, r.sel.files, active, ctx.policyUnchanged)
      return { sha: outcome.sha, files: outcome.files, blocked: blockedOf(outcome.excluded) }
    }
  }
}

// Recording-only ticket for tasks that must not replay a host operation
// (manualResume continuations, #146 follow-up): the same settle record as
// the commit tickets, but it exposes no instruction, no finish and no
// commit/preview surface — nothing a manual continuation could use to
// re-request the original task's host commit or PR. Its baseline is
// captured at task start exactly like the other tickets.
export async function offerWorkRecorder(s: Scope): Promise<{ recordWork(): Promise<boolean> } | undefined> {
  const ctx = await changeContext(s)
  return ctx ? { recordWork: () => ctx.recordWork() } : undefined
}

async function commit(s: Scope, dir: string, head: string, message: string, files: string[],
  active: () => boolean, policyUnchanged: () => void): Promise<{ sha: string | null; files: string[]; excluded: ExcludedFiles }> {
  const cwd = s.workdir
  // Pin Git to the verified administrative directory for the whole operation.
  // Never rediscover it via a writable .git file in the worker checkout.
  const run = (args: string[], input?: Buffer, index?: string) =>
    git(s.root, ['--git-dir=' + dir, '--work-tree=' + cwd, ...args], input, index)
  const index = join(dir, 'index')
  const lock = index + '.lock'
  const fd = openSync(lock, 'wx', 0o600)
  const tmp = join(dir, 'manta-index-' + randomUUID())
  let installed = false
  try {
    checkIdle(dir)
    // Keep the real index locked and refuse pre-staged content.
    await run(['diff-index', '--cached', '--quiet', '--no-ext-diff', '--no-textconv', head, '--'])
    const inspected: { file: string; data: Buffer; mode: string }[] = []
    const included: string[] = []
    const excluded: ExcludedFiles = new Map()
    let size = 0
    for (const file of files) {
      const path = join(cwd, file)
      let data: Buffer
      try {
        for (let parent = dirname(path); parent !== cwd; parent = dirname(parent)) {
          check(lstatSync(parent).isDirectory() && !existsSync(join(parent, '.git')), 'nested checkout or link')
        }
        data = readRegular(path)
      } catch {
        excludeFile(excluded, file, 'unsafe, oversized or unreadable file')
        continue
      }
      if (sensitive(data, s.secrets, file)) {
        excludeFile(excluded, file, 'possible secret or binary file')
        continue
      }
      if (size + data.length > 16 * 1024 * 1024) {
        excludeFile(excluded, file, 'commit size limit exceeded')
        continue
      }
      size += data.length
      const mode = (lstatSync(path).mode & 0o100) ? '100755' : '100644'
      inspected.push({ file, data, mode })
    }
    // Inspect the entire batch before creating even the first Git object.
    if (excluded.size > 0) return { sha: null, files: [], excluded }
    await run(['read-tree', head], undefined, tmp)
    const updates: string[] = []
    for (const { file, data, mode } of inspected) {
      const blob = (await run(['hash-object', '-w', '--no-filters', '--stdin'], data)).trim()
      updates.push(mode + ' ' + blob + '\t' + file + '\0')
      included.push(file)
    }
    await run(['update-index', '-z', '--index-info'], Buffer.from(updates.join('')), tmp)
    const tree = (await run(['write-tree'], undefined, tmp)).trim()
    const changed = (await run(['diff-tree', '--no-renames', '--no-ext-diff', '--no-textconv',
      '-r', '--name-only', '-z', head, tree])).split('\0').filter(Boolean)
    check(changed.length === included.length && changed.every(path => included.includes(path)), 'empty or unexpected tree change')
    const sha = (await run(['commit-tree', tree, '-p', head], Buffer.from(message + '\n'))).trim()
    writeFileSync(fd, readFileSync(tmp))
    const latest = await verifyWorkerScope(s)
    policyUnchanged()
    check(active() && latest.head === head, 'stale worker or HEAD')
    await run(['update-ref', '--no-deref', 'refs/heads/' + s.branch, sha, head])
    renameSync(lock, index)
    installed = true
    return { sha, files: included, excluded }
  } finally {
    closeSync(fd)
    if (!installed) unlinkSync(lock)
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}

export function checkIdle(dir: string): void {
  check(!['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer', 'BISECT_START']
    .some(name => existsSync(join(dir, name))), 'operation in progress')
}

// Cheap filter for historical receipts. This is never an authorization check.
export async function localMainHead(root: string): Promise<string> {
  return (await git(root, ['rev-parse', '--verify', 'refs/heads/main'])).trim()
}

// Preflight before asking the owner, then repeat at use. The SHA binds the entire
// change, including its single parent. Never take a ref or options from chat.
export async function verifyLocalIntegration(
  s: Scope, receipt: LocalCommitReceipt
): Promise<string> {
  const { base, sha, files } = receipt
  const { dir, head } = await verifyWorkerScope(s)
  const common = join(s.root, '.git')
  const run = (args: string[]) => git(s.root, args)
  check(receipt.project === s.project && head === sha && /^[a-f0-9]{40}([a-f0-9]{24})?$/.test(base) &&
    /^[a-f0-9]{40}([a-f0-9]{24})?$/.test(sha) &&
    (await run(['rev-list', '--parents', '-1', sha])).trim() === sha + ' ' + base,
    'expected the approved worker commit and its single parent')
  const changed = (await run(['diff-tree', '--no-renames', '--no-ext-diff', '--no-textconv',
    '-r', '--name-only', '-z', base, sha])).split('\0').filter(Boolean)
  check(Array.isArray(files) && changed.length > 0 && changed.length === files.length &&
    changed.every(path => files.includes(path)), 'commit paths differ from receipt')
  const keys = (await run(['config', '--null', '--name-only', '--list'])).split('\0')
  check(!keys.some(key => /^(branch\.main\.mergeoptions|core\.sparsecheckout|merge\.autostash)$/i.test(key)),
    'unsupported merge or checkout settings')
  const entries = (await run(['worktree', 'list', '--porcelain', '-z'])).split('\0\0')
  check(entries[0].startsWith('worktree ' + s.root + '\0') &&
    entries.filter(e => e.split('\0').includes('branch refs/heads/main')).length === 1,
    'expected a unique main checkout')
  for (const cwd of [s.workdir, s.root]) {
    const status = await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none'])
    check(!status, 'local changes in checkout')
    const tracked = await git(cwd, ['ls-files', '-v', '-z'])
    check(tracked.split('\0').every(row => !row || row.startsWith('H ')), 'unsupported index flags')
  }
  const latest = await verifyWorkerScope(s)
  check(latest.head === sha && await localMainHead(s.root) === base &&
    (await run(['symbolic-ref', 'HEAD'])).trim() === 'refs/heads/main' &&
    readRegular(join(common, 'HEAD')).toString().trim() === 'ref: refs/heads/main',
    'main or worker branch changed')
  checkIdle(common)
  checkIdle(dir)
  const rule = grant(s)
  check(changed.every(path => validPath(path) && !protectedPath(path) && (!rule || rule.includes(path))),
    'revoked file permission')
  return JSON.stringify(rule)
}

// Check committed blobs, not the working copies or a worker-supplied result.
// Missing coverage can go to the owner. A failed check must never do so.
export async function checkIntegrationContent(
  s: Scope, receipt: LocalCommitReceipt, taskId: string, key?: string
): Promise<'catalog' | 'signed' | 'typescript' | undefined> {
  const { sha, base, files } = receipt
  const raw = await git(s.root, ['ls-tree', '-z', sha, '--', ...files])
  const rows = raw.split('\0').filter(Boolean)
  check(rows.length === files.length && rows.length > 0 && rows.length <= 64, 'unexpected tree entries')
  let bytes = 0
  const changed = new Map<string, Buffer>()
  for (const row of rows) {
    const match = /^100(644|755) blob ([a-f0-9]+)\t(.+)$/.exec(row)
    check(match && files.includes(match[3]) && match[2].length === sha.length, 'unexpected blob or link')
    const [, mode, oid, file] = match
    const data = await gitBytes(s.root, ['cat-file', 'blob', oid])
    bytes += data.length
    const hash = createHash(sha.length === 40 ? 'sha1' : 'sha256')
      .update('blob ' + data.length + '\0').update(data).digest('hex')
    check(hash === oid && bytes <= 16 * 1024 * 1024 && data.length <= 4 * 1024 * 1024 &&
      !sensitive(data, s.secrets, file), 'changed, oversized or sensitive content: ' + file)
    if (mode === '644') changed.set(file, data)
  }
  if (key === undefined) return
  if (key) {
    const proof = join(s.home, 'integration-tests', sha + '.sig')
    if (!lstatSync(proof, { throwIfNoEntry: false })) return
    verifyTestPass(key, readRegular(proof), s.botId, s.project, s.id, taskId, base, sha)
    return 'signed'
  }
  if (changed.size !== files.length) return
  const candidate = changed.get(catalogPath)
  if (candidate && changed.size === 1) {
    testCatalog(await gitBytes(s.root, ['cat-file', 'blob', base + ':' + catalogPath]), candidate)
    return 'catalog'
  }
  const passed = await testLocalTypescript(changed, async (revision, path) => {
    const data = await gitBytes(s.root, ['cat-file', 'blob', (revision === 'sha' ? sha : base) + ':' + path])
    check(!sensitive(data, s.secrets, path), 'sensitive fixture: ' + path)
    return data
  })
  if (passed) return 'typescript'
}

export async function integrateLocalCommit(
  s: Scope, receipt: LocalCommitReceipt, active: () => boolean, approvedPolicy?: string
): Promise<string> {
  const policy = await verifyLocalIntegration(s, receipt)
  check(active() && (approvedPolicy === undefined || policy === approvedPolicy), 'inactive task or changed permission')
  const { base, sha } = receipt
  const run = (args: string[]) => git(s.root, args)
  await run(['merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-verify-signatures',
    '--no-edit', '--no-stat', sha])
  check((await run(['rev-parse', '--verify', 'refs/heads/main'])).trim() === sha, 'main did not advance')
  return 'Manta local fast-forward main ' + base + ' -> ' + sha
}

// Provide a bounded read-only index snapshot for workspace_diff. Never
// mount the repository's object database, config or admin paths in a tool.
export async function goWorkspaceIndex(s: Scope): Promise<Map<string, Buffer>> {
  const { dir } = await verifyWorkerScope(s)
  const args = ['--git-dir=' + dir, '--work-tree=' + s.workdir]
  const entries = (await git(s.workdir, [...args, 'ls-files', '--stage', '-z']))
    .split('\0').map(row => /^100(?:644|755) ([a-f0-9]{40,64}) 0\t(.+)$/.exec(row))
    .filter((row): row is RegExpExecArray => !!row && validPath(row[2]) && !protectedPath(row[2]))
  const files = new Map<string, Buffer>()
  if (!entries.length) return files
  // Large or binary files are not part of this source-only view.
  const input = Buffer.from(entries.map(row => row[1] + '\n').join(''))
  const sizes = (await git(s.workdir, [...args, 'cat-file', '--batch-check=%(objectsize)'], input)).split('\n')
  let total = 0
  const selected = entries.filter((_, i) => {
    const size = Number(sizes[i])
    if (!Number.isSafeInteger(size) || size < 0 || size > 1024 * 1024 || total + size + 100 > 8000000) return false
    total += size + 100
    return true
  })
  if (!selected.length) return files
  const data = await gitBytes(s.workdir, [...args, 'cat-file', '--batch'],
    Buffer.from(selected.map(row => row[1] + '\n').join('')))
  let offset = 0
  for (const [, oid, name] of selected) {
    const end = data.indexOf(10, offset)
    const header = data.toString('ascii', offset, end)
    check(end > offset && header.startsWith(oid + ' blob '), 'invalid index snapshot')
    offset = end + 1
    const bytes = data.subarray(offset, offset + Number(header.split(' ')[2]))
    offset += bytes.length + 1
    if (!sensitive(bytes, s.secrets, name)) files.set(name, bytes)
  }
  return files
}
