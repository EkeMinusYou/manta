import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir } from './bots'

/**
 * Per-bot conversation persistence. Everything lives inside the bot's own
 * folder, next to bot.json:
 *
 * - `conversation.jsonl` — the chat journal: one JSON object per line,
 *   appended as the conversation happens (user messages, the final
 *   assistant text of each turn, and system/error lines). Append-only, the
 *   way Orca's conversation journal is; rows are never rewritten.
 * - `session.json` — the provider session handles (Claude session id /
 *   Codex thread id) so a conversation can resume after an app restart.
 *
 * A plain JSONL file is used instead of Orca's SQLite journal: the rest of
 * Manta's per-bot state is already plain files in the bot folder, the
 * journal is only ever appended to and read back whole, and a file the
 * owner can open and read beats a database at this scale.
 */

export interface JournalMessage {
  role: 'user' | 'assistant' | 'system'
  text: string
  /** ISO timestamp of when the line was recorded. */
  at: string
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
    (record['role'] === 'user' || record['role'] === 'assistant' || record['role'] === 'system') &&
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
        messages.push({
          role: parsed.role,
          text: parsed.text,
          at: typeof parsed.at === 'string' ? parsed.at : ''
        })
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
  writeJsonFileAtomic(sessionStatePath(botName), next)
  return next
}
