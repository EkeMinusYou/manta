/**
 * Failure classification for bot chats (BENCHMARK §2, audit G8).
 *
 * A turn can fail for very different reasons — the account is signed
 * out, the provider's usage limit is hit, the CLI is not installed, the
 * process died — and the owner needs a different next step for each.
 * Orca types its failures the same way (its failure copy has separate
 * not-signed-in / usage-limit / CLI-missing wordings); Manta classifies
 * here, in main, and the renderer only renders the guidance for the
 * kind. Classification itself never retries a turn or switches an
 * account. What a classified usage limit DOES drive is the session
 * manager's auto-continue: the stopped work resumes after the reset
 * on the SAME account (sessions.ts). Orca's automatic account SWITCH
 * on usage limits builds on a global active-account pointer, which
 * Manta deliberately does not have (AGENTS.md invariants) — Manta
 * continues in place instead of switching.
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

// Anchored the way Orca's claude-limit-line.ts anchors them: the
// legacy line must BE the whole (trimmed) line, and a "hit your …
// limit" line must START with the words. These parsers are only for
// text a provider sent as a limit error — never for prose that merely
// mentions a limit — so matchUsageLimit applies them per line: a blob
// (an error string, a stderr tail) counts only when one of its lines
// is itself a limit line. An earlier unanchored form (plus an
// invented "usage limit reached|exceeded|hit" phrase) matched model
// prose summarising a limit and misclassified ordinary turns.
const LEGACY_LIMIT = /^Claude AI usage limit reached\|(\d{9,11})\s*$/i
const HIT_LIMIT = /^You(?:'|’)ve hit your (?:[\w-]+ )*limit\b/i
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
 * The text is scanned line by line and a line counts only when it IS
 * a limit line (see the anchoring note above); the reset is read from
 * that same line — a "resets …" phrase elsewhere in the blob is not
 * this stop's reset.
 */
export function matchUsageLimit(
  text: string,
  now: number = Date.now()
): { resetsAt?: number } | null {
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const legacy = LEGACY_LIMIT.exec(line)
    if (legacy) {
      const resetsAt = saneResetsAt(Number(legacy[1]) * 1000, now)
      return resetsAt ? { resetsAt } : {}
    }
    if (HIT_LIMIT.test(line)) {
      const parsed = limitResetAt(line, now)
      const resetsAt = parsed !== undefined ? saneResetsAt(parsed, now) : undefined
      return resetsAt ? { resetsAt } : {}
    }
  }
  return null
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
 * Classify a process that died mid-turn. A crash tail is not a
 * provider error channel: its lines are whatever the process printed
 * on the way down, so only the unambiguous shapes are trusted from
 * it — a whole-line usage-limit stop (anchored, see matchUsageLimit)
 * or a rate-limit shape. An auth-pattern match in a tail proves
 * nothing (a 401 in a stack trace, "refresh token" in a log line, the
 * CLI narrating a retry): it is demoted to the crash it rode in on,
 * with the tail itself as the detail the callers attach. Real auth
 * failures arrive on the providers' error channels, where
 * classifyFailureText applies in full; the account's judged login
 * status (auth.ts) is the other place sign-in health lives.
 */
export function classifyCrash(text: string): FailureInfo {
  const classified = classifyFailureText(text)
  if (classified.kind === 'unknown' || classified.kind === 'not_authenticated') {
    return { kind: 'crashed' }
  }
  return classified
}

// ---------------------------------------------------------------------------
// Antigravity (ACP) failure shapes.
//
// agy reports many failures not as prompt errors but as standalone
// "⚠ …" reply chunks that end the turn, and its prompt errors carry
// Google's own wordings. The patterns below are ported from Orca's
// antigravity dialect and its helpers (Orca is MIT; see
// acp-dialects/antigravity-dialect.ts, antigravity-quota-notice.ts,
// antigravity-executor-error.ts and provider-reset-wait.ts in Orca's
// repo): only chunks that are wholly one of agy's notices count —
// model prose that merely mentions a quota is the reply, not a
// failure.
// ---------------------------------------------------------------------------

/**
 * The wait a notice names after a reset lead ("Resets in 2h30m0s",
 * "Please retry in 5 minutes"), in ms; undefined when it names none.
 * Ported from Orca's provider-reset-wait.ts.
 */
const RESET_LEAD_RELATIVE = /\b(?:resets? (?:in|after)|retry in)\s+/i
const RESET_PART =
  /^(\d{1,9}(?:\.\d{1,12})?)\s*(milliseconds?|ms|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])(?:\s*,)?(?:\s*and)?\s*/i
const RESET_UNIT_MS: Record<string, number> = {
  ms: 1,
  d: 86_400_000,
  h: 3_600_000,
  m: 60_000,
  s: 1_000
}

function resetUnitMs(unit: string): number {
  const lower = unit.toLowerCase()
  if (lower === 'ms' || lower.startsWith('milli')) return RESET_UNIT_MS['ms']!
  if (lower.startsWith('mi') || lower === 'm') return RESET_UNIT_MS['m']!
  return RESET_UNIT_MS[lower[0]!]!
}

export function relativeResetWaitMs(text: string): number | undefined {
  const lead = RESET_LEAD_RELATIVE.exec(text)
  if (!lead) return undefined
  let rest = text.slice(lead.index + lead[0].length)
  let total = 0
  let parts = 0
  for (let part = RESET_PART.exec(rest); part && parts < 6; part = RESET_PART.exec(rest)) {
    total += Number(part[1]) * resetUnitMs(part[2]!)
    parts += 1
    rest = rest.slice(part[0].length)
  }
  return parts > 0 && Number.isFinite(total) && total > 0 ? total : undefined
}

/** Words that say an Antigravity account or model ran out of quota (Orca's ANTIGRAVITY_QUOTA_WORDS). */
const AGY_QUOTA_WORDS =
  /individual quota reached|exhausted your (?:quota|capacity) on this model|RESOURCE_EXHAUSTED|exceeded your current quota|quota exceeded for|usage limit reached/i

/**
 * Whether a text is an agy quota stop, and the reset it names when it
 * names one: agy names relative waits ("Resets in 2h30m0s"), made
 * absolute against `now`. Null when the text names no quota.
 */
export function matchAgyQuota(
  text: string,
  now: number = Date.now()
): { resetsAt?: number } | null {
  if (!AGY_QUOTA_WORDS.test(text)) return null
  const wait = relativeResetWaitMs(text)
  if (wait === undefined) return {}
  const resetsAt = saneResetsAt(now + wait, now)
  return resetsAt ? { resetsAt } : {}
}

// agy's own quota notice lines, e.g. "⚠ Individual quota reached.
// Please upgrade your subscription to increase your limits. Resets in
// 2h30m0s." Only these leads are agy's; a longer chunk is the model's.
const AGY_QUOTA_NOTICE_LEAD =
  /^\u26a0 (?:Individual quota reached|You have exhausted your (?:quota|capacity) on this model)\b/
const AGY_NOTICE_MAX_LENGTH = 2_048
const BLANK_LINE = /\r?\n[ \t]*\r?\n/
const AGY_RPC_STATUS_NOTICE =
  /^\u26a0 (?:CANCELLED|UNKNOWN|INVALID_ARGUMENT|DEADLINE_EXCEEDED|NOT_FOUND|ALREADY_EXISTS|PERMISSION_DENIED|RESOURCE_EXHAUSTED|FAILED_PRECONDITION|ABORTED|OUT_OF_RANGE|UNIMPLEMENTED|INTERNAL|UNAVAILABLE|DATA_LOSS|UNAUTHENTICATED) \(code (?:[45]\d{2}|[1-9]|1[0-6])\)(?::(?: |$|\r?\n)|$)/
const AGY_EXECUTOR_NOTICE =
  /^\u26a0 (?:(?:agent executor error|failed to construct executor|request failed \(code [45]\d{2}\)|request failed with status [45]\d{2}):(?: |$|\r?\n)|request failed with empty body \(code [45]\d{2}\)$)/
const AGY_EXECUTOR_API_ERROR =
  /^(\u26a0 agent executor error: [^\n]*?Error (\d{3}), Message: ([^\n]*?)), Status: ([A-Z_]+)(?:, Details: ([^\n]*))?$/
const AGY_TURN_FAILURE_NOTICE =
  /^(?:API key not valid\. Please pass a valid API key\.|Agent execution error: failed to create Gemini client: [^\n]*|Agent connection was lost and could not be re-established: Failed to rebuild agent: [\s\S]*)$/

/**
 * Whether a reply chunk is wholly one of agy's failure notices (a
 * quota stop, a Google RPC / executor failure, or one of the dialect's
 * turn-failure lines), as opposed to the model's own prose.
 */
export function isAgyFailureNotice(text: string): boolean {
  if (text.length > 16_384) return false
  const notice = text.trim()
  if (AGY_QUOTA_NOTICE_LEAD.test(notice)) {
    return text.length <= AGY_NOTICE_MAX_LENGTH && !notice.includes('\n')
  }
  if (!notice.startsWith('\u26a0 ') || BLANK_LINE.test(notice)) {
    return AGY_TURN_FAILURE_NOTICE.test(notice)
  }
  return (
    AGY_RPC_STATUS_NOTICE.test(notice) ||
    AGY_EXECUTOR_NOTICE.test(notice) ||
    AGY_TURN_FAILURE_NOTICE.test(notice)
  )
}

/**
 * Classify a chunk already known to be an agy failure notice: the
 * human message (Google's own sentence for an executor API error, the
 * notice itself otherwise) and its failure kind — a quota when the
 * notice names one, else whatever the shared classifier reads.
 */
export function classifyAgyNotice(
  text: string,
  now: number = Date.now()
): { message: string; failure: FailureInfo } {
  const notice = text.trim()
  const quota = matchAgyQuota(notice, now)
  if (quota) {
    return {
      message: notice.replace(/^\u26a0\s*/, ''),
      failure: {
        kind: 'usage_limit',
        ...(quota.resetsAt ? { resetsAt: new Date(quota.resetsAt).toISOString() } : {})
      }
    }
  }
  const apiError = AGY_EXECUTOR_API_ERROR.exec(notice)
  if (apiError) {
    const sentence = apiError[3]!.trim()
    return {
      message: sentence || notice,
      failure: { ...classifyFailureText(notice), detail: notice }
    }
  }
  return { message: notice.replace(/^\u26a0\s*/, ''), failure: classifyFailureText(notice) }
}

// agy drops a session it cannot rebuild (and for a few other shapes);
// the dialect's sessionLost / sessionLostNotice tests, as one text
// predicate the ACP session applies to prompt-error words and to
// failure notices alike.
const AGY_MISSING_PLAN_MODEL =
  /^(?:\u26a0 )?failed to construct executor: plan model not specified(?:; you must specify a valid model)?$/
const AGY_UNKNOWN_PLACEHOLDER_MODEL = /\bunknown model key MODEL_PLACEHOLDER_[A-Za-z0-9_]+\b/

/** Whether a text says the ACP session it names is gone and must be reopened fresh. */
export function isAgySessionLostText(text: string, sessionId: string | null): boolean {
  if (sessionId && text.includes(`Session not found: ${sessionId}`)) return true
  if (text.includes('Failed to rebuild agent: ')) return true
  if (AGY_UNKNOWN_PLACEHOLDER_MODEL.test(text)) return true
  if (AGY_MISSING_PLAN_MODEL.test(text.trim())) return true
  return (
    text.includes('Corrupted thought signature') &&
    /\b(?:INVALID_ARGUMENT|code 400|Error 400)\b/.test(text)
  )
}
