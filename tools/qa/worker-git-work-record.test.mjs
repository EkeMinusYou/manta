// Mock-I/O tests for the #146 previous-task work carry-over decisions.
//
// The real-git suites (worker-git-commit.test.mjs,
// pull-request-history.test.mjs) cannot run everywhere: creating a
// temporary `.git` is denied in some sandboxes. These tests exercise the
// actual decision functions in worker-git.ts — record parsing/validation,
// identity compatibility (same item vs another item vs lineage), hash
// adoption, explicit-omission naming and entry merging — with the Git
// boundary replaced by an injected content-hash function. No repository,
// no network, no credentials: a temp directory holding one plain file.
// Run from the repository root: node --test tools/qa/worker-git-work-record.test.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createJiti } from 'jiti'

const load = createJiti(import.meta.url, { fsCache: false })
const {
  recordedWork, writeWorkRecord, adoptedPaths, ineligibleReason,
  omittedCarriedWork, mergeWorkEntries, workIdentityCompatible, PREEXISTING_REASONS
} = load('../../src/main/worker-git.ts')

const BRANCH = 'manta/sample/wk-20261212120000-abcd'
const HEAD = 'a'.repeat(40)

function tmp(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'manta-work-record-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

// A fake filesystem's hash function: path -> current content (or absent).
function hashOf(contents) {
  return (path) => {
    if (!Object.prototype.hasOwnProperty.call(contents, path)) return null
    const data = Buffer.from(contents[path])
    return { sha256: createHash('sha256').update(data).digest('hex'), size: data.length }
  }
}

function record(dir, entries) {
  const files = new Map(Object.entries(entries).map(([path, e]) => [path, e]))
  writeWorkRecord(dir, BRANCH, HEAD, files)
  return recordedWork(dir, BRANCH)
}

const entry = (content, extra = {}) => ({ ...hashOf({ 'x.ts': content })('x.ts'), ...extra })

test('same item, unchanged content: carried over and selectable', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 }) }]])
  const current = { taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' }
  const adopted = adoptedPaths(recorded, hashOf({ 'a.ts': 'export const a = 1\n' }), current)
  assert.deepEqual([...adopted], ['a.ts'])
  assert.equal(ineligibleReason('a.ts', new Set(['a.ts']), new Set(['a.ts']), null, adopted, recorded, current), null)
})

test('same item, content replaced after recording: not adopted, named as changed', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 }) }]])
  const current = { taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' }
  const adopted = adoptedPaths(recorded, hashOf({ 'a.ts': 'export const a = 2\n' }), current)
  assert.deepEqual([...adopted], [])
  const reason = ineligibleReason('a.ts', new Set(['a.ts']), new Set(['a.ts']), null, adopted, recorded, current)
  assert.equal(reason, 'changed since previous task')
  assert.ok(PREEXISTING_REASONS.has(reason))
})

test('different item on the same worker: previous item work is never swept in', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 }) }]])
  // Even the immediately-preceding task does not carry over across items.
  const current = { taskId: 'task-2', itemNumber: 9, previousTaskId: 'task-1' }
  assert.equal(workIdentityCompatible(recorded.get('a.ts'), current), false)
  const adopted = adoptedPaths(recorded, hashOf({ 'a.ts': 'export const a = 1\n' }), current)
  assert.deepEqual([...adopted], [])
  const reason = ineligibleReason('a.ts', new Set(['a.ts']), new Set(['a.ts']), null, adopted, recorded, current)
  assert.equal(reason, 'previous task work not carried over')
  assert.ok(PREEXISTING_REASONS.has(reason), 'implicit selection names it instead of dropping it silently')
})

test('items unresolved on both sides: predecessor alone is not evidence, lineage is', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: null }) }]])
  const contents = hashOf({ 'a.ts': 'export const a = 1\n' })
  // Merely being the immediately preceding task on a reused worker is
  // not same-work evidence (#146 review): unknown provenance is
  // excluded and named, never swept in.
  const direct = { taskId: 'task-2', itemNumber: null, previousTaskId: 'task-1' }
  assert.deepEqual([...adoptedPaths(recorded, contents, direct)], [])
  const reason = ineligibleReason('a.ts', new Set(['a.ts']), new Set(['a.ts']), null, new Set(), recorded, direct)
  assert.equal(reason, 'previous task work not carried over')
  assert.ok(PREEXISTING_REASONS.has(reason))
  // An explicit continuation link (retry-of / restart) is evidence.
  const continued = { ...direct, lineageTaskIds: ['task-1'] }
  assert.deepEqual([...adoptedPaths(recorded, contents, continued)], ['a.ts'])
  // One-sided item knowledge is not a match either.
  const halfKnown = { taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' }
  assert.deepEqual([...adoptedPaths(recorded, contents, halfKnown)], [])
})

test('restart/manual continuation lineage carries over through retryOf', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: null }) }]])
  // previousTaskId points at some other record; the retryOf lineage is the link.
  const current = { taskId: 'task-2', itemNumber: null, previousTaskId: 'task-x', lineageTaskIds: ['task-1'] }
  assert.deepEqual([...adoptedPaths(recorded, hashOf({ 'a.ts': 'export const a = 1\n' }), current)], ['a.ts'])
})

test('ambiguous current item: lineage must not pick up an item claim', () => {
  const claimed = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 }) }]])
  const unclaimed = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: null }) }]])
  const contents = hashOf({ 'a.ts': 'export const a = 1\n' })
  // Several items link this dispatch: even with a retryOf lineage link
  // to the recording task, its item claim (7) must not be picked up.
  const ambiguous = { taskId: 'task-2', itemNumber: null, itemAmbiguous: true, lineageTaskIds: ['task-1'] }
  assert.deepEqual([...adoptedPaths(claimed, contents, ambiguous)], [])
  assert.equal(workIdentityCompatible(claimed.get('a.ts'), ambiguous), false)
  // Recorded work with NO item claim still carries over via lineage.
  assert.deepEqual([...adoptedPaths(unclaimed, contents, ambiguous)], ['a.ts'])
  const reason = ineligibleReason('a.ts', new Set(['a.ts']), new Set(['a.ts']), null, new Set(), claimed, ambiguous)
  assert.equal(reason, 'previous task work not carried over')
})

test('identity resolution is read once per stage, not per file', () => {
  const recorded = new Map(['a', 'b', 'c', 'd', 'e'].map(name => [
    `${name}.ts`,
    { path: `${name}.ts`, ...entry('export const v = 1\n', { taskId: 'task-1', item: 7 }) }
  ]))
  const contents = hashOf(Object.fromEntries(
    ['a', 'b', 'c', 'd', 'e'].map(name => [`${name}.ts`, 'export const v = 1\n'])))
  let itemReads = 0
  let ambiguousReads = 0
  const counting = {
    taskId: 'task-2',
    get itemNumber() { itemReads++; return 7 },
    get itemAmbiguous() { ambiguousReads++; return false },
    previousTaskId: 'task-1'
  }
  const adopted = adoptedPaths(recorded, contents, counting)
  assert.equal(adopted.size, 5)
  assert.equal(itemReads, 1, 'adoption resolves the item once for the whole batch')
  assert.equal(ambiguousReads, 1)
})

test('a caller with no identity keeps the hash-only behaviour (legacy scopes/tests)', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 }) }]])
  assert.deepEqual([...adoptedPaths(recorded, hashOf({ 'a.ts': 'export const a = 1\n' }), {})], ['a.ts'])
})

test('further edits during the continuation stay adopted (judged at task start)', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 }) }]])
  const current = { taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' }
  // Adoption is computed once, at task start, against the recorded hash.
  const adopted = adoptedPaths(recorded, hashOf({ 'a.ts': 'export const a = 1\n' }), current)
  // The continuation then edits the same file: selection still admits it
  // (the commit step re-scans the current content), because adoption was
  // settled at start — later edits are this task editing its own
  // carried-over work, not an external replacement.
  const reason = ineligibleReason('a.ts', new Set(['a.ts']), new Set(['a.ts']), null, adopted, recorded, current)
  assert.equal(reason, null)
})

test('deleted or unreadable recorded files are not adopted', () => {
  const recorded = new Map([['a.ts', { path: 'a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 }) }]])
  const current = { taskId: 'task-2', itemNumber: 7, previousTaskId: 'task-1' }
  assert.deepEqual([...adoptedPaths(recorded, hashOf({}), current)], [])
  // Gone from the candidates entirely: not a current change.
  assert.equal(
    ineligibleReason('a.ts', new Set(), new Set(['a.ts']), null, new Set(), recorded, current),
    'not a current change')
  // Still a candidate but unreadable: changed-since is the named reason.
  assert.equal(
    ineligibleReason('a.ts', new Set(['a.ts']), new Set(['a.ts']), null, new Set(), recorded, current),
    'changed since previous task')
})

test('unknown-origin changes stay pre-existing (no record, no adoption)', () => {
  const reason = ineligibleReason('leftover.ts', new Set(['leftover.ts']), new Set(['leftover.ts']), null)
  assert.equal(reason, 'pre-existing change')
  assert.ok(PREEXISTING_REASONS.has(reason))
})

test('an explicit selection that omits carried-over work names it', () => {
  const candidates = new Set(['a.ts', 'b.ts', 'c.ts'])
  const adopted = new Set(['a.ts', 'b.ts'])
  assert.deepEqual(omittedCarriedWork(['b.ts', 'c.ts'], candidates, adopted), ['a.ts'])
  assert.deepEqual(omittedCarriedWork(['a.ts', 'b.ts'], candidates, adopted), [])
  // Only adopted work is named this way; this task's own unlisted file is
  // the explicit caller's own choice, and a non-candidate cannot be omitted.
  assert.deepEqual(omittedCarriedWork([], new Set(['c.ts']), adopted), [])
})

test('record round-trip: identity survives, file is 0600', (t) => {
  const dir = tmp(t)
  const recorded = record(dir, {
    'src/a.ts': entry('export const a = 1\n', { taskId: 'task-1', item: 7 }),
    'b.ts': entry('export const b = 2\n')
  })
  assert.equal(statSync(join(dir, 'manta-work.json')).mode & 0o777, 0o600)
  assert.deepEqual({ ...recorded.get('src/a.ts') }, {
    path: 'src/a.ts', ...entry('export const a = 1\n', { taskId: 'task-1', item: 7 })
  })
  assert.equal(recorded.get('b.ts').taskId, undefined)
  assert.equal(recorded.get('b.ts').item, null)
})

test('record validation: corrupt, foreign, loose or oversized records adopt nothing', (t) => {
  const dir = tmp(t)
  const path = join(dir, 'manta-work.json')
  const valid = { 'a.ts': entry('export const a = 1\n') }
  const write = (data, mode = 0o600) => {
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data), { mode })
    chmodSync(path, mode)
  }
  write('not json{')
  assert.equal(recordedWork(dir, BRANCH).size, 0, 'corrupt JSON')
  write({ v: 1, branch: 'manta/sample/wk-20261212120000-9999', head: HEAD, files: valid })
  assert.equal(recordedWork(dir, BRANCH).size, 0, 'another branch')
  write({ v: 1, branch: BRANCH, head: HEAD, files: valid }, 0o644)
  assert.equal(recordedWork(dir, BRANCH).size, 0, 'mode other than 0600')
  write({ v: 2, branch: BRANCH, head: HEAD, files: valid })
  assert.equal(recordedWork(dir, BRANCH).size, 0, 'unknown version')
  write({ v: 1, branch: BRANCH, head: HEAD, files: { ...valid, 'x.env': entry('TOKEN=x\n') } })
  const kept = recordedWork(dir, BRANCH)
  assert.ok(kept.has('a.ts'), 'valid entry kept')
  assert.ok(!kept.has('x.env'), 'protected-path entry dropped')
  write({ v: 1, branch: BRANCH, head: HEAD, files: { 'big.ts': { sha256: 'b'.repeat(64), size: 5 * 1024 * 1024 } } })
  assert.equal(recordedWork(dir, BRANCH).size, 0, 'oversized entry dropped')
  write({ v: 1, branch: BRANCH, head: HEAD, files: { 'a.ts': { ...valid['a.ts'], taskId: '../escape', item: 'seven' } } })
  const lax = recordedWork(dir, BRANCH).get('a.ts')
  assert.equal(lax.taskId, undefined, 'malformed taskId dropped to unknown')
  assert.equal(lax.item, null, 'malformed item dropped to unknown')
})

test('merging entries: unchanged candidates survive, committed/deleted/replaced drop', () => {
  const existing = new Map([
    ['a.ts', { path: 'a.ts', ...entry('old a\n', { taskId: 'task-1', item: 7 }) }],
    ['b.ts', { path: 'b.ts', ...entry('old b\n', { taskId: 'task-1', item: 7 }) }],
    ['c.ts', { path: 'c.ts', ...entry('old c\n', { taskId: 'task-0', item: 3 }) }],
    ['d.ts', { path: 'd.ts', ...entry('old d\n', { taskId: 'task-0', item: 3 }) }]
  ])
  const own = new Map([
    ['a.ts', entry('new a\n', { taskId: 'task-2', item: 7 })]
  ])
  // Current contents: a.ts re-recorded by this task (own wins); b.ts still
  // an uncommitted candidate with recorded content (untouched by this
  // task — survives with its original identity, A -> B -> A); c.ts content
  // was replaced (drops); d.ts left the candidate set (committed/deleted
  // meanwhile — drops instead of lingering as stale provenance).
  const contents = hashOf({ 'a.ts': 'new a\n', 'b.ts': 'old b\n', 'c.ts': 'replaced c\n' })
  const merged = mergeWorkEntries(existing, own, new Set(['a.ts', 'b.ts', 'c.ts']), contents)
  assert.equal(merged.get('a.ts').taskId, 'task-2')
  assert.equal(merged.get('b.ts').taskId, 'task-1')
  assert.equal(merged.get('b.ts').item, 7)
  assert.ok(!merged.has('c.ts'), 'replaced content drops the old entry')
  assert.ok(!merged.has('d.ts'), 'non-candidate drops the old entry')
})
