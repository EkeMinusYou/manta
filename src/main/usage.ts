import { t } from './i18n'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AcpPeer, AcpRpcError } from './acp'
import { accountDir, accountEnv, writeJsonFileAtomic } from './accounts'
import { resolveAgentBinary } from './agents'
import { mantaHome, type AgentKind } from './bots'

/**
 * Proactive per-account usage (gap-audit docs item D6; Orca's
 * /docs/agents/usage-tracking is the shape: an account's plan windows
 * with their used percentage and reset times, an 80% warning, and
 * provider credit balances, surfaced before a stall — not only in the
 * failure card after one).
 *
 * Where each provider's numbers come from:
 * - Codex: a live read. A short-lived app-server is spawned against
 *   the account's CODEX_HOME and asked `account/rateLimits/read` —
 *   the same read Orca's usage service makes (its rateLimits carry
 *   usedPercent, windowDurationMins and resetsAt per window, plus the
 *   rateLimitResetCredits balance). Cached for a minute; a failed
 *   read answers with the error, never with invented numbers.
 * - Claude: there is no standalone usage read. The CLI announces its
 *   windows in `rate_limit_event` messages during conversations; the
 *   Claude session records every one of them here (see
 *   noteClaudeRateLimit), keyed by account, and the surface shows the
 *   latest announcement — status and reset, and the utilization when
 *   the event carried one. Before the first conversation the surface
 *   honestly says nothing has been read yet.
 * - Antigravity: no usage read exists on its ACP surface that Manta
 *   speaks; the surface reports the source as unavailable rather than
 *   guessing (its quota notices still classify turn failures in
 *   failures.ts, as before).
 */

export interface UsageWindow {
  /** The window's name in the surface's words ('5時間', '週間', the provider's own label). */
  label: string
  /** Percent of the window used (0–100), when the provider reports one. */
  usedPercent: number | null
  /** When the window resets, ISO; null when the provider names none. */
  resetsAt: string | null
  /** The provider's own status word for the window, when it has one. */
  status: string | null
}

export interface AccountUsage {
  provider: AgentKind
  account: string
  /** When this reading was taken, ISO. */
  readAt: string
  /**
   * live: read from the provider just now (or within the cache TTL).
   * session: the latest announcement a conversation produced.
   * unavailable: this provider offers Manta no read.
   * error: a live read was attempted and failed; `error` says why.
   */
  source: 'live' | 'session' | 'unavailable' | 'error'
  windows: UsageWindow[]
  /** Codex rate-limit reset credits available, when the read carried them. */
  resetCredits: number | null
  error: string | null
}

const CACHE_TTL_MS = 60_000
const READ_TIMEOUT_MS = 15_000

const cache = new Map<string, { at: number; usage: AccountUsage }>()

function accountKey(provider: AgentKind, account: string): string {
  return `${provider}/${account}`
}

// ---------------------------------------------------------------------------
// Claude: the session-announced windows, persisted per account.

interface ClaudeWindowRecord {
  status: string
  resetsAt: string | null
  usedPercent: number | null
}

interface ClaudeUsageRecord {
  at: string
  windows: Record<string, ClaudeWindowRecord>
}

function claudeUsagePath(): string {
  return join(mantaHome(), 'usage-claude.json')
}

function readClaudeUsageFile(): Record<string, ClaudeUsageRecord> {
  const path = claudeUsagePath()
  if (!existsSync(path)) return {}
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, ClaudeUsageRecord>)
      : {}
  } catch {
    return {}
  }
}

/** Batch S (i18n): lazy — window labels are UI copy. */
function claudeWindowLabels(): Record<string, string> {
  return {
    five_hour: t('5時間'),
    seven_day: t('週間'),
    seven_day_opus: t('週間（Opus）'),
    seven_day_sonnet: t('週間（Sonnet）'),
    overage: t('超過分')
  }
}

/**
 * Record one `rate_limit_event` announcement for the account the
 * session runs on. Called for every event, not only rejections: the
 * window's status and reset are the proactive surface's data.
 * Utilization arrives as a 0–1 fraction when the CLI sends it.
 */
export function noteClaudeRateLimit(
  provider: AgentKind,
  account: string,
  info: Record<string, unknown>
): void {
  if (provider !== 'claude-code') return
  const type = typeof info['rateLimitType'] === 'string' ? info['rateLimitType'] : 'window'
  const status = typeof info['status'] === 'string' ? info['status'] : 'allowed'
  const resetsAt =
    typeof info['resetsAt'] === 'number' && info['resetsAt'] > 0
      ? new Date(info['resetsAt'] * 1000).toISOString()
      : null
  const utilization = info['utilization']
  const usedPercent =
    typeof utilization === 'number' && utilization >= 0
      ? Math.min(100, Math.round(utilization * 100))
      : null
  try {
    const file = readClaudeUsageFile()
    const key = accountKey(provider, account)
    const record = file[key] ?? { at: '', windows: {} }
    record.windows[type] = { status, resetsAt, usedPercent }
    record.at = new Date().toISOString()
    file[key] = record
    mkdirSync(mantaHome(), { recursive: true })
    writeJsonFileAtomic(claudeUsagePath(), file)
  } catch (error) {
    console.warn('[usage] recording a Claude rate-limit event failed', error)
  }
}

function claudeUsage(provider: AgentKind, account: string): AccountUsage {
  const record = readClaudeUsageFile()[accountKey(provider, account)]
  if (!record) {
    return {
      provider,
      account,
      readAt: new Date().toISOString(),
      source: 'session',
      windows: [],
      resetCredits: null,
      error: null
    }
  }
  return {
    provider,
    account,
    readAt: record.at,
    source: 'session',
    windows: Object.entries(record.windows).map(([type, window]) => ({
      label: claudeWindowLabels()[type] ?? type,
      usedPercent: window.usedPercent,
      resetsAt: window.resetsAt,
      status: window.status
    })),
    resetCredits: null,
    error: null
  }
}

// ---------------------------------------------------------------------------
// Codex: the live app-server read.

function codexWindowLabel(windowDurationMins: unknown, fallback: string): string {
  if (typeof windowDurationMins !== 'number') return fallback
  if (windowDurationMins === 300) return t('5時間')
  if (windowDurationMins === 1440) return t('日次')
  if (windowDurationMins === 10080) return t('週間')
  if (windowDurationMins % 1440 === 0) return t('{value}日', { value: windowDurationMins / 1440 })
  if (windowDurationMins % 60 === 0) return t('{value}時間', { value: windowDurationMins / 60 })
  return t('{windowDurationMins}分', { windowDurationMins: windowDurationMins })
}

function codexWindow(raw: unknown, fallback: string): UsageWindow | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const used = value['usedPercent']
  const resetsAt = value['resetsAt']
  return {
    label: codexWindowLabel(value['windowDurationMins'], fallback),
    usedPercent: typeof used === 'number' ? Math.round(used) : null,
    resetsAt:
      typeof resetsAt === 'number' && resetsAt > 0
        ? new Date(resetsAt * 1000).toISOString()
        : null,
    status: null
  }
}

/** One live `account/rateLimits/read` against the account's app-server. */
async function readCodexUsage(account: string): Promise<AccountUsage> {
  const base: Omit<AccountUsage, 'source' | 'windows' | 'resetCredits' | 'error'> = {
    provider: 'codex',
    account,
    readAt: new Date().toISOString()
  }
  const binary = resolveAgentBinary('codex')
  if (!binary) {
    return { ...base, source: 'error', windows: [], resetCredits: null, error: 'Codex (codex) was not found on this machine.' }
  }
  const home = accountDir('codex', account)
  const child = spawn(binary, ['app-server'], {
    cwd: home,
    env: { ...process.env, ...accountEnv('codex', account) },
    detached: true
  })
  // A spawn failure (the binary or the account dir vanished between
  // resolution and launch) raises an 'error' event on the child;
  // unhandled, Node throws it and the read never answers. Swallow
  // it here — stdout's close shuts the peer down, the initialize
  // call rejects, and the catch below answers with the error state.
  // (Batch T: the bottom usage strip reads automatically on every
  // bot switch, so this path must never crash the host.)
  child.on('error', () => {})
  child.stderr?.resume()
  const peer = new AcpPeer(child, {
    onRequest: () => {
      throw new AcpRpcError(-32601, 'Manta usage read does not answer server requests')
    },
    onNotification: () => {}
  })
  try {
    await peer.call(
      'initialize',
      {
        clientInfo: { name: 'manta_desktop', title: 'Manta', version: '0.0.0' },
        capabilities: { experimentalApi: true, requestAttestation: false }
      },
      { timeoutMs: READ_TIMEOUT_MS }
    )
    peer.notify('initialized', undefined)
    const result = (await peer.call('account/rateLimits/read', undefined, {
      timeoutMs: READ_TIMEOUT_MS
    })) as Record<string, unknown> | null
    const rateLimits = (result?.['rateLimits'] ?? {}) as Record<string, unknown>
    const windows = [
      codexWindow(rateLimits['primary'], t('主ウィンドウ')),
      codexWindow(rateLimits['secondary'], t('副ウィンドウ'))
    ].filter((window): window is UsageWindow => window !== null)
    const credits = result?.['rateLimitResetCredits'] as Record<string, unknown> | undefined
    const available = credits?.['availableCount']
    return {
      ...base,
      source: 'live',
      windows,
      resetCredits: typeof available === 'number' ? available : null,
      error: null
    }
  } catch (error) {
    return {
      ...base,
      source: 'error',
      windows: [],
      resetCredits: null,
      error: error instanceof Error ? error.message : String(error)
    }
  } finally {
    peer.close()
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
  }
}

// ---------------------------------------------------------------------------

/**
 * The account's usage for the surfaces. Codex reads live (cached for
 * a minute; `force` bypasses the cache), Claude answers from its
 * recorded announcements, Antigravity reports unavailable.
 */
export async function getAccountUsage(
  provider: AgentKind,
  account: string,
  force = false
): Promise<AccountUsage> {
  if (provider === 'claude-code') return claudeUsage(provider, account)
  if (provider === 'antigravity') {
    return {
      provider,
      account,
      readAt: new Date().toISOString(),
      source: 'unavailable',
      windows: [],
      resetCredits: null,
      error: null
    }
  }
  const key = accountKey(provider, account)
  const hit = cache.get(key)
  if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.usage
  const usage = await readCodexUsage(account)
  cache.set(key, { at: Date.now(), usage })
  return usage
}

/** Test seam: drop the Codex cache (drivers run many accounts in one process). */
export function clearUsageCache(): void {
  cache.clear()
}
