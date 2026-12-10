// Batch BJ (journal turn records) — the turn record shape, its journal
// reader, Orca's settled-duration formatting, and the rewind/fork
// eligibility rules, shared by the main process (journal + sessions)
// and the renderer (header + per-message operations).
//
// The record is written once, when a turn settles, as a structured
// `turn` field on a system journal line (the memoryUpdated / tidyUp
// precedent — the journal stays append-only, and a turn that never
// settles simply has no record: absence is data, durations are never
// fabricated at display time).
//
// Orca references (clone ~/src/github.com/stablyai/orca):
//   - record shape: src/shared/agent-session/lifecycle/records/
//     agent-session-turn-record.ts
//   - duration: src/shared/native-chat/transcript/turns/
//     native-chat-duration.ts (formatNativeChatDuration, ported
//     verbatim below — MIT, Orca is MIT-licensed)
//   - settled seconds: structured-agent-session-turn-timing.ts
//   - rewind eligibility: native-chat-rewind-eligibility.ts

/** How a settled turn ended, in Orca's verdict vocabulary. */
export type TurnOutcome = 'success' | 'interrupted' | 'failure'

export interface TurnRecord {
  /** Manta's own turn id; the user opener line carries the same id. */
  turnId: string
  /** ISO timestamps of the turn's first and last journal activity. */
  startedAt: string
  completedAt: string
  /** Wall-clock duration in milliseconds (completedAt - startedAt). */
  durationMs: number
  outcome: TurnOutcome
  /** The provider's own turn id, when the provider exposes one (Codex). */
  providerTurnId?: string
  /** A native steer joined this turn while it ran. */
  steered?: boolean
}

const TURN_OUTCOMES: readonly TurnOutcome[] = ['success', 'interrupted', 'failure']

/** Read a turn record back off an untrusted journal field. */
export function readTurnRecord(value: unknown): TurnRecord | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (typeof record['turnId'] !== 'string' || record['turnId'] === '') return null
  if (typeof record['startedAt'] !== 'string' || typeof record['completedAt'] !== 'string') {
    return null
  }
  if (typeof record['durationMs'] !== 'number' || !Number.isFinite(record['durationMs'])) {
    return null
  }
  const outcome = record['outcome']
  if (typeof outcome !== 'string' || !TURN_OUTCOMES.includes(outcome as TurnOutcome)) {
    return null
  }
  const providerTurnId = record['providerTurnId']
  return {
    turnId: record['turnId'],
    startedAt: record['startedAt'],
    completedAt: record['completedAt'],
    durationMs: record['durationMs'],
    outcome: outcome as TurnOutcome,
    ...(typeof providerTurnId === 'string' && providerTurnId !== ''
      ? { providerTurnId }
      : {}),
    ...(record['steered'] === true ? { steered: true } : {})
  }
}

/**
 * Orca's settled-turn seconds (structured-agent-session-turn-timing):
 * only a completed or interrupted turn carries a duration; the plain
 * wall clock between the record's own stamps is the figure (Manta's
 * records are written at settle time, so startedAt/completedAt are
 * the turn's real bounds — no requestedAt split exists here).
 */
export function settledTurnSeconds(record: TurnRecord): number | null {
  if (record.outcome !== 'success' && record.outcome !== 'interrupted' && record.outcome !== 'failure') {
    return null
  }
  const started = Date.parse(record.startedAt)
  const completed = Date.parse(record.completedAt)
  if (Number.isFinite(started) && Number.isFinite(completed) && completed >= started) {
    return Math.floor((completed - started) / 1000)
  }
  if (Number.isFinite(record.durationMs) && record.durationMs >= 0) {
    return Math.floor(record.durationMs / 1000)
  }
  return null
}

/**
 * Orca's formatNativeChatDuration, verbatim: whole seconds under a
 * minute, "Nm Ns" under an hour, "Nh Nm Ns" beyond.
 */
export function formatTurnDuration(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0
  if (safeSeconds < 60) return `${safeSeconds}s`
  const minutes = Math.floor(safeSeconds / 60)
  if (minutes < 60) return `${minutes}m ${safeSeconds % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m ${safeSeconds % 60}s`
}

/** The catalog key for a settled turn's status label, by outcome. */
export function turnStatusKey(outcome: TurnOutcome): string {
  switch (outcome) {
    case 'interrupted':
      return '{value} 後に中断'
    case 'failure':
      return '{value} 後に失敗'
    default:
      return '{value} で完了'
  }
}

/**
 * The journal fields the rewind/fork eligibility rules read. A plain
 * structural view so the main process (journal lines) and the renderer
 * (chat items) apply the same rules.
 */
export interface TurnMessageShape {
  role: string
  turnId?: string
  steered?: boolean
  hostTurn?: string
  scheduleId?: string
  workerWake?: string
  itemWake?: number
  autoContinue?: boolean
}

/**
 * Orca's nativeChatRowOffersRewind, mapped onto Manta's journal
 * fields: the row is the owner's own top-level opener of a settled
 * turn — not a steer (rewinding one would discard its opener too),
 * not a host/command turn (hostTurn ≈ Orca's command/sentAs/from),
 * not a schedule run or a worker/item wake (automationRun/from), and
 * not an auto-continue prompt. The turn must carry an id and a record
 * (the caller supplies `settled`); the conversation must be idle,
 * which the caller checks at click time.
 */
export function turnRewindOffered(message: TurnMessageShape, settled: boolean): boolean {
  return (
    message.role === 'user' &&
    settled &&
    typeof message.turnId === 'string' &&
    message.turnId !== '' &&
    message.steered !== true &&
    message.hostTurn === undefined &&
    message.scheduleId === undefined &&
    message.workerWake === undefined &&
    message.itemWake === undefined &&
    message.autoContinue !== true
  )
}

/**
 * Orca's fork offer, mapped: the row is an assistant message of a
 * settled turn (the caller passes the turn's final assistant row and
 * the record). Schedule-result rows render outside the turn flow in
 * Manta and never offer fork.
 */
export function turnForkOffered(settled: boolean, isScheduleResult: boolean): boolean {
  return settled && !isScheduleResult
}
