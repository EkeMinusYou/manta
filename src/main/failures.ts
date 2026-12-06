/**
 * Failure classification for bot chats (BENCHMARK §2, audit G8).
 *
 * A turn can fail for very different reasons — the account is signed
 * out, the provider's usage limit is hit, the CLI is not installed, the
 * process died — and the owner needs a different next step for each.
 * Orca types its failures the same way (its failure copy has separate
 * not-signed-in / usage-limit / CLI-missing wordings); Manta classifies
 * here, in main, and the renderer only renders the guidance for the
 * kind. Classification is detection only: nothing here retries a turn
 * or switches an account. Orca's automatic account switch on usage
 * limits builds on a global active-account pointer, which Manta
 * deliberately does not have (AGENTS.md invariants) — the Manta answer
 * is to say what happened and point at the manual account switcher.
 *
 * Patterns are conservative and evidence-based (see the table in
 * failure-guidance-result.md): a text that matches nothing stays
 * `unknown` rather than earning guidance it may not deserve.
 */

export type FailureKind =
  | 'not_authenticated'
  | 'usage_limit'
  | 'rate_limit'
  | 'cli_missing'
  | 'crashed'
  | 'unknown'

export interface FailureInfo {
  kind: FailureKind
  /** ISO timestamp of when a usage limit resets, when the failure text carried one. */
  resetsAt?: string
  /**
   * Extra detail for the chat's expandable view — a crashed process's
   * stderr tail. The journal keeps it inline in the system line's text;
   * only the live chat splits it out.
   */
  detail?: string
}

export const FAILURE_KINDS: readonly FailureKind[] = [
  'not_authenticated',
  'usage_limit',
  'rate_limit',
  'cli_missing',
  'crashed',
  'unknown'
]

/**
 * A reset time worth reporting, as epoch ms: finite, positive, and no
 * more than a month out (Orca's usageLimitResetsAt applies the same
 * bound — past that, a "reset" is not one a person waits for).
 */
const MAX_RESET_WAIT_MS = 31 * 24 * 60 * 60 * 1000

function saneResetsAt(value: number, now: number): number | undefined {
  return Number.isFinite(value) && value > 0 && value - now <= MAX_RESET_WAIT_MS
    ? value
    : undefined
}

// ---------------------------------------------------------------------------
// Usage-limit detection and reset extraction.
//
// The Claude shapes are the CLI's own limit lines, as captured from the
// real CLI (Orca's claude-limit-line.ts, which Manta mirrors): the
// legacy "Claude AI usage limit reached|<epoch s>", and "You've hit
// your session limit · resets 3pm (America/New_York)", whose reset is a
// time of day within a day, or "Nov 20, 3pm" with a date. Codex's limit
// error belongs to the same "hit your … limit" family and names its
// reset after "try again at" instead of "resets".
// ---------------------------------------------------------------------------

const LEGACY_LIMIT = /Claude AI usage limit reached\|(\d{9,11})\b/i
const HIT_LIMIT = /you(?:'|’)ve (?:hit|reached) your (?:[\w-]+ )*limit\b/i
const USAGE_LIMIT_PHRASE = /usage limit (?:reached|exceeded|hit)\b/i
const RESET_LEAD =
  /\b(?:resets|try again at)\s+(?:([A-Z][a-z]{2}) (\d{1,2}), (?:(\d{4}), )?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([^)]+)\))?/i
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_MS = 24 * 60 * 60 * 1000

type WallClock = { year: number; month: number; day: number; hour: number; minute: number }

/** The wall clock in `zone` (undefined: this machine's) at `epoch`; undefined for an unknown zone. */
function zonedDate(epoch: number, zone: string | undefined): WallClock | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric'
    }).formatToParts(epoch)
    const part = (type: string): number =>
      Number(parts.find((entry) => entry.type === type)?.value)
    return {
      year: part('year'),
      month: part('month') - 1,
      day: part('day'),
      hour: part('hour'),
      minute: part('minute')
    }
  } catch {
    return undefined
  }
}

/** The epoch whose wall clock in `zone` is `clock`, corrected for the zone's offset there. */
function zonedEpoch(clock: WallClock, zone: string | undefined): number | undefined {
  const target = Date.UTC(clock.year, clock.month, clock.day, clock.hour, clock.minute)
  let epoch = target
  for (let pass = 0; pass < 2; pass += 1) {
    const seen = zonedDate(epoch, zone)
    if (!seen) return undefined
    epoch += target - Date.UTC(seen.year, seen.month, seen.day, seen.hour, seen.minute)
  }
  return epoch
}

function nextDay(date: WallClock, hour: number, minute: number): WallClock {
  const next = new Date(Date.UTC(date.year, date.month, date.day) + DAY_MS)
  return {
    year: next.getUTCFullYear(),
    month: next.getUTCMonth(),
    day: next.getUTCDate(),
    hour,
    minute
  }
}

/**
 * The reset named in a limit line, as epoch ms: read in the zone the
 * line names, else this machine's (the CLI's own). A time alone is its
 * next occurrence; a date is read as written.
 */
function limitResetAt(text: string, now: number): number | undefined {
  const match = RESET_LEAD.exec(text)
  if (!match) return undefined
  const [, monthName, dayText, yearText, hourText, minuteText, meridiem, zone] = match
  const hour = (Number(hourText) % 12) + (meridiem?.toLowerCase() === 'pm' ? 12 : 0)
  const minute = minuteText ? Number(minuteText) : 0
  if (hour > 23 || minute > 59) return undefined
  const today = zonedDate(now, zone)
  if (!today) return undefined
  if (!monthName) {
    const at = zonedEpoch({ ...today, hour, minute }, zone)
    if (at === undefined) return undefined
    return at > now ? at : zonedEpoch(nextDay(today, hour, minute), zone)
  }
  const month = MONTHS.indexOf(monthName.toLowerCase())
  if (month === -1) return undefined
  const year = yearText ? Number(yearText) : today.year
  return zonedEpoch({ year, month, day: Number(dayText), hour, minute }, zone)
}

/**
 * Whether a failure text is a usage-limit stop, and the reset it names
 * (epoch ms) when it names one. Null when the text is not a limit line.
 */
export function matchUsageLimit(
  text: string,
  now: number = Date.now()
): { resetsAt?: number } | null {
  const legacy = LEGACY_LIMIT.exec(text)
  if (legacy) {
    const resetsAt = saneResetsAt(Number(legacy[1]) * 1000, now)
    return resetsAt ? { resetsAt } : {}
  }
  if (!HIT_LIMIT.test(text) && !USAGE_LIMIT_PHRASE.test(text)) return null
  const parsed = limitResetAt(text, now)
  const resetsAt = parsed !== undefined ? saneResetsAt(parsed, now) : undefined
  return resetsAt ? { resetsAt } : {}
}

// ---------------------------------------------------------------------------
// Text classification. Order matters: the usage-limit family is checked
// first (its lines are the most specific), then sign-in failures, then
// transient rate limiting. Anything else is unknown.
// ---------------------------------------------------------------------------

const AUTH_PATTERNS: readonly RegExp[] = [
  /not logged in/i,
  /please run \/login/i,
  /authentication_failed/,
  /authentication_error/,
  /invalid api key/i,
  /oauth token[^.\n]*expir/i,
  /\b401\b/,
  /unauthori[sz]ed/i,
  /unauthenticated/i,
  /missing bearer/i,
  /refresh token/i
]

const RATE_PATTERNS: readonly RegExp[] = [
  /\b429\b/,
  /rate_limit_error/,
  /rate limit/i,
  /too many requests/i,
  /overloaded/i
]

/**
 * Classify a turn failure from the text the provider (or the host)
 * reported: a Claude error result, a Codex error / turn.failed message,
 * or a process's last stderr. Purely textual — process-level facts
 * (spawn ENOENT, exit codes) are layered on by the callers below.
 */
export function classifyFailureText(text: string): FailureInfo {
  const limit = matchUsageLimit(text)
  if (limit) {
    return {
      kind: 'usage_limit',
      ...(limit.resetsAt ? { resetsAt: new Date(limit.resetsAt).toISOString() } : {})
    }
  }
  if (AUTH_PATTERNS.some((pattern) => pattern.test(text))) {
    return { kind: 'not_authenticated' }
  }
  if (RATE_PATTERNS.some((pattern) => pattern.test(text))) {
    return { kind: 'rate_limit' }
  }
  return { kind: 'unknown' }
}

/**
 * Classify a spawn failure (the child process 'error' event). A missing
 * binary is the one structural fact this event proves; anything else
 * falls back to whatever the error's text classifies as.
 */
export function classifySpawnError(err: unknown): FailureInfo {
  const code = (err as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOENT') return { kind: 'cli_missing' }
  return classifyFailureText(err instanceof Error ? err.message : String(err))
}

/**
 * Classify a process that died mid-turn: its last output may itself
 * name the real cause (a limit line or an auth failure printed on the
 * way down), and only when it names nothing is the failure the crash.
 */
export function classifyCrash(text: string): FailureInfo {
  const classified = classifyFailureText(text)
  return classified.kind === 'unknown' ? { kind: 'crashed' } : classified
}
