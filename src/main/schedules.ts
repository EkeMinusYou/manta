import { t } from './i18n'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir, getBot, listBots, validateModelId, type BotDefinition } from './bots'
import { repairJsonlTail } from './journal'
import {
  buildAutomationRrule,
  cronHasPossibleOccurrence,
  isKnownTimeZone,
  latestAutomationOccurrenceAtOrBefore,
  nextAutomationOccurrenceAfter,
  parseSchedule,
  unknownTimeZoneMessage
} from './schedule-occurrences'
import type { SessionManager } from './sessions'

/**
 * Scheduled execution (BENCHMARK §5, DESIGN.md §8): a bot wakes on a
 * schedule and runs a saved prompt. The model follows Orca's
 * automations (skill-guides/orca-cli/references/automations.md):
 *
 * - Triggers are Orca's presets (hourly → `interval`, daily, weekdays,
 *   weekly, and a bot automation's one-shot `--once --by`) plus a
 *   `custom` expression in Orca's own dialect — a 5-field cron or an
 *   RRULE built from FREQ=HOURLY|DAILY|WEEKLY, BYDAY, BYHOUR, BYMINUTE
 *   — evaluated by the ported occurrence engine
 *   (schedule-occurrences.ts). Event triggers stay out: they are an
 *   Orca Cloud premise, which DESIGN.md §8 excludes.
 * - Each definition may name a timezone; its hours and days are then
 *   read on that wall clock (Orca stores a zone per automation and an
 *   owner-named zone holds on every host). No zone means the host's
 *   clock, which is what definitions saved before zones existed do.
 * - Missed runs follow Orca's local missed-run policy
 *   (`run_once_within_grace`, dispatch-refusal.ts /
 *   automation-trigger-runs.ts — local host behaviour, not Orca
 *   Cloud's offline queueing): when a slot is found due late — at
 *   startup, or on a tick after the machine slept — the LATEST missed
 *   occurrence is judged: within the grace window it fires, once;
 *   beyond it, one skipped-missed record is written and the schedule
 *   advances. The grace is per schedule (`missedRunGraceMinutes`,
 *   Orca's creation default 720), plus Orca's 2-minute late-start
 *   tolerance.
 * - A run executes in its own conversation thread (SessionManager
 *   .runScheduled), never in the bot's main conversation: Orca bot
 *   automations default to `--runs-in new`, a fresh conversation in
 *   the bot's home per run. The thread's journal lives under
 *   `threads/` in the bot folder and is reachable from the settings
 *   surface through the run history.
 * - Where the run's result goes is the definition's `resultsTo`
 *   (batch AH, AE #9; Orca's `--results-to`): 'chat' — the default,
 *   as in Orca — delivers the finished run's final text into the
 *   bot's main conversation as an attributed journal row (no new
 *   turn is started; a failed run delivers an attributed failure
 *   line), and 'none' delivers nothing. Orca's other destinations
 *   (thread / channel / linear) are connector surfaces, which
 *   Manta's no-relay invariant excludes.
 *
 * Everything lives in the bot's own folder:
 *
 * - `schedules.json` — the definitions, each with its runtime state
 *   (last run, next run), written atomically like bot.json.
 * - `schedule-runs.jsonl` — one appended line per finished or skipped
 *   firing: the durable run history behind the settings display.
 *
 * A paused bot's schedules do not fire: the slot is recorded as
 * skipped and consumed (a one-shot is disabled rather than ringing
 * late), as before.
 */

export type ScheduleTrigger =
  | { kind: 'interval'; everyMinutes: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  | { kind: 'weekly'; dayOfWeek: number; time: string }
  | { kind: 'once'; at: string }
  | { kind: 'custom'; expression: string }

export type ScheduleRunStatus =
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'skipped-paused'
  | 'skipped-missed'

/**
 * Who authored a schedule: the owner in Settings (the absent value —
 * every definition saved before origins existed, and every owner save
 * since), the bot itself through its CLI (batch I, D2: Orca's
 * chat-first automation creation), or an import (automations that
 * came over from another app, paused). Owner surfaces mark the
 * non-owner origins so a bot-made automation is never mistaken for
 * an owner-made one.
 */
export type ScheduleOrigin = 'owner' | 'bot' | 'import'

export interface ScheduleDefinition {
  id: string
  name: string
  prompt: string
  trigger: ScheduleTrigger
  enabled: boolean
  createdAt: string
  /** Who created the schedule; absent reads as 'owner'. */
  origin?: ScheduleOrigin
  /**
   * The IANA zone the trigger's hours and days are read in, when the
   * owner named one (Orca stores a timezone per automation; an
   * owner-named zone holds on every host). Absent: the host's clock —
   * the behaviour definitions saved before zones existed keep.
   */
  timezone?: string
  /**
   * How late a missed slot may be and still fire once (Orca's
   * missedRunGraceMinutes; its creation default is 720). Absent reads
   * as the default.
   */
  missedRunGraceMinutes?: number
  /**
   * The model this automation's runs use (docs item S5; Orca's
   * automation editor carries a model under Advanced). Absent or
   * null: the bot's own model, like any other conversation.
   */
  model?: string | null
  /**
   * Extra agent arguments for this automation's runs, as one string
   * (Orca's `extraAgentArgs` on the automation definition). Absent:
   * no extra arguments.
   */
  extraArgs?: string
  /**
   * Where a run's result is delivered (batch AH, AE #9; Orca's
   * `--results-to`): 'chat' posts it into the bot's main
   * conversation, 'none' posts it nowhere. Absent reads as 'chat',
   * Orca's default — definitions saved before the field existed
   * gain the delivery, which is BENCHMARK §5's criterion finally
   * made true.
   */
  resultsTo?: 'chat' | 'none'
  /** When the schedule last fired (or was skipped), ISO; null if never. */
  lastRunAt: string | null
  /** How that firing ended; 'running' while its turn is in flight. */
  lastRunStatus: ScheduleRunStatus | null
  /** The next firing time, recomputed whenever the state changes. */
  nextRunAt: string | null
  /** The conversation thread of the most recent run, when it has one. */
  lastThreadId?: string | null
  /**
   * Restart continuation guard (batch L, D7 extension): the firedAt
   * of the interrupted run this schedule has already re-fired once
   * after a restart. A run is continued at most once — if the
   * continuation itself dies with the app, it settles as interrupted
   * and is not re-fired again (Orca's resume-once rule).
   */
  restartContinuedFor?: string | null
}

/** The renderer's view of a schedule: the definition is the summary. */
export type ScheduleSummary = ScheduleDefinition

export interface ScheduleInput {
  /** An existing schedule's id to keep its runtime state; omit for new. */
  id?: string
  name: string
  prompt: string
  trigger: ScheduleTrigger
  enabled?: boolean
  /** The zone the trigger is read in; omit (or null) for the host's clock. */
  timezone?: string | null
  /** The missed-run grace in minutes; omit for Orca's default (720). */
  missedRunGraceMinutes?: number
  /**
   * The model the runs use; omit to keep the stored value on an edit,
   * null to clear back to the bot's model.
   */
  model?: string | null
  /**
   * Extra agent arguments as one string; omit to keep the stored
   * value on an edit, null (or empty) to clear.
   */
  extraArgs?: string | null
  /**
   * Where the runs' results are delivered; omit to keep the stored
   * value on an edit (the definition's own default is 'chat').
   */
  resultsTo?: 'chat' | 'none'
  /**
   * Who is creating the schedule (see ScheduleOrigin). An edit keeps
   * the stored origin — origins record creation, not the last save.
   */
  origin?: ScheduleOrigin
}

/** One finished or skipped firing, appended to schedule-runs.jsonl. */
export interface ScheduleRunRecord {
  scheduleId: string
  name: string
  /** When the slot came due (the firing or skip moment). */
  firedAt: string
  finishedAt?: string
  /**
   * How the firing ended. 'corrupt' is never stored: it is the
   * load-time marker loadScheduleRuns synthesises when the history
   * file holds lines this build cannot read (see the integrity
   * contract at loadScheduleRuns).
   */
  status: Exclude<ScheduleRunStatus, 'running'> | 'corrupt'
  detail?: string
  /** The conversation thread the run executed in, when it fired. */
  threadId?: string
  /** This record's run was a post-restart continuation (batch L). */
  restartContinuation?: boolean
  /**
   * On a continuation record: the `firedAt` of the interrupted run
   * it continues (#94 — the explicit resume source, so the pair
   * reads as one case in history instead of a bare failure and an
   * unrelated-looking run).
   */
  continuedFromFiredAt?: string
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
/** A prompt is one turn's instruction, not a document (workers' task cap). */
const PROMPT_MAX_LENGTH = 20_000
const NAME_MAX_LENGTH = 100
/** 30 days: the widest interval the form can mean. */
const INTERVAL_MAX_MINUTES = 30 * 24 * 60
/** How many run records a read returns (the newest ones). */
const RUNS_READ_CAP = 50
/** The scheduler's wake-up cadence; a firing lands within this of its slot. */
const TICK_MS = 15_000
/**
 * Orca's creation default for the missed-run grace
 * (automation-definition-operations.ts: `missedRunGraceMinutes ?? 720`).
 */
export const DEFAULT_MISSED_RUN_GRACE_MINUTES = 720
/**
 * Orca's late-start tolerance (dispatch-refusal.ts): a run this late
 * past its grace is still on time — the tolerance absorbs tick and
 * wake delays around the boundary.
 */
const LATE_START_TOLERANCE_MS = 2 * 60 * 1000

export function schedulesPath(botName: string): string {
  return join(botDir(botName), 'schedules.json')
}

export function scheduleRunsPath(botName: string): string {
  return join(botDir(botName), 'schedule-runs.jsonl')
}

function newScheduleId(): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const random = Math.floor(Math.random() * 0xffff)
    .toString(16)
    .padStart(4, '0')
  return `s-${stamp}-${random}`
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseTimeOfDay(time: string): { hours: number; minutes: number } {
  const [hours, minutes] = time.split(':').map((part) => Number(part))
  return { hours: hours ?? 0, minutes: minutes ?? 0 }
}

function normalizeTrigger(raw: unknown): ScheduleTrigger | null {
  if (!isRecordValue(raw)) return null
  switch (raw['kind']) {
    case 'interval': {
      const every = raw['everyMinutes']
      return typeof every === 'number' && Number.isInteger(every) && every >= 1
        ? { kind: 'interval', everyMinutes: every }
        : null
    }
    case 'daily': {
      const time = raw['time']
      return typeof time === 'string' && TIME_RE.test(time) ? { kind: 'daily', time } : null
    }
    case 'weekdays': {
      const time = raw['time']
      return typeof time === 'string' && TIME_RE.test(time) ? { kind: 'weekdays', time } : null
    }
    case 'weekly': {
      const time = raw['time']
      const day = raw['dayOfWeek']
      return typeof time === 'string' &&
        TIME_RE.test(time) &&
        typeof day === 'number' &&
        Number.isInteger(day) &&
        day >= 0 &&
        day <= 6
        ? { kind: 'weekly', dayOfWeek: day, time }
        : null
    }
    case 'once': {
      const at = raw['at']
      return typeof at === 'string' && !Number.isNaN(Date.parse(at))
        ? { kind: 'once', at: new Date(at).toISOString() }
        : null
    }
    case 'custom': {
      const expression = raw['expression']
      if (typeof expression !== 'string' || !expression.trim()) return null
      // Stored expressions are read under legacy cadence, not the
      // new-input gates (Orca's isRunnableAutomationSchedule): a rule
      // this build parses at all keeps running as stored.
      try {
        parseSchedule(expression)
      } catch {
        return null
      }
      return { kind: 'custom', expression: expression.trim() }
    }
    default:
      return null
  }
}

const RUN_STATUSES: readonly string[] = [
  'running',
  'done',
  'failed',
  'cancelled',
  'skipped-paused',
  'skipped-missed'
]

function normalizeSchedule(raw: unknown): ScheduleDefinition | null {
  if (!isRecordValue(raw)) return null
  const id = raw['id']
  const name = raw['name']
  const prompt = raw['prompt']
  const trigger = normalizeTrigger(raw['trigger'])
  if (typeof id !== 'string' || !id) return null
  if (typeof name !== 'string' || !name) return null
  if (typeof prompt !== 'string' || !prompt) return null
  if (!trigger) return null
  const lastRunStatus = raw['lastRunStatus']
  const timezone = raw['timezone']
  const grace = raw['missedRunGraceMinutes']
  const origin = raw['origin']
  return {
    id,
    name,
    prompt,
    trigger,
    enabled: raw['enabled'] !== false,
    createdAt: typeof raw['createdAt'] === 'string' ? raw['createdAt'] : '',
    ...(origin === 'bot' || origin === 'import' ? { origin } : {}),
    ...(typeof timezone === 'string' && timezone ? { timezone } : {}),
    ...(typeof grace === 'number' && Number.isInteger(grace) && grace >= 0
      ? { missedRunGraceMinutes: grace }
      : {}),
    ...(typeof raw['model'] === 'string' && raw['model'] ? { model: raw['model'] } : {}),
    ...(typeof raw['extraArgs'] === 'string' && raw['extraArgs']
      ? { extraArgs: raw['extraArgs'] }
      : {}),
    ...(raw['resultsTo'] === 'none' ? { resultsTo: 'none' as const } : {}),
    lastRunAt: typeof raw['lastRunAt'] === 'string' ? raw['lastRunAt'] : null,
    lastRunStatus:
      typeof lastRunStatus === 'string' && RUN_STATUSES.includes(lastRunStatus)
        ? (lastRunStatus as ScheduleRunStatus)
        : null,
    nextRunAt: typeof raw['nextRunAt'] === 'string' ? raw['nextRunAt'] : null,
    lastThreadId: typeof raw['lastThreadId'] === 'string' ? raw['lastThreadId'] : null,
    ...(typeof raw['restartContinuedFor'] === 'string' && raw['restartContinuedFor']
      ? { restartContinuedFor: raw['restartContinuedFor'] }
      : {})
  }
}

/** One bot's schedules, dressed for the cross-bot automations pane. */
export interface BotScheduleListing {
  botName: string
  schedule: ScheduleDefinition
}

/**
 * Every bot's schedules in one list (batch R; the global
 * Automations pane): the pane reads through this and writes through
 * the same per-bot functions it always used — the store stays
 * per-bot, only the view is global.
 */
export function listAllSchedules(botNames: readonly string[]): BotScheduleListing[] {
  const listings: BotScheduleListing[] = []
  for (const botName of botNames) {
    for (const schedule of listSchedules(botName)) {
      listings.push({ botName, schedule })
    }
  }
  return listings
}

/** One bot's run history, dressed for the cross-bot runs view. */
export interface BotScheduleRunListing {
  botName: string
  runs: ScheduleRunRecord[]
}

/**
 * Every bot's run history in one read (batch AV; the top-level
 * Automations view's 実行 tab): the same per-bot history files the
 * settings surface reads, grouped by bot — the view merges and
 * orders them, the store stays per-bot. Each bot's list is the
 * newest-last file order loadScheduleRuns returns, capped as there.
 */
export function listAllScheduleRuns(
  botNames: readonly string[]
): BotScheduleRunListing[] {
  return botNames.map((botName) => ({
    botName,
    runs: loadScheduleRuns(botName)
  }))
}

/** Read a bot's schedules; a missing or malformed file reads as none. */
export function listSchedules(botName: string): ScheduleDefinition[] {
  const path = schedulesPath(botName)
  if (!existsSync(path)) return []
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(parsed)) return []
    const schedules: ScheduleDefinition[] = []
    for (const entry of parsed) {
      const schedule = normalizeSchedule(entry)
      if (schedule && !schedules.some((s) => s.id === schedule.id)) {
        schedules.push(schedule)
      }
    }
    return schedules
  } catch {
    return []
  }
}

function writeSchedules(botName: string, schedules: ScheduleDefinition[]): void {
  writeJsonFileAtomic(schedulesPath(botName), schedules)
}

function validateTrigger(
  trigger: ScheduleTrigger,
  now: Date,
  carried = false
): ScheduleTrigger {
  const normalized = normalizeTrigger(trigger)
  if (!normalized) {
    throw new Error(
      'Invalid schedule trigger: use an interval in whole minutes, a daily/weekday/weekly time as HH:MM (weekly day 0–6, Sunday first), a one-shot datetime, or a custom expression (5-field cron, or an RRULE of FREQ=HOURLY|DAILY|WEEKLY with BYDAY/BYHOUR/BYMINUTE)'
    )
  }
  if (normalized.kind === 'interval' && normalized.everyMinutes > INTERVAL_MAX_MINUTES) {
    throw new Error(`Interval is too long: up to ${INTERVAL_MAX_MINUTES} minutes (30 days)`)
  }
  // `carried`: the trigger is byte-identical to the stored one it
  // edits — a definition being carried through a whole-list save,
  // not new input. The creation-time gates below (a one-shot still
  // in the future, the strict expression gate) judge what is being
  // CREATED; applying them to a carried definition made a fired
  // one-shot — disabled, its time past — poison every later save of
  // the bot's whole list (found in batch I: a bot's second timer
  // could never be added). Stored definitions are read under legacy
  // cadence everywhere else in this file (normalizeTrigger); the
  // save path now agrees. A changed trigger is new input and gates
  // in full.
  if (!carried && normalized.kind === 'once' && Date.parse(normalized.at) <= now.getTime()) {
    throw new Error('A one-shot schedule must be set in the future')
  }
  if (normalized.kind === 'custom' && !carried) {
    // New input passes Orca's stricter gate (its
    // getAutomationScheduleInputError): strict field parsing, a cron
    // that can actually occur, and no RRULE part the scheduler would
    // silently drop — what the owner wrote is what runs.
    let parsed: ReturnType<typeof parseSchedule>
    try {
      parsed = parseSchedule(normalized.expression, { strictInput: true })
    } catch {
      throw new Error(
        `Invalid schedule expression: ${normalized.expression} (use a 5-field cron, or an RRULE of FREQ=HOURLY|DAILY|WEEKLY with BYDAY/BYHOUR/BYMINUTE)`
      )
    }
    if (parsed.kind === 'cron' && !cronHasPossibleOccurrence(parsed, now.getTime())) {
      throw new Error(
        `Schedule expression can never occur: ${normalized.expression}`
      )
    }
    if (parsed.kind === 'rrule' && parsed.ignoredPart !== null) {
      throw new Error(
        `Schedule expression has a part the scheduler does not run: ${parsed.ignoredPart} (in ${normalized.expression})`
      )
    }
  }
  return normalized
}

/** A schedule input after validation, with its inherited fields resolved. */
interface ValidatedScheduleInput {
  name: string
  prompt: string
  trigger: ScheduleTrigger
  timezone?: string
  grace?: number
  origin?: ScheduleOrigin
  model?: string
  extraArgs?: string
  resultsTo?: 'chat' | 'none'
}

/** The widest extra-args string a schedule may carry (a launch line, not a script). */
const EXTRA_ARGS_MAX_LENGTH = 2000

/**
 * Validate one schedule input the way saving does (name, prompt,
 * trigger under the strict new-input gate, a known timezone, a sane
 * grace), resolving the fields an input may inherit from the stored
 * schedule it edits (`kept`): an omitted zone/grace keeps the stored
 * value; an explicit null zone clears back to the host's clock.
 * Throws the same errors setBotSchedules throws.
 */
function validateScheduleInput(
  input: ScheduleInput,
  kept: ScheduleDefinition | undefined,
  now: Date
): ValidatedScheduleInput {
  if (!input) throw new Error('Invalid schedule entry')
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > NAME_MAX_LENGTH) {
    throw new Error(`Invalid schedule name: up to ${NAME_MAX_LENGTH} characters`)
  }
  const prompt = typeof input.prompt === 'string' ? input.prompt : ''
  if (!prompt.trim()) throw new Error(`Schedule "${name}" needs a prompt`)
  if (prompt.length > PROMPT_MAX_LENGTH) {
    throw new Error(`Schedule prompt is too long: up to ${PROMPT_MAX_LENGTH} characters`)
  }
  const carried =
    kept !== undefined &&
    JSON.stringify(normalizeTrigger(input.trigger)) === JSON.stringify(kept.trigger)
  const trigger = validateTrigger(input.trigger, now, carried)
  const timezone =
    input.timezone === undefined ? kept?.timezone : (input.timezone ?? undefined)
  if (timezone !== undefined && !isKnownTimeZone(timezone)) {
    throw new Error(unknownTimeZoneMessage(timezone))
  }
  const grace =
    input.missedRunGraceMinutes === undefined
      ? kept?.missedRunGraceMinutes
      : input.missedRunGraceMinutes
  if (grace !== undefined && (!Number.isInteger(grace) || grace < 0)) {
    throw new Error('Missed-run grace must be a whole number of minutes, 0 or more')
  }
  // Origins record creation: a stored schedule keeps its origin
  // across every later save (Settings edits a bot-made automation
  // without adopting it); only a new schedule takes the input's.
  const origin = kept?.origin ?? input.origin
  if (origin !== undefined && origin !== 'owner' && origin !== 'bot' && origin !== 'import') {
    throw new Error(`Invalid schedule origin: ${String(origin)}`)
  }
  // The run's model and extra args inherit like the zone and grace:
  // an omitted field keeps the stored value, an explicit null (or an
  // empty args string) clears back to the plain launch.
  const model =
    input.model === undefined ? kept?.model : validateModelId(input.model)
  const extraArgsRaw =
    input.extraArgs === undefined ? kept?.extraArgs : (input.extraArgs ?? undefined)
  const extraArgs = extraArgsRaw?.trim() ? extraArgsRaw.trim() : undefined
  if (extraArgs !== undefined && extraArgs.length > EXTRA_ARGS_MAX_LENGTH) {
    throw new Error(
      `Schedule extra arguments are too long: up to ${EXTRA_ARGS_MAX_LENGTH} characters`
    )
  }
  // Results delivery inherits like the model: an omitted field
  // keeps the stored value; the stored default is Orca's 'chat'.
  const resultsTo = input.resultsTo === undefined ? kept?.resultsTo : input.resultsTo
  if (resultsTo !== undefined && resultsTo !== 'chat' && resultsTo !== 'none') {
    throw new Error(`Invalid results destination: ${String(resultsTo)}`)
  }
  return {
    name,
    prompt,
    trigger,
    ...(timezone !== undefined ? { timezone } : {}),
    ...(grace !== undefined ? { grace } : {}),
    ...(origin !== undefined ? { origin } : {}),
    ...(model ? { model } : {}),
    ...(extraArgs !== undefined ? { extraArgs } : {}),
    ...(resultsTo !== undefined ? { resultsTo } : {})
  }
}

/** The outcome of validating a schedule definition before saving it. */
export type SchedulePrecheckResult =
  | { ok: true; nextRunAt: string | null }
  | { ok: false; error: string }

/**
 * Precheck a schedule definition (the settings form's 検証）: the
 * same validation saving applies, plus the first firing the
 * definition would produce. Nothing is written. This is definition
 * validation — not Orca's `--precheck`, which is a shell command
 * gate run before scheduled firings (exit 0 = proceed); Manta's
 * schedules carry no such command, and the shared name is recorded
 * in BENCHMARK §5 rather than silently equated.
 */
export function precheckSchedule(
  input: ScheduleInput,
  now: Date = new Date()
): SchedulePrecheckResult {
  try {
    const validated = validateScheduleInput(input, undefined, now)
    const next = computeNextRun(
      {
        trigger: validated.trigger,
        createdAt: now.toISOString(),
        lastRunAt: null,
        ...(validated.timezone ? { timezone: validated.timezone } : {})
      },
      now
    )
    return { ok: true, nextRunAt: next?.toISOString() ?? null }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Replace a bot's schedules with the given list (the settings surface
 * edits the whole list, the way projects and workers are edited). An
 * input whose id matches an existing schedule keeps that schedule's
 * runtime state — created time, last run, and (when the trigger is
 * unchanged) its computed next run. Anything else starts fresh.
 */
export function setBotSchedules(
  botName: string,
  inputs: ScheduleInput[],
  now: Date = new Date()
): ScheduleDefinition[] {
  if (!getBot(botName)) throw new Error(`Unknown bot: ${botName}`)
  const existing = new Map(listSchedules(botName).map((s) => [s.id, s]))
  const schedules: ScheduleDefinition[] = []
  for (const input of inputs) {
    const kept = input?.id ? existing.get(input.id) : undefined
    const { name, prompt, trigger, timezone, grace, origin, model, extraArgs, resultsTo } =
      validateScheduleInput(input, kept, now)
    if (kept && schedules.some((s) => s.id === kept.id)) {
      throw new Error(`Duplicate schedule id: ${kept.id}`)
    }
    const sameTrigger =
      kept !== undefined &&
      JSON.stringify(kept.trigger) === JSON.stringify(trigger) &&
      (kept.timezone ?? null) === (timezone ?? null)
    const schedule: ScheduleDefinition = {
      id: kept?.id ?? newScheduleId(),
      name,
      prompt,
      trigger,
      enabled: input.enabled !== false,
      createdAt: kept?.createdAt ?? now.toISOString(),
      ...(origin === 'bot' || origin === 'import' ? { origin } : {}),
      ...(timezone !== undefined ? { timezone } : {}),
      ...(grace !== undefined ? { missedRunGraceMinutes: grace } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(extraArgs !== undefined ? { extraArgs } : {}),
      ...(resultsTo !== undefined ? { resultsTo } : {}),
      lastRunAt: kept?.lastRunAt ?? null,
      lastRunStatus: kept?.lastRunStatus ?? null,
      nextRunAt: null,
      lastThreadId: kept?.lastThreadId ?? null,
      ...(kept?.restartContinuedFor
        ? { restartContinuedFor: kept.restartContinuedFor }
        : {})
    }
    // The stored next run is kept only while it is still ahead; one
    // already in the past (the app was closed, a hand edit) is
    // recomputed from now, so saving never arms an immediate firing.
    schedule.nextRunAt =
      schedule.enabled &&
      sameTrigger &&
      kept?.nextRunAt &&
      Date.parse(kept.nextRunAt) > now.getTime()
        ? kept.nextRunAt
        : schedule.enabled
          ? computeNextRun(schedule, now)?.toISOString() ?? null
          : null
    schedules.push(schedule)
  }
  writeSchedules(botName, schedules)
  return schedules
}

/** A stored definition back in input shape, for a whole-list save. */
function scheduleToInput(schedule: ScheduleDefinition): ScheduleInput {
  return {
    id: schedule.id,
    name: schedule.name,
    prompt: schedule.prompt,
    trigger: schedule.trigger,
    enabled: schedule.enabled,
    timezone: schedule.timezone ?? null,
    ...(schedule.missedRunGraceMinutes !== undefined
      ? { missedRunGraceMinutes: schedule.missedRunGraceMinutes }
      : {}),
    ...(schedule.model !== undefined ? { model: schedule.model } : {}),
    ...(schedule.extraArgs !== undefined ? { extraArgs: schedule.extraArgs } : {}),
    ...(schedule.resultsTo !== undefined ? { resultsTo: schedule.resultsTo } : {}),
    ...(schedule.origin ? { origin: schedule.origin } : {})
  }
}

/**
 * Add one schedule to a bot's list (the bot-facing CLI's create, and
 * an import's paused arrivals). This is the settings save path —
 * setBotSchedules over the whole list — with a single addition, so
 * validation, state preservation and next-run computation are the
 * same code the owner's form goes through; nothing here is a second
 * scheduler. The Scheduler re-reads definitions from disk on every
 * tick, so the new schedule arms without any cache to invalidate.
 */
export function addSchedule(
  botName: string,
  input: ScheduleInput,
  now: Date = new Date()
): ScheduleDefinition {
  const before = new Set(listSchedules(botName).map((s) => s.id))
  const saved = setBotSchedules(botName, [...listSchedules(botName).map(scheduleToInput), input], now)
  const created = saved.find((s) => !before.has(s.id))
  if (!created) throw new Error('The schedule was not saved')
  return created
}

/**
 * Edit one schedule in place: the patch's present fields replace the
 * stored ones (a null timezone clears back to the host's clock), the
 * rest carry over. Same whole-list save as Settings; the schedule's
 * runtime state and origin survive by id, as any settings save
 * preserves them.
 */
export function updateSchedule(
  botName: string,
  scheduleId: string,
  patch: Partial<ScheduleInput>,
  now: Date = new Date()
): ScheduleDefinition {
  const existing = listSchedules(botName)
  const target = existing.find((s) => s.id === scheduleId)
  if (!target) throw new Error(`Unknown schedule: ${scheduleId}`)
  const inputs = existing.map((schedule) =>
    schedule.id === scheduleId
      ? { ...scheduleToInput(schedule), ...patch, id: scheduleId }
      : scheduleToInput(schedule)
  )
  const saved = setBotSchedules(botName, inputs, now)
  const updated = saved.find((s) => s.id === scheduleId)
  if (!updated) throw new Error('The schedule was not saved')
  return updated
}

/** Remove one schedule; returns the definition that was removed. */
export function removeSchedule(botName: string, scheduleId: string): ScheduleDefinition {
  const existing = listSchedules(botName)
  const target = existing.find((s) => s.id === scheduleId)
  if (!target) throw new Error(`Unknown schedule: ${scheduleId}`)
  setBotSchedules(
    botName,
    existing.filter((s) => s.id !== scheduleId).map(scheduleToInput)
  )
  return target
}

/**
 * The next firing strictly after `from`, or null when there is none
 * (a one-shot whose time has passed, or a custom expression with no
 * further occurrence). Interval schedules anchor on the last run
 * (creation, before the first) and step over slots already in the
 * past — recomputing from now always lands in the future. The
 * calendar kinds (daily / weekdays / weekly / custom) are evaluated
 * by the ported Orca occurrence engine: their cadence becomes an
 * RRULE anchored at the schedule's creation (Orca's dtstart), read in
 * the schedule's timezone when one is named and on the host's clock
 * otherwise — which is exactly what the previous hand-rolled daily /
 * weekly arithmetic did, so schedules saved before zones existed keep
 * firing at the same wall-clock times.
 */
export function computeNextRun(
  timing: {
    trigger: ScheduleTrigger
    createdAt: string
    lastRunAt: string | null
    timezone?: string
  },
  from: Date
): Date | null {
  const { trigger } = timing
  switch (trigger.kind) {
    case 'interval': {
      const everyMs = trigger.everyMinutes * 60_000
      const anchorMs = Date.parse(timing.lastRunAt ?? timing.createdAt)
      const anchor = Number.isNaN(anchorMs) ? from.getTime() : anchorMs
      let next = anchor + everyMs
      while (next <= from.getTime()) next += everyMs
      return new Date(next)
    }
    case 'once': {
      const at = Date.parse(trigger.at)
      if (Number.isNaN(at)) return null
      return at > from.getTime() ? new Date(at) : null
    }
    case 'daily':
    case 'weekdays':
    case 'weekly': {
      const { hours, minutes } = parseTimeOfDay(trigger.time)
      const rule = buildAutomationRrule(
        trigger.kind === 'daily'
          ? { preset: 'daily', hour: hours, minute: minutes }
          : trigger.kind === 'weekdays'
            ? { preset: 'weekdays', hour: hours, minute: minutes }
            : { preset: 'weekly', hour: hours, minute: minutes, dayOfWeek: trigger.dayOfWeek }
      )
      return nextOccurrence(rule, timing, from)
    }
    case 'custom': {
      return nextOccurrence(trigger.expression, timing, from)
    }
  }
}

/** The schedule's creation instant: the RRULE anchor (Orca's dtstart). */
function anchorMs(timing: { createdAt: string }, fallback: number): number {
  const parsed = Date.parse(timing.createdAt)
  return Number.isNaN(parsed) ? fallback : parsed
}

function nextOccurrence(
  expression: string,
  timing: { createdAt: string; timezone?: string },
  from: Date
): Date | null {
  try {
    const next = nextAutomationOccurrenceAfter(
      expression,
      anchorMs(timing, from.getTime()),
      from.getTime(),
      timing.timezone
    )
    return next === null ? null : new Date(next)
  } catch {
    // An expression that no longer parses (hand-edited file, a rule a
    // newer build wrote) simply never fires again.
    return null
  }
}

/**
 * The most recent slot at or before `now` — the occurrence a late
 * pass judges for firing, Orca's "latest occurrence" rule
 * (automation-trigger-runs.ts judges the newest occurrence at or
 * before now, not the oldest missed one). Null when no slot has come
 * due yet. Interval slots step from the last-run anchor, exactly as
 * computeNextRun steps them forward.
 */
export function latestDueOccurrence(
  timing: {
    trigger: ScheduleTrigger
    createdAt: string
    lastRunAt: string | null
    timezone?: string
  },
  now: Date
): Date | null {
  const { trigger } = timing
  switch (trigger.kind) {
    case 'interval': {
      const everyMs = trigger.everyMinutes * 60_000
      const anchorMs = Date.parse(timing.lastRunAt ?? timing.createdAt)
      const anchor = Number.isNaN(anchorMs) ? now.getTime() : anchorMs
      if (now.getTime() < anchor + everyMs) return null
      const steps = Math.floor((now.getTime() - anchor) / everyMs)
      return new Date(anchor + steps * everyMs)
    }
    case 'once': {
      const at = Date.parse(trigger.at)
      if (Number.isNaN(at)) return null
      return at <= now.getTime() ? new Date(at) : null
    }
    case 'daily':
    case 'weekdays':
    case 'weekly': {
      const { hours, minutes } = parseTimeOfDay(trigger.time)
      const rule = buildAutomationRrule(
        trigger.kind === 'daily'
          ? { preset: 'daily', hour: hours, minute: minutes }
          : trigger.kind === 'weekdays'
            ? { preset: 'weekdays', hour: hours, minute: minutes }
            : { preset: 'weekly', hour: hours, minute: minutes, dayOfWeek: trigger.dayOfWeek }
      )
      return latestOccurrence(rule, timing, now)
    }
    case 'custom': {
      return latestOccurrence(trigger.expression, timing, now)
    }
  }
}

function latestOccurrence(
  expression: string,
  timing: { createdAt: string; timezone?: string },
  now: Date
): Date | null {
  try {
    const latest = latestAutomationOccurrenceAtOrBefore(
      expression,
      anchorMs(timing, now.getTime()),
      now.getTime(),
      timing.timezone
    )
    return latest === null ? null : new Date(latest)
  } catch {
    return null
  }
}

/**
 * Orca's missed-run judgement (dispatch-refusal.ts, missedBeyondGrace):
 * a slot is beyond grace when it is later than the schedule's grace
 * window plus the 2-minute late-start tolerance.
 */
export function missedBeyondGrace(
  schedule: { missedRunGraceMinutes?: number },
  slotMs: number,
  nowMs: number
): boolean {
  const graceMs =
    (schedule.missedRunGraceMinutes ?? DEFAULT_MISSED_RUN_GRACE_MINUTES) * 60 * 1000
  return nowMs - slotMs > graceMs + LATE_START_TOLERANCE_MS
}

/** Thrown by appendRunRecord when the run-history file is corrupt (see below). */
export class ScheduleRunsIntegrityError extends Error {
  constructor(botName: string) {
    super(
      `Schedule run history for bot "${botName}" contains unreadable lines; ` +
        'refusing to append so the damage is not compounded.'
    )
    this.name = 'ScheduleRunsIntegrityError'
  }
}

/**
 * Run-history integrity, under the conversation journal's contract
 * (journal.ts): a torn FINAL line (unterminated and unparseable) is a
 * crash mid-append and is dropped silently; any other unreadable
 * line — unparseable mid-file, or JSON that is not a run record — is
 * corruption. Loading then keeps every readable record and appends
 * ONE marker record (status 'corrupt', no schedule id) so the owner
 * sees the history is damaged; appendRunRecord refuses to write into
 * the file again rather than pile records onto history this build
 * cannot read. The file itself is never rewritten; a torn tail is
 * repaired before an append, exactly like the journal's. (An earlier
 * version of this loader silently skipped bad lines under a comment
 * claiming the journal did the same — it does not, and has not since
 * the journal's integrity contract landed.)
 *
 * The verdict is computed once per file per process and cached: this
 * process is the file's only writer, and its own appends are valid
 * by construction.
 */
const runHistoryVerdicts = new Map<string, boolean>()

function scanRunHistory(path: string): { records: ScheduleRunRecord[]; corruptCount: number } {
  const records: ScheduleRunRecord[] = []
  let corruptCount = 0
  if (!existsSync(path)) return { records, corruptCount }
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return { records, corruptCount }
  }
  const lines = raw.split('\n')
  const tornTailIndex = raw.endsWith('\n') || raw === '' ? -1 : lines.length - 1
  lines.forEach((line, index) => {
    if (!line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      if (index !== tornTailIndex) corruptCount += 1
      return
    }
    if (!isRecordValue(parsed)) {
      corruptCount += 1
      return
    }
    const status = parsed['status']
    if (
      typeof parsed['scheduleId'] === 'string' &&
      typeof parsed['name'] === 'string' &&
      typeof parsed['firedAt'] === 'string' &&
      (status === 'done' ||
        status === 'failed' ||
        status === 'cancelled' ||
        status === 'skipped-paused' ||
        status === 'skipped-missed')
    ) {
      records.push({
        scheduleId: parsed['scheduleId'],
        name: parsed['name'],
        firedAt: parsed['firedAt'],
        ...(typeof parsed['finishedAt'] === 'string'
          ? { finishedAt: parsed['finishedAt'] }
          : {}),
        status,
        ...(typeof parsed['detail'] === 'string' ? { detail: parsed['detail'] } : {}),
        ...(typeof parsed['threadId'] === 'string' && parsed['threadId']
          ? { threadId: parsed['threadId'] }
          : {}),
        ...(parsed['restartContinuation'] === true
          ? { restartContinuation: true }
          : {}),
        ...(typeof parsed['continuedFromFiredAt'] === 'string' &&
        parsed['continuedFromFiredAt']
          ? { continuedFromFiredAt: parsed['continuedFromFiredAt'] }
          : {})
      })
    } else {
      corruptCount += 1
    }
  })
  return { records, corruptCount }
}

function runHistoryIsCorrupt(path: string): boolean {
  let verdict = runHistoryVerdicts.get(path)
  if (verdict === undefined) {
    verdict = scanRunHistory(path).corruptCount > 0
    runHistoryVerdicts.set(path, verdict)
  }
  return verdict
}

export function appendRunRecord(botName: string, record: ScheduleRunRecord): void {
  const path = scheduleRunsPath(botName)
  if (runHistoryIsCorrupt(path)) throw new ScheduleRunsIntegrityError(botName)
  repairJsonlTail(path)
  appendFileSync(path, JSON.stringify(record) + '\n')
}

/** The newest run records for a bot (oldest first within the window). */
export function loadScheduleRuns(botName: string, limit: number = RUNS_READ_CAP): ScheduleRunRecord[] {
  const path = scheduleRunsPath(botName)
  const scan = scanRunHistory(path)
  runHistoryVerdicts.set(path, scan.corruptCount > 0)
  const records = scan.records.slice(-limit)
  if (scan.corruptCount > 0) {
    records.push({
      scheduleId: '',
      name: '',
      firedAt: '',
      status: 'corrupt',
      detail:
        t('実行履歴の一部が読み取れませんでした（読み取れない行が {corruptCount} 行あります）。履歴をこれ以上壊さないため、このファイルへの記録を停止しています。', { corruptCount: scan.corruptCount })
    })
  }
  return records
}

interface PendingRun {
  botName: string
  scheduleId: string
  name: string
  /** The slot the run fired for (its due time, which may be in the past). */
  slotAt: string
  threadId: string
  /** This run is a post-restart continuation (batch L). */
  restartContinuation?: boolean
  /** On a continuation: the interrupted run's `firedAt` (#94). */
  continuedFromFiredAt?: string
  /** Where the run's result is delivered, as fired (batch AH). */
  resultsTo: 'chat' | 'none'
}

export interface SchedulerDeps {
  sessions: SessionManager
  /** Fresh bot reads (definitions change under the scheduler's feet). */
  listBots?: () => BotDefinition[]
  getBot?: (name: string) => BotDefinition | null
  /** Called after any schedule state change, with the bot's fresh list. */
  onEvent?: (botName: string, schedules: ScheduleSummary[]) => void
  /**
   * A fired run settled (its history record is already written). The
   * host's notification service hears scheduled outcomes here — the
   * run's thread events are not broadcast to the renderer, so this
   * callback is the only settle signal (batch E item 1).
   */
  onRunSettled?: (botName: string, outcome: 'done' | 'failed' | 'cancelled') => void
  /**
   * Memory upkeep's due pass (S3): called for every bot on every
   * tick and once at boot — the upkeep module judges due-ness itself
   * (its 3 AM slot and catch-up); the scheduler only lends the timer,
   * so upkeep needs no second engine.
   */
  onUpkeepDue?: (bot: BotDefinition, now: Date) => void
  /**
   * Look around's due pass (batch BG): called for every bot on every
   * tick, like upkeep — the patrol module judges due-ness itself (its
   * cadence slots, arming, and usage-limit hold); the scheduler only
   * lends the timer.
   */
  onLookAroundDue?: (bot: BotDefinition, now: Date) => void
  /**
   * Idle-session judgement (batch R): called for every bot on every
   * tick — the session manager disposes / compacts sessions idle
   * past their limits. Like upkeep, the scheduler only lends the
   * timer; the policy lives with the sessions.
   */
  onIdleDue?: (bot: BotDefinition, now: Date) => void
  /**
   * Item usage-limit waits (batch BU): called once per tick — the
   * waits module judges due-ness itself (its known stops and saved
   * waits); the scheduler only lends the timer, like upkeep.
   */
  onItemUsageLimitDue?: (now: Date) => void
  /**
   * The host's Bots master switch (batch R; Orca's `botsEnabled`):
   * while it reads false, the tick does nothing at all — no firing,
   * no upkeep, no idle judgement — and the boot settle is skipped
   * (state waits for a boot with the switch on). New sends are
   * gated at the host's IPC layer, not here.
   */
  botsEnabled?: () => boolean
  /** Injectable clock, so tests drive time instead of waiting it out. */
  now?: () => Date
  tickMs?: number
}

/**
 * The in-process scheduler: one timer, no external cron, no cloud
 * (DESIGN.md §8). Definitions are re-read from disk on every pass, so
 * settings edits take effect without any cache to invalidate.
 */
export class Scheduler {
  private sessions: SessionManager
  private listBotsFn: () => BotDefinition[]
  private getBotFn: (name: string) => BotDefinition | null
  private onEvent?: (botName: string, schedules: ScheduleSummary[]) => void
  private onRunSettled?: (botName: string, outcome: 'done' | 'failed' | 'cancelled') => void
  private onUpkeepDue?: (bot: BotDefinition, now: Date) => void
  private onLookAroundDue?: (bot: BotDefinition, now: Date) => void
  private onIdleDue?: (bot: BotDefinition, now: Date) => void
  private onItemUsageLimitDue?: (now: Date) => void
  private botsEnabledFn?: () => boolean
  private nowFn: () => Date
  private tickMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  /**
   * Fired runs whose turns have not finished yet, keyed by the run's
   * conversation thread: each run settles through its own callback
   * (SessionManager.runScheduled), never by inferring state from the
   * bot's main-conversation events.
   */
  private pending = new Map<string, PendingRun>()

  constructor(deps: SchedulerDeps) {
    this.sessions = deps.sessions
    this.listBotsFn = deps.listBots ?? listBots
    this.getBotFn = deps.getBot ?? getBot
    this.onEvent = deps.onEvent
    this.onRunSettled = deps.onRunSettled
    this.onUpkeepDue = deps.onUpkeepDue
    this.onLookAroundDue = deps.onLookAroundDue
    this.onIdleDue = deps.onIdleDue
    this.onItemUsageLimitDue = deps.onItemUsageLimitDue
    this.botsEnabledFn = deps.botsEnabled
    this.nowFn = deps.now ?? (() => new Date())
    this.tickMs = deps.tickMs ?? TICK_MS
  }

  start(): void {
    this.settleOnBoot()
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), this.tickMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /**
   * Bring persisted state in line with a (re)start, once: a run still
   * marked 'running' was cut off by the app closing (the workers'
   * stale-run settle does the same), and slots that passed while the
   * app was closed go through the same missed-run judgement as a tick
   * (Orca's restart catch-up holds the newest missed run per
   * automation and judges it against the grace window): within grace
   * the latest missed slot fires, once; beyond it, one skipped-missed
   * record is written and the schedule advances.
   */
  private settleOnBoot(): void {
    if (this.botsEnabledFn && !this.botsEnabledFn()) return
    const now = this.nowFn()
    for (const bot of this.listBotsFn()) {
      // A night's upkeep missed while the app was closed catches up
      // once on wake, as Orca's does.
      this.judgeUpkeep(bot, now)
      this.judgeLookAround(bot, now)
      const schedules = listSchedules(bot.name)
      if (schedules.length === 0) continue
      let changed = false
      for (const schedule of schedules) {
        if (schedule.lastRunStatus === 'running') {
          // Restart survival (batch L, D7 extension — Orca resumes
          // work on restart): the interrupted run is re-fired ONCE
          // as a continuation, in a fresh thread with the
          // interruption stated in front of the prompt. The guard is
          // written before the firing, so a second death during the
          // continuation settles instead of looping. A paused bot's
          // run does not continue (its schedules never fire while
          // paused); it settles with the plain interruption record.
          const interruptedAt = schedule.lastRunAt ?? now.toISOString()
          const willContinue =
            !bot.paused && schedule.restartContinuedFor !== interruptedAt
          schedule.lastRunStatus = 'failed'
          changed = true
          this.recordRun(bot.name, {
            scheduleId: schedule.id,
            name: schedule.name,
            firedAt: interruptedAt,
            finishedAt: now.toISOString(),
            status: 'failed',
            detail: willContinue
              ? t('アプリの再起動で中断されました。再起動後に継続実行されました。')
              : t('アプリの再起動で中断されました。'),
            ...(schedule.lastThreadId ? { threadId: schedule.lastThreadId } : {})
          })
          if (willContinue) {
            schedule.restartContinuedFor = interruptedAt
            writeSchedules(bot.name, schedules)
            this.fire(bot, schedule, schedules, now, now, true, {
              promptOverride:
                '[アプリの再起動で中断された実行の継続]\n' +
                '前回の実行はアプリの再起動で中断されました。途中までの状態を確認し、残りを実行してください。\n\n元の指示:\n' +
                schedule.prompt,
              restartContinuation: true,
              continuedFromFiredAt: interruptedAt
            })
          }
        }
        if (!schedule.enabled) continue
        if (this.judgeDue(bot, schedule, schedules, now)) changed = true
      }
      if (changed) {
        writeSchedules(bot.name, schedules)
        this.emit(bot.name, schedules)
      }
    }
  }

  /** One scheduler pass over every bot's schedules. */
  tick(): void {
    if (this.botsEnabledFn && !this.botsEnabledFn()) return
    const now = this.nowFn()
    for (const bot of this.listBotsFn()) {
      this.judgeUpkeep(bot, now)
      this.judgeLookAround(bot, now)
      this.judgeIdle(bot, now)
      const schedules = listSchedules(bot.name)
      if (schedules.length === 0) continue
      let changed = false
      for (const schedule of schedules) {
        if (!schedule.enabled) continue
        if (this.judgeDue(bot, schedule, schedules, now)) changed = true
      }
      if (changed) {
        writeSchedules(bot.name, schedules)
        this.emit(bot.name, schedules)
      }
    }
    this.judgeItemUsageLimit(now)
  }

  /** Hand one bot to the upkeep due judgement, failure-isolated. */
  private judgeUpkeep(bot: BotDefinition, now: Date): void {
    if (!this.onUpkeepDue) return
    try {
      this.onUpkeepDue(bot, now)
    } catch (error) {
      console.warn(`[schedules] memory upkeep pass failed for ${bot.name}`, error)
    }
  }

  /** Hand one bot to the look-around due judgement, failure-isolated. */
  private judgeLookAround(bot: BotDefinition, now: Date): void {
    if (!this.onLookAroundDue) return
    try {
      this.onLookAroundDue(bot, now)
    } catch (error) {
      console.warn(`[schedules] look-around pass failed for ${bot.name}`, error)
    }
  }

  /** Hand one bot to the idle-session judgement, failure-isolated. */
  private judgeIdle(bot: BotDefinition, now: Date): void {
    if (!this.onIdleDue) return
    try {
      this.onIdleDue(bot, now)
    } catch (error) {
      console.warn(`[schedules] idle session pass failed for ${bot.name}`, error)
    }
  }

  /** Hand the tick to the item usage-limit waits, failure-isolated. */
  private judgeItemUsageLimit(now: Date): void {
    if (!this.onItemUsageLimitDue) return
    try {
      this.onItemUsageLimitDue(now)
    } catch (error) {
      console.warn('[schedules] item usage-limit wait pass failed', error)
    }
  }

  /**
   * Judge one enabled schedule's pending slot against `now`; returns
   * whether the schedule's state changed. A schedule with no stored
   * next run just gets one computed (the save path normally maintains
   * it). A due slot is judged by its LATEST missed occurrence:
   * paused → skipped-paused; beyond grace → one skipped-missed record
   * and advance; within grace → fire, once, for that occurrence.
   */
  private judgeDue(
    bot: BotDefinition,
    schedule: ScheduleDefinition,
    schedules: ScheduleDefinition[],
    now: Date
  ): boolean {
    const storedNext = schedule.nextRunAt ? Date.parse(schedule.nextRunAt) : null
    if (storedNext !== null && storedNext > now.getTime()) return false
    const slot =
      latestDueOccurrence(schedule, now) ??
      (storedNext !== null ? new Date(storedNext) : null)
    if (slot === null) {
      // Nothing due: (re)arm the next run if the stored one is
      // missing or stale (the save path normally maintains it).
      const next = computeNextRun(schedule, now)?.toISOString() ?? null
      if (schedule.nextRunAt !== next) {
        schedule.nextRunAt = next
        return true
      }
      return false
    }
    if (bot.paused) {
      this.recordSkip(bot, schedule, slot, now, 'skipped-paused')
      return true
    }
    if (missedBeyondGrace(schedule, slot.getTime(), now.getTime())) {
      this.recordSkip(bot, schedule, slot, now, 'skipped-missed')
      return true
    }
    this.fire(bot, schedule, schedules, slot, now)
    return true
  }

  /** A due slot that does not fire: recorded, consumed, never sent. */
  private recordSkip(
    bot: BotDefinition,
    schedule: ScheduleDefinition,
    slot: Date,
    now: Date,
    status: 'skipped-paused' | 'skipped-missed'
  ): void {
    this.recordRun(bot.name, {
      scheduleId: schedule.id,
      name: schedule.name,
      firedAt: slot.toISOString(),
      finishedAt: now.toISOString(),
      status
    })
    schedule.lastRunAt = now.toISOString()
    schedule.lastRunStatus = status
    if (schedule.trigger.kind === 'once') {
      schedule.enabled = false
      schedule.nextRunAt = null
    } else {
      schedule.nextRunAt = computeNextRun(schedule, now)?.toISOString() ?? null
    }
  }

  /**
   * Run one schedule NOW, by hand (Orca's `automations run`): the
   * prompt fires immediately in its own thread, bypassing the due
   * judgement entirely — a disabled schedule can be test-run, and a
   * paused bot refuses (its schedules never fire while paused). The
   * manual run does not consume the cadence: lastRunAt, nextRunAt
   * and enabled are untouched, only the run status and thread move.
   * Throws for an unknown bot/schedule, a paused bot, or a run of
   * the same schedule already in flight. Returns the bot's fresh
   * schedule list.
   */
  runNow(botName: string, scheduleId: string): ScheduleSummary[] {
    const bot = this.getBotFn(botName)
    if (!bot) throw new Error(`Unknown bot: ${botName}`)
    if (bot.paused) throw new Error(t('この Bot は一時停止中です。再開すると実行できます。'))
    const schedules = listSchedules(botName)
    const schedule = schedules.find((s) => s.id === scheduleId)
    if (!schedule) throw new Error(`Unknown schedule: ${scheduleId}`)
    if (schedule.lastRunStatus === 'running') {
      throw new Error(t('このスケジュールは既に実行中です。'))
    }
    const now = this.nowFn()
    this.fire(bot, schedule, schedules, now, now, true)
    return listSchedules(botName)
  }

  /**
   * Cancel a schedule's run that is still in flight (Orca's
   * `automations cancel-run`): the run's thread session is stopped
   * and its record settles as 'cancelled'. A run whose session is
   * already gone (its record still says 'running') is settled in
   * place. Returns false when the schedule has no run in flight.
   */
  cancelRun(botName: string, scheduleId: string): boolean {
    const schedules = listSchedules(botName)
    const schedule = schedules.find((s) => s.id === scheduleId)
    if (!schedule || schedule.lastRunStatus !== 'running') return false
    const threadId = schedule.lastThreadId ?? null
    if (threadId && this.sessions.cancelThread(botName, threadId)) {
      // The run's own settle callback writes the record.
      return true
    }
    // No live session holds the run: settle the record here.
    if (threadId) this.pending.delete(threadId)
    this.recordRun(botName, {
      scheduleId: schedule.id,
      name: schedule.name,
      firedAt: schedule.lastRunAt ?? this.nowFn().toISOString(),
      finishedAt: this.nowFn().toISOString(),
      status: 'cancelled',
      detail: t('所有者が取り消しました。'),
      ...(threadId ? { threadId } : {})
    })
    schedule.lastRunStatus = 'cancelled'
    writeSchedules(botName, schedules)
    this.emit(botName, schedules)
    return true
  }

  /**
   * Fire one schedule: the prompt runs in its own conversation
   * thread via SessionManager.runScheduled. The schedule's state is
   * persisted before the run starts, so a run that settles quickly
   * (even synchronously) always finds its 'running' marker on disk.
   * A `manual` firing (runNow) leaves the cadence fields alone: it
   * neither consumes a one-shot nor shifts the next slot.
   */
  private fire(
    bot: BotDefinition,
    schedule: ScheduleDefinition,
    schedules: ScheduleDefinition[],
    slot: Date,
    now: Date,
    manual = false,
    opts: {
      promptOverride?: string
      restartContinuation?: boolean
      continuedFromFiredAt?: string
    } = {}
  ): void {
    if (!manual) {
      schedule.lastRunAt = now.toISOString()
      if (schedule.trigger.kind === 'once') {
        // A one-shot disables itself as it fires (Orca's --once).
        schedule.enabled = false
        schedule.nextRunAt = null
      } else {
        schedule.nextRunAt = computeNextRun(schedule, now)?.toISOString() ?? null
      }
    }
    schedule.lastRunStatus = 'running'
    writeSchedules(bot.name, schedules)
    const threadId = this.sessions.runScheduled(
      bot,
      { id: schedule.id, name: schedule.name },
      opts.promptOverride ?? schedule.prompt,
      (outcome, resultText) => this.finalizeRun(threadId, outcome, resultText),
      {
        ...(schedule.model !== undefined ? { model: schedule.model } : {}),
        ...(schedule.extraArgs !== undefined ? { extraArgs: schedule.extraArgs } : {})
      }
    )
    schedule.lastThreadId = threadId
    this.pending.set(threadId, {
      botName: bot.name,
      scheduleId: schedule.id,
      name: schedule.name,
      slotAt: slot.toISOString(),
      threadId,
      resultsTo: schedule.resultsTo ?? 'chat',
      ...(opts.restartContinuation ? { restartContinuation: true } : {}),
      ...(opts.continuedFromFiredAt
        ? { continuedFromFiredAt: opts.continuedFromFiredAt }
        : {})
    })
    writeSchedules(bot.name, schedules)
    this.emit(bot.name, schedules)
  }

  /** A fired run's turn ended: write its history record and settle the status. */
  private finalizeRun(
    threadId: string,
    outcome: 'done' | 'failed' | 'cancelled',
    resultText?: string
  ): void {
    const run = this.pending.get(threadId)
    if (!run) return
    this.pending.delete(threadId)
    // Results delivery (batch AH, AE #9): a done or failed run of a
    // results-to-chat automation posts its result into the bot's
    // main conversation; a cancelled run posts nothing (its owner
    // cancelled it in the app) and 'none' posts nothing ever.
    if (run.resultsTo === 'chat' && outcome !== 'cancelled') {
      const bot = this.getBotFn(run.botName)
      if (bot) {
        this.sessions.deliverScheduleResult(
          bot,
          { id: run.scheduleId, name: run.name },
          outcome,
          resultText ?? ''
        )
      }
    }
    this.recordRun(run.botName, {
      scheduleId: run.scheduleId,
      name: run.name,
      firedAt: run.slotAt,
      finishedAt: this.nowFn().toISOString(),
      status: outcome,
      ...(outcome === 'cancelled' ? { detail: t('所有者が取り消しました。') } : {}),
      threadId: run.threadId,
      ...(run.restartContinuation ? { restartContinuation: true } : {}),
      ...(run.continuedFromFiredAt
        ? { continuedFromFiredAt: run.continuedFromFiredAt }
        : {})
    })
    const schedules = listSchedules(run.botName)
    const schedule = schedules.find((s) => s.id === run.scheduleId)
    if (schedule && schedule.lastRunStatus === 'running') {
      schedule.lastRunStatus = outcome
      writeSchedules(run.botName, schedules)
      this.emit(run.botName, schedules)
    }
    try {
      this.onRunSettled?.(run.botName, outcome)
    } catch {
      // A failing settle hook must not break the scheduler's path.
    }
  }

  /** Bots whose run-history refusal has already been logged this run. */
  private runHistoryRefusalsNoted = new Set<string>()

  /**
   * Append a run record, honouring the history's integrity contract:
   * when the file is corrupt, appendRunRecord refuses and the refusal
   * is logged once per bot — recording stops, but the scheduler's
   * settling continues (schedules.json still advances; the load-time
   * marker in loadScheduleRuns tells the owner why the history went
   * quiet).
   */
  private recordRun(botName: string, record: ScheduleRunRecord): void {
    try {
      appendRunRecord(botName, record)
    } catch (error) {
      if (!(error instanceof ScheduleRunsIntegrityError)) throw error
      if (!this.runHistoryRefusalsNoted.has(botName)) {
        this.runHistoryRefusalsNoted.add(botName)
        console.error(
          `schedule run history for bot "${botName}" is unreadable; recording stopped`
        )
      }
    }
  }

  private emit(botName: string, schedules: ScheduleSummary[]): void {
    this.onEvent?.(botName, schedules)
  }
}
