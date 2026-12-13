// Verified diff handoff between two workers of the same bot (#86/#95).
//
// The source worker's host commit (LocalCommitReceipt, recorded by the
// host in the source worker's instance record) is re-verified against
// the commit objects in the repository the host owns, then transplanted
// into the target worker's dedicated worktree as one new host commit
// on the target's own branch. The source worktree is never opened and
// the target worker never gains access to the shared object database
// or any other tree: every Git operation here runs host-side with the
// same pinned environment as worker-git.ts, against the repository
// root (for read-only object verification) and the target's verified
// administrative directory (for the transplant itself).
//
// Rejection is the default outcome. A receipt whose project, parent,
// file list, blob hashes or host author do not match the objects, a
// source branch that no longer points at the receipt commit, a target
// whose HEAD is not the receipt's base, unsaved target changes, a
// target file that no longer equals its base blob, a protected or
// invalid path, a secret/binary/oversized blob, or a file outside the
// owner's target restriction all refuse the whole handoff before any
// file is written. No merge, rebase or conflict resolution is ever
// attempted: when the bases differ the answer is a refusal, and the
// caller starts a fresh target or hands the work over by hand.
import { sensitive } from './worker-content'
import {
  checkIdle, gitBytes, grant, protectedPath, validPath, verifyWorkerScope,
  type LocalCommitReceipt, type Scope
} from './worker-git'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, readSync, renameSync, unlinkSync, writeFileSync, chmodSync, fsyncSync
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error('Diff handoff: ' + why)
}

async function git(cwd: string, args: string[], input?: Buffer, index?: string): Promise<string> {
  return (await gitBytes(cwd, args, input, index)).toString('utf8')
}

const SHA_RE = /^[a-f0-9]{40}([a-f0-9]{24})?$/
const HOST_IDENTITY = 'Manta Worker <worker@manta.invalid>'
const MAX_FILE = 4 * 1024 * 1024
const MAX_TOTAL = 16 * 1024 * 1024

export interface DiffHandoffRequest {
  receipt: LocalCommitReceipt
  sourceWorkerId: string
  sourceTaskId: string
  /** The source worker's dedicated branch, re-checked host-side. */
  sourceBranch: string
}

export interface DiffHandoffResult {
  /** The new commit created on the target's branch. */
  sha: string
  base: string
  sourceSha: string
  files: string[]
}

/** `/diff-handoff <source-worker-id> <full SHA>` — the owner's direct line. */
export function parseDiffHandoffSpec(spec: string):
  { sourceWorkerId: string; sha: string } | undefined {
  const match = /^\/diff-handoff ([a-zA-Z0-9_-]+) ([a-f0-9]{40}(?:[a-f0-9]{24})?)$/.exec(spec.trim())
  return match ? { sourceWorkerId: match[1], sha: match[2] } : undefined
}

interface Inspected {
  file: string
  data: Buffer
  mode: '100644' | '100755'
  oid: string
  baseOid: string | null
  baseMode: '100644' | '100755' | null
}

// Re-verify the host's receipt against the objects themselves. The
// receipt record is host-written, but nothing here trusts it: parent,
// paths, blob hashes, modes, sizes, sensitivity and the host author
// are all re-derived from the commit the receipt names.
async function inspectReceipt(s: Scope, receipt: LocalCommitReceipt,
  sourceBranch: string): Promise<Inspected[]> {
  const { base, sha, files } = receipt
  check(receipt.project === s.project, 'receipt project does not match the target project')
  check(SHA_RE.test(sha) && SHA_RE.test(base) && sha !== base, 'invalid receipt commit or base')
  check(Array.isArray(files) && files.length > 0 && files.length <= 64 &&
    new Set(files).size === files.length && files.every(validPath) &&
    files.every(path => !protectedPath(path)), 'receipt paths are invalid or protected')
  const rule = grant(s)
  check(!rule || files.every(path => rule.includes(path)), 'receipt path outside the owner restriction')

  const run = (args: string[], input?: Buffer) => git(s.root, args, input)
  check((await run(['rev-list', '--parents', '-1', sha])).trim() === sha + ' ' + base,
    'receipt commit does not have the receipt base as its only parent')

  const raw = await run(['cat-file', 'commit', sha])
  const headers = raw.split('\n\n', 1)[0].split('\n')
  check(headers.some(line => line.startsWith('author ' + HOST_IDENTITY)),
    'receipt commit was not created by the host')
  check(headers.some(line => line.startsWith('committer ' + HOST_IDENTITY)),
    'receipt commit was not created by the host')
  check((await run(['rev-parse', '--verify', 'refs/heads/' + sourceBranch + '^{commit}'])).trim() === sha,
    'source branch no longer points at the receipt commit')

  const changed = (await run(['diff-tree', '--no-renames', '--no-ext-diff', '--no-textconv',
    '-r', '--name-only', '-z', base, sha])).split('\0').filter(Boolean)
  check(changed.length === files.length && changed.every(path => files.includes(path)),
    'receipt files differ from the commit diff (tampered receipt or deletions)')

  const treeRows = (await run(['ls-tree', '-z', '-r', sha, '--', ...files])).split('\0').filter(Boolean)
  check(treeRows.length === files.length, 'receipt commit is missing a file (deletion or type change)')
  const baseRows = new Map<string, { mode: Inspected['mode']; oid: string }>()
  for (const row of (await run(['ls-tree', '-z', '-r', base, '--', ...files])).split('\0').filter(Boolean)) {
    const match = /^100(644|755) blob ([a-f0-9]+)\t(.+)$/.exec(row)
    check(match, 'unexpected base entry (link or submodule)')
    baseRows.set(match[3], { mode: ('100' + match[1]) as Inspected['mode'], oid: match[2] })
  }

  const inspected: Inspected[] = []
  let total = 0
  for (const row of treeRows) {
    const match = /^100(644|755) blob ([a-f0-9]+)\t(.+)$/.exec(row)
    check(match && files.includes(match[3]) && match[2].length === sha.length,
      'unexpected blob in receipt commit')
    const [, mode, oid, file] = match
    const data = await gitBytes(s.root, ['cat-file', 'blob', oid])
    const hash = createHash(oid.length === 40 ? 'sha1' : 'sha256')
      .update('blob ' + data.length + '\0').update(data).digest('hex')
    total += data.length
    check(hash === oid, 'blob hash mismatch (tampered object): ' + file)
    check(data.length <= MAX_FILE && total <= MAX_TOTAL, 'oversized blob: ' + file)
    check(!sensitive(data, s.secrets, file), 'possible secret or binary file: ' + file)
    const baseEntry = baseRows.get(file)
    inspected.push({
      file, data, mode: ('100' + mode) as Inspected['mode'], oid,
      baseOid: baseEntry?.oid ?? null, baseMode: baseEntry?.mode ?? null
    })
  }
  return inspected
}

function hashRegularFile(path: string, oidLength: number): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    check(stat.isFile() && stat.size <= 64 * 1024 * 1024, 'target path is not a regular file: ' + path)
    const hash = createHash(oidLength === 40 ? 'sha1' : 'sha256').update('')
    const chunk = Buffer.alloc(64 * 1024)
    // The Git blob hash covers the object header, so size must be
    // known before streaming; fstat just measured the same inode.
    hash.update('blob ' + stat.size + '\0')
    let read = 0
    while (read < stat.size) {
      const got = readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - read), read)
      if (!got) break
      hash.update(chunk.subarray(0, got))
      read += got
    }
    check(read === stat.size, 'target file changed while reading: ' + path)
    return hash.digest('hex')
  } finally {
    closeSync(fd)
  }
}

// The parent chain of a handoff file, walked ROOT-DOWN from the
// worktree. Walking up from the file and stopping at the first
// missing directory would never inspect the ancestors above it: a
// symlinked or nested-checkout ancestor hiding above a not-yet-
// created directory would be missed, and creating the missing
// directories would then write outside the target tree. Root-down
// every existing ancestor is checked before any deeper path is
// trusted, and once a component is missing every deeper component
// must be absent too — creation then happens only under verified
// ancestors.
function parentChain(workdir: string, file: string): string[] {
  const parent = dirname(join(workdir, file))
  const rel = relative(workdir, parent)
  if (!rel || rel === '.') return []
  const chain: string[] = []
  let current = workdir
  for (const part of rel.split(sep)) {
    current = join(current, part)
    chain.push(current)
  }
  return chain
}

export function verifyHandoffParentChain(workdir: string, file: string): void {
  const chain = parentChain(workdir, file)
  let missing = false
  for (const p of chain) {
    const stat = lstatSync(p, { throwIfNoEntry: false })
    if (!stat) {
      missing = true
      continue
    }
    check(!missing, 'unreachable parent directory in target: ' + file)
    check(stat.isDirectory() && !stat.isSymbolicLink() && !existsSync(join(p, '.git')),
      'unsafe parent directory in target: ' + file)
  }
}

// Create still-missing parent directories only under a verified
// chain, then re-verify the whole chain before the caller writes
// and again (verifyHandoffParentChain) immediately before renaming
// the staged file into place.
function ensureHandoffParent(s: Scope, file: string): string {
  verifyHandoffParentChain(s.workdir, file)
  const parent = dirname(join(s.workdir, file))
  mkdirSync(parent, { recursive: true })
  for (const p of parentChain(s.workdir, file)) {
    const stat = lstatSync(p, { throwIfNoEntry: false })
    check(stat && stat.isDirectory() && !stat.isSymbolicLink() && !existsSync(join(p, '.git')),
      'unsafe parent directory in target: ' + file)
  }
  return parent
}

// The target must be exactly at the receipt base: no staged change
// anywhere, no tracked change anywhere, nothing untracked or ignored
// sitting on a handoff path, and every handoff path still equal to
// its base blob (or still absent, for additions). Unrelated untracked
// files (setup artifacts, ignored build output) are left alone.
async function verifyTarget(s: Scope, dir: string, head: string, inspected: Inspected[]): Promise<void> {
  const run = (args: string[], input?: Buffer, index?: string) =>
    git(s.root, ['--git-dir=' + dir, '--work-tree=' + s.workdir, ...args], input, index)
  checkIdle(dir)
  await run(['diff-index', '--cached', '--quiet', '--no-ext-diff', '--no-textconv', head, '--'])
  const tracked = await run(['ls-files', '-v', '-z'])
  check(tracked.split('\0').every(row => !row || row.startsWith('H ')), 'unsupported index flags in target')
  const status = await run(['status', '--porcelain=v1', '-z', '--no-renames',
    '--untracked-files=all', '--ignored=matching', '--ignore-submodules=all'])
  const affected = (path: string) => inspected.some(({ file }) =>
    file === path || file.startsWith(path.replace(/\/$/, '') + '/') || path.startsWith(file + '/'))
  for (const entry of status.split('\0')) {
    if (!entry) continue
    const code = entry.slice(0, 2)
    const path = entry.slice(3).replace(/\/$/, '')
    if (code === '??' || code === '!!') {
      check(!affected(path), 'unsaved file at a handoff path in target: ' + path)
      continue
    }
    check(false, 'unsaved changes in target worktree (' + code.trim() + '): ' + entry.slice(3))
  }
  for (const item of inspected) {
    const path = join(s.workdir, item.file)
    verifyHandoffParentChain(s.workdir, item.file)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (item.baseOid === null) {
      check(!stat, 'target already has a file the diff adds: ' + item.file)
    } else {
      check(stat && !stat.isSymbolicLink(), 'target file missing or a link: ' + item.file)
      check(hashRegularFile(path, item.baseOid.length) === item.baseOid,
        'target file no longer equals its base (conflict): ' + item.file)
    }
  }
}

async function restoreBase(s: Scope, item: Inspected): Promise<void> {
  const path = join(s.workdir, item.file)
  try {
    if (item.baseOid === null) {
      unlinkSync(path)
    } else {
      const data = await gitBytes(s.root, ['cat-file', 'blob', item.baseOid])
      const tmp = join(dirname(path), '.manta-handoff-rollback-' + randomUUID())
      writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 })
      chmodSync(tmp, item.baseMode === '100755' ? 0o755 : 0o644)
      renameSync(tmp, path)
    }
  } catch {
    // Best effort: the refusal already names the failure, and the
    // next status check by the caller shows whatever remains.
  }
}

/**
 * Transplant the receipt's diff into the target scope as one new
 * commit on the target's branch (parent: the receipt base, which the
 * target HEAD must equal). `active` is re-checked at every point of
 * no return; the source tree is never touched.
 */
export async function transplantVerifiedDiff(
  s: Scope, receipt: LocalCommitReceipt, sourceBranch: string,
  active: () => boolean = () => true
): Promise<DiffHandoffResult> {
  const inspected = await inspectReceipt(s, receipt, sourceBranch)
  const policy = JSON.stringify(grant(s))
  const { dir, head } = await verifyWorkerScope(s)
  check(head === receipt.base, 'target HEAD is not the receipt base (base mismatch)')
  check(active(), 'stale target worker')
  await verifyTarget(s, dir, head, inspected)

  const run = (args: string[], input?: Buffer, index?: string) =>
    git(s.root, ['--git-dir=' + dir, '--work-tree=' + s.workdir, ...args], input, index)
  const index = join(dir, 'index')
  const lock = index + '.lock'
  const fd = openSync(lock, 'wx', 0o600)
  const tmp = join(dir, 'manta-handoff-index-' + randomUUID())
  let installed = false
  let refMoved = false
  let sha = ''
  const written: Inspected[] = []
  try {
    await run(['read-tree', head], undefined, tmp)
    const updates = inspected.map(item => item.mode + ' ' + item.oid + '\t' + item.file + '\0').join('')
    await run(['update-index', '-z', '--index-info'], Buffer.from(updates), tmp)
    const tree = (await run(['write-tree'], undefined, tmp)).trim()
    const changed = (await run(['diff-tree', '--no-renames', '--no-ext-diff', '--no-textconv',
      '-r', '--name-only', '-z', head, tree])).split('\0').filter(Boolean)
    check(changed.length === inspected.length && changed.every(path => inspected.some(i => i.file === path)),
      'unexpected tree change')
    const message = 'Manta diff handoff ' + receipt.sha + '\n'
    sha = (await run(['commit-tree', tree, '-p', head], Buffer.from(message))).trim()
    check(SHA_RE.test(sha), 'invalid handoff commit')

    // Point of no return approaches: re-verify identity, policy and
    // base contents immediately before writing anything.
    const latest = await verifyWorkerScope(s)
    check(latest.head === head && latest.dir === dir, 'target changed during inspection')
    check(JSON.stringify(grant(s)) === policy, 'changed or revoked grant')
    check(active(), 'stale target worker')
    await verifyTarget(s, dir, head, inspected)

    for (const item of inspected) {
      const path = join(s.workdir, item.file)
      const parent = ensureHandoffParent(s, item.file)
      const staged = join(parent, '.manta-handoff-' + randomUUID())
      const out = openSync(staged, 'wx', 0o600)
      try {
        writeFileSync(out, item.data)
        chmodSync(staged, item.mode === '100755' ? 0o755 : 0o644)
        fsyncSync(out)
      } finally {
        closeSync(out)
      }
      // The boundary is guaranteed again at the rename itself, not
      // only at creation time.
      try {
        verifyHandoffParentChain(s.workdir, item.file)
        renameSync(staged, path)
      } catch (err) {
        try { unlinkSync(staged) } catch { /* already gone */ }
        throw err
      }
      written.push(item)
    }

    writeFileSync(fd, readFileSync(tmp))
    const beforeRef = await verifyWorkerScope(s)
    check(beforeRef.head === head && active() &&
      JSON.stringify(grant(s)) === policy, 'target changed before the branch update')
    await run(['update-ref', '--no-deref', 'refs/heads/' + s.branch, sha, head])
    refMoved = true
    renameSync(lock, index)
    installed = true

    const done = await verifyWorkerScope(s)
    check(done.head === sha, 'target branch did not advance')
    for (const item of inspected) {
      check(hashRegularFile(join(s.workdir, item.file), item.oid.length) === item.oid,
        'written file does not match the verified blob: ' + item.file)
    }
    return { sha, base: head, sourceSha: receipt.sha, files: inspected.map(item => item.file) }
  } catch (err) {
    if (refMoved && !installed) {
      // The branch already points at the new commit, so rolling the
      // files back to the base would leave branch, index and tree
      // describing three different states. Recover forward first:
      // installing the prepared index completes the transplant
      // exactly as intended, and only a failed installation falls
      // back to moving the ref back and restoring the base files.
      let recovered = false
      let indexInstalled = false
      try {
        renameSync(lock, index)
        indexInstalled = true
        installed = true
        recovered = (await verifyWorkerScope(s)).head === sha &&
          inspected.every(item => {
            try {
              return hashRegularFile(join(s.workdir, item.file), item.oid.length) === item.oid
            } catch {
              return false
            }
          })
      } catch {
        recovered = false
      }
      if (recovered) {
        return { sha, base: head, sourceSha: receipt.sha, files: inspected.map(item => item.file) }
      }
      if (indexInstalled) {
        // The prepared index is in place over the advanced ref, so
        // the forward state is the consistent one to keep; rolling
        // the ref back under the new index would strand it. Surface
        // the failure for a manual check instead.
        throw err
      }
      try {
        await run(['update-ref', '--no-deref', 'refs/heads/' + s.branch, head, sha])
        refMoved = false
      } catch {
        // Neither forward nor back: keep the new files in place (they
        // match the advanced ref) rather than restoring the base
        // over them, and surface the original failure for a manual
        // check of branch, index and tree.
        throw err
      }
      for (const item of written) await restoreBase(s, item)
      throw err
    }
    if (!installed) {
      for (const item of written) await restoreBase(s, item)
    }
    throw err
  } finally {
    closeSync(fd)
    if (!installed && existsSync(lock)) unlinkSync(lock)
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}
