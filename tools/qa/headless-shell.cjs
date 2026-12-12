// Run after npm run build, on the host (outside a Workspace access
// shell). Only the dedicated Playwright Chromium headless shell is
// allowed. Set PLAYWRIGHT_CORE and HEADLESS_SHELL for installations
// outside the macOS Playwright cache. No other browser, and no
// existing user profile, is ever used: Playwright creates a fresh
// temporary user-data-dir under TMPDIR for every launch, or the caller
// passes a dedicated temporary profile directory here.
//
// Isolation is mandatory, fail-closed. Playwright's chromiumSandbox
// option defaults to false, which adds --no-sandbox to Chromium's
// default launch arguments (Orca's fixture server and Manta's earlier
// launcher both omitted the option, so that default applied). This
// launcher therefore sets chromiumSandbox: true explicitly and never
// retries with false: if Chromium's own sandbox cannot be established
// (for example inside a Seatbelt profile, where sandbox_init cannot
// nest), the launch fails and the caller must stop. The normal
// Workspace shell gets no browser grants for this; dedicated
// verification runs on the host with Chromium's sandbox in effect.
const fs = require('node:fs')
const { join, basename } = require('node:path')
const { homedir } = require('node:os')
const assert = require('node:assert/strict')
const cache = join(homedir(), 'Library/Caches/ms-playwright')

function cachedShell() {
  const preferred = join(cache, 'chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell')
  if (fs.existsSync(preferred)) return preferred
  let best
  try {
    for (const name of fs.readdirSync(cache)) {
      const match = /^chromium_headless_shell-(\d+)$/.exec(name)
      if (!match) continue
      const candidate = join(cache, name, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')
      if (fs.existsSync(candidate) && (!best || Number(match[1]) > best.rev)) best = { rev: Number(match[1]), path: candidate }
    }
  } catch { /* no cache directory: fall through to the preferred path */ }
  return best?.path || preferred
}

// Auto-discovered playwright-core is trusted only from a pnpm store,
// the Playwright cache itself, or this repo's own node_modules (the
// app-relative location a future devDependency would occupy) -- never
// from an arbitrary checkout a worker could have edited. An explicit
// PLAYWRIGHT_CORE env value remains the host operator's own choice in
// their terminal; the worker-triggered dedicated tool honors no env.
function trustedPwcoreDir(candidate, revision, home = homedir()) {
  try {
    const real = fs.realpathSync(candidate)
    const homeReal = fs.realpathSync(home)
    let appPwcore
    try { appPwcore = fs.realpathSync(join(__dirname, '..', '..', 'node_modules', 'playwright-core')) } catch { appPwcore = undefined }
    const stores = [
      join(homeReal, 'Library/pnpm/store'),
      join(homeReal, '.local/share/pnpm/store'),
      join(homeReal, '.pnpm-store'),
      join(homeReal, '.cache/pnpm'),
      join(homeReal, 'Library/Caches/pnpm'),
      join(homeReal, 'Library/Caches/ms-playwright')
    ]
    const inStore = stores.some(base => real === base || real.startsWith(base + '/'))
    if (!inStore && real !== appPwcore) return undefined
    if (!real.split('/').some(seg => seg === 'playwright-core' || seg.startsWith('playwright-core@'))) return undefined
    if (!fs.statSync(real).isDirectory()) return undefined
    if (JSON.parse(fs.readFileSync(join(real, 'package.json'), 'utf8')).name !== 'playwright-core') return undefined
    if (!revision) return undefined
    const browsers = JSON.parse(fs.readFileSync(join(real, 'browsers.json'), 'utf8')).browsers
    if (!Array.isArray(browsers) || !browsers.some(b => b.name === 'chromium-headless-shell' && String(b.revision) === String(revision))) return undefined
    return real
  } catch { return undefined }
}

function cachedCore(shell) {
  const revision = /chromium_headless_shell-(\d+)/.exec(shell)?.[1]
  const candidates = []
  try { candidates.push(join(__dirname, '..', '..', 'node_modules', 'playwright-core')) } catch { /* ignore */ }
  try {
    for (const name of fs.readdirSync(join(cache, '.links'))) {
      try { candidates.push(fs.readFileSync(join(cache, '.links', name), 'utf8').trim()) } catch { /* next link */ }
    }
  } catch { return candidates.map(c => trustedPwcoreDir(c, revision)).find(Boolean) }
  return candidates.map(c => trustedPwcoreDir(c, revision)).find(Boolean)
}

const shell = process.env.HEADLESS_SHELL || cachedShell()
assert.equal(basename(fs.realpathSync(shell)), 'chrome-headless-shell')
const core = process.env.PLAYWRIGHT_CORE || cachedCore(shell)
if (!core) throw new Error('trusted playwright-core unavailable: no pnpm-store, cache, or repo node_modules package matches the dedicated shell revision')
const { chromium } = require(core)

function launchOptions() {
  return {
    executablePath: shell,
    headless: true,
    chromiumSandbox: true,
    // Software rendering only: screenshots do not need a GPU service.
    // No --no-sandbox here or via Playwright defaults (see above).
    args: ['--disable-background-networking', '--disable-sync', '--disable-extensions', '--disable-gpu']
  }
}

function launchHeadlessShell(profile) {
  const options = launchOptions()
  assert.equal(options.chromiumSandbox, true)
  assert.ok(!options.args.includes('--no-sandbox'))
  // No fallback: a rejected launch (sandbox cannot be established,
  // binary/profile unavailable) propagates to the caller, which stops.
  return profile ? chromium.launchPersistentContext(profile, options) : chromium.launch(options)
}

module.exports = launchHeadlessShell
module.exports.launchOptions = launchOptions
module.exports.shellPath = shell
module.exports.trustedPwcoreDir = trustedPwcoreDir
