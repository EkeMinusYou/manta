// Dedicated-verification launcher contract, with a stub playwright-core:
// chromiumSandbox must be true, --no-sandbox must never be passed, a
// failed launch must propagate once with no unsandboxed retry, and no
// other QA script may launch Chromium directly. The stub records the
// exact options instead of starting a browser, so this runs anywhere.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, basename } = require('node:path')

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
})
