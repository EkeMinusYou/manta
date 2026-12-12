import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, parse, relative, isAbsolute } from 'node:path'
import { goEnv } from './opencode-go'
import { toolLauncher } from './workspace-tools'
import { externalReadGuards, externalWriteDenies, seatbeltProfile } from './seatbelt-profile'

// Only the trusted reader has external grants. Shell commands run in a
// sibling Seatbelt profile over a per-operation copy (workspace-tools.ts).
const botRecords = ['worktrees', 'workers', 'dispatches', 'gates', 'threads', 'account', 'attachments',
  'import', 'manta', 'permissions.json', 'queue.jsonl', 'schedules.json', 'schedule-runs.jsonl',
  'items.jsonl', 'items-seen.json', 'chats.json', 'soul-history.json']

// A legacy worker has no launch directory yet. Probe the real tool stack
// once in an empty directory. Each launch still checks its own root.
let migrationSupport: boolean | undefined
export function canMigrateGoTools(): boolean {
  if (migrationSupport !== undefined) return migrationSupport
  migrationSupport = false
  let root: string | undefined
  try {
    root = mkdtempSync(join(realpathSync.native(tmpdir()), 'manta-go-probe-'))
    const probe = goWorkspace(root, null)
    migrationSupport = probe.available
    probe.close()
  } catch {
    // No positive evidence of confinement means Ask.
  } finally {
    if (root) {
      try { rmSync(root, { recursive: true, force: true }) } catch { /* empty probe */ }
    }
  }
  return migrationSupport
}

// Host-side resolution for the fixed headless tools only. The result
// goes into the trusted launcher policy; it never reaches the ordinary
// shell profile or environment. Audit rule: neither the executable nor
// playwright-core may come from environment variables or from a
// worker-editable tree. The shell must be the Playwright-managed cache
// binary in its exact cache shape, and playwright-core must be the
// package verified by name and browser revision under a pnpm store, the
// Playwright cache, or this app's own node_modules (a future bundled
// devDependency) -- never under the workspace root, the Manta home
// (which holds every worker worktree), or the account home. If no such
// trusted source exists, the dedicated tools stay unavailable.
export function resolveDedicatedBrowser(rootReal: string, account: string | null,
  manhomeReal: string, home: string = homedir()) {
  try {
    if (process.platform !== 'darwin') return undefined
    const excluded = (path: string) => path === parse(path).root || path === rootReal ||
      path.startsWith(rootReal + '/') || path === manhomeReal || path.startsWith(manhomeReal + '/') ||
      (!!account && (path === account || path.startsWith(account + '/')))
    const homeReal = realpathSync.native(home)
    const cache = join(homeReal, 'Library/Caches/ms-playwright')
    let shellPath: string | undefined
    const preferred = join(cache, 'chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell')
    if (existsSync(preferred)) shellPath = preferred
    else {
      let best: { rev: number; path: string } | undefined
      try {
        for (const name of readdirSync(cache)) {
          const match = /^chromium_headless_shell-(\d+)$/.exec(name)
          if (!match) continue
          const candidate = join(cache, name, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')
          if (!existsSync(candidate)) continue
          const rev = Number(match[1])
          if (!best || rev > best.rev) best = { rev, path: candidate }
        }
      } catch { /* no cache directory */ }
      shellPath = best?.path
    }
    if (!shellPath) return undefined
    const shell = realpathSync.native(shellPath)
    const shellMatch = /^chromium_headless_shell-(\d+)\/chrome-headless-shell-mac-arm64\/chrome-headless-shell$/
      .exec(shell.slice(cache.length + 1))
    if (!shellMatch || !lstatSync(shell).isFile() || excluded(shell)) return undefined
    const revision = shellMatch[1]
    const appPwcore = (() => {
      try { return realpathSync.native(join(__dirname, '..', '..', 'node_modules', 'playwright-core')) }
      catch { return undefined }
    })()
    const stores = [
      join(homeReal, 'Library/pnpm/store'),
      join(homeReal, '.local/share/pnpm/store'),
      join(homeReal, '.pnpm-store'),
      join(homeReal, '.cache/pnpm'),
      join(homeReal, 'Library/Caches/pnpm'),
      cache
    ]
    const trustedPwcore = (candidate: string): string | undefined => {
      let real: string
      try { real = realpathSync.native(candidate) } catch { return undefined }
      if (excluded(real) || /[\0\n\r]/.test(real)) return undefined
      const inStore = stores.some(base => real === base || real.startsWith(base + '/'))
      if (!inStore && real !== appPwcore) return undefined
      if (!real.split('/').some(seg => seg === 'playwright-core' || seg.startsWith('playwright-core@'))) return undefined
      try {
        if (!lstatSync(real).isDirectory()) return undefined
        const pkg = JSON.parse(readFileSync(join(real, 'package.json'), 'utf8'))
        if (pkg.name !== 'playwright-core') return undefined
        const browsers = JSON.parse(readFileSync(join(real, 'browsers.json'), 'utf8')).browsers
        if (!Array.isArray(browsers) || !browsers.some((b: { name?: string; revision?: string }) =>
          b.name === 'chromium-headless-shell' && b.revision === revision)) return undefined
      } catch { return undefined }
      return real
    }
    const candidates: string[] = []
    if (appPwcore) candidates.push(appPwcore)
    try {
      for (const name of readdirSync(join(cache, '.links'))) {
        try { candidates.push(readFileSync(join(cache, '.links', name), 'utf8').trim()) } catch { /* next link */ }
      }
    } catch { /* no links */ }
    for (const candidate of candidates) {
      const pwcore = trustedPwcore(candidate)
      if (pwcore) return { shell, pwcore }
    }
    return undefined
  } catch {
    return undefined
  }
}

export function goWorkspace(root: string, account: string | null, instructions?: string,
  baseline?: Map<string, Buffer> | null, externalReadDirs: readonly string[] = []) {
  try {
    return prepareWorkspace(root, account, instructions, baseline, externalReadDirs)
  } catch {
    // Even if temporary storage failed, never inherit project credentials.
    return { cwd: root, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permissions: [{ action: '*', resource: '*', effect: 'deny' }] }) },
      available: false, reason: 'temporary environment', close: () => {} }
  }
}

function prepareWorkspace(root: string, account: string | null, instructions?: string,
  baseline?: Map<string, Buffer> | null, externalReadDirs: readonly string[] = []) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'manta-go-'))
  const close = () => {
    try { rmSync(dir, { force: true, recursive: true }) } catch { /* A busy scratch directory must not crash main. */ }
  }
  try {
    const temp = join(dir, 'scratch')
    const base = join(dir, 'index')
    const cwd = join(dir, 'model')
    const config = join(dir, 'config')
    for (const folder of [temp, base, cwd, config]) mkdirSync(folder)
    if (instructions) writeFileSync(join(config, 'AGENTS.md'), instructions)
    const env = goEnv(account, { PATH: '/opt/homebrew/bin:/usr/bin:/bin' }, config)
    env.XDG_CONFIG_HOME = config
    env.XDG_CACHE_HOME = join(dir, 'cache')
    env.XDG_STATE_HOME = join(dir, 'state')
    env.GIT_CEILING_DIRECTORIES = dir
    env.OPENCODE_DISABLE_MODELS_FETCH = '1'
    env.OPENCODE_DISABLE_EXTERNAL_SKILLS = '1'
    const settings = JSON.parse(env.OPENCODE_CONFIG_CONTENT!)
    settings.permissions = [{ action: '*', resource: '*', effect: 'deny' }]
    let available = false
    let reason = 'Git ownership or index verification'
    try {
      const contains = (path: string) => {
        const rel = relative(root, path)
        return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../')
      }
      if (baseline === null) throw new Error()
      reason = 'missing Homebrew node or rg'
      if (!existsSync('/opt/homebrew/bin/node') || !existsSync('/opt/homebrew/bin/rg')) {
        throw new Error()
      }
      reason = 'workspace: missing or unreadable root'
      const rootReal = realpathSync.native(root)
      reason = 'workspace: alias or host storage overlap'
      if (process.platform !== 'darwin' || root === parse(root).root || contains(homedir()) ||
          contains(process.env.MANTA_HOME ?? join(homedir(), '.manta')) || contains(env.XDG_DATA_HOME ?? join(homedir(), '.local/share')) ||
          (account && contains(account)) || (env.OPENCODE_DB && contains(env.OPENCODE_DB)) ||
          root !== rootReal || dir.startsWith(root + '/') ||
          /[\0\n\r]/.test(root)) throw new Error()
      // Owner-configured external read-only directories: canonicalized,
      // confined away from host stores and pinned before the CLI starts.
      let homeReal = homedir()
      try { homeReal = realpathSync.native(homedir()) } catch { /* keep the lexical home */ }
      const manhomeGiven = process.env.MANTA_HOME ?? join(homedir(), '.manta')
      let manhomeReal = manhomeGiven
      try { manhomeReal = realpathSync.native(manhomeGiven) } catch { /* keep the lexical path */ }
      const extRoots: string[] = []
      for (const ext of externalReadDirs) {
        reason = 'external directory: invalid path'
        if (/[\0\n\r]/.test(ext)) throw new Error()
        reason = 'external directory: missing or unreadable root'
        const real = realpathSync.native(ext)
        reason = 'external directory: alias or overlapping root'
        if (!lstatSync(real).isDirectory()) throw new Error()
        if (real !== ext || real === rootReal || real.startsWith(rootReal + '/') ||
            homeReal.startsWith(real + '/') || dir.startsWith(real + '/') ||
            [account, env.XDG_DATA_HOME, env.OPENCODE_DB].some(store => store &&
              (real === store || real.startsWith(store + '/') || store.startsWith(real + '/')))) throw new Error()
        if (real === parse(real).root || real === homeReal || rootReal.startsWith(real + '/') ||
          real === manhomeReal || real.startsWith(manhomeReal + '/') || manhomeReal.startsWith(real + '/')) {
          throw new Error()
        }
        if (!extRoots.includes(real)) extRoots.push(real)
      }
      const roots = [root, ...extRoots].map((path, i) => {
        reason = i ? 'external directory: root unavailable' : 'workspace: root unavailable'
        const stat = lstatSync(path)
        if (!stat.isDirectory() || realpathSync.native(path) !== path) throw new Error()
        return { path, dev: stat.dev, ino: stat.ino }
      })
      const records = instructions === undefined ? [] : botRecords
      reason = 'Git index snapshot'
      for (const [name, bytes] of baseline ?? []) {
        const file = join(base, name)
        if (!file.startsWith(base + '/')) throw new Error()
        mkdirSync(parse(file).dir, { recursive: true })
        writeFileSync(file, bytes, { flag: 'wx' })
      }
      const extParameters: string[] = []
      extRoots.forEach((ext, index) => extParameters.push('-D', 'EXT' + index + '=' + ext))
      const profile = seatbeltProfile({ staging: true, readGuards: externalReadGuards(extRoots.length) }) +
        [...externalWriteDenies(extRoots.length),
          ...records.map(name => `(deny file-read* file-write* file-map-executable (subpath (string-append (param "ROOT") "/${name}")))`),
          '(allow file-write-create (require-all (subpath (param "TEMP")) (vnode-type SYMLINK)))'
        ].join('\n')
      const reader = ['-D', 'ROOT=' + root, '-D', 'TEMP=' + temp, '-D', 'BASE=' + base, ...extParameters, '-p', profile]
      reason = 'macOS Seatbelt startup'
      execFileSync('/usr/bin/sandbox-exec', [...reader, '/opt/homebrew/bin/node', '-e',
        'process.chdir(process.argv[1])', root],
        { cwd, env: { OPENSSL_CONF: '/dev/null' }, timeout: 5000, stdio: 'ignore' })
      reason = 'workspace: isolated tool launcher'
      const launcher = join(dir, 'tools.cjs')
      const browser = resolveDedicatedBrowser(rootReal, account, manhomeReal)
      writeFileSync(launcher, toolLauncher({ roots, base, temp, reader, records, ...(browser ? { browser } : {}) }), { mode: 0o600, flag: 'wx' })
      const command = ['/usr/bin/env', '-i', 'PATH=/opt/homebrew/bin:/usr/bin:/bin',
        'HOME=' + temp, 'TMPDIR=' + temp, 'OPENSSL_CONF=/dev/null', 'npm_config_offline=true',
        '/opt/homebrew/bin/node', launcher]
      settings.mcp = { workspace: { type: 'local', command } }
      for (const name of ['read','list','grep','glob','write','edit','shell','diff','headless_check','headless_usage_check']) {
        settings.permissions.push({ action: 'workspace_' + name, resource: '*', effect: 'allow' })
      }
      available = true
    } catch {
      // Drop all grants. Both callers stop before spawning an unconfined CLI.
      delete settings.mcp
      settings.permissions = [{ action: '*', resource: '*', effect: 'deny' }]
    }
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify(settings)
    return { cwd, env, close, available, reason }
  } catch (error) {
    close()
    throw error
  }
}
