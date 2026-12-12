import { ASCII_CONTROLS } from './ascii-controls'
import { t } from './i18n'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { AcpPeer, AcpRpcError } from './acp'
import { accountDir, accountEnv, writeJsonFileAtomic } from './accounts'
import { getLoginStatus, readClaudeAccessToken } from './auth'
import { stripBom } from '../shared/text-truncate'
import { resolveAgentBinary, spawnPath } from './agents'
import { getProxyEnvironment } from './settings'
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
 * - Antigravity: a live read (batch BD, correcting the batch AN
 *   posture below). Only `agy` itself can authenticate to Google's
 *   quota backend with its stored credential, so — exactly Orca's
 *   mechanism (rate-limits/providers/antigravity) — the read spawns
 *   `agy -p /usage --output-format json` against the ACCOUNT's own
 *   HOME (accountEnv's redirection; no other account's credential
 *   is ever in reach) and parses the print envelope's quota groups.
 *   Safety, also Orca's: the credential-presence gate runs first
 *   (a signed-out account never spawns agy — a spawn would open a
 *   browser sign-in), agy older than 1.1.11 is refused (its /usage
 *   spends a model turn), output showing a billed model turn
 *   latches the account off for the process lifetime, and an
 *   interactive sign-in attempt holds further reads until a manual
 *   refresh. Failures answer unavailable/error with the reason,
 *   never with invented numbers; live reads cache for a minute
 *   like Claude's. (Turn-failure quota notices still classify in
 *   failures.ts, as before.)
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
  /**
   * The pool group a bucket window belongs to (Antigravity's
   * model pools; batch BK, Orca's RateLimitBucket.group). Only
   * bucket windows carry one — the strip renders grouped pools in
   * Orca's grouped form, which needs the group and the length the
   * flat label used to bury (BENCHMARK §63).
   */
  group?: string | null
  /** A bucket window's length in minutes (0 = the provider names none). */
  windowMinutes?: number | null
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
  /**
   * Claude's pay-as-you-go spend against its monthly cap (the
   * OAuth usage read's `spend`, or the older `extra_usage`), when
   * the read carried it (batch BR; Orca's ExtraUsageBalance in its
   * currency form, claude-usage-credits.ts). Amounts are major
   * currency units; `percent` is the spent share of the cap.
   */
  spendBalance: {
    spent: number | null
    limit: number | null
    percent: number | null
    /** A standalone balance the read named without a cap, when it did. */
    balance: number | null
    currency: string
    enabled: boolean
  } | null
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
      spendBalance: null,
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
        scoped: type !== 'five_hour' && type !== 'seven_day',
        windowMinutes:
          type === 'five_hour' ? 300 : type.startsWith('seven_day') ? 10080 : null
      })),
    plan: null,
    resetCredits: null,
    resetCreditExpiresAt: null,
    creditBalance: null,
    spendBalance: null,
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
  scoped = false,
  windowMinutes: number | null = null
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
    scoped,
    windowMinutes
  }
}

/**
 * Claude's pay-as-you-go spend (batch BR; Orca's
 * claude-usage-credits.ts, MIT, ported). The OAuth response carries
 * either the richer `spend` object or the older `extra_usage`;
 * money arrives in minor units at the reported exponent (200000
 * at exponent 2 is 2000 currency units). Answers the AccountUsage
 * spendBalance shape, or null when the response names neither a
 * limit nor a balance.
 */
type ClaudeSpendBalance = NonNullable<AccountUsage['spendBalance']>

function claudeMoneyToMajor(money: unknown): number | null {
  if (typeof money === 'number') return Number.isFinite(money) ? money : null
  if (!isRecord(money)) return null
  const minor = money['amount_minor']
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return null
  const exponent = typeof money['exponent'] === 'number' ? money['exponent'] : 2
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 6) return null
  return minor / 10 ** exponent
}

function claudeMoneyCurrency(money: unknown): string | null {
  if (!isRecord(money)) return null
  const currency = money['currency']
  return typeof currency === 'string' && currency.trim() !== '' ? currency : null
}

function clampSpendPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

function claudeSpendFromSpend(spend: unknown): ClaudeSpendBalance | null {
  if (!isRecord(spend)) return null
  const cap = isRecord(spend['cap']) ? spend['cap'] : null
  const spent = claudeMoneyToMajor(spend['used'])
  const limit = claudeMoneyToMajor(spend['limit']) ?? claudeMoneyToMajor(cap?.['money'])
  const balance = claudeMoneyToMajor(spend['balance'])
  if (limit === null && balance === null) return null
  const percent =
    typeof spend['percent'] === 'number' && Number.isFinite(spend['percent'])
      ? clampSpendPercent(spend['percent'])
      : limit !== null && limit > 0 && spent !== null
        ? clampSpendPercent((spent / limit) * 100)
        : null
  return {
    spent,
    limit,
    percent,
    balance,
    currency:
      claudeMoneyCurrency(spend['used']) ??
      claudeMoneyCurrency(spend['limit']) ??
      claudeMoneyCurrency(cap?.['money']) ??
      claudeMoneyCurrency(spend['balance']) ??
      'USD',
    enabled: spend['enabled'] === true
  }
}

function claudeSpendFromExtraUsage(extra: unknown): ClaudeSpendBalance | null {
  if (!isRecord(extra)) return null
  const exponent = extra['decimal_places']
  const asMoney = (value: unknown): unknown =>
    typeof value === 'number' ? { amount_minor: value, exponent } : undefined
  const limit = claudeMoneyToMajor(asMoney(extra['monthly_limit']))
  if (limit === null) return null
  const spent = claudeMoneyToMajor(asMoney(extra['used_credits']))
  // Amounts first: `utilization` has been seen as a 0–1 fraction
  // as well as a percentage (Orca's note).
  const percent =
    limit > 0 && spent !== null
      ? clampSpendPercent((spent / limit) * 100)
      : typeof extra['utilization'] === 'number' && Number.isFinite(extra['utilization'])
        ? clampSpendPercent(extra['utilization'])
        : null
  const currency = extra['currency']
  return {
    spent,
    limit,
    percent,
    balance: null,
    currency: typeof currency === 'string' && currency.trim() !== '' ? currency : 'USD',
    enabled: extra['is_enabled'] === true
  }
}

export function claudeSpendBalance(
  data: Record<string, unknown>
): ClaudeSpendBalance | null {
  return claudeSpendFromSpend(data['spend']) ?? claudeSpendFromExtraUsage(data['extra_usage'])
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
  const fiveHour = claudeOAuthWindow(data['five_hour'], t('5時間'), false, 300)
  if (fiveHour) windows.push(fiveHour)
  const sevenDay = claudeOAuthWindow(data['seven_day'], t('週間'), false, 10080)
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
        true,
        10080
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
    const window = claudeOAuthWindow(data[field], label, true, 10080)
    if (window) {
      windows.push(window)
      scopedModels.add(model)
    }
  }
  const spendBalance = claudeSpendBalance(data)
  // A response with a spend cap but no windows still reads (an
  // enterprise seat's only limit is the cap); a response with
  // neither is misshapen and the caller falls back.
  if (windows.length === 0 && spendBalance === null) return null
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
    spendBalance,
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
  // The strip and the short labels key off the length (batch BR);
  // the classified windows carry the duration they were read with.
  for (const entry of entries) {
    entry.parsed.window.windowMinutes = entry.parsed.durationMins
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
    scoped: false,
    windowMinutes: 43200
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
    readAt: new Date().toISOString(),
    spendBalance: null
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
          spendBalance: null,
          error: null
        }
      }
    }
  } catch {
    // No readable auth.json — the app-server read below arbitrates.
  }
  const binary = resolveAgentBinary('codex')
  if (!binary) {
    return { ...base, source: 'error', windows: [], plan: null, resetCredits: null, resetCreditExpiresAt: null, creditBalance: null, spendBalance: null, error: 'Codex (codex) was not found on this machine.' }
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
      spendBalance: null,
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
      spendBalance: null,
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
// Antigravity: the live `agy /usage` read (batch BD; Orca's
// rate-limits/providers/antigravity ported — MIT, see THIRD-PARTY
// notices in the repo docs. The parse and classification below keep
// Orca's shapes and order; the account model is Manta's).

/**
 * Print-mode /usage: only agy can authenticate to the quota backend
 * (daily-cloudcode-pa) using its stored Google credential. agy
 * 1.2.11 verified zero quota/tokens/turns and an empty
 * conversation_id; never add --disable-slash-commands (agy then
 * sends /usage as a billed prompt).
 */
const AGY_USAGE_ARGS: readonly string[] = [
  '-p',
  '/usage',
  '--output-format',
  'json',
  // agy's own deadline too, so a hung command can print diagnostics
  // before the process timeout kills it mid-write.
  '--print-timeout',
  '20s'
]
/** Warm macOS reads take 2.1–2.6s; allow a cold binary self-check too. */
const AGY_USAGE_TIMEOUT_MS = 30_000
const AGY_VERSION_TIMEOUT_MS = 5_000
/** The envelope is a single JSON line well under a kilobyte. */
const AGY_USAGE_MAX_OUTPUT_BYTES = 512 * 1024
/** Before agy 1.1.11, /usage in print mode spends a model turn. */
const AGY_MIN_USAGE_VERSION = '1.1.11'

/** Accounts whose agy answered /usage as a billed prompt: never asked again (process lifetime). */
const agyUnsupportedAccounts = new Set<string>()
/** Accounts whose read tried an interactive sign-in: held until a manual (force) refresh. */
const agySignInHoldAccounts = new Set<string>()
/** Version verdicts by binary fingerprint (Orca's verifyHostAntigravityVersion shape). */
const agyVersionCache = new Map<
  string,
  { fingerprint: string; version: string | null; supported: boolean }
>()

interface AgyRunResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  spawnError: string | null
}

/** Run agy once, capturing bounded output; a timeout kills the whole process group. */
function runAgyProcess(
  binary: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<AgyRunResult> {
  return new Promise((resolve) => {
    const child = spawn(binary, [...args], { env, detached: true })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let spawnError: string | null = null
    const append = (current: string, chunk: Buffer): string =>
      current.length >= AGY_USAGE_MAX_OUTPUT_BYTES
        ? current
        : (current + chunk.toString('utf8')).slice(0, AGY_USAGE_MAX_OUTPUT_BYTES)
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk)
    })
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
      }
    }, timeoutMs)
    child.on('error', (error) => {
      spawnError = error.message
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut, spawnError })
    })
  })
}

function parseCliVersion(text: string): string | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text)
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null
}

function versionAtLeast(version: string, minimum: string): boolean {
  const parts = (value: string): number[] => value.split('.').map((part) => Number(part) || 0)
  const [a, b] = [parts(version), parts(minimum)]
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return true
}

/** `agy --version`, cached while the binary's stat fingerprint is unchanged. */
async function agyVersionSupported(
  binary: string,
  env: NodeJS.ProcessEnv
): Promise<{ supported: boolean; version: string | null }> {
  let fingerprint: string | null = null
  try {
    const info = statSync(binary)
    fingerprint = `${info.size}:${info.mtimeMs}`
  } catch {
    fingerprint = null
  }
  const cached = agyVersionCache.get(binary)
  if (cached && fingerprint !== null && cached.fingerprint === fingerprint) {
    return { supported: cached.supported, version: cached.version }
  }
  const run = await runAgyProcess(binary, ['--version'], env, AGY_VERSION_TIMEOUT_MS)
  const version =
    run.code === 0 && !run.timedOut
      ? parseCliVersion(run.stdout.trim() ? run.stdout : run.stderr)
      : null
  const supported = version !== null && versionAtLeast(version, AGY_MIN_USAGE_VERSION)
  if (fingerprint !== null) {
    agyVersionCache.set(binary, { fingerprint, version, supported })
  }
  return { supported, version }
}

// --- the /usage envelope parse (Orca's antigravity-usage-response) ---------

interface AgyUsageBucket {
  id: string
  name: string
  group: string
  usedPercent: number
  /** 300 (5h) / 10080 (weekly) / 0 for a window agy names but Orca does not map. */
  windowMinutes: number
  resetsAt: number | null
}

const AGY_WEEKLY_WINDOW_MINUTES = 10_080
const AGY_SESSION_WINDOW_MINUTES = 300

function agyReadString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function agyWindowMinutesFor(window: string | null): number | null {
  if (window === 'weekly') return AGY_WEEKLY_WINDOW_MINUTES
  if (window === '5h') return AGY_SESSION_WINDOW_MINUTES
  return null
}

function agyParseResetsAt(value: unknown): number | null {
  const text = agyReadString(value)
  if (!text) return null
  const parsed = new Date(text).getTime()
  // agy sends a zero-value timestamp (1970-01-01) for windows with no reset scheduled.
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function stripPoolDirectionSuffix(windowName: string | null | undefined): string {
  return (windowName ?? '').replace(/\s*limit remaining$/i, '').trim()
}

/** Group names distinguish identical quota labels; append bucket names only for multiple windows. */
function agyBucketName(groupName: string, bucketName: string | null, siblings: number): string {
  const label = stripPoolDirectionSuffix(bucketName)
  if (siblings <= 1 || !label) return groupName
  return `${groupName} · ${label}`
}

function parseAgyBucket(
  raw: Record<string, unknown>,
  groupName: string,
  siblings: number
): AgyUsageBucket | null {
  const id = agyReadString(raw['id'])
  const fraction = raw['remaining_fraction']
  if (!id || typeof fraction !== 'number' || !Number.isFinite(fraction)) return null
  // Disabled means unmetered; drawing it as unused could invent headroom beside an exhausted pool.
  if (raw['disabled'] === true) return null
  const usedPercent = Math.min(100, Math.max(0, Math.round((1 - fraction) * 100)))
  const windowName = agyReadString(raw['name'])
  return {
    id,
    name: agyBucketName(groupName, windowName, siblings),
    group: groupName,
    usedPercent,
    // Unknown windows stay named buckets; the window requires a numeric duration, so 0.
    windowMinutes: agyWindowMinutesFor(agyReadString(raw['window'])) ?? 0,
    resetsAt: agyParseResetsAt(raw['reset_time'])
  }
}

function parseAgyGroups(groups: unknown[]): AgyUsageBucket[] {
  const parsed: AgyUsageBucket[] = []
  for (const group of groups) {
    if (!isRecord(group)) continue
    const groupName = agyReadString(group['name'])
    const buckets = Array.isArray(group['buckets']) ? group['buckets'] : []
    if (!groupName) continue
    const enabled = buckets.filter(
      (bucket): bucket is Record<string, unknown> =>
        isRecord(bucket) && bucket['disabled'] !== true
    )
    for (const bucket of enabled) {
      const result = parseAgyBucket(bucket, groupName, enabled.length)
      if (result) parsed.push(result)
    }
  }
  return parsed
}

/** Null means no valid usage reply, distinct from a successful empty quota payload. */
function parseAgyUsageEnvelope(value: unknown): { buckets: AgyUsageBucket[] } | null {
  if (!isRecord(value)) return null
  if (agyReadString(value['status']) !== 'SUCCESS') return null
  const command = value['command']
  if (!isRecord(command)) return null
  // /quota aliases /usage; both answer as usage, proving this is a quota reply.
  if (agyReadString(command['name']) !== 'usage') return null
  const data = command['data']
  if (!isRecord(data) || !Array.isArray(data['groups'])) return null
  const buckets = parseAgyGroups(data['groups'])
  if (data['groups'].length > 0 && buckets.length === 0) return null
  return { buckets }
}

/** Allow CLI log noise around the JSON envelope. */
function findInAgyStdoutEnvelopes<T>(
  stdout: string,
  read: (value: unknown) => T | null
): T | null {
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      const found = read(JSON.parse(trimmed))
      if (found !== null) return found
    } catch {
      continue
    }
  }
  return null
}

function parseAgyUsageStdout(stdout: string): { buckets: AgyUsageBucket[] } | null {
  return findInAgyStdoutEnvelopes(stdout, (value) => parseAgyUsageEnvelope(value))
}

/** agy's own error text from a `{"status":"ERROR","error":…}` print envelope. */
function readAgyErrorEnvelope(stdout: string): string | null {
  return findInAgyStdoutEnvelopes(stdout, (value) =>
    isRecord(value) && agyReadString(value['status']) === 'ERROR'
      ? agyReadString(value['error'])
      : null
  )
}

/** Unknown slash commands can become billed model prompts; conversation/turn evidence must stop future polling. */
function agyStdoutShowsModelTurn(stdout: string): boolean {
  return (
    findInAgyStdoutEnvelopes(stdout, (value) => {
      if (!isRecord(value)) return null
      const turns = value['num_turns']
      if (typeof turns === 'number' && turns > 0) return true
      return agyReadString(value['conversation_id']) !== null ? true : null
    }) !== null
  )
}

// --- failure classification (Orca's antigravity-usage-error, condensed) ----

const AGY_SIGNED_OUT_PHRASES = [
  'not logged into antigravity',
  'not logged in',
  'not signed in',
  'not authenticated',
  'not-authenticated',
  'unauthenticated',
  'run agy login',
  'please sign in',
  'please log in',
  'sign in to antigravity',
  'no credentials',
  'authentication required'
] as const

type AgyFailureKind = 'signed-out' | 'rate-limited' | 'no-subscription' | 'server'

function classifyAgyFailure(output: string): AgyFailureKind | null {
  // Structured `AGY_ERROR: {…}` diagnostics outrank prose.
  for (const line of output.split('\n')) {
    const index = line.indexOf('AGY_ERROR:')
    if (index === -1) continue
    const payload = line.slice(index + 'AGY_ERROR:'.length).trim()
    if (!payload.startsWith('{')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(payload)
    } catch {
      continue
    }
    if (!isRecord(parsed)) continue
    const status =
      typeof parsed['status'] === 'string' ? parsed['status'].toUpperCase() : ''
    const code = typeof parsed['error_code'] === 'number' ? parsed['error_code'] : null
    if (status === 'UNAUTHENTICATED' || code === 401) return 'signed-out'
    if (status === 'PERMISSION_DENIED' || code === 403) return 'no-subscription'
    if (status === 'RESOURCE_EXHAUSTED' || code === 429) return 'rate-limited'
    if (code !== null && code >= 500 && code < 600) return 'server'
  }
  const lowered = output.toLowerCase()
  if (AGY_SIGNED_OUT_PHRASES.some((phrase) => lowered.includes(phrase))) return 'signed-out'
  return null
}

/** One bounded line of agy's error text, safe to show (Orca's formatAgyErrorForDisplay). */
function formatAgyErrorForDisplay(text: string): string | null {
  const line = text
    .replace(ASCII_CONTROLS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(^|[\s@])[^\s@]+@[^\s@]+\.[^\s@]+/g, '$1[email]')
    .replace(/[\w-]{32,}/g, '[redacted]')
  if (!line) return null
  const chars = Array.from(line)
  if (chars.length <= 160) return line
  return `${chars.slice(0, 159).join('').trimEnd()}…`
}

/** agy 1.4.2 prints this after opening a browser OAuth page, then waits up to 60s for it. */
function agyStderrShowsInteractiveSignIn(stderr: string): boolean {
  return stderr.includes('Authentication required. Please visit the URL')
}

// --- summary windows + the read ---------------------------------------------

const AGY_GEMINI_BUCKET_ID_RE = /^gemini(?:-|$)/i
const AGY_GEMINI_GROUP_NAME_RE = /^gemini\b/i

function isAgyPrimaryBucket(bucket: AgyUsageBucket): boolean {
  return bucket.id
    ? AGY_GEMINI_BUCKET_ID_RE.test(bucket.id)
    : AGY_GEMINI_GROUP_NAME_RE.test(bucket.group)
}

function mostConstrainedAgyBucket(buckets: AgyUsageBucket[]): AgyUsageBucket | null {
  let best: AgyUsageBucket | null = null
  for (const bucket of buckets) {
    if (!best || bucket.usedPercent > best.usedPercent) best = bucket
  }
  return best
}

/**
 * Buckets onto Manta's window list: the primary (Gemini) pool's most
 * constrained 5h and weekly buckets stand as the headline windows
 * (Orca's session/weekly rollups — a single-pool account rolls up
 * over all its buckets), and every bucket follows as a named
 * bucket window carrying its pool group and window length, so the
 * details form lists each pool while the roster headline stays on
 * the primary pool. A bucket is SCOPED only while a primary pool
 * exists beside it (batch BK; Orca's isAntigravitySecondaryBucket):
 * a third-party-only account's buckets are its primary pool, and
 * marking them scoped would exile them from every headline.
 */
function antigravityWindows(buckets: AgyUsageBucket[]): UsageWindow[] {
  const primary = buckets.filter(isAgyPrimaryBucket)
  const hasPrimary = primary.length > 0
  const summaryPool = hasPrimary ? primary : buckets
  const sessionPick = mostConstrainedAgyBucket(
    summaryPool.filter((bucket) => bucket.windowMinutes === AGY_SESSION_WINDOW_MINUTES)
  )
  const weeklyPick = mostConstrainedAgyBucket(
    summaryPool.filter((bucket) => bucket.windowMinutes === AGY_WEEKLY_WINDOW_MINUTES)
  )
  const toWindow = (bucket: AgyUsageBucket, label: string, scoped: boolean): UsageWindow => ({
    label,
    usedPercent: bucket.usedPercent,
    resetsAt: bucket.resetsAt !== null ? new Date(bucket.resetsAt).toISOString() : null,
    status: null,
    scoped
  })
  const windows: UsageWindow[] = []
  if (sessionPick) {
    windows.push({ ...toWindow(sessionPick, t('5時間'), false), windowMinutes: sessionPick.windowMinutes })
  }
  if (weeklyPick) {
    windows.push({ ...toWindow(weeklyPick, t('週間'), false), windowMinutes: weeklyPick.windowMinutes })
  }
  // EVERY bucket rides as its own window (batch BK): Orca keeps
  // buckets first-class beside the rollups — the strip's grouped
  // form and the compact headline's pool label both read them, and
  // the surfaces that list sections drop the rollups the buckets
  // duplicate (shared/usage-strip's usageWindowSections, Orca's
  // getUsageWindowSections rule). Folding the picks away (the
  // batch BD shape) left the strip's headline on a nameless
  // rollup where Orca's stands on the bucket itself.
  for (const bucket of buckets) {
    windows.push({
      ...toWindow(bucket, bucket.name, hasPrimary && !isAgyPrimaryBucket(bucket)),
      group: bucket.group,
      windowMinutes: bucket.windowMinutes
    })
  }
  return windows
}

async function readAntigravityUsage(account: string, force: boolean): Promise<AccountUsage> {
  const base: Omit<AccountUsage, 'source' | 'windows' | 'error'> = {
    provider: 'antigravity',
    account,
    readAt: new Date().toISOString(),
    plan: null,
    resetCredits: null,
    resetCreditExpiresAt: null,
    creditBalance: null,
    spendBalance: null
  }
  const unavailable = (error: string): AccountUsage => ({
    ...base,
    source: 'unavailable',
    windows: [],
    error
  })
  const failed = (error: string): AccountUsage => ({
    ...base,
    source: 'error',
    windows: [],
    error
  })
  const key = accountKey('antigravity', account)
  if (agyUnsupportedAccounts.has(key)) {
    return unavailable(t('この agy は /usage をコマンドとして扱えないため、クォータを消費しないよう読み取りを止めました。agy を更新して Manta を再起動してください。'))
  }
  if (agySignInHoldAccounts.has(key)) {
    if (!force) {
      return unavailable(t('agy でサインインしてから、使用量を更新してください。'))
    }
    agySignInHoldAccounts.delete(key)
  }
  // The presence gate (batch AB's stores, via the login status):
  // a signed-out account never spawns agy — a spawn could open a
  // browser sign-in or a keychain prompt.
  const status = await getLoginStatus('antigravity', account)
  if (!status.loggedIn) {
    return unavailable(t('Antigravity の使用量は取得できません。agy でサインインすると、このアカウントのクォータを表示できます。'))
  }
  const binary = resolveAgentBinary('antigravity')
  if (!binary) {
    return failed(t('Antigravity CLI（agy）がこの Mac に見つかりません。'))
  }
  // The probe env: the host environment + configured proxy under
  // the account pinning (HOME = the account folder), the same
  // shape a session launch carries.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...getProxyEnvironment(),
    PATH: spawnPath(),
    ...accountEnv('antigravity', account)
  }
  const version = await agyVersionSupported(binary, env)
  if (!version.supported) {
    return unavailable(
      version.version !== null
        ? t('Antigravity の使用量には agy {minimum} 以降が必要です（検出：{found}）。agy を更新するとクォータを表示できます。', { minimum: AGY_MIN_USAGE_VERSION, found: version.version })
        : t('Antigravity の使用量は取得できません。agy のバージョンを確認できませんでした。agy {minimum} 以降に更新してください。', { minimum: AGY_MIN_USAGE_VERSION })
    )
  }
  const result = await runAgyProcess(binary, AGY_USAGE_ARGS, env, AGY_USAGE_TIMEOUT_MS)
  if (result.spawnError) {
    return failed(t('Antigravity の使用量は取得できません。agy を起動できませんでした：{error}', { error: result.spawnError }))
  }
  const reading = parseAgyUsageStdout(result.stdout)
  // A valid reading wins over model-turn evidence; without one, a
  // billed turn proves this agy treats /usage as a prompt — latch
  // the account off rather than spend quota again.
  if (!reading && agyStdoutShowsModelTurn(result.stdout)) {
    agyUnsupportedAccounts.add(key)
    return unavailable(t('この agy は /usage をコマンドとして扱えないため、クォータを消費しないよう読み取りを止めました。agy を更新して Manta を再起動してください。'))
  }
  if (!reading && (result.timedOut || result.code !== 0) && agyStderrShowsInteractiveSignIn(result.stderr)) {
    agySignInHoldAccounts.add(key)
    return unavailable(t('agy でサインインしてから、使用量を更新してください。'))
  }
  if (result.timedOut) {
    return failed(t('Antigravity の使用量は取得できません。agy が時間内に応答しませんでした。'))
  }
  if (!reading) {
    const failure = classifyAgyFailure(`${result.stdout}\n${result.stderr}`)
    if (failure === 'signed-out') {
      return unavailable(t('Antigravity の使用量は取得できません。agy でサインインすると、このアカウントのクォータを表示できます。'))
    }
    if (failure === 'rate-limited') {
      return failed(t('Antigravity の使用量は今は取得できません。Antigravity の API がこのアカウントをレート制限しています。'))
    }
    if (failure === 'no-subscription') {
      return failed(t('Antigravity の使用量は取得できません。このアカウントには Antigravity のクォータが割り当てられていません。'))
    }
    if (failure === 'server') {
      return failed(t('Antigravity の使用量は今は取得できません。Antigravity の API がサーバーエラーを返しました。'))
    }
    const agyError = formatAgyErrorForDisplay(readAgyErrorEnvelope(result.stdout) ?? '')
    if (agyError) {
      return failed(t('Antigravity の使用量は取得できません。agy の報告：{message}', { message: agyError }))
    }
    return failed(t('Antigravity の使用量は取得できません。agy がクォータを報告しませんでした。'))
  }
  if (reading.buckets.length === 0) {
    return unavailable(t('Antigravity の使用量は取得できません。agy がこのアカウントのクォータを報告しませんでした。'))
  }
  return {
    ...base,
    source: 'live',
    windows: antigravityWindows(reading.buckets),
    error: null
  }
}

// ---------------------------------------------------------------------------

/**
 * The account's usage for the surfaces. Codex and Claude read live
 * (cached for a minute; `force` bypasses the cache); a Claude read
 * that cannot happen falls back to its recorded announcements.
 * Antigravity reads live through `agy /usage` (batch BD) with the
 * same cache discipline: only live readings are cached.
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
  if (provider === 'opencode-go') {
    return { provider, account, readAt: new Date().toISOString(), source: 'unavailable',
      windows: [], plan: null, resetCredits: null, resetCreditExpiresAt: null,
      creditBalance: null, spendBalance: null, error: null }
  }
  if (provider === 'antigravity') {
    const key = accountKey(provider, account)
    const hit = cache.get(key)
    if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.usage
    const usage = await readAntigravityUsage(account, force)
    if (usage.source === 'live') cache.set(key, { at: Date.now(), usage })
    return usage
  }
  const key = accountKey(provider, account)
  const hit = cache.get(key)
  if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.usage
  const usage = await readCodexUsage(account)
  cache.set(key, { at: Date.now(), usage })
  return usage
}

/** Test seam: drop the usage caches and the Antigravity latches (drivers run many accounts in one process). */
export function clearUsageCache(): void {
  cache.clear()
  agyUnsupportedAccounts.clear()
  agySignInHoldAccounts.clear()
  agyVersionCache.clear()
}
