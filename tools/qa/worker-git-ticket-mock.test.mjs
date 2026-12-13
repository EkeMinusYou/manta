// Integrated ticket-path tests for #146 carry-over with a mocked Git
// boundary: the REAL offerLocalCommit / offerWorkerChanges /
// offerWorkRecorder flows (recordWork at settle -> adoption at the next
// task's ticket -> finish/preview/commit) run against a fake `git`
// runner injected through setGitRunnerForTest, so no real repository is
// created. The fake implements just the plumbing worker-git.ts uses
// (config, rev-parse, worktree list, status/ls-files from the real
// files on disk, and the read-tree/hash-object/update-index/write-tree/
// commit-tree/update-ref sequence) over an in-memory HEAD.
//
// The fixture's `.git` admin directory is simulated on plain mapped
// paths (see the fs remap below), so no real repository and no `.git`
// creation is needed anywhere. The pure decision functions are covered
// by worker-git-work-record.test.mjs.
// Run: node --test tools/qa/worker-git-ticket-mock.test.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

// QA-side I/O simulation (no production seam beyond the git runner):
// some sandboxes refuse to create anything named `.git`. Before loading
// worker-git.ts, remap its fs paths under a `.git` segment (and a
// trailing `.git` file) onto plain sibling names in the real fixture
// tree, translating realpath results back — so the scope proof
// (realpath(path) === path) sees exactly the logical paths it expects.
// This file's own named fs imports keep the original functions; only
// the module loaded below (which captures references at load) is remapped.
{
  const toReal = (p) => typeof p !== 'string' ? p
    : p.replace(/\/\.git\//g, '/__adminfs__/').replace(/\/\.git$/, '/__adminfs__')
  const toLogical = (p) => typeof p !== 'string' ? p
    : p.replace(/\/__adminfs__\//g, '/.git/').replace(/\/__adminfs__$/, '/.git')
  const wrapPath = (name) => {
    const orig = fs[name]
    fs[name] = (...args) => orig(toReal(args[0]), ...args.slice(1))
  }
  for (const name of ['existsSync', 'lstatSync', 'openSync', 'readFileSync', 'writeFileSync', 'unlinkSync']) {
    wrapPath(name)
  }
  const origRename = fs.renameSync
  fs.renameSync = (from, to, ...rest) => origRename(toReal(from), toReal(to), ...rest)
  const origRealpath = fs.realpathSync
  const origNative = origRealpath.native
  fs.realpathSync = Object.assign(
    (p, ...rest) => toLogical(origRealpath(toReal(p), ...rest)),
    { native: (p, ...rest) => toLogical(origNative(toReal(p), ...rest)) })
}

const load = createJiti(import.meta.url, { fsCache: false })
const {
  offerLocalCommit, offerWorkerChanges, offerWorkRecorder,
  recordedWork, setGitRunnerForTest
} = load('../../src/main/worker-git.ts')

// ---------------------------------------------------------------------------
// Fake git runner: just enough plumbing, driven by the real worktree files.
// ---------------------------------------------------------------------------

// The index path arrives logical (.git segment); the real file lives
// under the mapped name (see the fs remap above).
function realIndexPath(p) {
  return p.replace(/\/\.git\//g, '/__adminfs__/').replace(/\/\.git$/, '/__adminfs__')
}

class FakeGit {
  constructor({ root, workdir, branch, admin }) {
    this.root = root
    this.workdir = workdir
    this.branch = branch
    this.admin = admin
    this.head = 'a'.repeat(40)
    this.headContents = new Map([['seed.txt', 'seed\n']])
    this.blobs = new Map()
    this.trees = new Map()
    this.treeSeq = 0
    this.commitSeq = 0
    this.pending = null
  }

  worktreeFiles() {
    const out = []
    const walk = (rel) => {
      for (const entry of readdirSync(join(this.workdir, rel), { withFileTypes: true })) {
        const name = rel ? rel + '/' + entry.name : entry.name
        if (!rel && (entry.name === '.git' || entry.name === '__adminfs__')) continue
        if (entry.isDirectory()) walk(name)
        else if (entry.isFile()) out.push(name)
      }
    }
    walk('')
    return out.sort()
  }

  status() {
    const lines = []
    for (const path of [...this.headContents.keys()].sort()) {
      const full = join(this.workdir, path)
      if (!existsSync(full)) lines.push(' D ' + path)
      else if (readFileSync(full, 'utf8') !== this.headContents.get(path)) lines.push(' M ' + path)
    }
    for (const path of this.worktreeFiles()) {
      if (!this.headContents.has(path)) lines.push('?? ' + path)
    }
    return lines.length ? lines.join('\0') + '\0' : ''
  }

  // Simulate an outside commit landing `path` exactly as on disk.
  commitExternal(path) {
    const full = join(this.workdir, path)
    if (existsSync(full)) this.headContents.set(path, readFileSync(full, 'utf8'))
    else this.headContents.delete(path)
  }

  async run(cwd, rawArgs, input, index) {
    const args = []
    let worktree = cwd
    for (let i = 0; i < rawArgs.length; i++) {
      const arg = rawArgs[i]
      if (arg === '-c') { i++; continue }
      if (arg.startsWith('--git-dir=')) continue
      if (arg.startsWith('--work-tree=')) { worktree = arg.slice('--work-tree='.length); continue }
      args.push(arg)
    }
    const [cmd, ...rest] = args
    switch (cmd) {
      case 'config': return Buffer.from('')
      case 'rev-parse': {
        if (rest.includes('--symbolic-full-name')) {
          return Buffer.from(rest.find(a => a.startsWith('refs/heads/')) + '\n')
        }
        if (rest.includes('--absolute-git-dir')) return Buffer.from(this.admin + '\n')
        return Buffer.from(this.head + '\n')
      }
      case 'worktree':
        return Buffer.from(
          `worktree ${this.root}\0branch refs/heads/main\0\0` +
          `worktree ${this.workdir}\0branch refs/heads/${this.branch}\0\0`)
      case 'status': return Buffer.from(this.status())
      case 'ls-files': {
        if (rest.includes('-v')) {
          return Buffer.from([...this.headContents.keys()].sort().map(p => 'H ' + p).join('\0') + '\0')
        }
        return Buffer.from('')
      }
      case 'rev-list': return Buffer.from('0\n')
      case 'diff-index': return Buffer.from('')
      case 'read-tree':
        writeFileSync(realIndexPath(index), JSON.stringify({ staged: {} }))
        return Buffer.from('')
      case 'hash-object': {
        const data = input ?? Buffer.from('')
        const oid = createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')
        this.blobs.set(oid, data.toString('utf8'))
        return Buffer.from(oid + '\n')
      }
      case 'update-index': {
        const state = JSON.parse(readFileSync(realIndexPath(index), 'utf8'))
        for (const line of (input ?? Buffer.from('')).toString('utf8').split('\0').filter(Boolean)) {
          const match = /^\d+ ([0-9a-f]+)\t(.+)$/.exec(line)
          assert.ok(match, 'update-index line: ' + line)
          state.staged[match[2]] = this.blobs.get(match[1])
        }
        writeFileSync(realIndexPath(index), JSON.stringify(state))
        return Buffer.from('')
      }
      case 'write-tree': {
        const state = JSON.parse(readFileSync(realIndexPath(index), 'utf8'))
        const tree = 'tree-' + (++this.treeSeq)
        this.trees.set(tree, { ...state.staged })
        return Buffer.from(tree + '\n')
      }
      case 'diff-tree': {
        const staged = this.trees.get(rest.at(-1)) ?? {}
        const changed = Object.keys(staged).filter(p => this.headContents.get(p) !== staged[p]).sort()
        return Buffer.from(changed.join('\0') + (changed.length ? '\0' : ''))
      }
      case 'commit-tree': {
        const tree = rest[0]
        const newHead = String(++this.commitSeq).padStart(40, 'b')
        this.pending = { tree, newHead }
        return Buffer.from(newHead + '\n')
      }
      case 'update-ref': {
        for (const [path, content] of Object.entries(this.trees.get(this.pending.tree) ?? {})) {
          this.headContents.set(path, content)
        }
        this.head = this.pending.newHead
        return Buffer.from('')
      }
      default:
        throw new Error(`fake git: unhandled ${cmd} ${rest.join(' ')}`)
    }
  }
}

// ---------------------------------------------------------------------------
// Fixture: a dedicated tree whose admin files satisfy verifyWorkerScope,
// with the Git boundary replaced by FakeGit. No real repository exists.
// ---------------------------------------------------------------------------

async function setupRepo(t) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'manta-ticket-mock-'))
  t.after(() => {
    setGitRunnerForTest(null)
    rmSync(home, { recursive: true, force: true })
  })
  const id = 'wk-20261212120000-abcd'
  const root = join(home, 'repo')
  const workdir = join(home, 'worktrees', 'fixture-bot', id)
  const branch = `manta/sample/${id}`
  // Logical admin path (what worker-git.ts constructs and verifies);
  // the fs remap above stores it under __adminfs__ on the real disk.
  const admin = join(root, '.git', 'worktrees', id)
  const adminReal = join(root, '__adminfs__', 'worktrees', id)
  mkdirSync(adminReal, { recursive: true })
  mkdirSync(workdir, { recursive: true })
  writeFileSync(join(workdir, 'seed.txt'), 'seed\n')
  writeFileSync(join(workdir, '__adminfs__'), 'gitdir: ' + admin + '\n')
  writeFileSync(join(adminReal, 'gitdir'), join(workdir, '.git') + '\n')
  writeFileSync(join(adminReal, 'commondir'), '../..\n')
  writeFileSync(join(adminReal, 'HEAD'), 'ref: refs/heads/' + branch + '\n')
  const { dev, ino } = lstatSync(workdir, { bigint: true })
  writeFileSync(join(adminReal, 'manta-owner.json'),
    JSON.stringify({ root, workdir, branch, device: String(dev), inode: String(ino) }))

  const fake = new FakeGit({ root, workdir, branch, admin })
  setGitRunnerForTest((cwd, args, input, index) => fake.run(cwd, args, input, index))
  const scope = {
    home, botId: 'fixture-bot', folder: 'sample', project: 'repo', root,
    worker: 'default', id, branch, workdir, child: false, secrets: []
  }
  return { home, root, workdir, branch, admin, fake, scope }
}

async function setup(t) {
  try {
    return await setupRepo(t)
  } catch (error) {
    const text = `${error?.stderr ?? ''}\n${error?.message ?? ''}`
    if (/operation not permitted/i.test(text)) {
      t.skip('temporary .git admin directory unavailable in this sandbox (host rerun needed)')
      return null
    }
    throw error
  }
}

function write(workdir, name, data) {
  mkdirSync(join(workdir, name, '..'), { recursive: true })
  writeFileSync(join(workdir, name), data)
}

// Run one local-commit task on a scope: ticket at start, edits, finish,
// then the settle recording (mirrors workers.ts's finally).
async function localTask(f, scope, edits, files) {
  const receipts = []
  const ticket = await offerLocalCommit(scope, receipt => receipts.push(receipt))
  assert.ok(ticket, 'host commit ticket offered')
  edits?.()
  const marker = ticket.instruction.match(/MANTA_COMMIT_[0-9a-f-]+ /)[0]
  const request = { message: 'fixture change', ...(files ? { files } : {}) }
  const result = await ticket.finish(`worker done\n${marker}${JSON.stringify(request)}`, () => true)
  await ticket.recordWork()
  return { result, receipts }
}

const SRC = 'export const v = 1\n'

test('A(item7) -> B(item9) -> A(item7): no sweep across items, original entries survive, A re-adopts', { timeout: 30000 }, async t => {
  const f = await setup(t)
  if (!f) return
  // Task A (item 7) leaves two files uncommitted; settle records them.
  const aScope = { ...f.scope, taskId: 'task-a', itemNumber: 7 }
  const aTicket = await offerLocalCommit(aScope)
  assert.ok(aTicket)
  write(f.workdir, 'a.ts', SRC)
  write(f.workdir, 'b.ts', SRC)
  assert.equal(await aTicket.recordWork(), true)

  // Task B is a different item on the same worker: neither file is
  // adopted, even though A was the immediately preceding task.
  const bScope = { ...f.scope, taskId: 'task-b', itemNumber: 9, previousTaskId: 'task-a' }
  const bChanges = await offerWorkerChanges(bScope)
  assert.ok(bChanges)
  const bPreview = await bChanges.preview()
  assert.deepEqual(bPreview.files, [])
  assert.deepEqual([...bPreview.preExisting].sort(), ['a.ts', 'b.ts'])
  assert.deepEqual(bPreview.blocked, [])
  const bExplicit = await bChanges.preview(['a.ts'])
  assert.deepEqual(bExplicit.blocked, [{ reason: 'previous task work not carried over', files: ['a.ts'] }])

  // B commits only its own file; its settle must preserve A's entries
  // (still uncommitted candidates with recorded content).
  const bRun = await localTask(f, bScope, () => write(f.workdir, 'c.ts', SRC))
  assert.deepEqual(bRun.receipts[0].files, ['c.ts'])
  assert.ok(bRun.result.includes('Manta pre-existing changes excluded and not committed: ["a.ts","b.ts"]'), bRun.result)
  const afterB = recordedWork(f.admin, f.branch)
  assert.equal(afterB.get('a.ts')?.taskId, 'task-a')
  assert.equal(afterB.get('a.ts')?.item, 7)
  assert.ok(afterB.has('b.ts'))
  assert.ok(!afterB.has('c.ts'), 'committed work leaves the record')

  // A returns (item 7): both files adopt by item match; a further edit
  // to a.ts during this task is still committed (adoption at start).
  const a2Scope = { ...f.scope, taskId: 'task-a2', itemNumber: 7, previousTaskId: 'task-b' }
  const a2 = await localTask(f, a2Scope, () => write(f.workdir, 'a.ts', 'export const v = 2\n'))
  assert.deepEqual([...a2.receipts[0].files].sort(), ['a.ts', 'b.ts'])
  assert.equal(f.fake.headContents.get('a.ts'), 'export const v = 2\n')
  assert.equal(f.fake.headContents.get('b.ts'), SRC)
  assert.ok(!a2.result.includes('pre-existing changes excluded'), a2.result)
})

test('explicit omission of carried-over work is named in the finish result', { timeout: 30000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const first = await offerLocalCommit({ ...f.scope, taskId: 'task-1', itemNumber: 7 })
  assert.ok(first)
  write(f.workdir, 'x.ts', SRC)
  assert.equal(await first.recordWork(), true)

  const second = await localTask(f,
    { ...f.scope, taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' },
    () => write(f.workdir, 'y.ts', SRC),
    ['y.ts'])
  assert.deepEqual(second.receipts[0].files, ['y.ts'])
  assert.ok(second.result.includes('Manta pre-existing changes excluded and not committed: ["x.ts"]'), second.result)
  assert.equal(f.fake.headContents.has('x.ts'), false)
})

test('the pull-request ticket previews and commits carried-over work', { timeout: 30000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const first = await offerLocalCommit({ ...f.scope, taskId: 'task-1', itemNumber: 7 })
  assert.ok(first)
  write(f.workdir, 'p.ts', SRC)
  assert.equal(await first.recordWork(), true)

  const ticket = await offerWorkerChanges({ ...f.scope, taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' })
  assert.ok(ticket)
  const preview = await ticket.preview()
  assert.deepEqual(preview.files, ['p.ts'])
  assert.deepEqual(preview.preExisting, [])
  const outcome = await ticket.commit('carry-over work', undefined, () => true)
  assert.ok(outcome.sha, JSON.stringify(outcome))
  assert.deepEqual(outcome.files, ['p.ts'])
  assert.equal(f.fake.headContents.get('p.ts'), SRC)
})

test('entries for committed, deleted or replaced paths are pruned at settle', { timeout: 30000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const first = await offerLocalCommit({ ...f.scope, taskId: 'task-1', itemNumber: 7 })
  assert.ok(first)
  write(f.workdir, 'd.ts', SRC)
  write(f.workdir, 'e.ts', SRC)
  write(f.workdir, 'r.ts', SRC)
  assert.equal(await first.recordWork(), true)

  // d.ts gets committed outside, e.ts is deleted, r.ts is replaced.
  f.fake.commitExternal('d.ts')
  rmSync(join(f.workdir, 'e.ts'))
  write(f.workdir, 'r.ts', 'export const replaced = true\n')

  const second = await offerLocalCommit({ ...f.scope, taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' })
  assert.ok(second)
  assert.equal(await second.recordWork(), true)
  const recorded = recordedWork(f.admin, f.branch)
  assert.equal(recorded.size, 0, 'no stale entries survive: ' + JSON.stringify([...recorded.keys()]))
})

test('the recording-only ticket records without any commit surface (manualResume)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const recorder = await offerWorkRecorder({ ...f.scope, taskId: 'task-m', itemNumber: 7 })
  assert.ok(recorder)
  assert.equal('finish' in recorder, false)
  assert.equal('commit' in recorder, false)
  assert.equal('preview' in recorder, false)
  assert.equal('instruction' in recorder, false)
  write(f.workdir, 'm.ts', SRC)
  assert.equal(await recorder.recordWork(), true)
  assert.equal(recordedWork(f.admin, f.branch).get('m.ts')?.taskId, 'task-m')

  // The next same-item task adopts it like any recorded work.
  const next = await localTask(f, { ...f.scope, taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-m' }, () => {})
  assert.deepEqual(next.receipts[0].files, ['m.ts'])
})

test('identity getters are read once per stage, not per file (#152 regression)', { timeout: 30000 }, async t => {
  const f = await setup(t)
  if (!f) return
  let itemReads = 0
  let ambiguousReads = 0
  const scope = {
    ...f.scope, taskId: 'task-1',
    get itemNumber() { itemReads++; return 7 },
    get itemAmbiguous() { ambiguousReads++; return false }
  }
  const ticket = await offerLocalCommit(scope)
  assert.ok(ticket)
  write(f.workdir, 'a.ts', SRC)
  write(f.workdir, 'b.ts', SRC)
  write(f.workdir, 'c.ts', SRC)
  assert.equal(await ticket.recordWork(), true)
  // One resolution at ticket creation (adoption snapshot) + one at
  // settle (recording) — bounded constants, never per-file reads.
  assert.ok(itemReads <= 2, `itemNumber reads: ${itemReads}`)
  assert.ok(ambiguousReads <= 1, `itemAmbiguous reads: ${ambiguousReads}`)
  assert.equal(recordedWork(f.admin, f.branch).get('a.ts')?.item, 7)
})

test('ambiguous current item blocks lineage adoption of an item claim', { timeout: 30000 }, async t => {
  const f = await setup(t)
  if (!f) return
  const first = await offerLocalCommit({ ...f.scope, taskId: 'task-1', itemNumber: 7 })
  assert.ok(first)
  write(f.workdir, 'p.ts', SRC)
  assert.equal(await first.recordWork(), true)

  const ticket = await offerWorkerChanges({
    ...f.scope, taskId: 'task-2', itemNumber: null, itemAmbiguous: true,
    previousTaskId: 'task-1', lineageTaskIds: ['task-1']
  })
  assert.ok(ticket)
  const preview = await ticket.preview()
  assert.deepEqual(preview.files, [], 'ambiguous item: lineage alone must not adopt the claim')
  assert.deepEqual(preview.preExisting, ['p.ts'])
})
