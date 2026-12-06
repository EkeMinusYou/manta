/**
 * Schedule occurrence engine — a port of Orca's automation scheduling
 * modules (MIT; see THIRD-PARTY-NOTICES.md), merged into one file with
 * only import paths and the clipboard-size helper adapted:
 *
 * - shared/automations/scheduling/automation-schedule-calendar.ts
 * - shared/automations/scheduling/automation-cron-field-parsing.ts
 * - shared/automations/scheduling/automation-schedule-canonical-form.ts
 * - shared/automations/scheduling/automation-schedule-parsing.ts
 * - shared/automations/scheduling/automation-cron-occurrence.ts
 * - shared/automations/scheduling/automation-schedule-occurrences.ts
 *
 * The dialect is Orca's, read from its source, not invented here:
 * a stored expression is either an RRULE built from
 * FREQ=HOURLY|DAILY|WEEKLY with BYDAY (weekly only), BYHOUR and
 * BYMINUTE, or a 5-field cron in the vixie/POSIX dialect. Occurrences
 * are read on the schedule's own wall clock (its stored timezone), so
 * a zone the owner named holds on any host.
 */

// ─── automation-schedule-calendar.ts ────────────────────────────────

// The wall clock a schedule's hours and days are read in: the automation's own timezone, so a host
// in another zone (a paired server, an SSH box, a travelling laptop) runs it when its owner meant.
const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
// Offsets change on quarter-hour instants, so one lookup serves each quarter hour.
const OFFSET_BUCKET_MS = 15 * MINUTE_MS
const OFFSET_CACHE_SIZE = 1024

export type ScheduleWallTime = {
  month: number
  day: number
  weekday: number
  hour: number
  minute: number
}

export type ScheduleCalendar = {
  fields: (timestamp: number) => ScheduleWallTime
  startOfDay: (timestamp: number) => number
  /** Calendar steps, not 24h ones; DST days are not 24 hours long. */
  addDays: (day: number, days: number) => number
  atTime: (day: number, hour: number, minute: number) => number
}

export const LOCAL_SCHEDULE_CALENDAR: ScheduleCalendar = {
  fields: (timestamp) => {
    const date = new Date(timestamp)
    return {
      month: date.getMonth() + 1,
      day: date.getDate(),
      weekday: date.getDay(),
      hour: date.getHours(),
      minute: date.getMinutes()
    }
  },
  startOfDay: (timestamp) => {
    const date = new Date(timestamp)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  },
  addDays: (day, days) => {
    const date = new Date(day)
    date.setDate(date.getDate() + days)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  },
  atTime: (day, hour, minute) => {
    const date = new Date(day)
    date.setHours(hour, minute, 0, 0)
    return date.getTime()
  }
}

function zonedCalendar(timeZone: string): ScheduleCalendar {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric'
  })
  const offsets = new Map<number, number>()
  // Wall time minus the instant, in ms; cached because a cron scan asks once per minute.
  const offsetAt = (timestamp: number): number => {
    const bucket = Math.floor(timestamp / OFFSET_BUCKET_MS)
    let offset = offsets.get(bucket)
    if (offset === undefined) {
      const parts = Object.fromEntries(
        format.formatToParts(bucket * OFFSET_BUCKET_MS).map((part) => [part.type, part.value])
      )
      const wall = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour),
        Number(parts.minute)
      )
      offset = wall - bucket * OFFSET_BUCKET_MS
      if (offsets.size >= OFFSET_CACHE_SIZE) {
        offsets.clear()
      }
      offsets.set(bucket, offset)
    }
    return offset
  }
  const wallOf = (timestamp: number) => new Date(timestamp + offsetAt(timestamp))
  // As local Date math resolves it: a skipped time moves forward, a repeated one takes the first.
  const instantOf = (wall: number): number => {
    const before = offsetAt(wall - DAY_MS)
    const after = offsetAt(wall + DAY_MS)
    const early = wall - before
    const late = wall - after
    const earlyFits = offsetAt(early) === before
    const lateFits = offsetAt(late) === after
    if (earlyFits && lateFits) {
      return Math.min(early, late)
    }
    return lateFits && !earlyFits ? late : early
  }
  const wallMidnight = (timestamp: number) => {
    const wall = timestamp + offsetAt(timestamp)
    return wall - (((wall % DAY_MS) + DAY_MS) % DAY_MS)
  }
  return {
    fields: (timestamp) => {
      const wall = wallOf(timestamp)
      return {
        month: wall.getUTCMonth() + 1,
        day: wall.getUTCDate(),
        weekday: wall.getUTCDay(),
        hour: wall.getUTCHours(),
        minute: wall.getUTCMinutes()
      }
    },
    startOfDay: (timestamp) => instantOf(wallMidnight(timestamp)),
    addDays: (day, days) => instantOf(wallMidnight(day) + days * DAY_MS),
    atTime: (day, hour, minute) =>
      instantOf(wallMidnight(day) + hour * 60 * MINUTE_MS + minute * MINUTE_MS)
  }
}

/** Whether Intl knows the zone; a schedule stored in an unknown one runs on the host's clock. */
export function isKnownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

export function unknownTimeZoneMessage(timeZone: string): string {
  return `Unknown time zone ${JSON.stringify(timeZone)}; use an IANA name like America/New_York.`
}

/** The host's own clock when the zone is absent, unknown, or the host's; otherwise that zone's. */
export function automationScheduleCalendar(timeZone: string | undefined): ScheduleCalendar {
  if (!timeZone || timeZone === Intl.DateTimeFormat().resolvedOptions().timeZone) {
    return LOCAL_SCHEDULE_CALENDAR
  }
  try {
    return zonedCalendar(timeZone)
  } catch {
    // An unknown zone (an older host's or a hand-edited one) keeps the behaviour it always had.
    return LOCAL_SCHEDULE_CALENDAR
  }
}

// ─── automation-cron-field-parsing.ts ───────────────────────────────

// Orca's cron dialect (vixie/POSIX):
// - `N/step` is the open-ended sequence `N-max/step`; a bare `N` is only itself (#15723).
// - A day field is restricted iff no term of it ranges over a star, so `1-31` restricts but
//   `*/2` does not (#15896). Restriction is lexical: the expanded set cannot tell `1-31` from
//   `*`. When both day fields are restricted the day matches on either; otherwise on both.
// - A field step is bounded by the count of distinct values the field holds; a step of 90 on
//   minutes is one value at :00, never "every 90 minutes" (#15895).
export type CronParseOptions = {
  /** Reject oversized steps and non-decimal numbers in new input, but preserve stored cadence instead of throwing on legacy rows mid-tick. */
  strictInput?: boolean
}

export const MONTH_NAMES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12
}

export const DAY_NAMES: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6
}

// Cron numbers are decimal digits; stored rows keep Number()'s wider reading (`0x10` fires at :16).
function parseCronInteger(value: string, strictInput: boolean): number {
  return strictInput && !/^\d+$/.test(value) ? Number.NaN : Number(value)
}

function parseCronNumber(
  value: string,
  names: Record<string, number> | null,
  field: string,
  strictInput: boolean
): number {
  const normalized = value.toUpperCase()
  const named = names?.[normalized]
  const parsed = named ?? parseCronInteger(normalized, strictInput)
  if (!Number.isInteger(parsed)) {
    throw new Error(`Invalid cron ${field}.`)
  }
  return parsed
}

export function parseCronField(args: {
  value: string
  min: number
  max: number
  field: string
  names?: Record<string, number>
  normalize?: (value: number) => number
  // Bound by distinct values after aliases: weekday 0–7 holds seven days, so */8 is oversized.
  distinctValueCount?: number
  strictInput: boolean
}): Set<number> {
  const { strictInput } = args
  const result = new Set<number>()
  for (const rawPart of args.value.split(',')) {
    const part = rawPart.trim()
    if (!part) {
      throw new Error(`Invalid cron ${args.field}.`)
    }
    const stepParts = part.split('/')
    if (stepParts.length > 2) {
      throw new Error(`Invalid cron ${args.field}.`)
    }
    const [rangePart, stepPart] = stepParts
    if (!rangePart) {
      throw new Error(`Invalid cron ${args.field}.`)
    }
    const step = stepPart === undefined ? 1 : parseCronInteger(stepPart, strictInput)
    if (!Number.isInteger(step) || step < 1) {
      throw new Error(`Invalid cron ${args.field}.`)
    }
    const domainSize = args.distinctValueCount ?? args.max - args.min + 1
    if (strictInput && step > domainSize) {
      throw new Error(`Cron ${args.field} step must be between 1 and ${domainSize}.`)
    }

    let start: number
    let end: number
    if (rangePart === '*') {
      start = args.min
      end = args.max
    } else if (rangePart.includes('-')) {
      const rangeParts = rangePart.split('-')
      if (rangeParts.length !== 2 || !rangeParts[0] || !rangeParts[1]) {
        throw new Error(`Invalid cron ${args.field}.`)
      }
      const [startPart, endPart] = rangeParts
      start = parseCronNumber(startPart, args.names ?? null, args.field, strictInput)
      end = parseCronNumber(endPart, args.names ?? null, args.field, strictInput)
    } else {
      start = parseCronNumber(rangePart, args.names ?? null, args.field, strictInput)
      // `N/step` is the open-ended `N-max/step` sequence; a bare `N` is only itself.
      end = stepPart === undefined ? start : args.max
    }

    const normalizedStart = args.normalize?.(start) ?? start
    const normalizedEnd = args.normalize?.(end) ?? end
    if (
      start < args.min ||
      start > args.max ||
      end < args.min ||
      end > args.max ||
      normalizedStart < args.min ||
      normalizedStart > args.max ||
      normalizedEnd < args.min ||
      normalizedEnd > args.max ||
      start > end
    ) {
      throw new Error(`Invalid cron ${args.field}.`)
    }
    for (let value = start; value <= end; value += step) {
      result.add(args.normalize?.(value) ?? value)
    }
  }
  if (result.size === 0) {
    throw new Error(`Invalid cron ${args.field}.`)
  }
  return result
}

// Follow vixie/robfig star restriction, including */2, over ambiguous crontab prose; treating it as restricted flips AND to OR and fires ~8x more.
export function isCronFieldRestricted(field: string): boolean {
  return !field.split(',').some((term) => term.split('/')[0].trim() === '*')
}

// ─── automation-schedule-canonical-form.ts ──────────────────────────

/** The form parsed, sent and stored: RRULE keywords are case-insensitive ASCII (RFC 5545 §3.3.10), and older parsers match only uppercase. */
export function canonicalAutomationSchedule(schedule: string): string {
  return schedule.includes('=')
    ? schedule.replace(/[a-z]+/g, (text) => text.toUpperCase())
    : schedule
}

// ─── automation-schedule-parsing.ts ─────────────────────────────────

export type AutomationSchedulePreset = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'custom'

export const AUTOMATION_CRON_EXPRESSION_MAX_BYTES = 2 * 1024
export type ParsedRrule = {
  kind: 'rrule'
  freq: 'HOURLY' | 'DAILY' | 'WEEKLY'
  byDay: string[]
  byHour: number
  byMinute: number
  /** First part the scheduler drops; stored rules still run without it. */
  ignoredPart: string | null
}

export type ParsedCron = {
  kind: 'cron'
  minutes: Set<number>
  hours: Set<number>
  daysOfMonth: Set<number>
  months: Set<number>
  daysOfWeek: Set<number>
  dayOfMonthRestricted: boolean
  dayOfWeekRestricted: boolean
  /** No `*` term in minute or hour: each time names one wall-clock moment, so DST must not skip or repeat it. */
  fixedTime: boolean
}

export type ParsedSchedule = ParsedRrule | ParsedCron

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR'] as const
const RRULE_PARTS_BY_FREQ = {
  HOURLY: ['FREQ', 'BYMINUTE'],
  DAILY: ['FREQ', 'BYHOUR', 'BYMINUTE'],
  WEEKLY: ['FREQ', 'BYDAY', 'BYHOUR', 'BYMINUTE']
} as const
// Parts that match what the scheduler already does, so dropping them changes nothing.
const NO_OP_RRULE_PARTS = new Set([
  'INTERVAL=1',
  'BYSECOND=0',
  ...DAY_CODES.map((day) => `WKST=${day}`)
])

function parseRrule(rrule: string): ParsedRrule {
  const entries = new Map<string, string>()
  let ignoredPart: string | null = null
  for (const part of canonicalAutomationSchedule(rrule).split(';')) {
    if (!part) {
      continue
    }
    const [key, value, extra] = part.split('=')
    const upperKey = key?.toUpperCase()
    if (!upperKey || !value || extra !== undefined) {
      ignoredPart ??= part
    }
    if (upperKey && value) {
      // A repeated key overwrites the earlier one, so the earlier part is the one dropped.
      const earlier = entries.get(upperKey)
      if (earlier !== undefined) {
        ignoredPart ??= `${upperKey}=${earlier}`
      }
      entries.set(upperKey, value)
    }
  }
  const freq = entries.get('FREQ')
  if (freq !== 'HOURLY' && freq !== 'DAILY' && freq !== 'WEEKLY') {
    throw new Error('Unsupported automation recurrence.')
  }
  if (ignoredPart === null) {
    const supported: readonly string[] = RRULE_PARTS_BY_FREQ[freq]
    for (const [key, value] of entries) {
      if (!supported.includes(key) && !NO_OP_RRULE_PARTS.has(`${key}=${value}`)) {
        ignoredPart = `${key}=${value}`
        break
      }
    }
  }
  const byHour = Number(entries.get('BYHOUR') ?? '9')
  const byMinute = Number(entries.get('BYMINUTE') ?? '0')
  if (!Number.isInteger(byHour) || byHour < 0 || byHour > 23) {
    throw new Error('Invalid recurrence hour.')
  }
  if (!Number.isInteger(byMinute) || byMinute < 0 || byMinute > 59) {
    throw new Error('Invalid recurrence minute.')
  }
  const byDay = (entries.get('BYDAY') ?? '').split(',').filter(Boolean)
  if (
    freq === 'WEEKLY' &&
    (byDay.length === 0 ||
      byDay.some((day) => !DAY_CODES.includes(day as (typeof DAY_CODES)[number])))
  ) {
    throw new Error('Invalid recurrence day.')
  }
  return { kind: 'rrule', freq, byDay, byHour, byMinute, ignoredPart }
}

export function parseCronExpression(
  expression: string,
  options: CronParseOptions = {}
): ParsedCron {
  const parts = getAutomationCronExpressionFields(expression, 6)
  if (parts.length !== 5) {
    throw new Error('Cron schedule must have five fields.')
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts
  const strictInput = options.strictInput ?? false
  return {
    kind: 'cron',
    minutes: parseCronField({
      value: minute,
      min: 0,
      max: 59,
      field: 'minute',
      strictInput
    }),
    hours: parseCronField({ value: hour, min: 0, max: 23, field: 'hour', strictInput }),
    daysOfMonth: parseCronField({
      value: dayOfMonth,
      min: 1,
      max: 31,
      field: 'day of month',
      strictInput
    }),
    months: parseCronField({
      value: month,
      min: 1,
      max: 12,
      field: 'month',
      names: MONTH_NAMES,
      strictInput
    }),
    daysOfWeek: parseCronField({
      value: dayOfWeek,
      min: 0,
      max: 7,
      field: 'day of week',
      names: DAY_NAMES,
      normalize: (value) => (value === 7 ? 0 : value),
      distinctValueCount: 7,
      strictInput
    }),
    dayOfMonthRestricted: isCronFieldRestricted(dayOfMonth),
    dayOfWeekRestricted: isCronFieldRestricted(dayOfWeek),
    fixedTime: isCronFieldRestricted(minute) && isCronFieldRestricted(hour)
  }
}

export function getAutomationCronExpressionFields(expression: string, maxFields = 5): string[] {
  // Orca gates this on its clipboard byte-length helper; the same 2 KiB
  // cap is applied here with Buffer.byteLength.
  if (Buffer.byteLength(expression, 'utf8') > AUTOMATION_CRON_EXPRESSION_MAX_BYTES) {
    return []
  }
  const fields: string[] = []
  let tokenStart = -1
  for (let index = 0; index <= expression.length; index += 1) {
    const isEnd = index === expression.length
    if (!isEnd && !isAutomationCronFieldWhitespace(expression.charCodeAt(index))) {
      if (tokenStart === -1) {
        tokenStart = index
      }
      continue
    }
    if (tokenStart !== -1) {
      fields.push(expression.slice(tokenStart, index))
      tokenStart = -1
      if (fields.length >= maxFields) {
        break
      }
    }
  }
  return fields
}

function isAutomationCronFieldWhitespace(code: number): boolean {
  return (
    code === 32 ||
    (code >= 9 && code <= 13) ||
    code === 160 ||
    code === 5760 ||
    (code >= 8192 && code <= 8202) ||
    code === 8232 ||
    code === 8233 ||
    code === 8239 ||
    code === 8287 ||
    code === 12288 ||
    code === 65279
  )
}

export function parseSchedule(schedule: string, options: CronParseOptions = {}): ParsedSchedule {
  const trimmed = schedule.trim()
  if (trimmed.includes('=')) {
    return parseRrule(trimmed)
  }
  return parseCronExpression(trimmed, options)
}

/** Rebuilds a stored RRULE from the cadence that runs, so new-input checks accept it. */
export function withoutIgnoredRruleParts(schedule: string): string {
  try {
    const rule = parseSchedule(schedule)
    if (rule.kind === 'cron' || rule.ignoredPart === null) {
      return schedule
    }
    return [
      `FREQ=${rule.freq}`,
      ...(rule.freq === 'WEEKLY' ? [`BYDAY=${rule.byDay.join(',')}`] : []),
      ...(rule.freq === 'HOURLY' ? [] : [`BYHOUR=${rule.byHour}`]),
      `BYMINUTE=${rule.byMinute}`
    ].join(';')
  } catch {
    return schedule
  }
}

export function parseAutomationRrule(rrule: string): {
  preset: AutomationSchedulePreset
  hour: number
  minute: number
  dayOfWeek: number
} {
  const rule = parseRrule(rrule)
  if (rule.freq === 'HOURLY') {
    return { preset: 'hourly', hour: rule.byHour, minute: rule.byMinute, dayOfWeek: 1 }
  }
  if (rule.freq === 'DAILY') {
    return { preset: 'daily', hour: rule.byHour, minute: rule.byMinute, dayOfWeek: 1 }
  }
  if (rule.byDay.join(',') === WEEKDAY_CODES.join(',')) {
    return { preset: 'weekdays', hour: rule.byHour, minute: rule.byMinute, dayOfWeek: 1 }
  }
  if (rule.byDay.length !== 1) {
    throw new Error('Invalid recurrence day.')
  }
  const dayCode = rule.byDay[0]
  const dayOfWeek = DAY_CODES.indexOf(dayCode as (typeof DAY_CODES)[number])
  if (dayOfWeek === -1) {
    throw new Error('Invalid recurrence day.')
  }
  return {
    preset: 'weekly',
    hour: rule.byHour,
    minute: rule.byMinute,
    dayOfWeek
  }
}

export function tryParseAutomationRrule(
  rrule: string
): ReturnType<typeof parseAutomationRrule> | null {
  try {
    return parseAutomationRrule(rrule)
  } catch {
    return null
  }
}

// ─── automation-cron-occurrence.ts ──────────────────────────────────

const CRON_SCAN_DAYS = 9 * 366

export function startOfLocalDay(timestamp: number): number {
  return LOCAL_SCHEDULE_CALENDAR.startOfDay(timestamp)
}

export function addLocalDays(day: number, days: number): number {
  return LOCAL_SCHEDULE_CALENDAR.addDays(day, days)
}

// Why: local-field recomposition resolves a repeated fall-back minute to the earlier offset.
export function floorToMinute(timestamp: number): number {
  return Math.floor(timestamp / 60_000) * 60_000
}

export function cronMatches(
  rule: ParsedCron,
  timestamp: number,
  calendar: ScheduleCalendar = LOCAL_SCHEDULE_CALENDAR
): boolean {
  const wall = calendar.fields(timestamp)
  return (
    cronWallDateMatches(rule, wall) && rule.hours.has(wall.hour) && rule.minutes.has(wall.minute)
  )
}

export function cronDateMatches(
  rule: ParsedCron,
  timestamp: number,
  calendar: ScheduleCalendar = LOCAL_SCHEDULE_CALENDAR
): boolean {
  return cronWallDateMatches(rule, calendar.fields(timestamp))
}

function cronWallDateMatches(
  rule: ParsedCron,
  wall: { month: number; day: number; weekday: number }
): boolean {
  if (!rule.months.has(wall.month)) {
    return false
  }
  const dayOfMonthMatches = rule.daysOfMonth.has(wall.day)
  const dayOfWeekMatches = rule.daysOfWeek.has(wall.weekday)
  // Dialect rule; the flags are lexical (`isCronFieldRestricted`), not set sizes.
  if (rule.dayOfMonthRestricted && rule.dayOfWeekRestricted) {
    return dayOfMonthMatches || dayOfWeekMatches
  }
  return dayOfMonthMatches && dayOfWeekMatches
}

export function cronHasPossibleOccurrence(rule: ParsedCron, anchor: number): boolean {
  let day = startOfLocalDay(anchor)
  for (let i = 0; i < CRON_SCAN_DAYS; i += 1) {
    if (cronDateMatches(rule, day)) {
      return true
    }
    day = addLocalDays(day, 1)
  }
  return false
}

// ─── automation-schedule-occurrences.ts ─────────────────────────────

const DAY_MS_FOR_SCAN = 24 * 60 * MINUTE_MS
// Why: valid cron expressions like Feb 29 can have an 8-year gap across non-leap centuries.
const CRON_SCAN_MINUTES = CRON_SCAN_DAYS * 24 * 60

function dayMatches(rule: ParsedRrule, calendar: ScheduleCalendar, timestamp: number): boolean {
  if (rule.freq === 'DAILY') {
    return true
  }
  const code = DAY_CODES[calendar.fields(timestamp).weekday]
  return code !== undefined && rule.byDay.includes(code)
}

/** The nearest time after `anchor` (direction 1) or at or before it (-1) that `timesOn` names. */
function scanDayCandidates(
  calendar: ScheduleCalendar,
  anchor: number,
  direction: 1 | -1,
  days: number,
  timesOn: (day: number) => number[]
): number | null {
  let day = calendar.startOfDay(anchor)
  for (let i = 0; i < days; i += 1) {
    let nearest: number | null = null
    for (const candidate of timesOn(day)) {
      const inRange = direction === 1 ? candidate > anchor : candidate <= anchor
      if (inRange && (nearest === null || (candidate - nearest) * direction < 0)) {
        nearest = candidate
      }
    }
    if (nearest !== null) {
      return nearest
    }
    day = calendar.addDays(day, direction)
  }
  return null
}

function rruleTimesOn(rule: ParsedRrule, calendar: ScheduleCalendar, day: number): number[] {
  const candidate = calendar.atTime(day, rule.byHour, rule.byMinute)
  return dayMatches(rule, calendar, candidate) ? [candidate] : []
}

// Why: a fixed time resolves as an RRULE time does (RFC 5545): a fall-back repeat fires once, on
// its first pass, and a time spring-forward skips fires the gap's length later.
function fixedCronTimesOn(rule: ParsedCron, calendar: ScheduleCalendar, day: number): number[] {
  if (!cronDateMatches(rule, day, calendar)) {
    return []
  }
  const times: number[] = []
  for (const hour of rule.hours) {
    for (const minute of rule.minutes) {
      times.push(calendar.atTime(day, hour, minute))
    }
  }
  return times
}

function timesOnDay(rule: ParsedSchedule, calendar: ScheduleCalendar): (day: number) => number[] {
  return rule.kind === 'cron'
    ? (day) => fixedCronTimesOn(rule, calendar, day)
    : (day) => rruleTimesOn(rule, calendar, day)
}

function hourlyMatches(rule: ParsedRrule, calendar: ScheduleCalendar, timestamp: number): boolean {
  return calendar.fields(timestamp).minute === rule.byMinute
}

// Why: walk absolute minutes; recomposing local fields can't address the second pass of a fall-back hour.
function nextMatchingMinute(
  dtstart: number,
  after: number,
  matches: (timestamp: number) => boolean
): number {
  let candidate = floorToMinute(Math.max(dtstart, after))
  if (candidate <= after || candidate < dtstart) {
    candidate += MINUTE_MS
  }
  for (let i = 0; i < CRON_SCAN_MINUTES; i += 1) {
    if (matches(candidate)) {
      return candidate
    }
    candidate += MINUTE_MS
  }
  throw new Error('Unable to compute next automation run.')
}

function latestMatchingMinute(
  dtstart: number,
  now: number,
  matches: (timestamp: number) => boolean
): number | null {
  let candidate = floorToMinute(now)
  for (let i = 0; i < CRON_SCAN_MINUTES && candidate >= dtstart; i += 1) {
    if (matches(candidate)) {
      return candidate
    }
    candidate -= MINUTE_MS
  }
  return null
}

export function buildAutomationRrule(args: {
  preset: Exclude<AutomationSchedulePreset, 'custom'>
  hour: number
  minute: number
  dayOfWeek?: number
}): string {
  const hour = Math.max(0, Math.min(23, Math.floor(args.hour)))
  const minute = Math.max(0, Math.min(59, Math.floor(args.minute)))
  if (args.preset === 'hourly') {
    return `FREQ=HOURLY;BYMINUTE=${minute}`
  }
  if (args.preset === 'weekdays') {
    return `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=${hour};BYMINUTE=${minute}`
  }
  if (args.preset === 'weekly') {
    const day = DAY_CODES[Math.max(0, Math.min(6, Math.floor(args.dayOfWeek ?? 1)))]
    return `FREQ=WEEKLY;BYDAY=${day};BYHOUR=${hour};BYMINUTE=${minute}`
  }
  return `FREQ=DAILY;BYHOUR=${hour};BYMINUTE=${minute}`
}

export function buildAutomationCronSchedule(args: {
  preset: Exclude<AutomationSchedulePreset, 'custom'>
  hour: number
  minute: number
  dayOfWeek?: number
}): string {
  const hour = Math.max(0, Math.min(23, Math.floor(args.hour)))
  const minute = Math.max(0, Math.min(59, Math.floor(args.minute)))
  if (args.preset === 'hourly') {
    return `${minute} * * * *`
  }
  if (args.preset === 'weekdays') {
    return `${minute} ${hour} * * 1-5`
  }
  if (args.preset === 'weekly') {
    const day = Math.max(0, Math.min(6, Math.floor(args.dayOfWeek ?? 1)))
    return `${minute} ${hour} * * ${day}`
  }
  return `${minute} ${hour} * * *`
}

/** `timezone` is the automation's; its hours and days are read on that wall clock. */
export function nextAutomationOccurrenceAfter(
  rrule: string,
  dtstart: number,
  after: number,
  timezone?: string
): number {
  const rule = parseSchedule(rrule)
  const calendar = automationScheduleCalendar(timezone)
  if (rule.kind === 'cron' && !rule.fixedTime) {
    return nextMatchingMinute(dtstart, after, (candidate) => cronMatches(rule, candidate, calendar))
  }
  if (rule.kind === 'rrule' && rule.freq === 'HOURLY') {
    return nextMatchingMinute(dtstart, after, (candidate) =>
      hourlyMatches(rule, calendar, candidate)
    )
  }
  const candidate = scanDayCandidates(
    calendar,
    Math.max(dtstart - 1, after),
    1,
    CRON_SCAN_DAYS,
    timesOnDay(rule, calendar)
  )
  if (candidate === null) {
    throw new Error('Unable to compute next automation run.')
  }
  return candidate
}

export function latestAutomationOccurrenceAtOrBefore(
  rrule: string,
  dtstart: number,
  now: number,
  timezone?: string
): number | null {
  if (now < dtstart) {
    return null
  }
  const rule = parseSchedule(rrule)
  const calendar = automationScheduleCalendar(timezone)
  if (rule.kind === 'cron' && !rule.fixedTime) {
    return latestMatchingMinute(dtstart, now, (candidate) => cronMatches(rule, candidate, calendar))
  }
  if (rule.kind === 'rrule' && rule.freq === 'HOURLY') {
    return latestMatchingMinute(dtstart, now, (candidate) =>
      hourlyMatches(rule, calendar, candidate)
    )
  }
  // Back to dtstart and no further; the two spare days cover partial ends and short DST days.
  const days = Math.min(CRON_SCAN_DAYS, Math.ceil((now - dtstart) / DAY_MS_FOR_SCAN) + 2)
  const candidate = scanDayCandidates(calendar, now, -1, days, timesOnDay(rule, calendar))
  return candidate !== null && candidate >= dtstart ? candidate : null
}
