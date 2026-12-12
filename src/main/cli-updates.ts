import { t } from './i18n'
import { spawn } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { resolveAgentBinary, spawnPath } from './agents'
import { sliceTailAtCodeUnitLimit } from './text-slice'
import type { AgentKind } from './bots'

/**
 * Agent-CLI update management (batch L, docs finding F4). Orca checks
 * the owner's own agent CLIs against their newest releases and offers
 * the update in chat and in Settings (agent-cli-update/*): each
 * agent's latest comes from the channel its own updater reads —
 * Claude from `downloads.claude.ai/claude-code-releases/<channel>`,
 * Codex from the `openai/codex` GitHub releases (`rust-v` tags), agy
 * from Google's auto-updater manifest for the host platform — and
 * the update itself runs the provider's real update path
 * (agent-cli-update-agents.ts): `claude update`, `codex update`
 * (only since 0.126.0; older builds get the manual command for how
 * they were installed), `agy update`. An install a package manager
 * owns (a Homebrew cask) is not run by the app: the plan names the
 * command instead, exactly as Orca's non-runnable plans do.
 *
 * The companion half of F4 — agy must never replace itself in the
 * middle of a session Manta started — is the launch env: Orca's agy
 * ACP launch spec sets `AGY_CLI_DISABLE_AUTO_UPDATE=true`
 * (antigravity-acp-launch-spec.ts), and Manta sets the same in
 * accounts.ts accountEnv, so every agy process Manta starts
 * (sessions, workers, logins) runs with its background updater off.
 *
 * Checks are cached for an hour and a failed lookup keeps the last
 * answer (Orca's hourly gate), so an offline host is not re-asked on
 * every surface. The settings toggle (`cliUpdateChecks`, on by
 * default like Orca's "Check for agent CLI updates") gates the
 * checks; running an update is always an explicit owner action.
 */

export interface CliUpdatePlan {
  /** The update can be run by the app (the CLI's own update verb). */
  runnable: boolean
  /** Argv for the CLI when runnable. */
  args?: string[]
  /** The command to show the owner when a package manager owns the install. */
  command?: string
}

export interface CliUpdateStatus {
  kind: AgentKind
  installed: string | null
  latest: string | null
  updateAvailable: boolean
  plan: CliUpdatePlan | null
}

export interface CliUpdateRunResult {
  kind: AgentKind
  ok: boolean
  /** The version read after the run, when it could be read. */
  version: string | null
  /** The tail of the updater's output, for the surface to show. */
  output: string
}

const VERSION_RE = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/
/** `codex update` arrived in 0.126.0 (Orca's CODEX_UPDATE_COMMAND_SINCE). */
const CODEX_UPDATE_COMMAND_SINCE = '0.126.0'
const LOOKUP_TIMEOUT_MS = 10_000
const REFRESH_MS = 60 * 60_000
const UPDATE_TIMEOUT_MS = 10 * 60 * 1000

/** Compare dotted versions the way Orca's compareAppVersions does. */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string): { core: number[]; pre: string } => {
    const [core, pre = ''] = value.split('-', 2)
    return {
      core: (core ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0),
      pre
    }
  }
  const pa = parse(a)
  const pb = parse(b)
  const length = Math.max(pa.core.length, pb.core.length)
  for (let i = 0; i < length; i++) {
    const diff = (pa.core[i] ?? 0) - (pb.core[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (pa.pre === pb.pre) return 0
  if (!pa.pre) return 1
  if (!pb.pre) return -1
  return pa.pre < pb.pre ? -1 : 1
}

type Fetcher = (url: string) => Promise<string>

const defaultFetcher: Fetcher = async (url) => {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    headers: { accept: 'application/json, text/plain' }
  })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.text()
}

let fetcher: Fetcher = defaultFetcher

/** Test seam (drivers): replace the release-channel fetcher. */
export function setCliReleaseFetcher(next: Fetcher | null): void {
  fetcher = next ?? defaultFetcher
}

/** The release channel each CLI's own updater reads (Orca's sources). */
export function latestReleaseUrl(kind: AgentKind): string {
  switch (kind) {
    case 'claude-code':
      return 'https://downloads.claude.ai/claude-code-releases/latest'
    case 'codex':
      return 'https://api.github.com/repos/openai/codex/releases/latest'
    case 'opencode-go':
      return 'https://formulae.brew.sh/api/formula/opencode-v2.json'
    case 'antigravity': {
      const cpu = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'amd64' : null
      const os =
        process.platform === 'darwin'
          ? 'darwin'
          : process.platform === 'win32'
            ? 'windows'
            : 'linux'
      return `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${os}_${cpu ?? 'arm64'}.json`
    }
  }
}

function parseLatest(kind: AgentKind, body: string): string | null {
  try {
    if (kind === 'claude-code') {
      const version = body.trim()
      return VERSION_RE.test(version) && version === body.trim() ? version : null
    }
    const parsed = JSON.parse(body) as Record<string, unknown>
    if (kind === 'codex') {
      const tag = parsed['tag_name']
      if (typeof tag !== 'string') return null
      const version = tag.startsWith('rust-v') ? tag.slice('rust-v'.length) : ''
      return /^\d+\.\d+\.\d+$/.test(version) ? version : null
    }
    const version = kind === 'opencode-go' ? (parsed['versions'] as { stable?: string })?.stable : parsed['version']
    return typeof version === 'string' && VERSION_RE.test(version) ? version : null
  } catch {
    return null
  }
}

const latestCache = new Map<AgentKind, { value: string | null; at: number }>()
const latestInFlight = new Map<AgentKind, Promise<string | null>>()

/** The newest release of one CLI, cached hourly (failures keep the last answer). */
export function latestCliVersion(kind: AgentKind): Promise<string | null> {
  const cached = latestCache.get(kind)
  if (cached && Date.now() - cached.at < REFRESH_MS) {
    return Promise.resolve(cached.value)
  }
  const inFlight = latestInFlight.get(kind)
  if (inFlight) return inFlight
  const run = (async (): Promise<string | null> => {
    let value: string | null = null
    try {
      value = parseLatest(kind, await fetcher(latestReleaseUrl(kind)))
    } catch {
      value = latestCache.get(kind)?.value ?? null
    }
    latestCache.set(kind, { value, at: Date.now() })
    return value
  })()
  latestInFlight.set(kind, run)
  void run.finally(() => {
    if (latestInFlight.get(kind) === run) latestInFlight.delete(kind)
  })
  return run
}

/** The installed version of one CLI (`--version`, parsed), or null. */
export function readCliVersion(kind: AgentKind): Promise<string | null> {
  const binary = resolveAgentBinary(kind)
  if (!binary) return Promise.resolve(null)
  return new Promise((resolve) => {
    const child = spawn(binary, ['--version'], {
      env: { ...process.env, PATH: spawnPath() },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    child.on('close', () => {
      clearTimeout(timer)
      const match = VERSION_RE.exec(out)
      resolve(match ? match[0] : null)
    })
  })
}

/**
 * How an installed CLI is updated (Orca's plans, macOS shapes):
 * the CLI's own update verb when it has one for this build, else the
 * package-manager command that owns the install, shown not run.
 */
export function cliUpdatePlan(kind: AgentKind, installed: string | null): CliUpdatePlan {
  const binary = resolveAgentBinary(kind)
  let realPath = binary ?? ''
  try {
    if (binary) realPath = realpathSync(binary)
  } catch {
    // An unresolvable path reads as a plain install.
  }
  const normalized = realPath.replaceAll('\\', '/')
  switch (kind) {
    case 'claude-code': {
      const cask = /\/Caskroom\/([^/]+)\//.exec(normalized)
      if (cask && cask[1] === 'claude-code@latest') {
        return { runnable: false, command: 'brew upgrade --cask claude-code@latest' }
      }
      return { runnable: true, args: ['update'] }
    }
    case 'codex': {
      if (installed && compareVersions(installed, CODEX_UPDATE_COMMAND_SINCE) >= 0) {
        return { runnable: true, args: ['update'] }
      }
      if (normalized.includes('/node_modules/@openai/codex/')) {
        return { runnable: false, command: 'npm install -g @openai/codex@latest' }
      }
      const cask = /\/Caskroom\/([^/]+)\//.exec(normalized)
      if (cask && cask[1] === 'codex') {
        return { runnable: false, command: 'brew upgrade --cask codex' }
      }
      const cellar = /\/Cellar\/([^/]+)\//.exec(normalized)
      if (cellar && cellar[1] === 'codex') {
        return { runnable: false, command: 'brew upgrade codex' }
      }
      return {
        runnable: false,
        command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
      }
    }
    case 'opencode-go':
      return { runnable: false, command: 'brew upgrade opencode-v2' }
    case 'antigravity':
      return { runnable: true, args: ['update'] }
  }
}

/** One CLI's update status: installed, latest, and how to update. */
export async function checkCliUpdate(kind: AgentKind): Promise<CliUpdateStatus> {
  const [installed, latest] = await Promise.all([
    readCliVersion(kind),
    latestCliVersion(kind)
  ])
  return {
    kind,
    installed,
    latest,
    updateAvailable:
      installed !== null && latest !== null && compareVersions(latest, installed) > 0,
    plan: installed ? cliUpdatePlan(kind, installed) : null
  }
}

const inFlightUpdates = new Map<AgentKind, Promise<CliUpdateRunResult>>()

/**
 * Run one CLI's update through its real update path (the CLI's own
 * verb). Concurrent runs of the same CLI share one execution; a run
 * that outlives ten minutes is killed. The verdict is the version
 * read afterwards, not the updater's exit code alone.
 */
export function runCliUpdate(kind: AgentKind): Promise<CliUpdateRunResult> {
  const inFlight = inFlightUpdates.get(kind)
  if (inFlight) return inFlight
  const run = (async (): Promise<CliUpdateRunResult> => {
    const before = await readCliVersion(kind)
    const plan = cliUpdatePlan(kind, before)
    if (!plan.runnable || !plan.args) {
      return {
        kind,
        ok: false,
        version: before,
        output: plan.command
          ? t('このインストールはパッケージマネージャが管理しています: {command}', { command: plan.command })
          : t('更新方法が分かりませんでした。')
      }
    }
    const binary = resolveAgentBinary(kind)
    if (!binary) {
      return { kind, ok: false, version: null, output: t('CLI が見つかりません。') }
    }
    const output = await new Promise<string>((resolve) => {
      const child = spawn(binary, plan.args!, {
        env: { ...process.env, PATH: spawnPath() },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      let out = ''
      const timer = setTimeout(() => child.kill('SIGKILL'), UPDATE_TIMEOUT_MS)
      const take = (chunk: Buffer): void => {
        out = sliceTailAtCodeUnitLimit(out + chunk.toString('utf8'), 4000)
      }
      child.stdout?.on('data', take)
      child.stderr?.on('data', take)
      child.on('error', (error) => {
        clearTimeout(timer)
        resolve(`${out}\n${error.message}`.trim())
      })
      child.on('close', () => {
        clearTimeout(timer)
        resolve(out.trim())
      })
    })
    const version = await readCliVersion(kind)
    return {
      kind,
      ok: version !== null && (before === null || compareVersions(version, before) >= 0),
      version,
      output
    }
  })()
  inFlightUpdates.set(kind, run)
  void run.finally(() => {
    if (inFlightUpdates.get(kind) === run) inFlightUpdates.delete(kind)
  })
  return run
}
