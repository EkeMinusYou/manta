/**
 * Display-side reading of a schedule's custom expression (batch
 * BN-3): the settings form's live status line and field chips, in
 * the shape of Orca's AutomationCustomCronPanel — five parsed field
 * chips (Minute/Hour/Day/Month/Weekday) echoing the expression as
 * it is typed. This module only *displays*: it splits the cron
 * shape into its five fields and recognises the RRULE shape.
 * Validity is judged by the scheduler's own parser (main's
 * parseSchedule, surfaced through the precheck channel) — a field
 * split here never claims the expression is valid.
 */

export type ScheduleExpressionShape =
  | { kind: 'empty' }
  | { kind: 'rrule' }
  | { kind: 'cron'; fields: [string, string, string, string, string] }
  | { kind: 'other' }

export function scheduleExpressionShape(expression: string): ScheduleExpressionShape {
  const trimmed = expression.trim()
  if (!trimmed) return { kind: 'empty' }
  if (/^FREQ=/i.test(trimmed)) return { kind: 'rrule' }
  const fields = trimmed.split(/\s+/)
  if (fields.length === 5) {
    return { kind: 'cron', fields: fields as [string, string, string, string, string] }
  }
  return { kind: 'other' }
}

/**
 * Whether a precheck failure is about the expression itself (the
 * scheduler's expression messages, schedules.ts) rather than about
 * another field of the form — the live status line shows only its
 * own field's verdicts.
 */
export function isExpressionPrecheckError(error: string): boolean {
  return (
    // In the custom editor this is the parser rejecting the trigger
    // before strict expression validation.
    error.startsWith('Invalid schedule trigger:') ||
    error.startsWith('Invalid schedule expression:') ||
    error.startsWith('Schedule expression can never occur:') ||
    error.startsWith('Schedule expression has a part the scheduler does not run:')
  )
}
