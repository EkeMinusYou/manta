import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir, getBot, listBots, type BotDefinition } from './bots'
import type { SessionEvent, SessionManager } from './sessions'

/**
 * Scheduled execution (BENCHMARK §5, DESIGN.md §8): a bot wakes on a
 * schedule and runs a saved prompt as an ordinary chat turn. The model
 * follows Orca's automations (skill-guides/orca-cli/references/
 * automations.md), reduced to what runs locally: Orca's preset triggers
 * (hourly / daily / weekly, and a bot automation's one-shot `--once
 * --by`) become the four trigger kinds below. Cron/RRULE expressions
 * and event triggers are not in v1 — events are an Orca Cloud premise,
 * which DESIGN.md §8 excludes along with offline queueing.
 *
 * Everything lives in the bot's own folder:
 *
 * - `schedules.json` — the definitions, each with its runtime state
 *   (last run, next run), written atomically like bot.json.
 * - `schedule-runs.jsonl` — one appended line per finished or skipped
 *   firing: the durable run history behind the settings display.
 *
 * Firing goes through SessionManager.send, so a scheduled prompt
 * streams, journals, and queues exactly like the owner typing it —
 * tagged with the schedule's id and name, which the journal line and
 * the chat bubble both carry. A paused bot's schedules do not fire:
 * the slot is recorded as skipped and consumed (a one-shot is disabled
 * rather than ringing late). Slots that passed while the app was
 * closed are NOT caught up in a burst on startup — the next run is
 * recomputed into the future, the local counterpart of Orca Cloud's
 * offline queueing being deliberately absent (DESIGN.md §8).
 */

export type ScheduleTrigger =
  | { kind: 'interval'; everyMinutes: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekly'; dayOfWeek: number; time: string }
  | { kind: 'once'; at: string }

export type ScheduleRunStatus =
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped-paused'
  | 'skipped-missed'

export interface ScheduleDefinition {
  id: string
  name: string
  prompt: string
  trigger: ScheduleTrigger
  enabled: boolean
  createdAt: string
  /** When the schedule last fired (or was skipped), ISO; null if never. */
  lastRunAt: string | null
  /** How that firing ended; 'running' while its turn is in flight. */
  lastRunStatus: ScheduleRunStatus | null
  /** The next firing time, recomputed whenever the state changes. */
  nextRunAt: string | null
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
}

/** One finished or skipped firing, appended to schedule-runs.jsonl. */
export interface ScheduleRunRecord {
  scheduleId: string
  name: string
  /** When the slot came due (the firing or skip moment). */
  firedAt: string
  finishedAt?: string
  status: Exclude<ScheduleRunStatus, 'running'>
  detail?: string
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
    default:
      return null
  }
}

const RUN_STATUSES: readonly string[] = [
  'running',
  'done',
  'failed',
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
  return {
    id,
    name,
    prompt,
    trigger,
    enabled: raw['enabled'] !== false,
    createdAt: typeof raw['createdAt'] === 'string' ? raw['createdAt'] : '',
    lastRunAt: typeof raw['lastRunAt'] === 'string' ? raw['lastRunAt'] : null,
    lastRunStatus:
      typeof lastRunStatus === 'string' && RUN_STATUSES.includes(lastRunStatus)
        ? (lastRunStatus as ScheduleRunStatus)
        : null,
    nextRunAt: typeof raw['nextRunAt'] === 'string' ? raw['nextRunAt'] : null
  }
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

function validateTrigger(trigger: ScheduleTrigger, now: Date): ScheduleTrigger {
  const normalized = normalizeTrigger(trigger)
  if (!normalized) {
    throw new Error(
      'Invalid schedule trigger: use an interval in whole minutes, a daily/weekly time as HH:MM (weekly day 0–6, Sunday first), or a one-shot datetime'
    )
  }
  if (normalized.kind === 'interval' && normalized.everyMinutes > INTERVAL_MAX_MINUTES) {
    throw new Error(`Interval is too long: up to ${INTERVAL_MAX_MINUTES} minutes (30 days)`)
  }
  if (normalized.kind === 'once' && Date.parse(normalized.at) <= now.getTime()) {
    throw new Error('A one-shot schedule must be set in the future')
  }
  return normalized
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
    const trigger = validateTrigger(input.trigger, now)
    const kept = input.id ? existing.get(input.id) : undefined
    if (kept && schedules.some((s) => s.id === kept.id)) {
      throw new Error(`Duplicate schedule id: ${kept.id}`)
    }
    const sameTrigger =
      kept !== undefined &&
      JSON.stringify(kept.trigger) === JSON.stringify(trigger)
    const schedule: ScheduleDefinition = {
      id: kept?.id ?? newScheduleId(),
      name,
      prompt,
      trigger,
      enabled: input.enabled !== false,
      createdAt: kept?.createdAt ?? now.toISOString(),
      lastRunAt: kept?.lastRunAt ?? null,
      lastRunStatus: kept?.lastRunStatus ?? null,
      nextRunAt: null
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

/**
 * The next firing strictly after `from`, or null when there is none
 * (a one-shot whose time has passed). Interval schedules anchor on the
 * last run (creation, before the first) and step over slots already in
 * the past — the mechanism behind "no catch-up burst": recomputing
 * from now always lands in the future.
 */
export function computeNextRun(
  timing: { trigger: ScheduleTrigger; createdAt: string; lastRunAt: string | null },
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
    case 'daily': {
      const { hours, minutes } = parseTimeOfDay(trigger.time)
      const candidate = new Date(from)
      candidate.setHours(hours, minutes, 0, 0)
      if (candidate.getTime() <= from.getTime()) candidate.setDate(candidate.getDate() + 1)
      return candidate
    }
    case 'weekly': {
      const { hours, minutes } = parseTimeOfDay(trigger.time)
      const candidate = new Date(from)
      candidate.setHours(hours, minutes, 0, 0)
      for (let i = 0; i < 8; i++) {
        if (candidate.getDay() === trigger.dayOfWeek && candidate.getTime() > from.getTime()) {
          return candidate
        }
        candidate.setDate(candidate.getDate() + 1)
      }
      return null
    }
    case 'once': {
      const at = Date.parse(trigger.at)
      if (Number.isNaN(at)) return null
      return at > from.getTime() ? new Date(at) : null
    }
  }
}

function appendRunRecord(botName: string, record: ScheduleRunRecord): void {
  appendFileSync(scheduleRunsPath(botName), JSON.stringify(record) + '\n')
}

/** The newest run records for a bot (oldest first within the window). */
export function loadScheduleRuns(botName: string, limit: number = RUNS_READ_CAP): ScheduleRunRecord[] {
  const path = scheduleRunsPath(botName)
  if (!existsSync(path)) return []
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  const records: ScheduleRunRecord[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (!isRecordValue(parsed)) continue
      const status = parsed['status']
      if (
        typeof parsed['scheduleId'] === 'string' &&
        typeof parsed['name'] === 'string' &&
        typeof parsed['firedAt'] === 'string' &&
        (status === 'done' ||
          status === 'failed' ||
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
          ...(typeof parsed['detail'] === 'string' ? { detail: parsed['detail'] } : {})
        })
      }
    } catch {
      // Torn or corrupt line: skip it, like the conversation journal does.
    }
  }
  return records.slice(-limit)
}

interface PendingRun {
  scheduleId: string
  name: string
  firedAt: string
  dispatched: boolean
  failed: boolean
}

export interface SchedulerDeps {
  sessions: SessionManager
  /** Fresh bot reads (definitions change under the scheduler's feet). */
  listBots?: () => BotDefinition[]
  getBot?: (name: string) => BotDefinition | null
  /** Called after any schedule state change, with the bot's fresh list. */
  onEvent?: (botName: string, schedules: ScheduleSummary[]) => void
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
  private nowFn: () => Date
  private tickMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  /** Fired runs whose turns have not finished yet, per bot, in order. */
  private pending = new Map<string, PendingRun[]>()

  constructor(deps: SchedulerDeps) {
    this.sessions = deps.sessions
    this.listBotsFn = deps.listBots ?? listBots
    this.getBotFn = deps.getBot ?? getBot
    this.onEvent = deps.onEvent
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
   * app was closed are not fired late — each next run is recomputed
   * into the future, and a one-shot whose time passed is recorded as
   * missed and disabled.
   */
  private settleOnBoot(): void {
    const now = this.nowFn()
    for (const bot of this.listBotsFn()) {
      const schedules = listSchedules(bot.name)
      if (schedules.length === 0) continue
      let changed = false
      for (const schedule of schedules) {
        if (schedule.lastRunStatus === 'running') {
          schedule.lastRunStatus = 'failed'
          changed = true
          appendRunRecord(bot.name, {
            scheduleId: schedule.id,
            name: schedule.name,
            firedAt: schedule.lastRunAt ?? now.toISOString(),
            finishedAt: now.toISOString(),
            status: 'failed',
            detail: 'アプリの再起動で中断されました。'
          })
        }
        if (!schedule.enabled) continue
        if (schedule.trigger.kind === 'once') {
          const next = computeNextRun(schedule, now)
          if (next === null) {
            // Its moment passed while the app was closed (or before
            // it ever ran): record the miss instead of firing late.
            if (!schedule.lastRunAt) {
              appendRunRecord(bot.name, {
                scheduleId: schedule.id,
                name: schedule.name,
                firedAt: schedule.trigger.at,
                finishedAt: now.toISOString(),
                status: 'skipped-missed'
              })
            }
            schedule.enabled = false
            schedule.nextRunAt = null
            changed = true
          } else if (schedule.nextRunAt !== next.toISOString()) {
            schedule.nextRunAt = next.toISOString()
            changed = true
          }
          continue
        }
        const next = computeNextRun(schedule, now)
        const nextIso = next?.toISOString() ?? null
        if (schedule.nextRunAt !== nextIso) {
          schedule.nextRunAt = nextIso
          changed = true
        }
      }
      if (changed) {
        writeSchedules(bot.name, schedules)
        this.emit(bot.name, schedules)
      }
    }
  }

  /** One scheduler pass over every bot's schedules. */
  tick(): void {
    const now = this.nowFn()
    for (const bot of this.listBotsFn()) {
      const schedules = listSchedules(bot.name)
      if (schedules.length === 0) continue
      let changed = false
      for (const schedule of schedules) {
        if (!schedule.enabled) continue
        if (!schedule.nextRunAt) {
          schedule.nextRunAt = computeNextRun(schedule, now)?.toISOString() ?? null
          changed = true
          continue
        }
        if (Date.parse(schedule.nextRunAt) > now.getTime()) continue
        // The slot is due.
        if (bot.paused) {
          this.recordSkip(bot, schedule, now, 'skipped-paused')
          changed = true
          continue
        }
        this.fire(bot, schedule, now)
        changed = true
      }
      if (changed) {
        writeSchedules(bot.name, schedules)
        this.emit(bot.name, schedules)
      }
    }
  }

  /** A due slot on a paused bot: recorded, consumed, never sent. */
  private recordSkip(
    bot: BotDefinition,
    schedule: ScheduleDefinition,
    now: Date,
    status: 'skipped-paused' | 'skipped-missed'
  ): void {
    appendRunRecord(bot.name, {
      scheduleId: schedule.id,
      name: schedule.name,
      firedAt: now.toISOString(),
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

  /** Fire one schedule: the prompt enters the bot's normal send path. */
  private fire(bot: BotDefinition, schedule: ScheduleDefinition, now: Date): void {
    schedule.lastRunAt = now.toISOString()
    schedule.lastRunStatus = 'running'
    if (schedule.trigger.kind === 'once') {
      // A one-shot disables itself as it fires (Orca's --once).
      schedule.enabled = false
      schedule.nextRunAt = null
    } else {
      schedule.nextRunAt = computeNextRun(schedule, now)?.toISOString() ?? null
    }
    const queue = this.pending.get(bot.name) ?? []
    queue.push({
      scheduleId: schedule.id,
      name: schedule.name,
      firedAt: schedule.lastRunAt,
      dispatched: false,
      failed: false
    })
    this.pending.set(bot.name, queue)
    this.sessions.send(bot, schedule.prompt, {
      schedule: { id: schedule.id, name: schedule.name }
    })
  }

  /**
   * Observe the bot's session events (wired in index.ts alongside the
   * window broadcast) to settle fired runs: a run is dispatched when
   * its tagged message reaches the agent, and finishes at that turn's
   * end — failed if the turn errored. Best-effort bookkeeping for the
   * history display; the conversation journal is the real record.
   */
  noteSessionEvent(botName: string, event: SessionEvent): void {
    const queue = this.pending.get(botName)
    if (!queue || queue.length === 0) return
    if (event.type === 'user_message' && event.scheduleId) {
      const run = queue.find((r) => r.scheduleId === event.scheduleId && !r.dispatched)
      if (run) run.dispatched = true
      return
    }
    if (event.type === 'error') {
      const run = queue.find((r) => r.dispatched)
      if (run) run.failed = true
      return
    }
    if (event.type === 'turn_end' || event.type === 'exit') {
      const index = queue.findIndex((r) => r.dispatched)
      if (index < 0) return
      const [run] = queue.splice(index, 1)
      if (queue.length === 0) this.pending.delete(botName)
      if (!run) return
      if (event.type === 'exit' && !run.failed) run.failed = true
      this.finalizeRun(botName, run)
    }
  }

  private finalizeRun(botName: string, run: PendingRun): void {
    const schedules = listSchedules(botName)
    const schedule = schedules.find((s) => s.id === run.scheduleId)
    appendRunRecord(botName, {
      scheduleId: run.scheduleId,
      name: run.name,
      firedAt: run.firedAt,
      finishedAt: this.nowFn().toISOString(),
      status: run.failed ? 'failed' : 'done'
    })
    if (schedule && schedule.lastRunStatus === 'running') {
      schedule.lastRunStatus = run.failed ? 'failed' : 'done'
      writeSchedules(botName, schedules)
      this.emit(botName, schedules)
    }
  }

  private emit(botName: string, schedules: ScheduleSummary[]): void {
    this.onEvent?.(botName, schedules)
  }
}
