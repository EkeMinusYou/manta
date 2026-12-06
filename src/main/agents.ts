import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentKind } from './bots'

const BINARY_NAMES: Record<AgentKind, string[]> = {
  'claude-code': ['claude'],
  codex: ['codex'],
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
 */
export function resolveAgentBinary(kind: AgentKind): string | null {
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
