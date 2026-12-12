import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, dirname, join } from 'node:path'
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync,
  realpathSync, renameSync, unlinkSync, writeFileSync
} from 'node:fs'
import { randomUUID } from 'node:crypto'

const execute = promisify(execFile)

// Only the host supplies arguments. Never use a provider's PATH, Git overrides,
// credentials, signing tools or template directory for workspace operations.
async function git(cwd: string, args: string[], input?: Buffer, index?: string): Promise<string> {
  const pending = execute('/usr/bin/git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '-c', 'submodule.recurse=false',
    '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args
  ], {
    cwd, timeout: 30000, maxBuffer: 8 * 1024 * 1024,
    env: {
      PATH: '/usr/bin:/bin', LC_ALL: 'C', HOME: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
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

interface Scope {
  home: string
  botId: string
  folder: string
  project: string
  root: string
  worker: string
  id: string
  workdir: string
  branch: string
  child: boolean
}

function validPath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 512 &&
    path.split('/').every(part => /^[a-zA-Z0-9_@][a-zA-Z0-9_@. +()-]*$/.test(part) && !/[. ]$/.test(part))
}

// Read one bounded, single-link file. Check the opened inode against the
// canonical path before using any bytes, including the owner's grant.
function readRegular(path: string): Buffer {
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

function grant(s: Scope): string[] {
  const path = join(s.home, 'worker-commits.json')
  check((lstatSync(path).mode & 0o777) === 0o600, 'grant must have mode 0600')
  const rule = JSON.parse(readRegular(path).toString('utf8'))
  check(rule.botId === s.botId && rule.project === s.project && rule.root === s.root &&
    rule.worker === s.worker && Array.isArray(rule.files) && rule.files.length > 0 &&
    rule.files.length <= 64 && rule.files.every(validPath), 'no matching grant')
  return rule.files
}

async function verify(s: Scope): Promise<{ dir: string; head: string }> {
  const base = s.child
    ? join(s.home, 'bots', s.folder, 'worktrees')
    : join(s.home, 'worktrees', s.botId)
  check(/^[a-zA-Z0-9-]+$/.test(s.botId) && /^wk-\d{14}-[0-9a-f]{4}$/.test(s.id) && /^[a-z0-9-]+$/.test(s.folder) &&
    s.branch === `manta/${s.folder}/${s.id}` && s.workdir === join(base, s.id) &&
    realpathSync.native(s.workdir) === s.workdir && realpathSync.native(s.root) === s.root,
    'unexpected worker identity or path')
  const common = join(s.root, '.git')
  const dir = join(common, 'worktrees', s.id)
  check(realpathSync.native(dir) === dir && lstatSync(dir).isDirectory() &&
    [dir, s.workdir, common].every(path => lstatSync(path).uid === process.getuid!()) &&
    readRegular(join(s.workdir, '.git')).toString().trim() === 'gitdir: ' + dir &&
    readRegular(join(dir, 'gitdir')).toString().trim() === join(s.workdir, '.git') &&
    readRegular(join(dir, 'commondir')).toString().trim() === '../..' &&
    readRegular(join(dir, 'HEAD')).toString().trim() === 'ref: refs/heads/' + s.branch,
    'worktree metadata mismatch')
  await safeConfig(s.root)
  await verifyWorkerTree(s.root, s.workdir, s.branch)
  // Refuse symbolic aliases even when their target happens to have the same tip.
  const ref = 'refs/heads/' + s.branch
  const exact = (await git(s.root, ['rev-parse', '--symbolic-full-name', '--verify', ref])).trim()
  check(exact === ref, 'branch is not a direct ref')
  const head = (await git(s.root, ['rev-parse', '--verify', ref + '^{commit}'])).trim()
  return { dir, head }
}

// The ticket lives in the host's run closure. No RPC accepts a checkout,
// branch, worker id, Git arguments or executable from the model.
export async function offerLocalCommit(s: Scope) {
  if (!existsSync(join(s.home, 'worker-commits.json'))) return
  let files: string[]
  let initial: { dir: string; head: string }
  try {
    files = grant(s)
    initial = await verify(s)
  } catch {
    return
  }
  const marker = 'MANTA_COMMIT_' + randomUUID() + ' '
  return {
    instruction: `Only when the brief authorizes a local commit, finish your final answer with exactly one line: ${marker}{"message":"short subject","files":["relative/path"]}. Replace the example with exact files from ${JSON.stringify(files)}. The host validates and commits after completion. Leave the index untouched. Never claim success before the receipt.`,
    async finish(text: string, active: () => boolean): Promise<string> {
      const line = text.trimEnd().split('\n').at(-1)!
      if (!line.startsWith(marker)) return text
      check(line.length <= 32768, 'request too long')
      const request = JSON.parse(line.slice(marker.length))
      check(request && Object.keys(request).sort().join(',') === 'files,message' &&
        typeof request.message === 'string' && request.message.trim() && request.message.length <= 200 &&
        !/[\x00-\x1f\x7f]/.test(request.message) && Array.isArray(request.files) &&
        request.files.length > 0 && request.files.length <= files.length &&
        new Set(request.files).size === request.files.length &&
        request.files.every((p: unknown) => validPath(p) && files.includes(p)), 'invalid commit request')
      const allowed = grant(s)
      check(request.files.every((file: string) => allowed.includes(file)), 'revoked grant')
      const { dir, head } = await verify(s)
      check(active() && head === initial.head && dir === initial.dir, 'stale worker or HEAD')
      const sha = await commit(s, dir, head, request.message, request.files, active)
      return text.slice(0, text.lastIndexOf(marker)) + 'Manta local commit ' + sha
    }
  }
}

async function commit(s: Scope, dir: string, head: string, message: string, files: string[], active: () => boolean) {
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
    check(!['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer']
      .some(name => existsSync(join(dir, name))), 'operation in progress')
    // Keep the real index locked and refuse pre-staged content.
    await run(['diff-index', '--cached', '--quiet', '--no-ext-diff', '--no-textconv', head, '--'])
    await run(['read-tree', head], undefined, tmp)
    const updates: string[] = []
    let size = 0
    for (const file of files) {
      const path = join(cwd, file)
      for (let parent = dirname(path); parent !== cwd; parent = dirname(parent)) {
        check(lstatSync(parent).isDirectory() && !existsSync(join(parent, '.git')), 'nested checkout or link')
      }
      const data = readRegular(path)
      size += data.length
      check(size <= 16 * 1024 * 1024, 'commit too large')
      const blob = (await run(['hash-object', '-w', '--no-filters', '--stdin'], data)).trim()
      const mode = (lstatSync(path).mode & 0o100) ? '100755' : '100644'
      updates.push(mode + ' ' + blob + '\t' + file + '\0')
    }
    await run(['update-index', '-z', '--index-info'], Buffer.from(updates.join('')), tmp)
    const tree = (await run(['write-tree'], undefined, tmp)).trim()
    const changed = (await run(['diff-tree', '--no-renames', '--no-ext-diff', '--no-textconv',
      '-r', '--name-only', '-z', head, tree])).split('\0').filter(Boolean)
    check(changed.length > 0 && changed.every(path => files.includes(path)), 'empty or unexpected tree change')
    const sha = (await run(['commit-tree', tree, '-p', head], Buffer.from(message + '\n'))).trim()
    writeFileSync(fd, readFileSync(tmp))
    const latest = await verify(s)
    const allowed = grant(s)
    check(active() && latest.head === head && files.every(file => allowed.includes(file)), 'stale or revoked grant')
    await run(['update-ref', '--no-deref', 'refs/heads/' + s.branch, sha, head])
    renameSync(lock, index)
    installed = true
    return sha
  } finally {
    closeSync(fd)
    if (!installed) unlinkSync(lock)
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}
