/**
 * Look around （見回り）: a bot's built-in read-only patrol (batch BG; a port
 * of Orca's `shared/bots/bot-look-around.ts`, BE audit §C-1). On a daytime
 * cadence the bot wakes in its own conversation, reads its world, and
 * leaves next-action suggestions in the panel's Up next （提案） section.
 * Only claude-code and codex bots look around: the patrol's read-only
 * holding is enforced at each agent's tool layer, and the antigravity
 * (ACP) session has no equivalent gate, so its bots never get the row,
 * the page, or a run.
 *
 * The setting lives on the bot record beside its other settings; a bot
 * with no stored setting gets the defaults (on, every 4 hours, weekdays
 * only), exactly as Orca treats an absent setting.
 */
import type { BotAgentKind } from './bot-agent-default'

export const LOOK_AROUND_AGENTS: readonly BotAgentKind[] = ['claude-code', 'codex']

export function lookAroundSupported(agent: BotAgentKind): boolean {
  return LOOK_AROUND_AGENTS.includes(agent)
}

export const LOOK_AROUND_EVERY_CHOICES = [
  'every-4h',
  'every-2h',
  'twice-daily',
  'mornings'
] as const
export type LookAroundEvery = (typeof LOOK_AROUND_EVERY_CHOICES)[number]

/** The local hours each cadence looks at. Daytime only: a look is meant to
 *  find work waiting while its owner is around, never to run at night. */
export const LOOK_AROUND_EVERY: Record<LookAroundEvery, readonly number[]> = {
  'every-4h': [8, 12, 16, 20],
  'every-2h': [8, 10, 12, 14, 16, 18, 20],
  'twice-daily': [8, 13],
  mornings: [8]
}

/** Each preset as the CLI's change line says it (the surfaces use the
 *  i18n catalog's own labels). */
export const LOOK_AROUND_EVERY_LABELS: Record<LookAroundEvery, string> = {
  'every-4h': 'Every 4 hours, 8 AM to 8 PM',
  'every-2h': 'Every 2 hours, 8 AM to 8 PM',
  'twice-daily': 'Twice a day, 8 AM and 1 PM',
  mornings: 'Each morning at 8 AM'
}

/** The longest focus text a look prompt carries. */
export const LOOK_AROUND_FOCUS_MAX_LENGTH = 500

export interface BotLookAround {
  on: boolean
  every: LookAroundEvery
  weekdaysOnly: boolean
  focus: string
  /**
   * When looking around was last switched on, or its setting first
   * saved. A scheduled slot before it never fires: a bot whose setting
   * was off, or whose focus was just rewritten, is not chased for the
   * looks it "missed".
   */
  since?: number
}

export const LOOK_AROUND_DEFAULTS: BotLookAround = {
  on: true,
  every: 'every-4h',
  weekdaysOnly: true,
  focus: ''
}

/** A bot's look-around setting with the defaults applied. */
export function botLookAround(bot: { lookAround?: BotLookAround }): BotLookAround {
  return bot.lookAround ?? LOOK_AROUND_DEFAULTS
}

/** The patched setting; turning looks on stamps `since` (see BotLookAround). */
export function patchLookAround(
  current: BotLookAround,
  patch: Partial<BotLookAround>,
  now: number
): BotLookAround {
  const next = { ...current, ...patch }
  if (patch.on === true && current.on !== true) next.since = now
  return next
}

/** The setting as a cron string in the automation occurrence grammar, so
 *  the patrol's due/next computation reuses schedule-occurrences.ts. */
export function lookAroundSchedule(setting: BotLookAround): string {
  const hours = LOOK_AROUND_EVERY[setting.every].join(',')
  return setting.weekdaysOnly ? `0 ${hours} * * 1-5` : `0 ${hours} * * *`
}

/** The gap between a cadence's first two slots: how long after a bot's
 *  first conversation its first look may run. A once-a-day cadence has
 *  no second slot, so a whole day. */
export function lookAroundIntervalMs(setting: BotLookAround): number {
  const hours = LOOK_AROUND_EVERY[setting.every]
  return hours.length > 1 ? (hours[1]! - hours[0]!) * 3_600_000 : 24 * 3_600_000
}

// ─── Suggestions ─────────────────────────────────────────────────────

/** One suggestion a look left: a title, why it matters, and the message
 *  starting it puts in the bot's message box. */
export interface Suggestion {
  id: string
  title: string
  why: string
  ask: string
  link?: string
  /** Read from the link's host, for its mark and label. */
  source?: SuggestionSource
  createdAt: number
}

export const SUGGESTION_LIMITS = {
  title: 80,
  why: 400,
  ask: 2000,
  /** The most one look may suggest. */
  perRun: 5,
  /** The most the Up next section shows. */
  shown: 3
} as const

/** Where a suggestion's link points, shown as its source icon. Read
 *  from the link's host alone (Orca's rule): a bot's reading produces
 *  links to these hosts, and any other host simply has no source. */
export const SUGGESTION_SOURCES = ['slack', 'linear', 'github'] as const
export type SuggestionSource = (typeof SUGGESTION_SOURCES)[number]

export function suggestionSource(link: string | undefined): SuggestionSource | undefined {
  if (!link) return undefined
  try {
    const host = new URL(link).hostname
    if (host === 'slack.com' || host.endsWith('.slack.com')) return 'slack'
    if (host === 'linear.app' || host.endsWith('.linear.app')) return 'linear'
    return host === 'github.com' || host.endsWith('.github.com') ? 'github' : undefined
  } catch {
    return undefined
  }
}

/** A link whose userinfo or query could carry a credential is never
 *  stored or shown: it would sit in the state file and the panel. */
const SECRET_SHAPE =
  /\b(sk-[\w-]{8,}|sk-ant-[\w-]{8,}|xox[abprse]-[\w-]{8,}|xapp-[\w-]{8,}|gh[opsu]_[\w]{8,}|github_pat_\w{8,}|AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|tvly-[\w-]{8,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/

/** Credential-shaped query or fragment names a link could carry, e.g. `?access_token=`. */
const CREDENTIAL_PARAM =
  /token|secret|passw|api[_-]?key|access[_-]?key|signature|^sig$|auth|credential|session/i

/** A link that names a credential in its text, or in a query or fragment parameter. */
export function linkCarriesCredential(link: string): boolean {
  if (containsSecretLike(link)) return true
  try {
    const url = new URL(link)
    const names = [
      ...url.searchParams.keys(),
      ...new URLSearchParams(url.hash.replace(/^#/, '')).keys()
    ]
    return (
      url.username !== '' ||
      url.password !== '' ||
      names.some((name) => CREDENTIAL_PARAM.test(name))
    )
  } catch {
    return true
  }
}

/** Whether a text reads as holding a secret (a key shape, or a secret
 *  word naming a value). Suggestions carrying one are refused whole:
 *  a look reads the owner's world, and its output must not become a
 *  place secrets collect. */
const SECRET_LINE =
  /\b(passwords?|passwd|passcodes?|pins?|api ?keys?|secrets?|tokens?|private ?keys?|cookies?|credentials?|authorization)\b.*?(:|=|\bis\b)\s*\S|\bbearer\s+\S/i

export function containsSecretLike(text: string): boolean {
  const words = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
  return SECRET_LINE.test(words) || SECRET_SHAPE.test(text)
}

/** A suggestion's identity: its link, normalized, else its title. The
 *  same waiting thing found again — under a reworded title, or a link
 *  that only gained tracking parameters — is the same suggestion. */
export function suggestionKey(title: string, link: string | undefined): string {
  const normalized = link ? normalizedLink(link) : null
  return normalized ? `link:${normalized}` : `title:${suggestionTitleKey(title)}`
}

export function suggestionTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** A link as the thing it names: lower case, no query or fragment, and
 *  no tail past a GitHub PR or issue number or a Linear issue key, so
 *  `…/pull/12/files#r1` and `…/pull/12` are one. Null for a non-URL. */
export function normalizedLink(link: string): string | null {
  try {
    const url = new URL(link)
    const parts = url.pathname.toLowerCase().split('/').filter(Boolean)
    const github = parts.findIndex((part) => part === 'pull' || part === 'issues')
    const linear = parts.indexOf('issue')
    const kept =
      github !== -1 && /^\d+$/.test(parts[github + 1] ?? '')
        ? parts.slice(0, github + 2)
        : linear !== -1 && parts[linear + 1]
          ? parts.slice(0, linear + 2)
          : parts
    return `${url.hostname.toLowerCase().replace(/^www\./, '')}/${kept.join('/')}`
  } catch {
    return null
  }
}

/** A short name for a suggestion's link: `repo#12` or `repo` for GitHub,
 *  the issue key for Linear, else the host. */
export function suggestionLinkLabel(link: string): string {
  try {
    const url = new URL(link)
    const parts = url.pathname.split('/').filter(Boolean)
    const github = /^(pull|issues)$/.test(parts[2] ?? '') && /^\d+$/.test(parts[3] ?? '')
    if (suggestionSource(link) === 'github' && parts[1]) {
      return github ? `${parts[1]}#${parts[3]}` : parts[1]
    }
    const linearIssue = parts.indexOf('issue')
    if (suggestionSource(link) === 'linear' && linearIssue !== -1 && parts[linearIssue + 1]) {
      return parts[linearIssue + 1]
    }
    return url.hostname.replace(/^www\./, '')
  } catch {
    return link
  }
}

/** Which day a look was, on the viewer's wall clock, for "Looked yesterday 4:12 PM". */
export function lookedDay(at: number, now: number): 'today' | 'yesterday' | 'earlier' {
  const startOfDay = (value: number) => {
    const date = new Date(value)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  }
  const day = startOfDay(at)
  const today = startOfDay(now)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  return day === today ? 'today' : day === yesterday.getTime() ? 'yesterday' : 'earlier'
}

/** One look run's record, as the state file keeps it. */
export interface LookRun {
  /** The run's conversation (thread) id; also the run's own id. */
  sessionId: string
  startedAt: number
  endedAt?: number
  /** The failure's message when the look ended in one. */
  error?: string
  /** Set when a usage limit ended the run: never a failure toward
   *  turning the patrol off, and no scheduled run starts before
   *  `resetsAt`, when known. `accountId` is the account the limit
   *  hit, where the bot's account is named. */
  usageLimited?: { resetsAt?: number; accountId?: string }
}

/** The Up next state a surface reads: the open suggestions plus the
 *  patrol's own pulse (running, last look, next look). */
export interface UpNextState {
  running: boolean
  runSessionId: string | null
  lastLookedAt: number | null
  tookMs: number | null
  lastSessionId: string | null
  error: string | null
  failure: boolean
  /** The last look was stopped by a usage limit (the surfaces show the
   *  stopped state, not the failure line). */
  limited: boolean
  seenAt: number
  nextAt: number | null
  dueNow: boolean
}
