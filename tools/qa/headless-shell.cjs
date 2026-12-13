// Run after pnpm run build, on the host (outside a Workspace access
// shell). Only the dedicated Chromium headless shell is allowed:
// Manta's own pinned install (tools/qa/install-headless-shell.cjs,
// #98) or the Playwright-managed cache. Set PLAYWRIGHT_CORE and
// HEADLESS_SHELL for installations elsewhere; those explicit values
// remain the host operator's own choice in their terminal (the
// worker-triggered dedicated tools honor no env). No other browser,
// and no existing user profile, is ever used: Playwright creates a
// fresh temporary user-data-dir under TMPDIR for every launch, or the
// caller passes a dedicated temporary profile directory here.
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
const RECOVERY = 'run: node tools/qa/install-headless-shell.cjs (from the Manta checkout, on the host) to install the pinned shell and playwright-core under MANTA_HOME/tools, or set HEADLESS_SHELL / PLAYWRIGHT_CORE'

function ownedToolsRoot(home = homedir()) {
  return join(process.env.MANTA_HOME || join(home, '.manta'), 'tools')
}

function platformName() {
  return process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
}

// Manta-owned install (#98, T3 Code's tools/chrome-headless-shell
// shape): <MANTA_HOME>/tools/chrome-headless-shell/<platform>/
// <version>/chrome-headless-shell. The pinned version is preferred;
// other version directories are fallbacks, highest first.
function ownedShell(home = homedir()) {
  try {
    const base = fs.realpathSync(join(ownedToolsRoot(home), 'chrome-headless-shell', platformName()))
    const versions = fs.readdirSync(base)
      .filter(name => /^\d+(\.\d+)+$/.test(name))
      .sort((a, b) => {
        const pa = a.split('.').map(Number)
        const pb = b.split('.').map(Number)
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          const d = (pb[i] ?? 0) - (pa[i] ?? 0)
          if (d) return d
        }
        return 0
      })
    for (const version of versions) {
      const candidate = join(base, version, 'chrome-headless-shell')
      try {
        const real = fs.realpathSync(candidate)
        if (!real.startsWith(base + '/')) continue
        const stat = fs.statSync(real)
        if (stat.isFile() && (stat.mode & 0o111) !== 0) return real
      } catch { /* next version */ }
    }
  } catch { /* no owned install */ }
  return undefined
}

function cachedShell() {
  const suffixes = process.arch === 'x64' ? ['mac-x64', 'mac'] : ['mac-arm64', 'mac-x64', 'mac']
  let best
  try {
    for (const name of fs.readdirSync(cache)) {
      const match = /^chromium_headless_shell-(\d+)$/.exec(name)
      if (!match) continue
      for (const suffix of suffixes) {
        const candidate = join(cache, name, 'chrome-headless-shell-' + suffix, 'chrome-headless-shell')
        if (fs.existsSync(candidate) && (!best || Number(match[1]) > best.rev)) best = { rev: Number(match[1]), path: candidate }
      }
    }
  } catch { /* no cache directory */ }
  return best?.path
}

// Auto-discovered playwright-core is trusted only from a pnpm store,
// the Playwright cache itself, Manta's owned tools directory, or this
// repo's own node_modules -- never from an arbitrary checkout a worker
// could have edited. A null revision means "any declared revision":
// with an explicit executablePath, playwright-core does not need the
// shell's registered revision, so the revision-matched copy is a
// preference, not a requirement (#98 pairing fix).
function trustedPwcoreDir(candidate, revision, home = homedir(), ownedRoot = undefined) {
  try {
    const real = fs.realpathSync(candidate)
    const homeReal = fs.realpathSync(home)
    const ownedLexical = ownedRoot || ownedToolsRoot(home)
    // Compare real paths to real paths: on macOS a lexical root under
    // /var (os.tmpdir(), $MANTA_HOME) and the candidate's real path
    // under /private/var are the same directory spelled two ways --
    // the lexical spelling must not reject the owned install (#98
    // PR5 host failure). Resolving the owned root the same way home
    // is resolved keeps the containment check exact: a candidate
    // whose real path lands outside the resolved owned root (for
    // example through a symlink) is still rejected.
    let owned = ownedLexical
    try { owned = fs.realpathSync(ownedLexical) } catch { /* keep lexical: nothing under it can resolve either */ }
    let appPwcore
    try { appPwcore = fs.realpathSync(join(__dirname, '..', '..', 'node_modules', 'playwright-core')) } catch { appPwcore = undefined }
    const stores = [
      join(homeReal, 'Library/pnpm/store'),
      join(homeReal, '.local/share/pnpm/store'),
      join(homeReal, '.pnpm-store'),
      join(homeReal, '.cache/pnpm'),
      join(homeReal, 'Library/Caches/pnpm'),
      join(homeReal, 'Library/Caches/ms-playwright'),
      owned
    ]
    const inStore = stores.some(base => real === base || real.startsWith(base + '/'))
    if (!inStore && real !== appPwcore) return undefined
    if (!real.split('/').some(seg => seg === 'playwright-core' || seg.startsWith('playwright-core@'))) return undefined
    if (!fs.statSync(real).isDirectory()) return undefined
    if (JSON.parse(fs.readFileSync(join(real, 'package.json'), 'utf8')).name !== 'playwright-core') return undefined
    if (revision === null) return real
    if (!revision) return undefined
    const browsers = JSON.parse(fs.readFileSync(join(real, 'browsers.json'), 'utf8')).browsers
    if (!Array.isArray(browsers) || !browsers.some(b => b.name === 'chromium-headless-shell' && String(b.revision) === String(revision))) return undefined
    return real
  } catch { return undefined }
}

function cachedCore(shell) {
  const revision = /chromium_headless_shell-(\d+)/.exec(shell)?.[1]
  const candidates = []
  candidates.push(join(ownedToolsRoot(), 'playwright-core'))
  try { candidates.push(join(__dirname, '..', '..', 'node_modules', 'playwright-core')) } catch { /* ignore */ }
  try {
    for (const name of fs.readdirSync(join(cache, '.links'))) {
      try { candidates.push(fs.readFileSync(join(cache, '.links', name), 'utf8').trim()) } catch { /* next link */ }
    }
  } catch { /* no links */ }
  // Revision-coherent copy first; any trusted copy next (explicit
  // executablePath makes the revision non-binding). Owned shells have
  // no registry revision, so they take the any-revision pass directly.
  if (revision) {
    const coherent = candidates.map(c => trustedPwcoreDir(c, revision)).find(Boolean)
    if (coherent) return coherent
  }
  return candidates.map(c => trustedPwcoreDir(c, null)).find(Boolean)
}

const shell = process.env.HEADLESS_SHELL || ownedShell() || cachedShell()
if (!shell) throw new Error('dedicated headless shell unavailable: no Manta-owned or Playwright-cache chrome-headless-shell found. Recovery: ' + RECOVERY)
assert.equal(basename(fs.realpathSync(shell)), 'chrome-headless-shell')
const core = process.env.PLAYWRIGHT_CORE || cachedCore(shell)
if (!core) throw new Error('trusted playwright-core unavailable: no owned, pnpm-store, cache-linked, or repo node_modules playwright-core found. Recovery: ' + RECOVERY)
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
module.exports.shellPath = fs.realpathSync(shell)
module.exports.pwcorePath = fs.realpathSync(core)
module.exports.trustedPwcoreDir = trustedPwcoreDir
module.exports.ownedShell = ownedShell
