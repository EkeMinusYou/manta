import { t } from './i18n'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AcpPeer, AcpRpcError } from './acp'
import { accountDir, accountEnv, writeJsonFileAtomic } from './accounts'
import { readClaudeAccessToken } from './auth'
import { stripBom } from '../shared/text-truncate'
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
 *   rateLimitResetCredits balance). Windows are classified by
 *   duration (300 = session, 10080 = weekly, Orca's classification),
 *   the individualLimit spend cap becomes the monthly window when no
 *   plan window exists, and the credits balance rides along. Cached
 *   for a minute; a failed read answers with the error, never with
 *   invented numbers. An API-key-only account has no ChatGPT limits
 *   to read and answers unavailable (Orca's dedicated state).
 * - Claude: a live read of the OAuth usage endpoint with the
 *   account's own CLI credential (Orca's claude-oauth-usage-request:
 *   GET api.anthropic.com/api/oauth/usage), returning every window
 *   the plan enforces — five_hour, seven_day, and the model-scoped
 *   weeklies (limits[] weekly_scoped, or the seven_day_opus /
 *   seven_day_sonnet fields). Cached for a minute like Codex. When
 *   the read cannot happen (no credential, a failed request), the
 *   fallback is the CLI's own announcements: the session records
 *   every `rate_limit_event` here (see noteClaudeRateLimit), keyed
 *   by account, and the surface shows the latest announcement.
 *   Before the first conversation that fallback honestly says
 *   nothing has been read yet. (Batch AN: this read supersedes the
 *   batch X/Y "Manta never polls" posture; Orca's opt-out toggle
 *   for the poll stays absent — the read is per-account, on the
 *   account's own credential, for the owner's own surfaces.)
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
  /**
   * A window that limits one model (Claude's scoped weeklies,
   * the overage announcement), never the provider's primary pool
   * (batch AY; Orca's isScopedUsageWindow). Headline selection on
   * the compact surfaces skips scoped windows; the details form
   * lists every window regardless.
   */
  scoped: boolean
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
  /** The plan the read names, when it names one (Codex's snapshot planType). */
  plan: string | null
  /** Codex rate-limit reset credits available, when the read carried them. */
  resetCredits: number | null
  /**
   * When the soonest reset credit expires, ISO (batch AQ; Orca's
   * roster credit block shows the count and the next expiry).
   */
  resetCreditExpiresAt: string | null
  /**
   * The provider's pay-as-you-go credit balance (Codex `credits`),
   * when the read carried one the account actually holds.
   */
  creditBalance: { amount: number; unlimited: boolean } | null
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
      plan: null,
      resetCredits: null,
      resetCreditExpiresAt: null,
      creditBalance: null,
      error: null
    }
  }
  return {
    provider,
    account,
    readAt: record.at,
    source: 'session',
    windows: Object.entries(record.windows)
      .sort(([a], [b]) => claudeWindowOrder(a) - claudeWindowOrder(b))
      .map(([type, window]) => ({
        label: claudeWindowLabels()[type] ?? type,
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt,
        status: window.status,
        // The session and weekly announcements are the primary
        // pools; every other announced type scopes to a model or
        // to overage (batch AY).
        scoped: type !== 'five_hour' && type !== 'seven_day'
      })),
    plan: null,
    resetCredits: null,
    resetCreditExpiresAt: null,
    creditBalance: null,
    error: null
  }
}

/** Canonical Claude window order on every surface: session, weekly, scoped weeklies, overage. */
function claudeWindowOrder(type: string): number {
  const order: Record<string, number> = {
    five_hour: 0,
    seven_day: 1,
    seven_day_opus: 2,
    seven_day_sonnet: 3,
    overage: 5
  }
  return order[type] ?? 4
}

// ---------------------------------------------------------------------------
// Claude: the live OAuth usage read (batch AN).

const CLAUDE_USAGE_TIMEOUT_MS = 10_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A provider reset field (ISO text, epoch seconds, or epoch ms) as ISO, or null. */
function usageResetIso(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 10_000_000_000 ? value : value * 1000
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return null
}

/** One window of the OAuth usage response (`utilization` is already a percent). */
function claudeOAuthWindow(
  raw: unknown,
  label: string,
  scoped = false
): UsageWindow | null {
  if (!isRecord(raw)) return null
  const percent =
    typeof raw['utilization'] === 'number'
      ? raw['utilization']
      : typeof raw['used_percentage'] === 'number'
        ? raw['used_percentage']
        : null
  if (percent === null || !Number.isFinite(percent)) return null
  return {
    label,
    usedPercent: Math.min(100, Math.max(0, Math.round(percent))),
    resetsAt: usageResetIso(raw['resets_at']),
    status: null,
    scoped
  }
}

/**
 * The OAuth usage read for one Claude account: every window the
 * plan enforces, from the provider's own endpoint, with the
 * account's own credential. Answers null when the read cannot
 * happen — no credential, a failed or misshapen response, or a
 * response with no windows — and the caller falls back to the
 * session announcements. The endpoint is overridable by env so
 * drivers can stand a fixture server in for the provider.
 */
async function readClaudeOAuthUsage(account: string): Promise<AccountUsage | null> {
  const token = await readClaudeAccessToken(accountDir('claude-code', account))
  if (!token) return null
  const url =
    process.env['MANTA_CLAUDE_USAGE_URL'] ?? 'https://api.anthropic.com/api/oauth/usage'
  let data: unknown
  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': 'claude-code/2.1.0'
      },
      signal: AbortSignal.timeout(CLAUDE_USAGE_TIMEOUT_MS)
    })
    if (!response.ok) return null
    data = (await response.json()) as unknown
  } catch {
    return null
  }
  if (!isRecord(data)) return null
  const windows: UsageWindow[] = []
  const fiveHour = claudeOAuthWindow(data['five_hour'], t('5時間'))
  if (fiveHour) windows.push(fiveHour)
  const sevenDay = claudeOAuthWindow(data['seven_day'], t('週間'))
  if (sevenDay) windows.push(sevenDay)
  // Model-scoped weeklies: the limits array is the current shape
  // (kind weekly_scoped, the model named in its scope); the
  // top-level seven_day_<model> fields are the older one. A model
  // named by both is read once, from the limits array (Orca's
  // precedence in mapFableWeeklyWindow).
  const scopedModels = new Set<string>()
  const limits = data['limits']
  if (Array.isArray(limits)) {
    for (const limit of limits) {
      if (!isRecord(limit) || limit['kind'] !== 'weekly_scoped') continue
      if (limit['is_active'] === false) continue
      const scope = isRecord(limit['scope']) ? limit['scope'] : null
      const model = isRecord(scope?.['model']) ? scope['model'] : null
      const name =
        typeof model?.['display_name'] === 'string' ? model['display_name'].trim() : ''
      if (name === '') continue
      const window = claudeOAuthWindow(
        { utilization: limit['percent'], resets_at: limit['resets_at'] },
        t('週間（{model}）', { model: name }),
        true
      )
      if (window) {
        windows.push(window)
        scopedModels.add(name.toLowerCase())
      }
    }
  }
  const topLevelScoped: Array<[string, string, string]> = [
    ['seven_day_opus', 'opus', t('週間（Opus）')],
    ['seven_day_sonnet', 'sonnet', t('週間（Sonnet）')],
    ['fable_weekly', 'fable', t('週間（{model}）', { model: 'Fable' })],
    ['seven_day_fable', 'fable', t('週間（{model}）', { model: 'Fable' })],
    ['fable_seven_day', 'fable', t('週間（{model}）', { model: 'Fable' })]
  ]
  for (const [field, model, label] of topLevelScoped) {
    if (scopedModels.has(model)) continue
    const window = claudeOAuthWindow(data[field], label, true)
    if (window) {
      windows.push(window)
      scopedModels.add(model)
    }
  }
  if (windows.length === 0) return null
  return {
    provider: 'claude-code',
    account,
    readAt: new Date().toISOString(),
    source: 'live',
    windows,
    plan: null,
    resetCredits: null,
    resetCreditExpiresAt: null,
    creditBalance: null,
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

function codexWindow(
  raw: unknown,
  fallback: string
): { window: UsageWindow; durationMins: number | null } | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const used = value['usedPercent']
  const resetsAt = value['resetsAt']
  const duration = value['windowDurationMins']
  return {
    window: {
      label: codexWindowLabel(value['windowDurationMins'], fallback),
      usedPercent:
        typeof used === 'number' && Number.isFinite(used) ? Math.round(used) : null,
      resetsAt:
        typeof resetsAt === 'number' && resetsAt > 0
          ? new Date(resetsAt * 1000).toISOString()
          : null,
      status: null,
      scoped: false
    },
    durationMins: typeof duration === 'number' && Number.isFinite(duration) ? duration : null
  }
}

/**
 * The snapshot's windows in surface order, classified by duration
 * the way Orca's codex-rate-limit-window-classification does:
 * ≈300 min is the session window, ≈10080 the weekly (older builds
 * drift by a minute); a window whose duration names neither keeps
 * the legacy slot for its position (primary → session, secondary →
 * weekly) when that slot is free. A window that still has no slot
 * is appended, never dropped — every window the provider reports
 * is a limit the plan enforces. Labels keep following the real
 * duration (a free plan's 30-day primary reads "30 days", not "5 hours").
 */
function codexClassifiedWindows(rateLimits: Record<string, unknown>): UsageWindow[] {
  const entries: Array<{
    parsed: { window: UsageWindow; durationMins: number | null }
    position: number
  }> = []
  ;[rateLimits['primary'], rateLimits['secondary']].forEach((raw, position) => {
    const parsed = codexWindow(raw, position === 0 ? t('主ウィンドウ') : t('副ウィンドウ'))
    if (parsed && parsed.window.usedPercent !== null) entries.push({ parsed, position })
  })
  if (entries.length === 0) {
    // No plan windows at all: a per-seat spend cap, when the
    // snapshot carries one, is the account's only limit (Orca's
    // individualLimit monthly fallback).
    const monthly = codexIndividualLimitWindow(rateLimits['individualLimit'])
    return monthly ? [monthly] : []
  }
  const kindOf = (durationMins: number | null): 'session' | 'weekly' | null => {
    if (durationMins === null) return null
    if (Math.abs(durationMins - 300) <= 1) return 'session'
    if (Math.abs(durationMins - 10080) <= 1) return 'weekly'
    return null
  }
  let session: UsageWindow | null = null
  let weekly: UsageWindow | null = null
  const rest: typeof entries = []
  for (const entry of entries) {
    const kind = kindOf(entry.parsed.durationMins)
    if (kind === 'session' && !session) session = entry.parsed.window
    else if (kind === 'weekly' && !weekly) weekly = entry.parsed.window
    else rest.push(entry)
  }
  const appended: UsageWindow[] = []
  for (const entry of rest) {
    if (kindOf(entry.parsed.durationMins) === null) {
      if (entry.position === 0 && !session) {
        session = entry.parsed.window
        continue
      }
      if (entry.position === 1 && !weekly) {
        weekly = entry.parsed.window
        continue
      }
    }
    appended.push(entry.parsed.window)
  }
  return [session, weekly, ...appended].filter(
    (window): window is UsageWindow => window !== null
  )
}

/** The workspace spend cap (remainingPercent) as the monthly window. */
function codexIndividualLimitWindow(raw: unknown): UsageWindow | null {
  if (!isRecord(raw)) return null
  const remaining = raw['remainingPercent']
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null
  const resetsAt = raw['resetsAt']
  return {
    label: codexWindowLabel(43200, t('主ウィンドウ')),
    usedPercent: Math.min(100, Math.max(0, Math.round(100 - remaining))),
    resetsAt:
      typeof resetsAt === 'number' && resetsAt > 0
        ? new Date(resetsAt * 1000).toISOString()
        : null,
    status: null,
    scoped: false
  }
}

/** The snapshot's pay-as-you-go credit balance (Orca's mapCodexCredits shape). */
function codexCreditBalance(raw: unknown): AccountUsage['creditBalance'] {
  if (!isRecord(raw)) return null
  const hasCredits = raw['hasCredits'] === true
  const unlimited = raw['unlimited'] === true
  if (!hasCredits && !unlimited) return null
  const parsed =
    typeof raw['balance'] === 'string' && raw['balance'].trim() !== ''
      ? Number(raw['balance'])
      : raw['balance']
  if ((typeof parsed !== 'number' || !Number.isFinite(parsed)) && !unlimited) return null
  return {
    amount: typeof parsed === 'number' && Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
    unlimited
  }
}

/** A reset credit's expiry (epoch seconds, epoch ms, or ISO text) as ISO, or null. */
function creditExpiryIso(value: unknown): string | null {
  return usageResetIso(value)
}

/**
 * The reset-credit facts of one snapshot (batch AQ): the available
 * count and the soonest credit expiry, the two facts Orca's roster
 * credit block renders ("N rate-limit resets available" / "Next
 * expires in …"). The credits array rides the same
 * `rateLimitResetCredits` object as the count.
 */
function codexResetCredits(raw: unknown): {
  count: number | null
  expiresAt: string | null
} {
  if (!isRecord(raw)) return { count: null, expiresAt: null }
  const available = raw['availableCount']
  let soonest: string | null = null
  const credits = raw['credits']
  if (Array.isArray(credits)) {
    for (const credit of credits) {
      if (!isRecord(credit)) continue
      const iso = creditExpiryIso(credit['expiresAt'])
      if (iso && (soonest === null || iso < soonest)) soonest = iso
    }
  }
  return {
    count: typeof available === 'number' ? available : null,
    expiresAt: soonest
  }
}

/** One live `account/rateLimits/read` against the account's app-server. */
async function readCodexUsage(account: string): Promise<AccountUsage> {
  const base: Omit<
    AccountUsage,
    'source' | 'windows' | 'plan' | 'resetCredits' | 'resetCreditExpiresAt' | 'creditBalance' | 'error'
  > = {
    provider: 'codex',
    account,
    readAt: new Date().toISOString()
  }
  const home = accountDir('codex', account)
  // An API-key-only account has no ChatGPT usage limits to read
  // (Orca answers this state with a dedicated error; Manta's honest
  // form of it is 'unavailable' — there is no read to fail).
  try {
    const auth = JSON.parse(stripBom(readFileSync(join(home, 'auth.json'), 'utf8'))) as unknown
    if (isRecord(auth)) {
      const tokens = isRecord(auth['tokens']) ? auth['tokens'] : null
      const hasToken =
        typeof tokens?.['access_token'] === 'string' && tokens['access_token'] !== ''
      const hasKey =
        typeof auth['OPENAI_API_KEY'] === 'string' && auth['OPENAI_API_KEY'] !== ''
      if (hasKey && !hasToken) {
        return {
          ...base,
          source: 'unavailable',
          windows: [],
          plan: null,
          resetCredits: null,
          resetCreditExpiresAt: null,
          creditBalance: null,
          error: null
        }
      }
    }
  } catch {
    // No readable auth.json — the app-server read below arbitrates.
  }
  const binary = resolveAgentBinary('codex')
  if (!binary) {
    return { ...base, source: 'error', windows: [], plan: null, resetCredits: null, resetCreditExpiresAt: null, creditBalance: null, error: 'Codex (codex) was not found on this machine.' }
  }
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
    const windows = codexClassifiedWindows(rateLimits)
    const reset = codexResetCredits(result?.['rateLimitResetCredits'])
    const plan =
      typeof rateLimits['planType'] === 'string' && rateLimits['planType'] !== ''
        ? rateLimits['planType']
        : typeof result?.['planType'] === 'string' && result['planType'] !== ''
          ? result['planType']
          : null
    return {
      ...base,
      source: 'live',
      windows,
      plan,
      resetCredits: reset.count,
      resetCreditExpiresAt: reset.expiresAt,
      creditBalance: codexCreditBalance(rateLimits['credits']),
      error: null
    }
  } catch (error) {
    return {
      ...base,
      source: 'error',
      windows: [],
      plan: null,
      resetCredits: null,
      resetCreditExpiresAt: null,
      creditBalance: null,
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
 * The account's usage for the surfaces. Codex and Claude read live
 * (cached for a minute; `force` bypasses the cache); a Claude read
 * that cannot happen falls back to its recorded announcements,
 * Antigravity reports unavailable.
 */
export async function getAccountUsage(
  provider: AgentKind,
  account: string,
  force = false
): Promise<AccountUsage> {
  if (provider === 'claude-code') {
    const key = accountKey(provider, account)
    const hit = cache.get(key)
    if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.usage
    const live = await readClaudeOAuthUsage(account)
    if (live) {
      cache.set(key, { at: Date.now(), usage: live })
      return live
    }
    return claudeUsage(provider, account)
  }
  if (provider === 'antigravity') {
    return {
      provider,
      account,
      readAt: new Date().toISOString(),
      source: 'unavailable',
      windows: [],
      plan: null,
      resetCredits: null,
      resetCreditExpiresAt: null,
      creditBalance: null,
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
