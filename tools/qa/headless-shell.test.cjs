// Dedicated-verification launcher contract, with a stub playwright-core:
// chromiumSandbox must be true, --no-sandbox must never be passed, a
// failed launch must propagate once with no unsandboxed retry, and no
// other QA script may launch Chromium directly. The stub records the
// exact options instead of starting a browser, so this runs anywhere.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, basename, dirname } = require('node:path')
const { spawnSync } = require('node:child_process')

const dir = fs.mkdtempSync(join(tmpdir(), 'manta-headless83-'))
const fakeShell = join(dir, 'chrome-headless-shell')
fs.writeFileSync(fakeShell, 'fake')
const pwcore = join(dir, 'playwright-core')
fs.mkdirSync(pwcore)
fs.writeFileSync(join(pwcore, 'package.json'), JSON.stringify({ main: 'index.cjs' }))
fs.writeFileSync(join(pwcore, 'index.cjs'), `
const calls = []
const fail = async (...args) => { calls.push(args); throw new Error('stub: isolation unavailable') }
module.exports = { chromium: { calls, launch: fail, launchPersistentContext: fail } }
`)
process.env.HEADLESS_SHELL = fakeShell
process.env.PLAYWRIGHT_CORE = pwcore

const launchHeadlessShell = require('./headless-shell.cjs')
const stub = require(join(pwcore, 'index.cjs'))

test('launcher requires Chromium sandbox and never passes --no-sandbox', () => {
  const options = launchHeadlessShell.launchOptions()
  assert.equal(options.chromiumSandbox, true)
  assert.equal(options.headless, true)
  assert.equal(basename(options.executablePath), 'chrome-headless-shell')
  assert.equal(launchHeadlessShell.shellPath, fs.realpathSync(fakeShell))
  assert.ok(!options.args.includes('--no-sandbox'))
})

test('a launch that cannot establish isolation stops without retrying unsandboxed', async t => {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  stub.chromium.calls.length = 0
  await assert.rejects(launchHeadlessShell(), /stub: isolation unavailable/)
  assert.equal(stub.chromium.calls.length, 1)
  assert.equal(stub.chromium.calls[0][0].chromiumSandbox, true)
  assert.ok(!stub.chromium.calls[0][0].args.includes('--no-sandbox'))
  const profile = join(dir, 'profile')
  await assert.rejects(launchHeadlessShell(profile), /stub: isolation unavailable/)
  assert.equal(stub.chromium.calls.length, 2)
  assert.equal(stub.chromium.calls[1][0], profile)
  assert.equal(stub.chromium.calls[1][1].chromiumSandbox, true)
})

test('no other QA script launches Chromium directly or disables its sandbox', () => {
  for (const name of fs.readdirSync(__dirname)) {
    // Test files may mention the forbidden strings in assertions and
    // stub launches; only launcher scripts must stay clean.
    if (!name.endsWith('.cjs') || name.endsWith('.test.cjs') || name === 'headless-shell.cjs') continue
    const text = fs.readFileSync(join(__dirname, name), 'utf8')
    assert.doesNotMatch(text, /chromium\.launch\(|launchPersistentContext\(/, name)
    assert.doesNotMatch(text, /chromiumSandbox\s*:\s*false|--no-sandbox/, name)
  }
})

test('auto-discovered playwright-core is trusted only from stores or repo node_modules', t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'manta-trust-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const mk = (base, name = 'playwright-core', rev = '1255') => {
    fs.mkdirSync(base, { recursive: true })
    fs.writeFileSync(join(base, 'package.json'), JSON.stringify({ name }))
    fs.writeFileSync(join(base, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium-headless-shell', revision: rev }] }))
    return base
  }
  const store = mk(join(home, 'Library/pnpm/store/v1/playwright-core'))
  assert.equal(launchHeadlessShell.trustedPwcoreDir(store, '1255', home), fs.realpathSync(store))
  const checkout = mk(join(home, 'src/checkout/node_modules/playwright-core'))
  assert.equal(launchHeadlessShell.trustedPwcoreDir(checkout, '1255', home), undefined)
  const wrongName = mk(join(home, 'Library/pnpm/store/v1/playwright-core'), 'not-playwright-core')
  // (same path rewritten with a wrong name)
  assert.equal(launchHeadlessShell.trustedPwcoreDir(wrongName, '1255', home), undefined)
  const mismatched = mk(join(home, 'Library/Caches/pnpm/playwright-core'), 'playwright-core', '999')
  assert.equal(launchHeadlessShell.trustedPwcoreDir(mismatched, '1255', home), undefined)
  // A null revision means any declared revision (explicit
  // executablePath); the coherent-revision check above stays strict.
  assert.equal(launchHeadlessShell.trustedPwcoreDir(mismatched, null, home), fs.realpathSync(mismatched))
})

test('owned tools root is compared by real path, not lexical spelling (#98 PR5)', t => {
  const root = fs.mkdtempSync(join(tmpdir(), 'manta-owned98-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const realRoot = fs.realpathSync(root)
  // The host failure: MANTA_HOME/os.tmpdir() spell a directory one
  // way (/var/... on macOS) while the candidate resolves to another
  // (/private/var/...). A lexical root carrying a .. segment stages
  // exactly that spelling mismatch without needing symlink creation:
  // the candidate's real path never starts with the lexical root,
  // but both resolve to the same directory.
  const ownedPw = join(realRoot, '.manta', 'tools', 'playwright-core')
  fs.mkdirSync(ownedPw, { recursive: true })
  fs.mkdirSync(join(realRoot, '.manta', 'dotdot'))
  fs.writeFileSync(join(ownedPw, 'package.json'), JSON.stringify({ name: 'playwright-core' }))
  fs.writeFileSync(join(ownedPw, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium-headless-shell', revision: '1255' }] }))
  const home = join(realRoot, 'home')
  fs.mkdirSync(home)
  const lexicalOwned = realRoot + '/.manta/dotdot/../tools'
  assert.equal(
    launchHeadlessShell.trustedPwcoreDir(ownedPw, null, home, lexicalOwned),
    fs.realpathSync(ownedPw))
  // A different root must not widen trust to this candidate.
  assert.equal(
    launchHeadlessShell.trustedPwcoreDir(ownedPw, null, home, join(realRoot, 'elsewhere', 'tools')),
    undefined)
})

// #98 host-detection subprocess probes: resolution runs at module load
// from env, so each scenario gets a clean child process with only
// HOME / MANTA_HOME / TMPDIR set (never the stub env above).
function probeLauncher(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'manta-probe98-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const manhome = join(root, '.manta')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(manhome, { recursive: true })
  const execFile = p => { fs.mkdirSync(dirname(p), { recursive: true }); fs.writeFileSync(p, 'fake'); fs.chmodSync(p, 0o755) }
  const pwcoreStub = (base, rev) => {
    fs.mkdirSync(base, { recursive: true })
    fs.writeFileSync(join(base, 'package.json'), JSON.stringify({ name: 'playwright-core', version: '1.64.1', main: 'index.cjs' }))
    fs.writeFileSync(join(base, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium-headless-shell', revision: rev }] }))
    fs.writeFileSync(join(base, 'index.cjs'), 'module.exports = { chromium: { launch: async () => { throw new Error("stub") }, launchPersistentContext: async () => { throw new Error("stub") } } }\n')
    return base
  }
  const run = () => {
    const script = 'const m = require(' + JSON.stringify(join(__dirname, 'headless-shell.cjs')) +
      '); console.log(JSON.stringify({ shell: m.shellPath, pwcore: m.pwcorePath }))'
    return spawnSync(process.execPath, ['-e', script], {
      encoding: 'utf8', timeout: 30000,
      env: { PATH: process.env.PATH, HOME: home, MANTA_HOME: manhome, TMPDIR: root, OPENSSL_CONF: '/dev/null' }
    })
  }
  return { root, home, manhome, execFile, pwcoreStub, run }
}

test('owned MANTA_HOME install resolves shell and playwright-core with no cache', t => {
  const { manhome, execFile, pwcoreStub, run } = probeLauncher(t)
  const suffix = process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
  const owned = join(manhome, 'tools/chrome-headless-shell', suffix, '158.0.8127.88/chrome-headless-shell')
  execFile(owned)
  const ownedPw = pwcoreStub(join(manhome, 'tools/playwright-core'), '1255')
  const r = run()
  assert.equal(r.status, 0, r.stderr)
  const found = JSON.parse(r.stdout.trim())
  assert.equal(found.shell, fs.realpathSync(owned))
  assert.equal(found.pwcore, fs.realpathSync(ownedPw))
})

test('cache shell pairs revision-coherently first, then falls back to any trusted core', t => {
  const { home, execFile, pwcoreStub, run } = probeLauncher(t)
  const suffix = process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
  const cacheShell = join(home, 'Library/Caches/ms-playwright/chromium_headless_shell-4242/chrome-headless-shell-' + suffix + '/chrome-headless-shell')
  execFile(cacheShell)
  const stale = pwcoreStub(join(home, 'Library/pnpm/store/v1/playwright-core'), '9999')
  const coherent = pwcoreStub(join(home, 'Library/Caches/pnpm/playwright-core'), '4242')
  const links = join(home, 'Library/Caches/ms-playwright/.links')
  fs.mkdirSync(links, { recursive: true })
  fs.writeFileSync(join(links, 'a-stale'), stale)
  fs.writeFileSync(join(links, 'b-coherent'), coherent)
  let r = run()
  assert.equal(r.status, 0, r.stderr)
  let found = JSON.parse(r.stdout.trim())
  assert.equal(found.shell, fs.realpathSync(cacheShell))
  assert.equal(found.pwcore, fs.realpathSync(coherent), 'revision-coherent core preferred')
  // With only the mismatched core left, resolution still succeeds:
  // an explicit executablePath does not need the registered revision.
  fs.rmSync(coherent, { recursive: true, force: true })
  r = run()
  assert.equal(r.status, 0, r.stderr)
  found = JSON.parse(r.stdout.trim())
  assert.equal(found.pwcore, fs.realpathSync(stale), 'any trusted core is the fallback')
})

test('missing shell and core fail with the recovery command, not a bare error', t => {
  const { run } = probeLauncher(t)
  const r = run()
  assert.notEqual(r.status, 0)
  assert.match(String(r.stderr) + String(r.stdout), /dedicated headless shell unavailable/)
  assert.match(String(r.stderr) + String(r.stdout), /install-headless-shell\.cjs/)
})
