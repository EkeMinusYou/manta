import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, parse, relative, isAbsolute } from 'node:path'
import { goEnv } from './opencode-go'
import { GO_WORKSPACE_TOOLS } from './opencode-permission'
import { toolLauncher } from './workspace-tools'
import { externalAccessGuards, externalWriteDeniesFor, seatbeltProfile } from './seatbelt-profile'

// Only the trusted reader has external grants. Shell commands run in
// a sibling Seatbelt profile (workspace-tools.ts): directly in the
// dedicated tree only when the trusted worker's verification walk
// proves it free of hardlinks and non-.bin symlinks; otherwise in a
// persistent checked copy synced incrementally. File contents are
// not inspected on either path — what an ordinary-name file holds
// is the agent's judgement. Either way writes stay inside the tree,
// name-based protected-path/link/Git-metadata denies apply, and
// there is no network.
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

// Host-side resolution for the dedicated headless tools only (the
// fixed checks and the generic headless_run, #112). The result
// goes into the trusted launcher policy; it never reaches the ordinary
// shell profile or environment. No environment variable is honored.
//
// #98: the dedicated tools no longer load playwright-core at all (the
// launcher in workspace-tools.ts spawns the shell and speaks CDP over
// --remote-debugging-pipe). That removes the #83 failure mode where a
// shell was rejected because no trusted playwright-core declared the
// exact browser revision of the highest cached shell -- playwright-core
// is not Manta's dependency, and borrowed copies in other checkouts
// are not trusted locations. Only the shell binary itself is resolved,
// from exactly two trusted sources:
//   1. Manta's own install (prior art: T3 Code's PreviewBrowser):
//      <MANTA_HOME>/tools/chrome-headless-shell/<platform>/<version>/
//      chrome-headless-shell, written only by the owner-run
//      tools/qa/install-headless-shell.cjs after a pinned size+SHA-256
//      check. Workers cannot write there: their Seatbelt profiles
//      confine reads/writes to their own root and the job temp dir,
//      and resolution still rejects anything under the worker root or
//      the account home. This is the one narrow exception to the #83
//      rule "never under the Manta home", which otherwise holds every
//      worker worktree.
//   2. The Playwright-managed browser cache in its exact shape
//      (chromium_headless_shell-<rev>/chrome-headless-shell-<suffix>/
//      chrome-headless-shell), any revision, highest first.
// If neither exists, the dedicated tools stay unavailable and report
// the recovery command instead of silently falling back.
const SHELL_PLATFORM = process.arch === 'x64' ? 'mac-x64' : 'mac-arm64'
const PINNED_SHELL_VERSION = '158.0.8127.88'

function versionCompare(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

export function resolveDedicatedBrowser(rootReal: string, account: string | null,
  manhomeReal: string, home: string = homedir()) {
  try {
    if (process.platform !== 'darwin') return undefined
    const excludedRoot = (path: string) => path === parse(path).root || path === rootReal ||
      path.startsWith(rootReal + '/') ||
      (!!account && (path === account || path.startsWith(account + '/')))
    const excludedAll = (path: string) => excludedRoot(path) ||
      path === manhomeReal || path.startsWith(manhomeReal + '/')
    const isExecFile = (path: string) => {
      try {
        const stat = lstatSync(path)
        return stat.isFile() && (stat.mode & 0o111) !== 0 && !/[\0\n\r]/.test(path)
      } catch { return false }
    }
    // 1. Manta-owned install under <MANTA_HOME>/tools (exact shape).
    try {
      const ownedBase = realpathSync.native(join(manhomeReal, 'tools', 'chrome-headless-shell', SHELL_PLATFORM))
      const versions = readdirSync(ownedBase)
        .filter(name => /^\d+(\.\d+)+$/.test(name))
        .sort((a, b) => a === PINNED_SHELL_VERSION ? -1 :
          b === PINNED_SHELL_VERSION ? 1 : versionCompare(b, a))
      for (const version of versions) {
        let shell: string
        try { shell = realpathSync.native(join(ownedBase, version, 'chrome-headless-shell')) }
        catch { continue }
        const rel = shell.startsWith(ownedBase + '/') ? shell.slice(ownedBase.length + 1) : ''
        if (!/^\d+(\.\d+)+\/chrome-headless-shell$/.test(rel)) continue
        if (!isExecFile(shell) || excludedRoot(shell)) continue
        return { shell }
      }
    } catch { /* no owned install */ }
    // 2. Playwright cache, exact shape, highest revision first.
    const homeReal = realpathSync.native(home)
    const cache = join(homeReal, 'Library/Caches/ms-playwright')
    const suffixes = process.arch === 'x64' ? ['mac-x64', 'mac'] :
      process.arch === 'arm64' ? ['mac-arm64'] : ['mac-arm64', 'mac-x64', 'mac']
    let best: { rev: number; path: string } | undefined
    try {
      for (const name of readdirSync(cache)) {
        const match = /^chromium_headless_shell-(\d+)$/.exec(name)
        if (!match) continue
        for (const suffix of suffixes) {
          const candidate = join(cache, name, `chrome-headless-shell-${suffix}`, 'chrome-headless-shell')
          if (!existsSync(candidate)) continue
          const rev = Number(match[1])
          if (!best || rev > best.rev) best = { rev, path: candidate }
        }
      }
    } catch { /* no cache directory */ }
    if (!best) return undefined
    const shell = realpathSync.native(best.path)
    let cacheReal = cache
    try { cacheReal = realpathSync.native(cache) } catch { /* lexical shape check below */ }
    const rel = shell.startsWith(cacheReal + '/') ? shell.slice(cacheReal.length + 1) : ''
    if (!/^chromium_headless_shell-\d+\/chrome-headless-shell-(?:mac-arm64|mac-x64|mac)\/chrome-headless-shell$/
      .test(rel) || !isExecFile(shell) || excludedAll(shell)) return undefined
    return { shell }
  } catch {
    return undefined
  }
}

export function goWorkspace(root: string, account: string | null, instructions?: string,
  baseline?: Map<string, Buffer> | null, externalReadDirs: readonly string[] = [],
  externalWritableDirs: readonly string[] = [],
  pr?: { socketPath: string; token: string }) {
  try {
    return prepareWorkspace(root, account, instructions, baseline, externalReadDirs, externalWritableDirs, pr)
  } catch {
    // Even if temporary storage failed, never inherit project credentials.
    return { cwd: root, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permissions: [{ action: '*', resource: '*', effect: 'deny' }] }) },
      available: false, reason: 'temporary environment', close: () => {} }
  }
}

function prepareWorkspace(root: string, account: string | null, instructions?: string,
  baseline?: Map<string, Buffer> | null, externalReadDirs: readonly string[] = [],
  externalWritableDirs: readonly string[] = [],
  pr?: { socketPath: string; token: string }) {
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
      // Owner-configured external directories (read-only legacy and
      // writable registrations): canonicalized, confined away from
      // host stores and pinned before the CLI starts.
      let homeReal = homedir()
      try { homeReal = realpathSync.native(homedir()) } catch { /* keep the lexical home */ }
      const manhomeGiven = process.env.MANTA_HOME ?? join(homedir(), '.manta')
      let manhomeReal = manhomeGiven
      try { manhomeReal = realpathSync.native(manhomeGiven) } catch { /* keep the lexical path */ }
      // Read-only (legacy, #70) and writable (explicitly registered,
      // #99) external roots are validated identically; their grants
      // differ only in the profiles and launcher policy below.
      const extEntries: { path: string; writable: boolean }[] = []
      const admitExternal = (ext: string, writable: boolean) => {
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
        if (!extEntries.some(entry => entry.path === real && entry.writable === writable)) {
          extEntries.push({ path: real, writable })
        }
      }
      for (const ext of externalReadDirs) admitExternal(ext, false)
      for (const ext of externalWritableDirs) admitExternal(ext, true)
      // A folder registered under both grants, or nested across
      // grants, has no single safe permission: fail closed. Nesting
      // inside one grant was accepted before #99 and stays accepted.
      reason = 'external directory: overlapping roots'
      for (const [i, a] of extEntries.entries()) {
        for (const b of extEntries.slice(i + 1)) {
          if (a.writable === b.writable) continue
          if (a.path === b.path || a.path.startsWith(b.path + '/') ||
              b.path.startsWith(a.path + '/')) throw new Error()
        }
      }
      const roots = [root, ...extEntries.map(entry => entry.path)].map((path, i) => {
        reason = i ? 'external directory: root unavailable' : 'workspace: root unavailable'
        const stat = lstatSync(path)
        if (!stat.isDirectory() || realpathSync.native(path) !== path) throw new Error()
        const writable = i > 0 && extEntries[i - 1].writable
        return { path, dev: stat.dev, ino: stat.ino, ...(writable ? { writable: true } : {}) }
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
      extEntries.forEach((entry, index) => extParameters.push('-D', 'EXT' + index + '=' + entry.path))
      const profile = seatbeltProfile({
        staging: true,
        readGuards: externalAccessGuards(
          extEntries.map((entry, index) => ({ param: 'EXT' + index, writable: entry.writable }))
        )
      }) +
        [...externalWriteDeniesFor(
          extEntries.flatMap((entry, index) => entry.writable ? [] : ['EXT' + index])
        ),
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
      // #105: the pull-request endpoint (host socket path + one-task
      // token, no credentials) reaches only the trusted launcher,
      // which forwards the fixed request shape to the host. It is
      // present only when the host verified this task's dedicated
      // worktree scope; a failed preparation drops it with the rest.
      const prPolicy = pr && typeof pr.socketPath === 'string' && typeof pr.token === 'string' &&
        pr.socketPath && pr.token && !/[\0\n\r]/.test(pr.socketPath + pr.token) ? pr : undefined
      writeFileSync(launcher, toolLauncher({ roots, base, temp, reader, records, ...(browser ? { browser } : {}), ...(prPolicy ? { pr: prPolicy } : {}) }), { mode: 0o600, flag: 'wx' })
      const command = ['/usr/bin/env', '-i', 'PATH=/opt/homebrew/bin:/usr/bin:/bin',
        'HOME=' + temp, 'TMPDIR=' + temp, 'OPENSSL_CONF=/dev/null', 'npm_config_offline=true',
        '/opt/homebrew/bin/node', launcher]
      settings.mcp = { workspace: { type: 'local', command } }
      // The grant list is shared with the host permission helper
      // (opencode-permission.ts GO_WORKSPACE_TOOLS): exactly these
      // workspace_<name> actions are allowed, nothing wider.
      for (const name of GO_WORKSPACE_TOOLS) {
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
