import { t } from './i18n'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { AcpPeer } from './acp'
import { resolveAgentBinary, spawnPath } from './agents'

// New-account catalog before the CLI has credentials. The live listing
// replaces this set and the ACP server still has to confirm the selection.
export const GO_DEFAULT = 'opencode-go/kimi-k3'
export const GO_MODELS = [GO_DEFAULT, 'opencode-go/glm-5.3', 'opencode-go/minimax-m3'].map(
  id => ({ id, label: id, isDefault: id === GO_DEFAULT })
)

export function goMissingMessage(): string {
  return t('OpenCode CLI v2 が必要です。ターミナルで brew install opencode-v2 を実行してください。')
}

export function goErrorMessage(): string {
  return t('OpenCode Go の処理に失敗しました。CLI v2、ログイン、モデルと利用上限を確認してください。')
}

export function isGoModel(id: string): boolean {
  return /^opencode-go\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)
}

// A Go worker can end normally after just announcing its next step.
// Match a standalone promise, never infer failure from the answer length
// or the absence of tools. Preserve literal responses requested in the brief.
//
// A reply is a preamble only when every sentence/clause is an announcement
// of intended work: a completed-tense or explanatory sentence (「確認しました」,
// 「この関数は…検証します」, 「まず確認します。問題はありません。」) is a
// substantive answer and keeps the reply successful. Trailing markdown
// fences are normalized away with the sentence punctuation, so a fence
// left after the last sentence («…確認中。```») cannot hide the
// announcement, and a chain of announcement sentences («続行します…作業を
// 開始します。…確認し…実装します。») is judged clause by clause instead of
// being waved through for containing more than one sentence.
//
// Two protections stay conservative. A question anywhere («確認します?»,
// «まず確認します。続行します?») is a reply the owner must answer, never a
// preamble to fail. And a progressive form alone («実行中», «作業中です»)
// is a short status answer, not an announcement: only a future-tense
// promise (「確認します」) counts on its own, while a progressive clause
// («…確認中») counts only alongside one — as in the fenced example above.
export function goWorkerPreamble(reply: string, brief: string): boolean {
  const trimmed = reply.trim()
  if (!trimmed || /[?？]/.test(trimmed)) return false
  // One backward scan past any mix of trailing fences, whitespace and
  // sentence punctuation: linear even for long mixed endings, where a
  // repeated anchored replace would rescan the tail on every pass.
  let end = trimmed.length
  while (end > 0) {
    const ch = trimmed[end - 1]
    if (ch === '`' || ch === '~' || ch === '。' || ch === '.' || ch === '!' ||
      ch === '！' || ch === '…' || /\s/.test(ch)) end--
    else break
  }
  const text = trimmed.slice(0, end).trim()
  if (!text || brief.includes(text)) return false
  const parts = text.split(/(?:[。！？!?…]+|\.(?=\s|$)|\n+|\s[—–]\s)/u)
    .map(part => part.trim())
    .filter(Boolean)
  if (!parts.length) return false
  const promiseRe = /(?:確認|調査|検証|修正|実装|分析|調整|対応|着手|作業|チェック|実行|開始|把握|続行|再開)(?:します|してみます|していきます|に入ります|を始めます|を進めます)ね?$/u
  const progressiveRe = /(?:確認|調査|検証|修正|実装|分析|調整|対応|着手|作業|チェック|実行|開始|把握|続行|再開)(?:しています|中です|中)ね?$/u
  let announcements = 0
  for (const part of parts) {
    const statement = part.replace(/^(?:了解しました|承知しました|わかりました|はい)(?:[。！、]\s*)?/u, '').trim()
    if (!statement) continue
    if (/^(?:first,?\s+)?i(?:['’]ll| will|['’]m going to) (?:first )?(?:check|inspect|review|investigate|look into|start by|read|explore|examine|run|fix|implement)\b/i.test(statement)) {
      announcements++
      continue
    }
    // An explanation like 「この関数は入力を検証します」 is a valid answer.
    const opening = /^(?:まず|これから|最初に|さっそく|早速|今から)/u.test(statement)
    if (!opening && /[。！？!?\n…]|[はが]/u.test(statement)) return false
    if (promiseRe.test(statement) ||
      (opening && /(?:見ます|見てみます|読みます|調べます|探します|進めます|始めます|取りかかります)$/u.test(statement))) {
      announcements++
      continue
    }
    // Progressive only («確認中», «実行しています»): a status clause, not
    // a promise. It neither fails alone nor rescues a substantive reply;
    // the final `announcements > 0` requires a promise somewhere.
    if (progressiveRe.test(statement)) continue
    return false
  }
  return announcements > 0
}

// Only null means the user selected the normal CLI store. Restore its
// storage locations from the host, never from a bot or project overlay.
export function goHome(dir: string | null): Record<string, string> {
  const home = dir ?? homedir()
  const result: Record<string, string> = {
    HOME: home,
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1'
  }
  if (dir !== null) {
    return {
      ...result,
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_CONFIG_HOME: join(dir, 'config'),
      XDG_STATE_HOME: join(dir, 'state'),
      XDG_CACHE_HOME: join(dir, 'cache')
    }
  }
  for (const key of ['XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'OPENCODE_DB']) {
    const value = process.env[key]
    if (!value) continue
    if (!isAbsolute(value)) throw new Error('OpenCode storage paths must be absolute')
    result[key] = value
  }
  return result
}

/**
 * The account's own OpenCode config directory: the one place the
 * owner's trusted user permissions live (the CLI reads its global
 * config from `<XDG_CONFIG_HOME>/opencode`). Project-local config is
 * disabled in goHome (OPENCODE_DISABLE_PROJECT_CONFIG), so nothing
 * under a workdir is ever read from here. For the standard store
 * this follows the host process's XDG configuration exactly as
 * goHome resolves it; a relative XDG_CONFIG_HOME throws there and
 * propagates here, which callers treat as an unusable config.
 */
export function goUserConfigDir(dir: string | null): string {
  const home = goHome(dir)
  return join(home['XDG_CONFIG_HOME'] ?? join(homedir(), '.config'), 'opencode')
}

// Pin after the project's environment. Never inherit a project server, DB, auth
// override, inline config or permission bypass.
export function goEnv(
  dir: string | null,
  base: NodeJS.ProcessEnv = {},
  instructionsDir?: string
): NodeJS.ProcessEnv {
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

export function goLoginCommand(dir: string | null, binary: string): string {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
  const vars = Object.entries(goHome(dir)).map(([key, value]) => key + '=' + quote(value))
  return 'cd ' + quote(dir ?? homedir()) + ' && /usr/bin/env -i ' + vars.join(' ') +
    ' PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin ' + quote(binary) + ' auth login --standalone'
}

// v2 owns the credential. Only inspect CLI summaries from a private server.
export async function goListing(dir: string | null, args: string[]): Promise<string[]> {
  const binary = resolveAgentBinary('opencode-go')
  if (!binary) return []
  const env = goEnv(dir)
  return new Promise(resolve => {
    execFile(binary, [...args, '--standalone'], {
      cwd: env.HOME, env, timeout: 15000, maxBuffer: 256 * 1024
    }, (error, stdout) => resolve(error ? [] : stdout.split(/\r?\n/).map(line => line.trim())))
  })
}

type GoStatus = { loggedIn: boolean; goCredential?: 'console' | 'key' }

// Use structured integration IDs, never a credential's user-editable label.
// auth list exposes connection metadata. Do not read auth.json or the DB.
async function detectGo(dir: string | null): Promise<GoStatus> {
  const lines = await goListing(dir, ['auth', 'list', '--format', 'json'])
  let integrations: unknown
  try {
    integrations = JSON.parse(lines.join('\n'))
  } catch {
    return { loggedIn: false }
  }
  if (!Array.isArray(integrations)) return { loggedIn: false }
  let consoleLogin = false
  for (const row of integrations) {
    if (!Array.isArray(row?.connections)) continue
    for (const connection of row.connections) {
      if (connection?.type !== 'credential') continue
      if (row.id === 'opencode-go' && connection.method === 'key') {
        return { loggedIn: true, goCredential: 'key' }
      }
      if (row.id === 'opencode' && ['oauth', 'device', 'key'].includes(connection.method)) {
        consoleLogin = true
      }
    }
  }
  if (!consoleLogin) return { loggedIn: false }
  // A Console connection on its own can be Zen-only. Hold the first-run
  // kickoff until the account actually advertises the Go provider.
  const available = (await goListing(dir, ['models'])).some(isGoModel)
  return { loggedIn: available, goCredential: 'console' }
}

const pendingStatus = new Map<string | null, Promise<GoStatus>>()

export function goStatus(dir: string | null): Promise<GoStatus> {
  const pending = pendingStatus.get(dir)
  if (pending) return pending
  const status = detectGo(dir).catch(() => ({ loggedIn: false })).finally(() => pendingStatus.delete(dir))
  pendingStatus.set(dir, status)
  return status
}

// 1.x uses a different permission schema. Do not open a session on it.
export function requireGoV2(initialized: unknown): void {
  const info = (initialized as { agentInfo?: { name?: string; version?: string } })?.agentInfo
  if (info?.name !== 'OpenCode' || !/^v?2\./.test(info.version ?? '')) throw new Error(goErrorMessage())
}

// Require positive confirmation before every prompt, including after a load.
export async function confirmGoModel(peer: AcpPeer, sessionId: string, choice?: string | null): Promise<void> {
  const value = choice ?? GO_DEFAULT
  if (!isGoModel(value)) throw new Error(goErrorMessage())
  const reply = await peer.call('session/set_config_option', {
    sessionId, configId: 'model', value
  }, { timeoutMs: 15000 }) as { configOptions?: { id: string; currentValue: string }[] }
  if (!reply?.configOptions?.some(row => row.id === 'model' && row.currentValue === value)) {
    throw new Error(goErrorMessage())
  }
}
