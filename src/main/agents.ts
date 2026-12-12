import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { AgentKind } from './bots'
import {
  agentCommandOverride,
  agentDefaultEnv,
  getChatBehavior,
  getProxyEnvironment
} from './settings'

const BINARY_NAMES: Record<AgentKind, string[]> = {
  'claude-code': ['claude'],
  codex: ['codex'],
  'opencode-go': ['opencode'],
  antigravity: ['agy']
}

function searchDirs(): string[] {
  const fromPath = (process.env['PATH'] ?? '').split(':').filter(Boolean)
  const extra = [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  return [...new Set([...fromPath, ...extra])]
}

/**
 * Find an agent CLI on this machine. GUI apps on macOS inherit a minimal PATH,
 * so the usual install locations are searched explicitly.
 *
 * The owner's per-agent command override (batch R; Orca's
 * `agentCmdOverrides`) wins over the search: an absolute path is
 * used as named, a bare name is searched like the built-in names.
 * An override that resolves to nothing falls back to the standard
 * search rather than breaking every launch — the settings surface
 * shows the resolved path, so a dead override is visible there.
 * Every launch path (sessions, workers, probes, login, usage) comes
 * through this one function, so the override reaches all of them.
 */
export function resolveAgentBinary(kind: AgentKind): string | null {
  const override = agentCommandOverride(kind)
  if (override) {
    if (isAbsolute(override)) {
      if (existsSync(override)) return override
    } else {
      for (const dir of searchDirs()) {
        const candidate = join(dir, override)
        if (existsSync(candidate)) return candidate
      }
    }
  }
  for (const name of BINARY_NAMES[kind]) {
    for (const dir of searchDirs()) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

/** PATH for spawned agent processes, with the usual install locations added. */
export function spawnPath(): string {
  return searchDirs().join(':')
}

/** Variables a minimal (non-inheriting) launch still carries from the app env. */
const MINIMAL_ENV_KEYS = [
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'TERM'
]

/**
 * The base environment every agent process of one provider starts
 * from (batch R; Orca's §4 inherit-shell rows + §7 `agentDefaultEnv`
 * + §21 proxy): the app process's environment when shell inheritance
 * is on, or a minimal set plus the owner's allowlist when it is off;
 * then the provider's default env over it, then the configured
 * proxy's variables. The account pinning and PATH are NOT part of
 * this base — callers layer them on top, as they always have, so the
 * pinning keeps the last word on its own names.
 */
export function agentBaseEnv(kind: AgentKind): NodeJS.ProcessEnv {
  const behavior = getChatBehavior()
  let base: NodeJS.ProcessEnv
  if (behavior.inheritShellEnvironment) {
    base = { ...process.env }
  } else {
    base = {}
    for (const key of [...MINIMAL_ENV_KEYS, ...behavior.shellEnvAllowlist]) {
      const value = process.env[key]
      if (value !== undefined) base[key] = value
    }
  }
  return { ...base, ...agentDefaultEnv(kind), ...getProxyEnvironment() }
}

/** Whether an agent CLI is installed here, and how to install it if not. */
export interface AgentAvailability {
  installed: boolean
  binaryPath: string | null
  installCommand: string | null
}

/**
 * Orca's agent-session-setup-commands table: the vendor's own install
 * one-liner per agent, offered when the binary is missing.
 */
const INSTALL_COMMANDS: Record<AgentKind, string> = {
  'claude-code': 'curl -fsSL https://claude.ai/install.sh | bash',
  codex: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  'opencode-go': 'brew install opencode-v2',
  antigravity: 'curl -fsSL https://antigravity.google/cli/install.sh | bash'
}

export function agentAvailability(kind: AgentKind): AgentAvailability {
  const binaryPath = resolveAgentBinary(kind)
  return {
    installed: binaryPath !== null,
    binaryPath,
    installCommand: INSTALL_COMMANDS[kind]
  }
}

const INSTALL_TIMEOUT_MS = 10 * 60 * 1000
const inFlightInstalls = new Map<AgentKind, Promise<AgentAvailability>>()

/**
 * Run the agent's install command and report the fresh availability
 * afterwards. The install's own exit status is not the verdict — the
 * binary either resolves when it is over or it does not. Concurrent
 * installs of the same kind share one run; an install that outlives
 * ten minutes is killed.
 */
export function installAgent(kind: AgentKind): Promise<AgentAvailability> {
  const inFlight = inFlightInstalls.get(kind)
  if (inFlight) return inFlight
  const run = (async (): Promise<AgentAvailability> => {
    await new Promise<void>((resolve) => {
      const child = spawn('/bin/sh', ['-c', INSTALL_COMMANDS[kind]], {
        env: { ...process.env, PATH: spawnPath() },
        stdio: 'ignore'
      })
      const timer = setTimeout(() => child.kill('SIGKILL'), INSTALL_TIMEOUT_MS)
      child.on('error', () => {
        clearTimeout(timer)
        resolve()
      })
      child.on('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
    return agentAvailability(kind)
  })()
  inFlightInstalls.set(kind, run)
  void run.finally(() => {
    if (inFlightInstalls.get(kind) === run) inFlightInstalls.delete(kind)
  })
  return run
}
