import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { AcpPeer } from './acp'
import { resolveAgentBinary, spawnPath } from './agents'

// New-account catalog before the CLI has credentials. The live listing
// replaces this set and the ACP server still has to confirm the selection.
export const GO_DEFAULT = 'opencode-go/kimi-k3'
export const GO_MODELS = [GO_DEFAULT, 'opencode-go/glm-5.3', 'opencode-go/minimax-m3'].map(
  id => ({ id, label: id, isDefault: id === GO_DEFAULT })
)
export const GO_MISSING = 'OpenCode CLI v2 が必要です。ターミナルで brew install opencode-v2 を実行してください。'
export const GO_ERROR = 'OpenCode Go の処理に失敗しました。CLI v2、ログイン、モデルと利用上限を確認してください。'

export function isGoModel(id: string): boolean {
  return /^opencode-go\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)
}

export function goHome(dir: string): Record<string, string> {
  return {
    HOME: dir,
    XDG_DATA_HOME: join(dir, 'data'),
    XDG_CONFIG_HOME: join(dir, 'config'),
    XDG_STATE_HOME: join(dir, 'state'),
    XDG_CACHE_HOME: join(dir, 'cache'),
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1'
  }
}

// Pin after the project's environment. Never inherit a server, DB, auth
// override, inline config or permission bypass.
export function goEnv(dir: string, base: NodeJS.ProcessEnv = {}, instructionsDir?: string): NodeJS.ProcessEnv {
  const env = { ...base }
  for (const key of Object.keys(env)) {
    if (/^(OPENCODE|XDG_|ORCA_|MODELS_DEV|BUN_|NODE_OPTIONS|CODEX_HOME|CLAUDE_CONFIG_DIR)|_(API_KEY|AUTH_TOKEN)$/i.test(key)) delete env[key]
  }
  return {
    ...env, ...goHome(dir), PATH: base.PATH || spawnPath(),
    ...(instructionsDir ? { OPENCODE_CONFIG_DIR: instructionsDir } : {}),
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: GO_DEFAULT, update: 'disable',
      permissions: [{ action: '*', resource: '*', effect: 'ask' }],
      policies: [
        { action: 'provider.use', resource: '*', effect: 'deny' },
        { action: 'provider.use', resource: 'opencode-go', effect: 'allow' }
      ]
    })
  }
}

export function goLoginCommand(dir: string, binary: string): string {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
  const vars = Object.entries(goHome(dir)).map(([key, value]) => key + '=' + quote(value))
  return 'cd ' + quote(dir) + ' && /usr/bin/env -i ' + vars.join(' ') +
    ' PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin ' + quote(binary) + ' auth login opencode-go --standalone'
}

// v2 owns the credential. Only inspect CLI summaries from a private server.
export function goListing(dir: string, args: string[]): Promise<string[]> {
  const binary = resolveAgentBinary('opencode-go')
  if (!binary) return Promise.resolve([])
  return new Promise(resolve => {
    execFile(binary, [...args, '--standalone'], {
      cwd: dir, env: goEnv(dir), timeout: 15000, maxBuffer: 256 * 1024
    }, (error, stdout) => resolve(error ? [] : stdout.split(/\r?\n/).map(line => line.trim())))
  })
}

const pendingStatus = new Map<string, Promise<boolean>>()

export function goSignedIn(dir: string): Promise<boolean> {
  const pending = pendingStatus.get(dir)
  if (pending) return pending
  const status = goListing(dir, ['auth', 'list'])
    .then(lines => lines.some(line => /^OpenCode Go\s+OpenCode Go\s+stored$/i.test(line)))
    .finally(() => pendingStatus.delete(dir))
  pendingStatus.set(dir, status)
  return status
}

// 1.x uses a different permission schema. Do not open a session on it.
export function requireGoV2(initialized: unknown): void {
  const info = (initialized as { agentInfo?: { name?: string; version?: string } })?.agentInfo
  if (info?.name !== 'OpenCode' || !/^v?2\./.test(info.version ?? '')) throw new Error(GO_ERROR)
}

// Require positive confirmation before every prompt, including after a load.
export async function confirmGoModel(peer: AcpPeer, sessionId: string, choice?: string | null): Promise<void> {
  const value = choice ?? GO_DEFAULT
  if (!isGoModel(value)) throw new Error(GO_ERROR)
  const reply = await peer.call('session/set_config_option', {
    sessionId, configId: 'model', value
  }, { timeoutMs: 15000 }) as { configOptions?: { id: string; currentValue: string }[] }
  if (!reply?.configOptions?.some(row => row.id === 'model' && row.currentValue === value)) {
    throw new Error(GO_ERROR)
  }
}
