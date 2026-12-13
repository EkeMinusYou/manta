// node --test tools/qa/worktree-setup.test.cjs
// Issue #70: owner-configured project setup + external read-only dirs
// at the registry, and the once-per-worktree setup runner contract.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { homedir, tmpdir } = require('node:os')
const { join } = require('node:path')

function fixture(t) {
  const dir = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'manta-setup-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'manta')
  fs.mkdirSync(home, { recursive: true })
  process.env.MANTA_HOME = home
  const projectPath = join(dir, 'project')
  const extDir = join(dir, 'ext-docs')
  fs.mkdirSync(projectPath)
  fs.mkdirSync(extDir)
  fs.writeFileSync(join(extDir, 'doc.md'), 'doc\n')
  const electron = join(dir, 'electron.cjs')
  fs.writeFileSync(electron, 'module.exports = { app: { getLocale: () => "ja-JP" } }')
  const load = require('jiti').createJiti(__filename, { fsCache: false, alias: { electron } })
  return {
    dir, home, projectPath, extDir,
    projects: load('../../src/main/projects.ts'),
    suggest: load('../../src/main/setup-suggestion.ts').suggestProjectSetup,
    setup: load('../../src/main/worktree-setup.ts'),
    repo: load('../../src/main/repo-setup.ts')
  }
}

function linkedWorktree(base) {
  const gitDir = join(base, 'repo', '.git', 'worktrees', 'wk-test')
  const workdir = join(base, 'wk-test')
  fs.mkdirSync(gitDir, { recursive: true })
  fs.mkdirSync(workdir, { recursive: true })
  fs.writeFileSync(join(workdir, '.git'), 'gitdir: ' + gitDir + '\n')
  return { gitDir, workdir }
}

test('setup command and external dirs save, read back and clear', t => {
  const { projects, projectPath, extDir } = fixture(t)
  const created = projects.createProject({ path: projectPath, displayName: 'Demo' })
  assert.equal(created.setupCommand, undefined)
  assert.equal(created.externalReadDirs, undefined)
  const updated = projects.updateProject(created.name, {
    setupCommand: '  npm ci && npm run build  ',
    externalReadDirs: [extDir, extDir]
  })
  assert.equal(updated.setupCommand, 'npm ci && npm run build')
  assert.deepEqual(updated.externalReadDirs, [extDir])
  const ref = projects.projectRefOf(projects.getProject(created.name))
  assert.equal(ref.setupCommand, 'npm ci && npm run build')
  assert.deepEqual(ref.externalReadDirs, [extDir])
  const cleared = projects.updateProject(created.name, { setupCommand: ' ', externalReadDirs: [] })
  assert.equal(cleared.setupCommand, undefined)
  assert.equal(cleared.externalReadDirs, undefined)
})

test('invalid setup and external dirs are refused at save time', t => {
  const { dir, projects, projectPath, extDir } = fixture(t)
  const created = projects.createProject({ path: projectPath, displayName: 'Demo' })
  const file = join(dir, 'a-file')
  fs.writeFileSync(file, 'x')
  assert.throws(() => projects.updateProject(created.name, { setupCommand: 'x'.repeat(4001) }), /4000/)
  assert.throws(() => projects.updateProject(created.name, { setupCommand: 'a\u0001b' }), /4000/)
  for (const bad of ['relative/path', '/', homedir(), join(dir, 'missing'), file,
      join(dir, 'manta'), join(dir, 'manta', 'projects')]) {
    assert.throws(
      () => projects.updateProject(created.name, { externalReadDirs: [bad] }),
      /External read-only directory is rejected:/, bad)
  }
  assert.throws(
    () => projects.updateProject(created.name, { externalReadDirs: Array(17).fill(extDir) }),
    /at most 16/)
  // A hand-edited record reads back with invalid entries dropped.
  const projectFile = join(projects.projectDir(created.name), 'project.json')
  const raw = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  raw.setupCommand = 123
  raw.externalReadDirs = ['relative', extDir]
  fs.writeFileSync(projectFile, JSON.stringify(raw))
  const read = projects.getProject(created.name)
  assert.equal(read.setupCommand, undefined)
  assert.deepEqual(read.externalReadDirs, [extDir])
})

test('issue #99: writable external dirs, specific rejection reasons, diagnostics, no silent promotion', t => {
  const { dir, projects, projectPath, extDir } = fixture(t)
  const created = projects.createProject({ path: projectPath, displayName: 'Demo99' })
  const file = join(dir, 'a-file')
  fs.writeFileSync(file, 'x')
  // Writable registrations save, read back, reach the ref, and clear.
  const updated = projects.updateProject(created.name, { externalDirs: [extDir] })
  assert.deepEqual(updated.externalDirs, [extDir])
  assert.deepEqual(projects.projectRefOf(projects.getProject(created.name)).externalDirs, [extDir])
  // A trailing slash is the same folder, stored canonical.
  assert.deepEqual(
    projects.updateProject(created.name, { externalDirs: [extDir + '/'] }).externalDirs,
    [extDir])
  // Rejection reasons name the actual cause, per list.
  const reasons = [
    ['relative/path', /must be absolute/],
    [join(dir, 'missing'), /does not exist/],
    [file, /not a folder/],
    ['/', /filesystem root/],
    [homedir(), /home folder/]
  ]
  for (const [bad, pattern] of reasons) {
    assert.throws(
      () => projects.updateProject(created.name, { externalDirs: [bad] }),
      new RegExp(`External writable directory is rejected: .*${pattern.source}`), bad)
  }
  const ancestor = require('node:path').parse(fs.realpathSync(homedir())).dir
  if (ancestor !== '/') {
    assert.throws(
      () => projects.updateProject(created.name, { externalDirs: [ancestor] }),
      /ancestor of the home folder/)
  }
  assert.throws(
    () => projects.updateProject(created.name, { externalDirs: [join(dir, 'manta')] }),
    /inside Manta's own data folder/)
  assert.throws(
    () => projects.updateProject(created.name, { externalDirs: [dir] }),
    /contains Manta's own data folder/)
  // A symlink alias is refused with the canonical folder named.
  // (A parent sandbox that denies symlink creation skips this
  // sub-check; the host run exercises it, as elsewhere in this QA.)
  const alias = join(dir, 'alias-link')
  try {
    fs.symlinkSync(extDir, alias)
    assert.throws(
      () => projects.updateProject(created.name, { externalDirs: [alias] }),
      new RegExp(`resolves through a link to ${extDir.replace(/\//g, '\\/')}`))
  } catch (err) {
    if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err
  }
  assert.throws(
    () => projects.updateProject(created.name, { externalDirs: Array(17).fill(extDir) }),
    /at most 16/)
  // Overlaps: this project itself (equal, inside, containing).
  const nest = join(dir, 'nest')
  const proj2Path = join(nest, 'proj')
  const otherPath = join(nest, 'other')
  fs.mkdirSync(proj2Path, { recursive: true })
  fs.mkdirSync(join(otherPath, 'sub'), { recursive: true })
  fs.mkdirSync(join(proj2Path, 'sub'))
  const proj2 = projects.createProject({ path: proj2Path, displayName: 'Proj2' })
  const other = projects.createProject({ path: otherPath, displayName: 'Other99' })
  for (const bad of [proj2Path, join(proj2Path, 'sub'), nest]) {
    assert.throws(
      () => projects.updateProject(proj2.name, { externalDirs: [bad] }),
      /overlaps this project's folder/, bad)
  }
  // Overlaps: another registered project (equal, inside, containing).
  for (const bad of [otherPath, join(otherPath, 'sub'), nest]) {
    assert.throws(
      () => projects.updateProject(created.name, { externalDirs: [bad] }),
      /overlaps project other99/, bad)
  }
  assert.throws(
    () => projects.updateProject(created.name, { externalReadDirs: [otherPath] }),
    /overlaps project other99/)
  // Overlap with an already-registered external folder.
  const holder = join(dir, 'holder')
  fs.mkdirSync(join(holder, 'inner'), { recursive: true })
  projects.updateProject(created.name, { externalDirs: [extDir, holder] })
  assert.throws(
    () => projects.updateProject(created.name, { externalDirs: [extDir, join(holder, 'inner')] }),
    /overlaps the already registered external directory/)
  // No silent promotion: moving a folder between the lists takes
  // two explicit saves (remove there, register here); a single
  // save that would put it in both lists is refused.
  projects.updateProject(created.name, { externalDirs: [] })
  projects.updateProject(created.name, { externalReadDirs: [extDir] })
  assert.throws(
    () => projects.updateProject(created.name, { externalDirs: [extDir] }),
    /already registered in the other external list/)
  projects.updateProject(created.name, { externalReadDirs: [] })
  projects.updateProject(created.name, { externalDirs: [extDir] })
  assert.equal(projects.getProject(created.name).externalReadDirs, undefined)
  assert.deepEqual(projects.getProject(created.name).externalDirs, [extDir])
  // Grandfathering: an overlapping entry that already takes effect
  // under the same list keeps working and can be re-saved with new
  // entries; read-back never overlap-checks.
  const projectFile = join(projects.projectDir(created.name), 'project.json')
  const rawBefore = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  rawBefore.externalDirs = [otherPath]
  fs.writeFileSync(projectFile, JSON.stringify(rawBefore))
  assert.deepEqual(projects.getProject(created.name).externalDirs, [otherPath])
  const free = join(dir, 'free')
  fs.mkdirSync(free)
  assert.deepEqual(
    projects.updateProject(created.name, { externalDirs: [otherPath, free] }).externalDirs,
    [otherPath, free])
  // Diagnostics: hand-edited invalid entries are dropped from the
  // effective lists but reported with reasons, per list; duplicates
  // and excess are reported too. Diagnostics are never persisted.
  const raw = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  raw.externalReadDirs = ['relative/path', extDir, extDir]
  raw.externalDirs = [join(dir, 'missing-99'), file]
  fs.writeFileSync(projectFile, JSON.stringify(raw))
  const read = projects.getProject(created.name)
  assert.deepEqual(read.externalReadDirs, [extDir])
  assert.equal(read.externalDirs, undefined)
  assert.deepEqual(
    read.externalDirIssues.map(({ path, list }) => ({ path, list })),
    [
      { path: 'relative/path', list: 'readOnly' },
      { path: extDir, list: 'readOnly' },
      { path: join(dir, 'missing-99'), list: 'writable' },
      { path: file, list: 'writable' }
    ])
  assert.match(read.externalDirIssues[0].reason, /must be absolute/)
  assert.match(read.externalDirIssues[1].reason, /duplicate/)
  assert.match(read.externalDirIssues[2].reason, /does not exist/)
  assert.match(read.externalDirIssues[3].reason, /not a folder/)
  // An unrelated save keeps the raw unresolved entries byte-for-byte
  // (and never persists computed diagnostics); they stay reported
  // until an explicit external-list edit replaces them.
  projects.updateProject(created.name, { displayName: 'Renamed99' })
  const persisted = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  assert.equal(persisted.externalDirIssues, undefined)
  assert.deepEqual(persisted.externalReadDirs, ['relative/path', extDir, extDir])
  assert.deepEqual(persisted.externalDirs, [join(dir, 'missing-99'), file])
  assert.equal(projects.getProject(created.name).externalDirIssues.length, 4)
  for (const trust of [{ contentHash: 'a'.repeat(64), approvedAt: new Date().toISOString() }, null]) {
    projects.setProjectRepoSetupTrust(created.name, trust)
    const afterTrust = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
    assert.deepEqual(afterTrust.externalReadDirs, persisted.externalReadDirs)
    assert.deepEqual(afterTrust.externalDirs, persisted.externalDirs)
    assert.equal(afterTrust.externalDirIssues, undefined)
    assert.deepEqual(afterTrust.repoSetupTrust, trust ?? undefined)
  }
  // Editing one list preserves the other list's raw entries.
  projects.updateProject(created.name, { externalDirs: [free] })
  const kept = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  assert.deepEqual(kept.externalReadDirs, ['relative/path', extDir, extDir])
  assert.deepEqual(kept.externalDirs, [free])
  // An explicit both-lists edit (the editor's issue removal) clears them.
  projects.updateProject(created.name, { externalReadDirs: [extDir], externalDirs: [] })
  const cleaned = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
  assert.deepEqual(cleaned.externalReadDirs, [extDir])
  assert.equal(cleaned.externalDirs, undefined)
  assert.equal(projects.getProject(created.name).externalDirIssues, undefined)
})

test('setup runs once per worktree identity and retries after failure', async t => {
  const { dir, setup } = fixture(t)
  const { gitDir, workdir } = linkedWorktree(join(dir, 'trees'))
  const calls = []
  const ok = async (req) => { calls.push(req); return { code: 0, output: 'done' } }
  // No command configured: zero runs even on a real worktree.
  assert.deepEqual(await setup.ensureWorktreeSetup({ ref: 'demo' }, workdir, { verifiedDir: gitDir, run: ok }), { status: 'skipped' })
  assert.equal(calls.length, 0)
  const first = await setup.ensureWorktreeSetup(
    { ref: 'demo', setupCommand: 'npm ci', externalReadDirs: [] }, workdir, { verifiedDir: gitDir, run: ok })
  assert.deepEqual(first, { status: 'ran', source: 'owner' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'npm ci')
  assert.equal(calls[0].workdir, workdir)
  assert.match(calls[0].cacheHome, /projects[/\\]demo[/\\]setup-cache$/)
  const marker = JSON.parse(fs.readFileSync(join(gitDir, 'manta-setup.json'), 'utf8'))
  assert.equal(marker.status, 'done')
  assert.equal(marker.commandHash, setup.setupCommandHash('npm ci'))
  // Reuse and resume: same command, same tree — never re-run.
  assert.deepEqual(await setup.ensureWorktreeSetup(
    { ref: 'demo', setupCommand: 'npm ci' }, workdir, { verifiedDir: gitDir, run: ok }), { status: 'already-done', source: 'owner' })
  assert.equal(calls.length, 1)
  // A changed command is a new identity and runs again.
  assert.deepEqual(await setup.ensureWorktreeSetup(
    { ref: 'demo', setupCommand: 'npm run build' }, workdir, { verifiedDir: gitDir, run: ok }), { status: 'ran', source: 'owner' })
  assert.equal(calls.length, 2)
})

test('a failed setup fails the task and the next attempt retries', async t => {
  const { dir, setup } = fixture(t)
  const { gitDir, workdir } = linkedWorktree(join(dir, 'trees'))
  let calls = 0
  const failing = async () => { calls++; return { code: 3, output: 'boom output' } }
  // The failure reason (exit code + output tail) rides the error the
  // task card and journal show; the marker on disk stores no output.
  await assert.rejects(
    setup.ensureWorktreeSetup({ ref: 'demo', setupCommand: 'false' }, workdir, { verifiedDir: gitDir, run: failing }),
    /Worktree setup failed \(exit 3\):\nboom output$/)
  const marker = JSON.parse(fs.readFileSync(join(gitDir, 'manta-setup.json'), 'utf8'))
  assert.equal(marker.status, 'failed')
  assert.equal(marker.code, 3)
  assert.equal(marker.source, 'owner')
  assert.ok(!JSON.stringify(marker).includes('boom output'))
  const recovered = await setup.ensureWorktreeSetup(
    { ref: 'demo', setupCommand: 'false' }, workdir,
    { verifiedDir: gitDir, run: async () => { calls++; return { code: 0, output: '' } } })
  assert.deepEqual(recovered, { status: 'ran', source: 'owner' })
  assert.equal(calls, 2)
})

test('the failure output tail is sanitized before it is shown', t => {
  const { setup } = fixture(t)
  const tail = setup.setupOutputTail('\u001b[31mred\u001b[0m token=abc123 ghp_' + 'X'.repeat(20) + ' done')
  assert.ok(!tail.includes('\u001b'))
  assert.ok(!tail.includes('abc123'))
  assert.ok(!tail.includes('ghp_'))
  assert.match(tail, /\[redacted\]/)
})

test('repository setup is hashed and runs only on the approved content (#97)', async t => {
  const { dir, setup, repo } = fixture(t)
  const { gitDir, workdir } = linkedWorktree(join(dir, 'trees'))
  let calls = 0
  const ok = async () => { calls++; return { code: 0, output: '' } }
  // No orca.yaml: nothing to approve, nothing runs.
  assert.deepEqual(await repo.resolveWorktreeSetupPlan({}, workdir), { kind: 'not-configured' })
  fs.writeFileSync(join(workdir, 'orca.yaml'), 'scripts:\n  setup: |\n    npm ci\n    npm run build\n')
  const read = await repo.readRepoSetup(workdir)
  assert.equal(read.status, 'found')
  assert.equal(read.command, 'npm ci\nnpm run build')
  assert.equal(read.contentHash, setup.setupCommandHash('npm ci\nnpm run build'))
  // Unapproved: a mismatch carrying the content for review, no run.
  const unapproved = await repo.resolveWorktreeSetupPlan({}, workdir)
  assert.equal(unapproved.kind, 'mismatch')
  assert.equal(unapproved.scriptContent, 'npm ci\nnpm run build')
  assert.equal(unapproved.approvedContentHash, undefined)
  // Approved hash: the plan is the repository command, sourced as such.
  const approved = await repo.resolveWorktreeSetupPlan({ approvedRepoSetupHash: read.contentHash }, workdir)
  assert.deepEqual(approved, { kind: 'repo', command: 'npm ci\nnpm run build', contentHash: read.contentHash })
  assert.deepEqual(await setup.ensureWorktreeSetup(
    { ref: 'demo', setupCommand: approved.command, source: 'repo' }, workdir,
    { verifiedDir: gitDir, run: ok }), { status: 'ran', source: 'repo' })
  assert.equal(calls, 1)
  const marker = JSON.parse(fs.readFileSync(join(gitDir, 'manta-setup.json'), 'utf8'))
  assert.equal(marker.source, 'repo')
  // Changed content mismatches the recorded approval: re-confirm first.
  fs.writeFileSync(join(workdir, 'orca.yaml'), 'scripts:\n  setup: npm ci --ignore-scripts\n')
  const changed = await repo.resolveWorktreeSetupPlan({ approvedRepoSetupHash: read.contentHash }, workdir)
  assert.equal(changed.kind, 'mismatch')
  assert.equal(changed.scriptContent, 'npm ci --ignore-scripts')
  assert.equal(changed.approvedContentHash, read.contentHash)
  // The owner's own command still wins over any repository script.
  assert.deepEqual(await repo.resolveWorktreeSetupPlan(
    { setupCommand: 'npm ci', approvedRepoSetupHash: read.contentHash }, workdir),
    { kind: 'owner', command: 'npm ci' })
})

test('repository approval is stored per project and re-confirmed after a change (#97)', async t => {
  const { projects, projectPath, setup, repo } = fixture(t)
  const name = 'demo'
  fs.mkdirSync(projects.projectDir(name), { recursive: true })
  fs.writeFileSync(join(projects.projectDir(name), 'project.json'), JSON.stringify({
    name, path: projectPath, kind: 'git', createdAt: '2026-12-13T00:00:00.000Z'
  }))
  fs.writeFileSync(join(projectPath, 'orca.yaml'), 'scripts:\n  setup: npm ci\n')
  let summary = await repo.repoSetupForProject(name)
  assert.equal(summary.status, 'found')
  assert.equal(summary.approval, 'unapproved')
  assert.equal(summary.command, 'npm ci')
  // Approval is pinned to the displayed hash: a missing hash, a
  // wrong hash, and a script substituted after display all save
  // nothing and hand back the latest content for a fresh review.
  const displayedHash = summary.contentHash
  for (const attempt of [undefined, '', '0'.repeat(64), displayedHash.toUpperCase()]) {
    const refused = await repo.approveProjectRepoSetup(name, attempt)
    assert.equal(refused.approval, 'unapproved', String(attempt))
    assert.equal(projects.getProject(name).repoSetupTrust, undefined)
  }
  fs.writeFileSync(join(projectPath, 'orca.yaml'), 'scripts:\n  setup: pnpm install\n')
  const substituted = await repo.approveProjectRepoSetup(name, displayedHash)
  assert.equal(substituted.command, 'pnpm install')
  assert.equal(substituted.approval, 'unapproved')
  assert.equal(projects.getProject(name).repoSetupTrust, undefined)
  fs.writeFileSync(join(projectPath, 'orca.yaml'), 'scripts:\n  setup: npm ci\n')
  summary = await repo.approveProjectRepoSetup(name, displayedHash)
  assert.equal(summary.approval, 'approved')
  assert.equal(summary.contentHash, setup.setupCommandHash('npm ci'))
  const stored = projects.getProject(name)
  assert.equal(stored.repoSetupTrust.contentHash, summary.contentHash)
  assert.equal(projects.projectRefOf(stored).approvedRepoSetupHash, summary.contentHash)
  assert.equal((await repo.repoSetupForProject(name)).approval, 'approved')
  // A content change is a mismatch until the owner approves again.
  fs.writeFileSync(join(projectPath, 'orca.yaml'), 'scripts:\n  setup: pnpm install\n')
  summary = await repo.repoSetupForProject(name)
  assert.equal(summary.approval, 'changed')
  assert.equal(summary.approvedContentHash, setup.setupCommandHash('npm ci'))
  summary = await repo.approveProjectRepoSetup(name, summary.contentHash)
  assert.equal(summary.approval, 'approved')
  assert.equal(summary.contentHash, setup.setupCommandHash('pnpm install'))
  // Revoking clears the stored approval; invalid hand-edits read back absent.
  summary = await repo.revokeProjectRepoSetup(name)
  assert.equal(summary.approval, 'unapproved')
  assert.equal(projects.getProject(name).repoSetupTrust, undefined)
  const file = join(projects.projectDir(name), 'project.json')
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  raw.repoSetupTrust = { contentHash: 'not-a-hash', approvedAt: 'x' }
  fs.writeFileSync(file, JSON.stringify(raw))
  assert.equal(projects.getProject(name).repoSetupTrust, undefined)
})

test('repository setup parsing refuses links and unverifiable shapes (#97)', async t => {
  const { dir, repo } = fixture(t)
  const workdir = join(dir, 'plain-tree')
  fs.mkdirSync(workdir)
  const outside = join(dir, 'outside.yaml')
  fs.writeFileSync(outside, 'scripts:\n  setup: npm ci\n')
  fs.symlinkSync(outside, join(workdir, 'orca.yaml'))
  assert.equal((await repo.readRepoSetup(workdir)).status, 'invalid')
  fs.unlinkSync(join(workdir, 'orca.yaml'))
  assert.equal(repo.extractRepoSetup('scripts:\n  setup: &a npm ci\n'), null)
  assert.equal(repo.extractRepoSetup('scripts:\n  setup: npm ci\n  setup: pnpm install\n'), null)
  assert.equal(repo.extractRepoSetup('scripts: {setup: "npm ci"}\n'), null)
  assert.equal(repo.extractRepoSetup('scripts:\n  setup: "npm ci"\n'), 'npm ci')
  assert.equal(repo.extractRepoSetup("scripts:\n  setup: 'npm ci'\n"), 'npm ci')
  assert.equal(repo.extractRepoSetup('scripts:\n  setup: npm ci # pinned\n'), 'npm ci')
  assert.equal(repo.extractRepoSetup('other: 1\n'), undefined)
  assert.equal(repo.extractRepoSetup('scripts:\n  archive: touch x\n'), undefined)
})

test('the marker gitdir must have the linked-worktree shape', async t => {
  const { dir, setup } = fixture(t)
  assert.equal(setup.isSetupGitDir('/r/.git/worktrees/wk-1', '/w/wk-1'), true)
  assert.equal(setup.isSetupGitDir('/r/.git/worktrees/other', '/w/wk-1'), false)
  assert.equal(setup.isSetupGitDir('/tmp/elsewhere', '/w/wk-1'), false)
  assert.equal(setup.isSetupGitDir('/r/.git', '/w/wk-1'), false)
  const base = join(dir, 'trees')
  const gitDir = join(base, 'repo', '.git', 'worktrees', 'wk-test')
  const elsewhere = join(base, 'elsewhere')
  const workdir = join(base, 'wk-test')
  fs.mkdirSync(elsewhere, { recursive: true })
  fs.mkdirSync(workdir, { recursive: true })
  fs.writeFileSync(join(workdir, '.git'), 'gitdir: ' + elsewhere + '\n')
  let called = false
  await assert.rejects(
    setup.ensureWorktreeSetup({ ref: 'demo', setupCommand: 'true' }, workdir,
      { verifiedDir: gitDir, run: async () => { called = true; return { code: 0, output: '' } } }),
    /not a linked worktree/)
  assert.equal(called, false)
  assert.equal(fs.existsSync(join(elsewhere, 'manta-setup.json')), false)
})

test('setup refuses a plain folder instead of running in place', async t => {
  const { dir, setup } = fixture(t)
  const gitDir = join(dir, 'unused')
  const plain = join(dir, 'plain')
  fs.mkdirSync(plain)
  let called = false
  await assert.rejects(
    setup.ensureWorktreeSetup({ ref: 'demo', setupCommand: 'true' }, plain,
      { verifiedDir: gitDir, run: async () => { called = true; return { code: 0, output: '' } } }),
    /not a linked worktree/)
  assert.equal(called, false)
})

test('a different linked tree with a plausible name cannot receive the marker', async t=>{
  const {dir,setup}=fixture(t)
  const {workdir,gitDir}=linkedWorktree(join(dir,'a'))
  const other=linkedWorktree(join(dir,'b'))
  fs.writeFileSync(join(workdir,'.git'),'gitdir: '+other.gitDir+'\n')
  await assert.rejects(setup.ensureWorktreeSetup({ref:'demo',setupCommand:'true'},workdir,
    {verifiedDir:gitDir,run:async()=>assert.fail('wrong tree')}),/not a linked worktree/)
  assert.equal(fs.existsSync(join(other.gitDir,'manta-setup.json')),false)
})

test('networked Setup has no external grants, no host environment, no Git access or outside writes',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, async t=>{
  const {dir,setup,extDir}=fixture(t)
  const {workdir,gitDir}=linkedWorktree(join(dir,'local'))
  fs.writeFileSync(join(workdir,'orca.yaml'),'scripts:\n  setup: touch untrusted\n')
  fs.writeFileSync(join(workdir,'ordinary.txt'),'ghp_'+'X'.repeat(29))
  const command=[
    'test -z "$MANTA_HOME"',
    'if cat .git; then exit 41; fi',
    'if cat ordinary.txt; then exit 44; fi',
    'if cat "'+join(extDir,'doc.md')+'"; then exit 42; fi',
    'if touch "'+join(extDir,'bad')+'"; then exit 43; fi',
    'echo ready > prepared'
  ].join('\n')
  const project={ref:'demo',setupCommand:command,externalReadDirs:[extDir]}
  assert.equal((await setup.ensureWorktreeSetup(project,workdir,{verifiedDir:gitDir})).status,'ran')
  assert.equal(fs.readFileSync(join(workdir,'prepared'),'utf8'),'ready\n')
  assert.equal(fs.existsSync(join(workdir,'untrusted')),false)
  assert.equal((await setup.ensureWorktreeSetup(project,workdir,{verifiedDir:gitDir})).status,'already-done')
})

test('interrupted setup retries, rejects a cache alias and refuses a timeout even with exit zero',async t=>{
  const {dir,home,setup,extDir}=fixture(t)
  const {workdir,gitDir}=linkedWorktree(join(dir,'interrupted'))
  const project={ref:'demo',setupCommand:'custom'}
  const marker=join(gitDir,'manta-setup.json')
  fs.writeFileSync(marker,JSON.stringify({commandHash:setup.setupCommandHash('custom'),status:'running'}))
  const cache=join(home,'projects','demo','setup-cache')
  fs.mkdirSync(join(home,'projects','demo'),{recursive:true})
  fs.symlinkSync(extDir,cache)
  await assert.rejects(setup.ensureWorktreeSetup(project,workdir,{verifiedDir:gitDir,
    run:async()=>assert.fail('cache alias')}),/unsafe cache/)
  fs.unlinkSync(cache)
  await assert.rejects(setup.ensureWorktreeSetup(project,workdir,{verifiedDir:gitDir,
    run:async()=>({code:0,output:'restricted',timedOut:true})}),/timed out/)
  assert.equal(JSON.parse(fs.readFileSync(marker)).status,'failed')
  assert.equal((await setup.ensureWorktreeSetup(project,workdir,{verifiedDir:gitDir,
    run:async()=>({code:0,output:''})})).status,'ran')
})

function candidateFixture(t) {
  const { projects, projectPath, suggest, dir } = fixture(t)
  const name = 'sample'
  const registry = join(projects.projectDir(name), 'project.json')
  fs.mkdirSync(projects.projectDir(name), {recursive:true})
  const register = patch => fs.writeFileSync(registry, JSON.stringify({
    name, path: projectPath, kind: 'git', ...patch
  }))
  register({})
  const write = (file, contents = '') => fs.writeFileSync(join(projectPath, file), contents)
  return { projectPath, dir, write, register, suggest, inspect: () => suggest(name), registry }
}

test('suggestions use only registered Git projects without a saved setup', async t => {
  const {write, register, suggest, inspect} = candidateFixture(t)
  write('package.json','{}')
  for (const name of ['../sample', '/sample', 'missing', null, ['sample']]) {
    assert.equal((await suggest(name)).status, 'none')
  }
  register({kind:'folder'})
  assert.equal((await inspect()).status, 'none')
  register({setupCommand:'npm ci'})
  assert.equal((await inspect()).status, 'none')
})

test('suggestions follow Orca manager precedence without importing or executing scripts', async t => {
  const {write, inspect, registry, dir} = candidateFixture(t)
  const before = fs.readFileSync(registry,'utf8')
  const sentinel = join(dir,'executed')
  write('package.json','{}')
  assert.deepEqual(await inspect(),{status:'found',command:'npm install',source:'package.json'})
  write('bun.lockb')
  write('bun.lock')
  assert.equal((await inspect()).command,'bun install')
  write('npm-shrinkwrap.json')
  assert.deepEqual(await inspect(),{status:'conflict'})
  for (const manager of ['pnpm','bun','yarn','npm']) {
    write('package.json',JSON.stringify({
      packageManager: manager+'@1; touch '+sentinel, scripts:{setup:'touch '+sentinel}
    }))
    assert.deepEqual(await inspect(), {
      status:'found',command:manager+' install',source:'package.json · packageManager'
    })
  }
  assert.equal(fs.existsSync(sentinel),false)
  assert.equal(fs.readFileSync(registry,'utf8'),before)
})

test('suggestions require a bounded regular manifest and reject links', async t => {
  const {projectPath, dir, write, inspect, register} = candidateFixture(t)
  write('yarn.lock')
  assert.equal((await inspect()).status,'none')
  for (const data of ['null','[]','{','{}'.padEnd(262145)]) {
    write('package.json',data)
    assert.equal((await inspect()).status,'none')
  }
  const external = join(dir,'outside')
  fs.writeFileSync(external,'{}')
  const pkg = join(projectPath,'package.json')
  fs.unlinkSync(pkg)
  fs.symlinkSync(external,pkg)
  assert.equal((await inspect()).status,'none')
  fs.unlinkSync(pkg)
  fs.linkSync(external,pkg)
  assert.equal((await inspect()).status,'none')
  fs.unlinkSync(pkg)
  write('package.json','{}')
  assert.deepEqual(await inspect(),{status:'found',command:'yarn install',source:'yarn.lock'})
  const alias = join(dir,'alias')
  fs.symlinkSync(projectPath,alias)
  register({path:alias})
  assert.equal((await inspect()).status,'none')
  register({})
  fs.symlinkSync(external,join(projectPath,'package-lock.json'))
  assert.equal((await inspect()).status,'none')
})

test('Setup permits npm code but denies credentials, links and package lookalikes',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'}, async t=>{
  const {dir,setup,extDir}=fixture(t)
  const {workdir,gitDir}=linkedWorktree(join(dir,'npm'))
  const fixtureFile=(name,text)=>{
    const path=join(workdir,name)
    fs.mkdirSync(require('node:path').dirname(path),{recursive:true})
    fs.writeFileSync(path,text)
  }
  fixtureFile('package.json',JSON.stringify({name:'example',version:'1.0.0'}))
  fixtureFile('package-lock.json',JSON.stringify({name:'example',version:'1.0.0',lockfileVersion:3,
    packages:{'':{name:'example',version:'1.0.0'}}}))
  fixtureFile('src/main/keychain.ts','export {}')
  fixtureFile('src/main/keychain.ts.bak','dummy')
  fixtureFile('session-token.json','dummy')
  fixtureFile('tokenize.js','dummy')
  fixtureFile('other/node_modules/js-tokens/index.js','dummy')
  fs.symlinkSync(join(extDir,'doc.md'),join(workdir,'alias'))
  const command=[
    'npm ci --no-audit --no-fund',
    'cat src/main/keychain.ts',
    'if echo bad >> src/main/keychain.ts; then exit 51; fi',
    'mkdir -p node_modules/js-tokens node_modules/@radix-ui/react-password-toggle-field/dist',
    'mkdir -p node_modules/app-builder-lib/certs',
    'echo dummy > node_modules/app-builder-lib/certs/root_certs.keychain',
    'if cat node_modules/app-builder-lib/certs/root_certs.keychain; then exit 55; fi',
    'echo ok > node_modules/js-tokens/index.js',
    'echo ok > node_modules/@radix-ui/react-password-toggle-field/dist/index.js',
    'for file in alias session-token.json tokenize.js src/main/keychain.ts.bak other/node_modules/js-tokens/index.js; do if cat "$file"; then exit 52; fi; done',
    'for file in .env token.json password.txt secret.js id_rsa; do if echo bad > "node_modules/js-tokens/$file"; then exit 53; fi; done',
    'if ln package.json node_modules/js-tokens/LICENSE; then exit 54; fi'
  ].join('\n')
  await setup.ensureWorktreeSetup({ref:'demo',setupCommand:command},workdir,{verifiedDir:gitDir})
  assert.equal(fs.readFileSync(join(workdir,'node_modules/js-tokens/index.js'),'utf8'),'ok\n')
  assert.equal(fs.readFileSync(join(workdir,'src/main/keychain.ts'),'utf8'),'export {}')
})

test('Lockfile integrity matches do not suppress credential checks in shipped modules or lockfields',t=>{
  const {dir}=fixture(t)
  const {workspacePathGuards}=require('jiti').createJiti(__filename,{fsCache:false})('../../src/main/seatbelt-profile.ts')
  const target=join(dir,'node_modules/js-tokens')
  fs.mkdirSync(target,{recursive:true})
  const lock=join(dir,'package-lock.json')
  const digest='  "integrity": "sha512-'+('a'.repeat(5)+'ASiA'+'d'.repeat(77))+'=="'
  fs.writeFileSync(lock,'{\n'+digest+'\n}')
  const guarded=()=>{
    const files=new Set()
    workspacePathGuards([dir],files)
    return files
  }
  assert.equal(guarded().has(lock),false)
  fs.writeFileSync(lock,'{\n'+digest+',\n"extra":"ghp_'+'X'.repeat(29)+'"\n}')
  const code=join(target,'index.js')
  fs.writeFileSync(code,'ghp_'+'X'.repeat(29))
  const files=guarded()
  assert.ok(files.has(lock))
  assert.ok(files.has(code))
  fs.writeFileSync(lock,digest.replace('ASiA'+'d'.repeat(16),'ASIA'+'D'.repeat(16)))
  assert.ok(guarded().has(lock))
  fs.writeFileSync(code,Buffer.from([0,1,2]))
  assert.ok(guarded().has(code))
})

test('Setup content scan protects the pnpm files store like other cache content', t => {
  const { dir, home } = fixture(t)
  const cache = join(home, 'projects/demo/setup-cache')
  const storeFile = join(cache, 'pnpm-files/v11/files/ab/' + 'a'.repeat(62))
  const npmFile = join(cache, '.npm/_cacache/content/ab/' + 'b'.repeat(62))
  for (const file of [storeFile, npmFile]) {
    fs.mkdirSync(join(file, '..'), { recursive: true })
    fs.writeFileSync(file, 'ghp_' + 'Z'.repeat(29) + '\n')
  }
  const workdir = join(dir, 'wt'); fs.mkdirSync(workdir)
  const { workspacePathGuards } = require('jiti').createJiti(__filename, { fsCache: false })('../../src/main/seatbelt-profile.ts')
  const guards = workspacePathGuards([workdir, cache]).guards.join('\n')
  assert.ok(guards.includes(storeFile), 'pnpm store content stays scanned')
  assert.ok(guards.includes(npmFile), 'other cache content is still scanned')
})

test('pinned pnpm CAFS files are exempt only at their canonical verified location', t => {
  const { dir, home } = fixture(t)
  const cache = join(home, 'projects/demo/setup-cache')
  const filesDir = join(cache, 'pnpm-files/v11/files')
  // A real installed direct-dependency file from the pinned list,
  // read as bytes only (never executed). Its content trips the
  // ordinary detection, which the misplaced case below proves.
  const real = fs.readFileSync(join(__dirname, '../..', 'node_modules/tailwindcss/dist/lib.mjs'))
  const { createHash } = require('node:crypto')
  const place = (bytes, wrongPrefix = false) => {
    const hex = createHash('sha512').update(bytes).digest('hex')
    const file = join(filesDir, wrongPrefix ? 'zz' : hex.slice(0, 2), hex.slice(2))
    fs.mkdirSync(join(file, '..'), { recursive: true })
    fs.writeFileSync(file, bytes)
    return file
  }
  const canonical = place(real)
  const misplaced = place(real, true)
  const unregistered = place(Buffer.from('ghp_' + 'Z'.repeat(29) + '\n'))
  const workdir = join(dir, 'wt'); fs.mkdirSync(workdir)
  const { workspacePathGuards } = require('jiti').createJiti(__filename, { fsCache: false })('../../src/main/seatbelt-profile.ts')
  const scan = () => { const s = new Set(); workspacePathGuards([workdir, cache], s); return s }
  const before = scan()
  assert.equal(before.has(canonical), false, 'pinned file at canonical CAFS location')
  assert.ok(before.has(misplaced), 'same bytes at a wrong location stay protected')
  assert.ok(before.has(unregistered), 'unregistered secret-shaped bytes at their own hash location stay protected')
  // Tamper the canonical file in place (detection pattern kept);
  // the same path must now be protected under a fresh scan.
  fs.writeFileSync(canonical, Buffer.concat([real, Buffer.from('\nghp_' + 'Z'.repeat(29) + '\n')]))
  assert.ok(scan().has(canonical), 'tampered bytes at the canonical location stay protected')
})

test('Setup keeps content guards beyond 128 paths and protects the generated policy',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'},async t=>{
  const {dir,setup}=fixture(t)
  const {gitDir,workdir}=linkedWorktree(dir)
  for(let i=0;i<160;i++)fs.writeFileSync(join(workdir,'ordinary {"'+i+'"}.txt'),'ghp_'+'Z'.repeat(29))
  const command=[
    'if cat "$TMPDIR/setup.sb"; then exit 20; fi',
    'for f in ordinary*; do if cat "$f"; then exit 21; fi; done',
    'echo ok > "safe {1}"'
  ].join('\n')
  await setup.ensureWorktreeSetup({ref:'demo',setupCommand:command},workdir,{verifiedDir:gitDir})
  assert.equal(fs.readFileSync(join(workdir,'safe {1}'),'utf8'),'ok\n')
})

test('Setup confines pnpm locks and staging to the project and shipped paths',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'},async t=>{
  const {dir,home,setup}=fixture(t)
  const {workdir,gitDir}=linkedWorktree(join(dir,'pnpm'))
  const other=join(home,'projects','other','setup-cache')
  fs.mkdirSync(other,{recursive:true})
  fs.writeFileSync(join(other,'note'),'unchanged')
  const modules='node_modules/.pnpm/js-tokens@4.0.0/node_modules'
  const stage=modules+'/js-tokens_pacquet-stage_123_456_789'
  fs.mkdirSync(join(workdir,modules),{recursive:true})
  fs.symlinkSync(other,join(workdir,'outside'))
  const project={ref:'demo',setupCommand:[
    'test "$XDG_RUNTIME_DIR" = "$HOME"',
    'test "$PNPM_CONFIG_STORE_INDEX_FORMAT" = files',
    'test "$PNPM_CONFIG_STORE_DIR" = "$HOME/pnpm-files"',
    'mkdir -p '+stage,
    'echo ok > '+stage+'/index.js_pacquet-stage_123_457_790',
    'if cat '+stage+'/index.js_pacquet-stage_123_457_790; then exit 41; fi',
    'mkdir -p '+modules+'/js-tokens',
    'echo ok > '+modules+'/js-tokens/index.js_pacquet-stage_123_457_790',
    'if cat '+modules+'/js-tokens/index.js_pacquet-stage_123_457_790; then exit 44; fi',
    'if cat outside/note; then exit 42; fi',
    'for file in outside/note "$HOME/index.db" "$PNPM_CONFIG_STORE_DIR/index.db" '+
      stage+'/.env '+stage+'/secret '+modules+'/js-tokens_pacquet-stage_invalid; do '+
      'if echo bad > "$file"; then exit 43; fi; done'
  ].join('\n')}
  await setup.ensureWorktreeSetup(project,workdir,{verifiedDir:gitDir})
  assert.equal(fs.readFileSync(join(other,'note'),'utf8'),'unchanged')
  await assert.rejects(setup.ensureWorktreeSetup(
    {ref:'demo',setupCommand:'echo bad > '+stage+'/index.js'},workdir,{verifiedDir:gitDir}))
})

// Opt-in network probe for the pinned macOS distribution. Three
// separate trees, all with the ordinary user command (`pnpm
// install --frozen-lockfile`, prepare included) and no copying
// or scratch store: cold populates the shared per-project
// store; warm is a new empty tree whose first install must
// mostly reuse it; retry fails deterministically before
// installing on its first attempt and must succeed on the
// identical command's re-execution. Reuse is read from the main
// install's final progress line, separately from the nested
// runtime's output.
const ordinaryInstall='pnpm install --frozen-lockfile > install.log 2>&1 || { tail -10 install.log; exit 1; }'

test('live pnpm Setup installs frozen projects with the ordinary command: cold, warm reuse, and retry after failure',
 {skip:process.env.MANTA_TEST_SEATBELT!=='1'||process.env.MANTA_TEST_PNPM_SETUP!=='1'},async t=>{
  const {dir,home,setup}=fixture(t)
  const runtime='src/main/integration-runtime'
  const cache=join(home,'projects/demo/setup-cache')
  const files=['package.json','pnpm-lock.yaml','pnpm-workspace.yaml',
    runtime+'/package.json',runtime+'/pnpm-lock.yaml']
  for (const name of ['cold','warm','retry']) {
    const {workdir,gitDir}=linkedWorktree(join(dir,name))
    fs.mkdirSync(join(workdir,runtime),{recursive:true})
    for (const file of files) fs.copyFileSync(join(__dirname,'../..',file),join(workdir,file))
    const project={ref:'demo',setupCommand:(name==='retry'?
      'if test ! -f attempt; then touch attempt; exit 7; fi\n':'')+ordinaryInstall}
    const run=()=>setup.ensureWorktreeSetup(project,workdir,{verifiedDir:gitDir})
    if(name==='retry') await assert.rejects(run(),/Worktree setup failed/)
    assert.equal((await run()).status,'ran')
    assert.equal((await run()).status,'already-done')
    const log=fs.readFileSync(join(workdir,'install.log'),'utf8')
    assert.match(log,/prepare: Done/)
    // The main install's final progress line carries the largest
    // resolved count (the nested runtime's line is tiny), so
    // majority reuse is asserted relative to that line alone —
    // never from runtime output and never a fixed count.
    const progress=[...log.matchAll(/Progress: resolved (\d+), reused (\d+), downloaded (\d+), added (\d+), done/g)]
      .map(m=>m.slice(1).map(Number))
    const main=progress.reduce((best,line)=>best&&best[0]>=line[0]?best:line,null)
    assert.ok(main,'main install progress line found in '+name)
    if(name!=='cold') assert.ok(main[1]*2>main[0],name+': majority reused (resolved '+main[0]+', reused '+main[1]+', downloaded '+main[2]+')')
    t.diagnostic(name+': Progress resolved='+main[0]+' reused='+main[1]+' downloaded='+main[2])
    assert.ok(fs.existsSync(join(workdir,runtime,'node_modules/quickjs-emscripten-core/package.json')))
    for(const file of files) assert.deepEqual(fs.readFileSync(join(workdir,file)),fs.readFileSync(join(__dirname,'../..',file)))
  }
  const locks=fs.readdirSync(join(cache,'pnpm-store-operation-locks-'+process.geteuid()))
  assert.ok(locks.includes('all-stores.lock')&&locks.some(f=>/^[0-9a-f]{64}[.]lock$/.test(f)))
  assert.ok(fs.existsSync(join(cache,'pnpm-files/v11/index')))
  assert.ok(!fs.existsSync(join(cache,'pnpm-files/v11/index.db')))
})
