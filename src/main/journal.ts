import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir } from './bots'
import { FAILURE_KINDS, type FailureKind } from './failures'

/**
 * Per-bot conversation persistence. Everything lives inside the bot's own
 * folder, next to bot.json:
 *
 * - `conversation.jsonl` — the chat journal: one JSON object per line,
 *   appended as the conversation happens (user messages, the assistant
 *   text of each turn, system/error lines, one compact line per
 *   completed tool call, and worker dispatch lines — the task when a
 *   worker is dispatched and its result, or a pointer to it, when it
 *   finishes). Append-only, the way Orca's conversation journal is;
 *   rows are never rewritten.
 * - `session.json` — the provider session handles (Claude session id /
 *   Codex thread id) so a conversation can resume after an app restart.
 *
 * A plain JSONL file is used instead of Orca's SQLite journal: the rest of
 * Manta's per-bot state is already plain files in the bot folder, the
 * journal is only ever appended to and read back whole, and a file the
 * owner can open and read beats a database at this scale.
 */

export interface JournalMessage {
  role: 'user' | 'assistant' | 'system' | 'tool' | 'worker'
  text: string
  /** ISO timestamp of when the line was recorded. */
  at: string
  /**
   * Worker entries (role 'worker') only: the dispatch this line belongs
   * to, and the dispatch's status at the time of the line ('running' on
   * the dispatch line, 'done' / 'failed' on the completion line). The
   * chat folds all lines of one dispatch into a single worker card,
   * whose live state comes from the dispatch record (see workers.ts);
   * these lines are the compact durable record of the task and its
   * result (or a pointer to the full result file). Optional and
   * additive — older readers simply ignore them.
   */
  dispatchId?: string
  workerStatus?: string
  /**
   * User entries that came from a schedule firing (schedules.ts) only:
   * the schedule's id and display name, so restored history can tag the
   * bubble the way the live chat did. Optional and additive — older
   * readers simply ignore them.
   */
  scheduleId?: string
  scheduleName?: string
  /**
   * Tool entries (role 'tool') only: the tool's display name, and whether
   * the call failed. One journal line is written per completed tool call,
   * with `text` holding the one-line summary — enough for restored history
   * to show what the bot did without replaying full tool output.
   */
  toolName?: string
  failed?: boolean
  /**
   * Assistant entries only: the turn was stopped by the owner, so this
   * text is the partial reply as it stood when the stop landed. Optional
   * and additive — older readers simply ignore it.
   */
  stopped?: boolean
  /**
   * System entries for a failed turn only: the classified failure kind
   * (see failures.ts) and, for a usage limit, when it resets. The chat
   * restores its kind-specific guidance from these. Optional and
   * additive — older readers simply ignore them.
   */
  failureKind?: FailureKind
  failureResetsAt?: string
}

export function journalPath(botName: string): string {
  return join(botDir(botName), 'conversation.jsonl')
}

export function appendJournal(botName: string, entry: JournalMessage): void {
  // A single append write per line: readers tolerate a torn final line, so
  // a crash mid-append can lose at most the line being written.
  appendFileSync(journalPath(botName), JSON.stringify(entry) + '\n')
}

function isJournalMessage(value: unknown): value is JournalMessage {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    (record['role'] === 'user' ||
      record['role'] === 'assistant' ||
      record['role'] === 'system' ||
      record['role'] === 'tool' ||
      record['role'] === 'worker') &&
    typeof record['text'] === 'string'
  )
}

/**
 * Read the whole journal back. Lines that do not parse — above all a torn
 * final line from a crash mid-append — are skipped, never fatal.
 */
export function loadJournal(botName: string): JournalMessage[] {
  const path = journalPath(botName)
  if (!existsSync(path)) return []
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  const messages: JournalMessage[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (isJournalMessage(parsed)) {
        const message: JournalMessage = {
          role: parsed.role,
          text: parsed.text,
          at: typeof parsed.at === 'string' ? parsed.at : ''
        }
        if (typeof parsed.toolName === 'string') message.toolName = parsed.toolName
        if (typeof parsed.failed === 'boolean') message.failed = parsed.failed
        if (typeof parsed.stopped === 'boolean') message.stopped = parsed.stopped
        if (
          typeof parsed.failureKind === 'string' &&
          (FAILURE_KINDS as readonly string[]).includes(parsed.failureKind)
        ) {
          message.failureKind = parsed.failureKind as FailureKind
        }
        if (typeof parsed.failureResetsAt === 'string' && parsed.failureResetsAt) {
          message.failureResetsAt = parsed.failureResetsAt
        }
        if (typeof parsed.dispatchId === 'string' && parsed.dispatchId) {
          message.dispatchId = parsed.dispatchId
        }
        if (typeof parsed.workerStatus === 'string' && parsed.workerStatus) {
          message.workerStatus = parsed.workerStatus
        }
        if (typeof parsed.scheduleId === 'string' && parsed.scheduleId) {
          message.scheduleId = parsed.scheduleId
        }
        if (typeof parsed.scheduleName === 'string' && parsed.scheduleName) {
          message.scheduleName = parsed.scheduleName
        }
        messages.push(message)
      }
    } catch {
      // Torn or corrupt line: skip it and keep the rest of the history.
    }
  }
  return messages
}

/** The provider-side conversation handles a bot's sessions resume from. */
export interface ProviderSessionState {
  claudeSessionId?: string
  codexThreadId?: string
  /**
   * Antigravity's ACP session id (the print-mode era stored a
   * `--conversation` id in this slot; an id the ACP agent does not
   * know is simply forgotten on the next session open).
   */
  agyConversationId?: string
}

export function sessionStatePath(botName: string): string {
  return join(botDir(botName), 'session.json')
}

export function loadProviderSession(botName: string): ProviderSessionState {
  const path = sessionStatePath(botName)
  if (!existsSync(path)) return {}
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const state: ProviderSessionState = {}
    if (typeof parsed['claudeSessionId'] === 'string' && parsed['claudeSessionId']) {
      state.claudeSessionId = parsed['claudeSessionId']
    }
    if (typeof parsed['codexThreadId'] === 'string' && parsed['codexThreadId']) {
      state.codexThreadId = parsed['codexThreadId']
    }
    if (typeof parsed['agyConversationId'] === 'string' && parsed['agyConversationId']) {
      state.agyConversationId = parsed['agyConversationId']
    }
    return state
  } catch {
    return {}
  }
}

/**
 * Merge a patch into the stored provider session state. A key set to
 * `undefined` is removed (used when a provider reports it no longer knows
 * the stored session and the handle must be forgotten).
 */
export function saveProviderSession(
  botName: string,
  patch: Partial<ProviderSessionState>
): ProviderSessionState {
  const next: ProviderSessionState = { ...loadProviderSession(botName) }
  if ('claudeSessionId' in patch) {
    if (patch.claudeSessionId) next.claudeSessionId = patch.claudeSessionId
    else delete next.claudeSessionId
  }
  if ('codexThreadId' in patch) {
    if (patch.codexThreadId) next.codexThreadId = patch.codexThreadId
    else delete next.codexThreadId
  }
  if ('agyConversationId' in patch) {
    if (patch.agyConversationId) next.agyConversationId = patch.agyConversationId
    else delete next.agyConversationId
  }
  writeJsonFileAtomic(sessionStatePath(botName), next)
  return next
}
