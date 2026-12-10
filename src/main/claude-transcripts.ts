// Batch BJ — Claude transcript materialization for rewind and fork.
//
// Claude Code keeps a session's whole history in one JSONL transcript
// (<configDir>/projects/<cwd-bucket>/<sessionId>.jsonl): a chain of
// entries linked by uuid/parentUuid. Orca's Claude rewind/fork
// (claude-rewind-fork.ts / claude-rewind-transcript.ts) never edits
// that file in place — it writes a TRUNCATED COPY under a new session
// id and points the conversation at the copy. This module is Manta's
// equivalent: locate the transcript, walk its prompt rows, and
// materialize a cut.
//
// Prompt rows are the entries that carry an owner turn: type 'user',
// not a sidechain, not meta, and not a tool result (tool results also
// arrive as type 'user' entries whose content is tool_result blocks).
// Local-command caveat rows are meta and never count as prompts —
// the cut for a prompt is at its parent, skipping the caveat, the
// way Orca's findPromptParent walks.
//
// Matching a journal turn to a prompt row is ordinal + textual: the
// session layer sends the journal text verbatim (plus the staged
// attachment note when files rode along), so a prompt row matches a
// journal user line when its text equals the journal text or extends
// it with that note. The walk consumes journal user lines and prompt
// rows in order; any turn that cannot be matched refuses the whole
// operation — a wrong cut is worse than no cut, and nothing changes
// on a refusal.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

interface TranscriptEntry {
  uuid?: string
  parentUuid?: string | null
  sessionId?: string
  type?: string
  isMeta?: boolean
  isSidechain?: boolean
  message?: { role?: string; content?: unknown }
  [key: string]: unknown
}

/** Locate a session's transcript file under the config dir, or null. */
export function findClaudeTranscript(claudeConfigDir: string, sessionId: string): string | null {
  const projectsDir = join(claudeConfigDir, 'projects')
  let buckets: string[]
  try {
    buckets = readdirSync(projectsDir)
  } catch {
    return null
  }
  for (const bucket of buckets) {
    const path = join(projectsDir, bucket, `${sessionId}.jsonl`)
    if (existsSync(path)) return path
  }
  return null
}

function entryText(entry: TranscriptEntry): string | null {
  const content = entry.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const texts: string[] = []
    for (const block of content as Record<string, unknown>[]) {
      if (block['type'] === 'tool_result') return null
      if (block['type'] === 'text' && typeof block['text'] === 'string') {
        texts.push(block['text'])
      }
    }
    return texts.length > 0 ? texts.join('') : null
  }
  return null
}

/** Whether an entry is an owner prompt row (see the header). */
function isPromptRow(entry: TranscriptEntry): boolean {
  if (entry.type !== 'user') return false
  if (entry.isMeta === true || entry.isSidechain === true) return false
  return entryText(entry) !== null
}

/** Whether a prompt row's text is the given journal line's sent text. */
function promptMatches(promptText: string, journalText: string): boolean {
  return promptText === journalText || promptText.startsWith(journalText + '\n\n[Attached files')
}

interface LoadedTranscript {
  path: string
  entries: TranscriptEntry[]
  /** Raw line per entry, index-aligned with `entries`. */
  rawLines: string[]
}

function loadTranscript(path: string): LoadedTranscript | null {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return null
  }
  const entries: TranscriptEntry[] = []
  const rawLines: string[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return null
    }
    if (typeof parsed !== 'object' || parsed === null) return null
    entries.push(parsed as TranscriptEntry)
    rawLines.push(line)
  }
  return entries.length > 0 ? { path, entries, rawLines } : null
}

/**
 * Walk the transcript's prompt rows against the journal's user lines
 * in order. Returns, per journal user line index, the transcript
 * entry index of its prompt row — or null when any line up to the
 * wanted one cannot be matched.
 */
function matchPrompts(
  transcript: LoadedTranscript,
  journalUserTexts: string[],
  wantedJournalIndex: number
): number[] | null {
  const promptIndexes: number[] = []
  transcript.entries.forEach((entry, index) => {
    if (isPromptRow(entry)) promptIndexes.push(index)
  })
  const matched: number[] = []
  let cursor = 0
  for (let j = 0; j <= wantedJournalIndex; j++) {
    const text = journalUserTexts[j]
    if (text === undefined) return null
    let found = -1
    while (cursor < promptIndexes.length) {
      const entryIndex = promptIndexes[cursor]!
      cursor += 1
      const promptText = entryText(transcript.entries[entryIndex]!) ?? ''
      if (promptMatches(promptText, text)) {
        found = entryIndex
        break
      }
    }
    if (found < 0) return null
    matched.push(found)
  }
  return matched
}

/**
 * Write entries [0, endExclusive) under a new session id in the same
 * bucket, rewriting each entry's sessionId. The kept prefix must be
 * a valid chain: its last entry's uuid must be referenced or be a
 * leaf the CLI can resume from — validated by re-reading the written
 * file and checking every parentUuid resolves inside the prefix (or
 * is null at a chain root). Returns the new session id, or null when
 * validation fails (the copy is left on disk but never adopted).
 */
function materialize(
  transcript: LoadedTranscript,
  endExclusive: number
): { sessionId: string } | null {
  if (endExclusive <= 0) {
    // Rewind to the very first prompt: the branch is an empty
    // transcript — represented by no file and a null adoption; the
    // caller treats this as "start fresh" (see rewind's result).
    return null
  }
  const newSessionId = randomUUID()
  const kept = transcript.entries.slice(0, endExclusive)
  const uuids = new Set<string>()
  for (const entry of kept) {
    if (typeof entry.uuid === 'string') uuids.add(entry.uuid)
  }
  for (const entry of kept) {
    const parent = entry.parentUuid
    if (parent !== null && parent !== undefined && !uuids.has(parent)) return null
  }
  const target = join(dirname(transcript.path), `${newSessionId}.jsonl`)
  if (existsSync(target)) return null
  const lines = kept.map((entry) => JSON.stringify({ ...entry, sessionId: newSessionId }))
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, lines.join('\n') + '\n')
  const check = loadTranscript(target)
  if (!check || check.entries.length !== kept.length) return null
  return { sessionId: newSessionId }
}

export type ClaudeCutResult =
  | { kind: 'cut'; sessionId: string }
  /** The cut point is before the first prompt: no history survives. */
  | { kind: 'empty' }
  | { kind: 'refused' }

/**
 * Rewind cut: the branch keeps everything BEFORE the target turn's
 * prompt row — cut at the prompt's parent chain, so the kept prefix
 * ends at the entry the prompt hung from (meta/caveat rows between
 * the parent and the prompt drop with the prompt, as in Orca).
 * `journalUserTexts` is every user line of the conversation's
 * journal in order; `targetJournalIndex` is the target's index
 * among them.
 */
export function claudeRewindCut(
  claudeConfigDir: string,
  sessionId: string,
  journalUserTexts: string[],
  targetJournalIndex: number
): ClaudeCutResult {
  const path = findClaudeTranscript(claudeConfigDir, sessionId)
  if (!path) return { kind: 'refused' }
  const transcript = loadTranscript(path)
  if (!transcript) return { kind: 'refused' }
  const matched = matchPrompts(transcript, journalUserTexts, targetJournalIndex)
  if (!matched) return { kind: 'refused' }
  const promptIndex = matched[targetJournalIndex]
  if (promptIndex === undefined) return { kind: 'refused' }
  // Cut at the prompt's parent: keep entries strictly before the
  // prompt row, then trim any trailing entries that are not part of
  // the parent chain (caveat/meta rows the prompt followed).
  let end = promptIndex
  const prompt = transcript.entries[promptIndex]!
  const parentUuid = prompt.parentUuid ?? null
  if (parentUuid !== null) {
    while (end > 0) {
      const before = transcript.entries[end - 1]!
      if (before.uuid === parentUuid) break
      if (before.isMeta === true || before.type === 'system') {
        end -= 1
        continue
      }
      break
    }
  }
  if (end <= 0) return { kind: 'empty' }
  const made = materialize(transcript, end)
  return made ? { kind: 'cut', sessionId: made.sessionId } : { kind: 'refused' }
}

/**
 * Fork cut: the branch keeps everything THROUGH the end of the
 * target turn — every entry up to (not including) the next prompt
 * row after the target's, or the whole transcript when the target
 * is the last turn.
 */
export function claudeForkCut(
  claudeConfigDir: string,
  sessionId: string,
  journalUserTexts: string[],
  targetJournalIndex: number
): ClaudeCutResult {
  const path = findClaudeTranscript(claudeConfigDir, sessionId)
  if (!path) return { kind: 'refused' }
  const transcript = loadTranscript(path)
  if (!transcript) return { kind: 'refused' }
  const matched = matchPrompts(transcript, journalUserTexts, targetJournalIndex)
  if (!matched) return { kind: 'refused' }
  const promptIndex = matched[targetJournalIndex]
  if (promptIndex === undefined) return { kind: 'refused' }
  let end = transcript.entries.length
  for (let i = promptIndex + 1; i < transcript.entries.length; i++) {
    if (isPromptRow(transcript.entries[i]!)) {
      end = i
      break
    }
  }
  const made = materialize(transcript, end)
  return made ? { kind: 'cut', sessionId: made.sessionId } : { kind: 'refused' }
}
