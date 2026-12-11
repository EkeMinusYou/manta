import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir, mantaHome, type BotDefinition } from './bots'
import {
  botMemoryUpdatedTotal,
  type BotMemoryUpdatedNote
} from '../shared/memory-notes'

/**
 * Host-side protection for a bot's MEMORY.md, ported from Orca's bot
 * memory model (src/shared/bot-memory-lines.ts,
 * src/shared/bot-memory-fences.ts, src/shared/bot-memory-anchors.ts,
 * src/main/bots/bot-memory-record.ts and bot-memory-history.ts; MIT
 * License — see THIRD-PARTY-NOTICES.md).
 *
 * The model is deliberately narrow: MEMORY.md is one fact per line.
 * One persistent record per bot (createBotMemoryRecord below, Orca's
 * bot-memory-record.ts in Manta's synchronous shape) holds MEMORY.md
 * as the host last recorded it, across turns and conversations.
 * Every change — a chat's turn end, a Settings forget / edit / undo,
 * the nightly upkeep — is made through the record: the change is
 * applied to the live file and to the record in one compare-and-write
 * step, and lands as one row in a history file outside the bot home,
 * keyed by the bot's stable UUID, so the bot's own tools cannot
 * rewrite the record. A turn end puts back the facts the file lost
 * since the record and tags genuinely new facts with a provenance
 * suffix (` · from: <source>`) when the turn had an outside source.
 * Because a fact leaves only through a record change, the guard can
 * never put back what the owner retired, whenever they retired it —
 * the guarantee is the model's, not a patch on a snapshot (batch AJ;
 * the per-turn snapshot this replaced is recorded in BENCHMARK §34).
 *
 * Manta adaptations, recorded in BENCHMARK.md / ORCA-ALIGNMENT.md:
 * - The record is synchronous (Manta's main process is synchronous
 *   throughout; Orca's per-bot promise queue serializes what Node's
 *   single thread already serializes here), and its history appends
 *   are synchronous atomic writes, so Orca's queued history and its
 *   `historySettled` quit hook have no counterpart. The record text
 *   itself is in memory only, exactly as Orca's is: a launch /
 *   delivery read seeds it while unknown (`started`), and the
 *   history on disk is what survives a restart.
 * - Authors are `{ kind: 'chat', source }`, `{ kind: 'kept' }`,
 *   `{ kind: 'owner' }` (a Settings forget or edit) and
 *   `{ kind: 'undo', of }` (a Settings undo of another row), plus
 *   `{ kind: 'upkeep' }` (the nightly memory-upkeep pass, batch J —
 *   see tidyBotMemory below and memory-upkeep.ts; Orca's name for
 *   the same author is `tidy-up`). There is still no memory CLI, so
 *   Orca's `bot` author has no producer here. Orca also stores the
 *   writing chat's session id on its chat/kept rows; Manta's rows
 *   keep their established shape (the Settings surface never names
 *   the chat for a memory row), and the writer identity lives in
 *   the record's writers map instead, where `changedBesides` reads
 *   it. An owner edit made directly to the file between turns is
 *   reconciled against the record at the next turn end — a deletion
 *   the record never made is a write loss and is put back, as in
 *   Orca; the Settings surface is the way a fact leaves.
 * - History rows are not secret-redacted: Manta has no redactor, and
 *   the history never leaves the owner's data folder. Undoability is
 *   therefore always true in shape; Orca's redaction-driven
 *   undoable=false has no Manta counterpart yet.
 */

export const BOT_MEMORY_SOURCE_SEPARATOR = ' · from: '
export const BOT_MEMORY_HISTORY_DAYS = 90
const BOT_MEMORY_HISTORY_MAX_ROWS = 1000
const REWRITE_ATTEMPTS = 3
const DAY_MS = 24 * 60 * 60 * 1000

const BOT_MEMORY_SEED_INTRO =
  'One line per fact, newest first. Longer notes go in memory/<topic>.md.'
const FACT_LINE = /^(\s*[-*]\s+)(.*)$/
const NOT_A_FACT = /^(?:#{1,6}(?:\s|$)|\||<!--|[\s*_=:~-]+$)/
const DATED_TEXT = /^(\d{4}-\d{2}-\d{2})(?:\s*[:\u2013\u2014-]\s*|\s+)(.*)$/
const BOT_MEMORY_FENCE = /^\s*(`{3,}(?![^`]*`)|~{3,})/

export interface BotMemoryLine {
  line: string
  after: string | null
}

export interface BotMemoryChange {
  added: BotMemoryLine[]
  removed: BotMemoryLine[]
}

export type BotMemoryAuthor =
  | { kind: 'chat'; source: string | null }
  | { kind: 'kept' }
  | { kind: 'owner' }
  | { kind: 'undo'; of: string }
  | { kind: 'upkeep' }

export interface BotMemoryHistoryRow {
  id: string
  at: number
  by: BotMemoryAuthor
  change: BotMemoryChange
  undoable: boolean
}

interface FactParts {
  prefix: string
  date: string | null
  text: string
  source: string | null
}

function splitLines(text: string): { lines: string[]; eol: string } {
  return { lines: text.split(/\r?\n/), eol: text.includes('\r\n') ? '\r\n' : '\n' }
}

function botMemoryFenceOpeners(lines: readonly string[]): number[] {
  let open: { fence: string; line: number } | null = null
  const openers = [-1]
  lines.forEach((raw, line) => {
    const fence = BOT_MEMORY_FENCE.exec(raw)?.[1]
    if (fence && open === null) {
      open = { fence, line }
    } else if (
      fence &&
      open !== null &&
      fence[0] === open.fence[0] &&
      fence.length >= open.fence.length &&
      raw.trim() === fence
    ) {
      open = null
    }
    openers.push(open?.line ?? -1)
  })
  return openers
}

function insertBotMemoryNonFenceLine(openers: number[], at: number): void {
  openers.splice(at + 1, 0, -1)
  for (let index = at + 2; index < openers.length; index += 1) {
    openers[index] += openers[index] === -1 ? 0 : 1
  }
}

function botMemoryPutBack(
  lines: string[],
  keyOf?: (raw: string) => string | null
): (line: string, after: string | null) => void {
  const found = botMemoryFenceOpeners(lines)
  const openers = found.some((opener) => opener !== -1) ? found : null
  const isAnchorLine = (index: number): boolean =>
    openers === null || openers[index + 1] === -1
  const place = (after: string | null): number => {
    if (after === null) return 0
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      if (lines[index] === after && isAnchorLine(index)) return index + 1
    }
    // The line it followed may have been reworded since (its interior
    // spacing preserved, Orca 40465b7ae): fall back to the last anchor
    // line with the same collapsed key.
    const afterKey = keyOf?.(after) ?? null
    if (afterKey !== null) {
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        if (isAnchorLine(index) && keyOf?.(lines[index]) === afterKey) return index + 1
      }
    }
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      if (lines[index].trim() !== '') return index + 1
    }
    return 0
  }
  return (line, after) => {
    const wanted = place(after)
    const at = openers === null || openers[wanted] === -1 ? wanted : openers[wanted]
    lines.splice(at, 0, line)
    if (openers !== null) insertBotMemoryNonFenceLine(openers, at)
  }
}

function factParts(raw: string): FactParts | null {
  const plain = raw.trim()
  if (plain === BOT_MEMORY_SEED_INTRO || NOT_A_FACT.test(plain) || BOT_MEMORY_FENCE.test(plain)) {
    return null
  }
  const listed = FACT_LINE.exec(raw)
  const body = listed ? listed[2]?.trim() : plain
  if (!body) return null
  const prefix = listed ? listed[1] : (/^\s*/.exec(raw)?.[0] ?? '')
  const dated = DATED_TEXT.exec(body)
  const text = dated ? dated[2].trim() : body
  const at = text.lastIndexOf(BOT_MEMORY_SOURCE_SEPARATOR)
  return {
    prefix,
    date: dated?.[1] ?? null,
    text: at > 0 ? text.slice(0, at).trim() : text,
    source: at > 0 ? text.slice(at + BOT_MEMORY_SOURCE_SEPARATOR.length).trim() || null : null
  }
}

function lineFacts(lines: readonly string[]): (FactParts | null)[] {
  const openers = botMemoryFenceOpeners(lines)
  return lines.map((raw, line) =>
    openers[line] === -1 && openers[line + 1] === -1 ? factParts(raw) : null
  )
}

const LINE_BREAK = /[\r\n\v\f\u2028\u2029]/

/**
 * One fact is one line, keeping interior spaces and tabs as written
 * (Orca 40465b7ae): only a run containing a line break collapses to a
 * single space. Identity (factKey) still collapses all spacing.
 */
function singleLine(fact: string): string {
  return fact.trim().replace(/\s+/g, (run) => (LINE_BREAK.test(run) ? ' ' : run))
}

function factKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function rawFactKey(raw: string): string | null {
  const fact = factParts(raw)
  return fact ? factKey(fact.text) : null
}

function lineKeys(lines: readonly string[]): (string | null)[] {
  return lineFacts(lines).map((fact) => (fact ? factKey(fact.text) : null))
}

function defusedSeparators(text: string): string {
  const [first = '', ...rest] = text.split('·')
  const parts = [first]
  for (const piece of rest) {
    if (piece.trimStart().slice(0, 5).toLowerCase() === 'from:') {
      parts[parts.length - 1] = parts.at(-1)?.trimEnd() ?? ''
      parts.push(` - ${piece.trimStart()}`)
    } else {
      parts.push(`·${piece}`)
    }
  }
  return parts.join('')
}

function factLine(
  prefix: string,
  date: string | null,
  text: string,
  source: string | null = null
): string {
  return `${prefix}${date ? `${date} ` : ''}${text}${source ? `${BOT_MEMORY_SOURCE_SEPARATOR}${source}` : ''}`
}

export function botMemoryChange(before: string, after: string): BotMemoryChange {
  const only = (from: string, other: string): BotMemoryLine[] => {
    const keys = new Set(lineKeys(splitLines(other).lines))
    const rows = splitLines(from).lines
    const rowKeys = lineKeys(rows)
    const lines: BotMemoryLine[] = []
    let previous: string | null = null
    for (const [index, raw] of rows.entries()) {
      const key = rowKeys[index]
      if (key !== null && !keys.has(key)) lines.push({ line: raw, after: previous })
      previous = raw.trim() === '' ? previous : raw
    }
    return lines
  }
  return { added: only(after, before), removed: only(before, after) }
}

export function applyBotMemoryChange(text: string, change: BotMemoryChange): string {
  if (change.added.length === 0 && change.removed.length === 0) return text
  const gone = new Set(change.removed.map(({ line }) => rawFactKey(line)))
  const { lines, eol } = splitLines(text)
  const keys = lineKeys(lines)
  const kept = lines.filter((_raw, index) => {
    const key = keys[index]
    return key === null || !gone.has(key)
  })
  let changed = kept.length !== lines.length
  const present = new Set(change.added.length > 0 ? lineKeys(kept) : [])
  const putBack = change.added.length > 0 ? botMemoryPutBack(kept, rawFactKey) : () => {}
  for (const added of change.added) {
    const key = rawFactKey(added.line)
    if (key === null || present.has(key)) continue
    present.add(key)
    putBack(added.line, added.after)
    changed = true
  }
  return changed ? kept.join(eol) : text
}

export function tagBotMemoryChanges(before: string, after: string, label: string | null): string {
  const earlier = new Map<string, number>()
  const known = new Map<string, string | null>()
  const was = splitLines(before).lines
  lineFacts(was).forEach((fact, index) => {
    if (fact) {
      earlier.set(was[index], (earlier.get(was[index]) ?? 0) + 1)
      if (!known.has(factKey(fact.text))) known.set(factKey(fact.text), fact.source)
    }
  })
  const { lines, eol } = splitLines(after)
  const facts = lineFacts(lines)
  return lines
    .map((raw, index) => {
      const seen = earlier.get(raw) ?? 0
      earlier.set(raw, seen - 1)
      const fact = seen > 0 ? null : facts[index]
      const text = fact ? singleLine(defusedSeparators(fact.text)) : ''
      if (!fact || !text) return raw
      const kept = known.get(factKey(fact.text))
      return factLine(fact.prefix, fact.date, text, kept === undefined ? label : kept)
    })
    .join(eol)
}

/** Whether a change moves no fact (Orca's isEmptyBotMemoryChange). */
function isEmptyBotMemoryChange(change: BotMemoryChange): boolean {
  return change.added.length === 0 && change.removed.length === 0
}

/** Whether only fact lines differ, blank lines aside (Orca's onlyBotMemoryFactsChanged). */
export function onlyBotMemoryFactsChanged(before: string, after: string): boolean {
  const others = (text: string): string[] => {
    const { lines } = splitLines(text)
    const keys = lineKeys(lines)
    return lines.flatMap((raw, index) =>
      raw.trim() !== '' && keys[index] === null ? [raw.trim()] : []
    )
  }
  const [a, b] = [others(before), others(after)]
  return a.length === b.length && a.every((line, index) => line === b[index])
}

/**
 * The words of each recorded line — its fact text without bullet,
 * date or source suffix (Orca's receipt words: parseBotMemoryFacts
 * of the line, the raw line when it states no fact).
 */
export function botMemoryFactWords(lines: readonly BotMemoryLine[]): string[] {
  return lines.map(({ line }) => factParts(line)?.text ?? line.trim())
}

/** The facts `text` states, by their words (Orca's botMemoryFactKeys). */
export function botMemoryFactKeys(text: string): Set<string> {
  return new Set(lineKeys(splitLines(text).lines).flatMap((key) => key ?? []))
}

/** A recorded line's fact key (Orca's botMemoryLineKey). */
export function botMemoryLineKey({ line }: BotMemoryLine): string | null {
  return rawFactKey(line)
}

/** Both changes as one, each fact once (Orca's mergeBotMemoryChanges). */
export function mergeBotMemoryChanges(a: BotMemoryChange, b: BotMemoryChange): BotMemoryChange {
  const unique = (lines: BotMemoryLine[]): BotMemoryLine[] => {
    const seen = new Set<string | null>()
    return lines.filter((line) => {
      const key = rawFactKey(line.line)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  return { added: unique([...a.added, ...b.added]), removed: unique([...a.removed, ...b.removed]) }
}

/** `text` without the lines stating `fact`, given as its words or as a whole line (Orca's dropBotMemoryFact). */
export function dropBotMemoryFact(text: string, fact: string): { text: string; dropped: number } {
  const wanted = factParts(`- ${fact.trim().replace(/^[-*]\s+/, '')}`)
  const key = wanted ? factKey(wanted.text) : ''
  const { lines, eol } = splitLines(text)
  const facts = lineFacts(lines)
  const kept = lines.filter((_raw, index) => {
    const parts = facts[index]
    return key === '' || !parts || factKey(parts.text) !== key
  })
  return { text: kept.join(eol), dropped: lines.length - kept.length }
}

export function botMemoryPath(botName: string): string {
  return join(botDir(botName), 'MEMORY.md')
}

/** Exact MEMORY.md text, or null when the bot has none. */
export function readBotMemoryText(botName: string): string | null {
  const path = botMemoryPath(botName)
  return existsSync(path) ? readFileSync(path, 'utf8') : null
}

export function botMemoryHistoryDir(): string {
  return join(mantaHome(), 'memory-history')
}

export function botMemoryHistoryPath(botId: string): string {
  return join(botMemoryHistoryDir(), `${encodeURIComponent(botId)}.json`)
}

function isHistoryRow(value: unknown): value is BotMemoryHistoryRow {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  const by = row['by'] as Record<string, unknown> | null
  const change = row['change'] as Record<string, unknown> | null
  const authorOk =
    !!by &&
    (by['kind'] === 'chat' ||
      by['kind'] === 'kept' ||
      by['kind'] === 'owner' ||
      by['kind'] === 'upkeep' ||
      (by['kind'] === 'undo' && typeof by['of'] === 'string'))
  return (
    typeof row['id'] === 'string' &&
    typeof row['at'] === 'number' &&
    typeof row['undoable'] === 'boolean' &&
    authorOk &&
    !!change &&
    Array.isArray(change['added']) &&
    Array.isArray(change['removed'])
  )
}

/** A bot's recorded MEMORY.md changes, newest first. */
export function listBotMemoryHistory(botId: string): BotMemoryHistoryRow[] {
  const path = botMemoryHistoryPath(botId)
  if (!existsSync(path)) return []
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return Array.isArray(parsed) ? parsed.filter(isHistoryRow) : []
  } catch {
    return []
  }
}

function appendBotMemoryHistory(
  botId: string,
  by: BotMemoryAuthor,
  change: BotMemoryChange
): BotMemoryHistoryRow | null {
  if (change.added.length === 0 && change.removed.length === 0) return null
  const now = Date.now()
  const row: BotMemoryHistoryRow = {
    id: randomUUID(),
    at: now,
    by,
    change,
    undoable: true
  }
  const rows = [row, ...listBotMemoryHistory(botId)]
    .filter((candidate) => candidate.at >= now - BOT_MEMORY_HISTORY_DAYS * DAY_MS)
    .slice(0, BOT_MEMORY_HISTORY_MAX_ROWS)
  mkdirSync(botMemoryHistoryDir(), { recursive: true })
  writeJsonFileAtomic(botMemoryHistoryPath(botId), rows)
  return row
}

/** Forget a deleted bot's out-of-home memory history (Orca's `removed`). */
export function removeBotMemoryHistory(botId: string): void {
  hostBotMemoryRecord.removed(botId)
  rmSync(botMemoryHistoryPath(botId), { force: true })
}

export interface BotMemoryGuardResult {
  text: string
  kept: BotMemoryChange
  added: BotMemoryChange
  /**
   * The transcript receipt for this turn end (batch AS; shared/
   * memory-notes.ts), built from this turn's own record movements —
   * the chat change, the kept put-backs, and any non-fact movement
   * Orca counts as an index change. Null when the turn end recorded
   * nothing, or the record did not know the file yet (an unknown
   * record writes no chat row, so it leaves no receipt either).
   */
  note: BotMemoryUpdatedNote | null
}

/** What one record change landed: the merged change and its history row, when it wrote one. */
export interface BotMemoryRecordResult {
  change: BotMemoryChange
  rowId: string | null
}

interface BotMemoryRecordEntry {
  /** MEMORY.md as the record last settled it; null: not known yet, so a turn end takes everything in the file as new. */
  text: string | null
  /** How many times the record's text has changed. */
  version: number
  /** The last version each writer settled ('' for any non-chat writer). */
  writers: Map<string, number>
}

const NO_MEMORY_CHANGE: BotMemoryChange = { added: [], removed: [] }

/**
 * One bot-memory record (Orca's createBotMemoryRecord, synchronous):
 * MEMORY.md as the host last recorded it, per bot, held across turns
 * and conversations. Every change runs as one step here — steps are
 * serialized by the main process's single thread, where Orca queues
 * them per bot — and lands in the bot's memory history.
 */
export interface BotMemoryRecord {
  /** What a launch / delivery read, while the record is not known yet. */
  started(botId: string, text: string | null): void
  /** The record's text for a bot; null while not known yet. */
  text(botId: string): string | null
  /** How many times the record has changed. */
  version(botId: string): number
  /** Whether a writer other than `writer` changed the record after `version`. */
  changedBesides(botId: string, writer: string, version: number): boolean
  /**
   * Make the change `make` asks for on MEMORY.md as it is now and on
   * the record (which starts from the file when not known yet), as
   * one step and one history row; what the file and the record took.
   * Returns null when the file kept changing under every try — the
   * caller treats that as "try again later", never as a failure of
   * the work that asked.
   */
  change(
    bot: Pick<BotDefinition, 'id' | 'name'>,
    by: BotMemoryAuthor,
    make: (file: string, record: string | null) => BotMemoryChange,
    writer?: string
  ): BotMemoryRecordResult | null
  /** Take one fact out of MEMORY.md and the record (the owner's Forget); the change that landed, or null. */
  forget(
    bot: Pick<BotDefinition, 'id' | 'name'>,
    fact: { line: number; text: string }
  ): BotMemoryChange | null
  /** Reword one fact in MEMORY.md and the record (the owner's edit); the change that landed, or null. */
  edit(
    bot: Pick<BotDefinition, 'id' | 'name'>,
    fact: { text: string },
    newText: string
  ): BotMemoryChange | null
  /** Put back what one history row changed (the owner's Undo); the change that landed, or null. */
  undo(bot: Pick<BotDefinition, 'id' | 'name'>, rowId: string): BotMemoryChange | null
  /**
   * A chat's turn end: put back the facts the file lost since the
   * record, tag the facts it gained with `source` (null for the
   * owner's own turns), and record both movements in the history.
   * Null when the file is missing or keeps changing under the guard;
   * the record then stays as it was and the next turn end tries again.
   */
  turnEnd(
    bot: Pick<BotDefinition, 'id' | 'name'>,
    source: string | null,
    writer?: string
  ): BotMemoryGuardResult | null
  /** The bot was deleted: its record entry goes too. */
  removed(botId: string): void
}

export function createBotMemoryRecord(): BotMemoryRecord {
  const entries = new Map<string, BotMemoryRecordEntry>()
  const entryFor = (botId: string): BotMemoryRecordEntry => {
    let entry = entries.get(botId)
    if (!entry) {
      entry = { text: null, version: 0, writers: new Map() }
      entries.set(botId, entry)
    }
    return entry
  }
  const settled = (entry: BotMemoryRecordEntry, text: string, writer: string | undefined): void => {
    if (text === entry.text) return
    entry.text = text
    entry.version += 1
    entry.writers.set(writer ?? '', entry.version)
  }

  const change: BotMemoryRecord['change'] = (bot, by, make, writer) => {
    const entry = entryFor(bot.id)
    try {
      for (let attempt = 0; attempt < REWRITE_ATTEMPTS; attempt += 1) {
        const current = readBotMemoryText(bot.name)
        const base = current ?? ''
        const asked = make(base, entry.text)
        const next = applyBotMemoryChange(base, asked)
        const recorded = entry.text === null ? next : applyBotMemoryChange(entry.text, asked)
        let wrote: boolean
        if (current === null) {
          // A missing file starts empty and is created only while
          // still missing (Orca's exclusive write).
          try {
            writeFileSync(botMemoryPath(bot.name), next, { flag: 'wx' })
            wrote = readBotMemoryText(bot.name) === next
          } catch {
            wrote = false
          }
        } else if (next === current) {
          wrote = true
        } else {
          // Compare-and-write, synchronously: if the file moved since
          // the read at the top of this attempt, start over with the
          // new current text rather than overwriting it.
          if (readBotMemoryText(bot.name) !== current) continue
          writeFileSync(botMemoryPath(bot.name), next)
          wrote = readBotMemoryText(bot.name) === next
        }
        if (!wrote) continue
        const made = mergeBotMemoryChanges(
          botMemoryChange(base, next),
          entry.text === null ? NO_MEMORY_CHANGE : botMemoryChange(entry.text, recorded)
        )
        settled(entry, recorded, writer)
        const row =
          entries.get(bot.id) === entry ? appendBotMemoryHistory(bot.id, by, made) : null
        return { change: made, rowId: row?.id ?? null }
      }
    } catch (error) {
      console.warn(`[bots] memory change failed for ${bot.name}`, error)
    }
    return null
  }

  const turnEnd: BotMemoryRecord['turnEnd'] = (bot, source, writer) => {
    const entry = entryFor(bot.id)
    try {
      // Not known yet: everything in the file is new (Orca's rule);
      // the delivery reads that seed the record are the normal cover.
      const recorded = entry.text
      const before = recorded ?? ''
      for (let attempt = 0; attempt < REWRITE_ATTEMPTS; attempt += 1) {
        const current = readBotMemoryText(bot.name)
        if (current === null) return null
        const lost = botMemoryChange(before, current).removed
        const restored = applyBotMemoryChange(current, { added: lost, removed: [] })
        const tagged = tagBotMemoryChanges(before, restored, source)
        if (tagged !== current) {
          if (readBotMemoryText(bot.name) !== current) continue
          writeFileSync(botMemoryPath(bot.name), tagged)
          if (readBotMemoryText(bot.name) !== tagged) continue
        }
        const kept: BotMemoryChange = botMemoryChange(current, restored)
        // Before the record knew the file, nothing it holds is this
        // turn's: an unknown record writes no chat row (Orca's rule).
        const added: BotMemoryChange =
          recorded === null ? NO_MEMORY_CHANGE : botMemoryChange(recorded, tagged)
        if (recorded !== null) appendBotMemoryHistory(bot.id, { kind: 'chat', source }, added)
        appendBotMemoryHistory(bot.id, { kind: 'kept' }, kept)
        settled(entry, tagged, writer)
        // The transcript receipt (batch AS): this turn's recorded
        // movements only — new facts and put-backs as added (the two
        // are disjoint in fact space: a put-back was the record's
        // already, a new fact was not), facts this turn end settled
        // as gone as removed, and non-fact movement as Orca's index
        // change. A file-level reword is a deletion plus an addition
        // to the guard, so it lands as the new words added and the
        // old words put back — the same shape its history rows take.
        let note: BotMemoryUpdatedNote | null = null
        if (recorded !== null) {
          const candidate: BotMemoryUpdatedNote = {
            added: [
              ...botMemoryFactWords(added.added),
              ...botMemoryFactWords(kept.added)
            ],
            removed: botMemoryFactWords(added.removed),
            topics: [],
            otherChanges: onlyBotMemoryFactsChanged(recorded, tagged) ? 0 : 1
          }
          if (botMemoryUpdatedTotal(candidate) > 0) note = candidate
        }
        return { text: tagged, kept, added, note }
      }
    } catch (error) {
      console.warn(`[bots] memory guard failed for ${bot.name}`, error)
    }
    return null
  }

  const forget: BotMemoryRecord['forget'] = (bot, fact) => {
    const made = change(bot, { kind: 'owner' }, (file, record) => ({
      added: [],
      removed: [file, record ?? ''].flatMap(
        (text) => botMemoryChange(text, dropBotMemoryFact(text, fact.text).text).removed
      )
    }))
    return made && !isEmptyBotMemoryChange(made.change) ? made.change : null
  }

  const edit: BotMemoryRecord['edit'] = (bot, fact, newText) => {
    const words = singleLine(defusedSeparators(newText))
    if (!words) return null
    const key = factKey(fact.text)
    const made = change(bot, { kind: 'owner' }, (file, record) => {
      // The instance whose bullet, date and provenance the reword
      // keeps, the file's first (the record's when the file lost it).
      const instanceIn = (text: string): { parts: FactParts; after: string | null } | null => {
        const { lines } = splitLines(text)
        const facts = lineFacts(lines)
        let previous: string | null = null
        for (const [index, raw] of lines.entries()) {
          const parts = facts[index]
          if (parts && factKey(parts.text) === key) return { parts, after: previous }
          if (raw.trim() !== '') previous = raw
        }
        return null
      }
      const found = instanceIn(file) ?? instanceIn(record ?? '')
      if (found) {
        return {
          added: [
            {
              line: factLine(found.parts.prefix, found.parts.date, words, found.parts.source),
              after: found.after
            }
          ],
          removed: [file, record ?? ''].flatMap(
            (text) => botMemoryChange(text, dropBotMemoryFact(text, fact.text).text).removed
          )
        }
      }
      // Gone from both: the edit lands as a new fact at the top of
      // the list, as Orca's editor does — after the last line above
      // the first fact, or at the file's end when it has none.
      const { lines } = splitLines(file)
      const facts = lineFacts(lines)
      const firstFact = facts.findIndex((parts) => parts !== null)
      let after: string | null = null
      const scanFrom = firstFact === -1 ? lines.length - 1 : firstFact - 1
      for (let index = scanFrom; index >= 0; index -= 1) {
        if (lines[index]!.trim() !== '') {
          after = lines[index]!
          break
        }
      }
      return { added: [{ line: factLine('- ', null, words), after }], removed: [] }
    })
    return made && !isEmptyBotMemoryChange(made.change) ? made.change : null
  }

  const undo: BotMemoryRecord['undo'] = (bot, rowId) => {
    const rows = listBotMemoryHistory(bot.id)
    const index = rows.findIndex((row) => row.id === rowId)
    const row = rows[index]
    if (!row || !row.undoable) return null
    if (rows.some((candidate) => candidate.by.kind === 'undo' && candidate.by.of === rowId)) {
      return null
    }
    const made = change(bot, { kind: 'undo', of: rowId }, (file, record) => {
      // Read inside the step, as Orca reads it on the bot's queue:
      // the changes settled ahead of this Undo count as later.
      const fresh = listBotMemoryHistory(bot.id)
      const at = fresh.findIndex((candidate) => candidate.id === rowId)
      const target = fresh[at]
      if (!target?.undoable) return NO_MEMORY_CHANGE
      const later = new Set(
        fresh
          .slice(0, at)
          .flatMap(({ change: moved }) =>
            [...moved.added, ...moved.removed].map((line) => botMemoryLineKey(line))
          )
      )
      const present = new Set([
        ...botMemoryFactKeys(file),
        ...botMemoryFactKeys(record ?? '')
      ])
      const live = target.change.added.filter((line) => {
        const lineKey = botMemoryLineKey(line)
        return lineKey !== null && present.has(lineKey) && !later.has(lineKey)
      })
      // An edit whose new words were changed since or are gone was
      // superseded: the old words stay out, and none of its removals
      // come back either.
      const superseded = live.length < target.change.added.length
      return {
        added: superseded
          ? []
          : target.change.removed.filter((line) => !later.has(botMemoryLineKey(line))),
        removed: live
      }
    })
    return made && !isEmptyBotMemoryChange(made.change) ? made.change : null
  }

  return {
    started: (botId, text) => {
      const entry = entries.get(botId)
      if (entry) {
        entry.text ??= text
      } else {
        entries.set(botId, { text, version: 0, writers: new Map() })
      }
    },
    text: (botId) => entries.get(botId)?.text ?? null,
    version: (botId) => entries.get(botId)?.version ?? 0,
    changedBesides: (botId, writer, version) =>
      [...(entries.get(botId)?.writers ?? [])].some(
        ([other, last]) => other !== writer && last > version
      ),
    change,
    forget,
    edit,
    undo,
    turnEnd,
    removed: (botId) => {
      entries.delete(botId)
    }
  }
}

/** The host's one record; every surface below routes through it. */
export const hostBotMemoryRecord: BotMemoryRecord = createBotMemoryRecord()

/** Seed a bot's record from the file a launch / delivery just read (Orca's `started`). */
export function seedBotMemoryRecord(bot: Pick<BotDefinition, 'id' | 'name'>): void {
  hostBotMemoryRecord.started(bot.id, readBotMemoryText(bot.name))
}

/**
 * A chat's turn end against the host record (guardBotMemory's new
 * shape; the per-turn snapshot argument is gone — the record is the
 * baseline every turn end reconciles against).
 */
export function guardBotMemory(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  source: string | null,
  writer?: string
): BotMemoryGuardResult | null {
  return hostBotMemoryRecord.turnEnd(bot, source, writer)
}

/** One fact of a bot's MEMORY.md, as the Settings memory surface shows it. */
export interface BotMemoryFactView {
  /** The fact's line index in the file as read (the forget handle). */
  line: number
  /** The fact's own words, without bullet, date or source suffix. */
  text: string
  date: string | null
  source: string | null
}

/** A bot's current MEMORY.md facts, in file order. */
export function listBotMemoryFacts(botName: string): BotMemoryFactView[] {
  const text = readBotMemoryText(botName)
  if (text === null) return []
  const { lines } = splitLines(text)
  const facts = lineFacts(lines)
  const views: BotMemoryFactView[] = []
  facts.forEach((fact, line) => {
    if (fact) {
      views.push({ line, text: fact.text, date: fact.date, source: fact.source })
    }
  })
  return views
}

/**
 * The owner's Forget (Orca's record forget): take one fact out of
 * MEMORY.md and the record for good, recorded as an owner change so
 * the movement is visible — and undoable — in the history. The fact
 * is named by its words, as Orca names it; because the removal goes
 * through the record, no turn end can put the fact back, whenever
 * the forget lands — mid-turn included (batch AJ). Returns the
 * change that landed, or null when the fact is in neither the file
 * nor the record (or the change could not land).
 */
export function forgetBotMemoryFact(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  fact: { line: number; text: string }
): BotMemoryChange | null {
  return hostBotMemoryRecord.forget(bot, fact)
}

/**
 * The owner's inline edit of one fact (Orca's `reword`, G12): the
 * fact is named by its words, as Orca names it — the bot may have
 * moved lines while the owner typed. The replacement keeps the
 * line's bullet, date and provenance suffix; only the words change,
 * in the file and the record alike. A fact that is no longer there
 * is saved as a new fact at the top of the list, as Orca's editor
 * does. The movement is recorded as an owner change. Returns the
 * change that landed, or null for an empty draft / a change that
 * could not land.
 */
export function editBotMemoryFact(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  fact: { text: string },
  newText: string
): BotMemoryChange | null {
  return hostBotMemoryRecord.edit(bot, fact, newText)
}

/**
 * The owner's quick-add (batch BN-3): a new fact typed on the
 * memory page, recorded as an owner change. It lands where the
 * edit path's "gone from both" branch lands a fact — after the
 * last non-blank line above the first fact, or at the file's end
 * when it has none — so a quick-added fact sits at the top of the
 * list like every other new fact.
 */
export function addBotMemoryFact(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  text: string
): BotMemoryChange | null {
  const words = singleLine(defusedSeparators(text))
  if (!words) return null
  const made = hostBotMemoryRecord.change(bot, { kind: 'owner' }, (file) => {
    const { lines } = splitLines(file)
    const facts = lineFacts(lines)
    const firstFact = facts.findIndex((parts) => parts !== null)
    let after: string | null = null
    const scanFrom = firstFact === -1 ? lines.length - 1 : firstFact - 1
    for (let index = scanFrom; index >= 0; index -= 1) {
      if (lines[index]!.trim() !== '') {
        after = lines[index]!
        break
      }
    }
    return { added: [{ line: factLine('- ', null, words), after }], removed: [] }
  })
  return made && !isEmptyBotMemoryChange(made.change) ? made.change : null
}

/** One topic file in a bot's memory/ folder, as the surfaces list it. */
export interface BotMemoryTopicView {
  /** The topic's name (the file name without `.md`). */
  name: string
  /** How many fact lines the topic file holds. */
  facts: number
}

/**
 * A bot's memory topic files (Orca's BotMemoryTopicFiles): the
 * `.md` files under memory/, facts counted with the same line
 * model, the archive listed apart — it is the upkeep's filing
 * cabinet, not a topic.
 */
export function listBotMemoryTopics(botName: string): {
  topics: BotMemoryTopicView[]
  archive: boolean
} {
  const dir = join(botDir(botName), 'memory')
  if (!existsSync(dir)) return { topics: [], archive: false }
  let names: string[]
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.md'))
  } catch {
    return { topics: [], archive: false }
  }
  const topics: BotMemoryTopicView[] = []
  let archive = false
  for (const name of names.sort()) {
    if (name === BOT_MEMORY_ARCHIVE_FILE) {
      archive = true
      continue
    }
    let facts = 0
    try {
      const { lines } = splitLines(readFileSync(join(dir, name), 'utf8'))
      facts = lineFacts(lines).filter((parts) => parts !== null).length
    } catch {
      facts = 0
    }
    topics.push({ name: name.slice(0, -'.md'.length), facts })
  }
  return { topics, archive }
}

/** Orca's archive topic file (shared/bots/bot-memory-archive.ts). */
export const BOT_MEMORY_ARCHIVE_FILE = 'archive.md'

/** Facts dated this many days ago or older are upkeep's archive candidates. */
const UPKEEP_ARCHIVE_AFTER_DAYS = 90

export interface BotMemoryTidyResult {
  /** The MEMORY.md change that landed (the upkeep's one history row covers it). */
  change: BotMemoryChange
  /** The history row recording the run, for the review surface's Undo. */
  rowId: string | null
  /** Repeat facts merged into their first (newest) occurrence. */
  merged: number
  /** Dated facts moved to memory/archive.md. */
  moved: BotMemoryLine[]
}

/** One topic block of an agent tidy-up draft (batch AH, AE #11). */
export interface BotMemoryTidyUpDraft {
  /** The whole proposed MEMORY.md text. */
  index: string
  /** Lines to add to each memory/<topic>.md file, by topic name. */
  topics: Map<string, string[]>
  /** Old MEMORY.md lines the draft says a newer line replaced. */
  replaced: string[]
}

export interface BotMemoryAgentTidyResult {
  /** The history row recording the run, when a change landed. */
  rowId: string | null
  /** New facts the run added, topic pointer lines aside. */
  learned: number
  /** Old facts a newer line replaced. */
  replaced: number
  /** The replaced facts' words, for the review surface (Orca's summary shape). */
  replacedFacts: string[]
  /** Old lines moved to the archive, replaced ones aside. */
  moved: number
  /** Lines filed into each topic. */
  filed: { topic: string; count: number }[]
}

export type BotMemoryAgentTidyOutcome =
  | BotMemoryAgentTidyResult
  | { refused: string }

const TIDY_UP_TOPIC_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const TIDY_UP_MAX_FILED = 20
const TIDY_UP_MAX_NEW_FACTS = 6
const TIDY_UP_TARGET_FACTS = 60

/**
 * Parse an agent tidy-up reply in Orca's block format
 * (bot-memory-tidy-up-draft.ts): a whole new MEMORY.md between
 * BEGIN/END MEMORY.md, one BEGIN/END memory/<topic>.md block per
 * topic file, and a BEGIN/END REPLACED block naming the old lines a
 * newer one replaced. A later block of the same name wins. Returns
 * null when the reply carries no MEMORY.md block.
 */
export function parseTidyUpDraft(reply: string): BotMemoryTidyUpDraft | null {
  const blocks = new Map<string, string[]>()
  let open: { name: string; lines: string[] } | null = null
  for (const line of reply.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (open && trimmed === `END ${open.name}`) {
      blocks.set(open.name, open.lines)
      open = null
    } else if (open) {
      open.lines.push(line)
    } else if (trimmed.startsWith('BEGIN ')) {
      open = { name: trimmed.slice('BEGIN '.length).trim(), lines: [] }
    }
  }
  const index = blocks.get('MEMORY.md')
  if (!index) return null
  const nonBlank = (lines: readonly string[]): string[] =>
    lines.map((line) => line.trimEnd()).filter((line) => line.trim() !== '')
  const topics = new Map<string, string[]>()
  for (const [name, lines] of blocks) {
    const topic = /^memory\/(.+)\.md$/.exec(name)?.[1]
    if (topic !== undefined) topics.set(topic, nonBlank(lines))
  }
  return {
    index: `${index.join('\n').trimEnd()}\n`,
    topics,
    replaced: nonBlank(blocks.get('REPLACED') ?? [])
  }
}

function appendBotMemoryFileLines(botName: string, name: string, lines: string[]): number {
  if (lines.length === 0) return 0
  const dir = join(botDir(botName), 'memory')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${name}.md`)
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : null
  const have = new Set((existing ?? '').split(/\r?\n/).map((line) => line.trim()))
  const adding = lines.filter(
    (line, at) =>
      !have.has(line.trim()) && !(at === 0 && existing !== null && line.startsWith('# '))
  )
  if (adding.length === 0) return 0
  const heading = adding[0]?.startsWith('# ')
    ? ''
    : `# ${name === 'archive' ? 'Archive' : name}\n`
  const start = existing === null ? heading : `${existing.trimEnd()}\n`
  writeFileSync(path, `${start}${adding.join('\n')}\n`)
  return adding.filter((line) => !line.startsWith('# ')).length
}

/**
 * Apply one checked agent tidy-up draft (batch AH, AE #11; Orca's
 * checkTidyUpDraft adapted to Manta's line model in bot-memory.ts).
 * The draft is judged against `before`, the MEMORY.md the run read:
 * filed lines must be copies of current facts, undated facts are
 * never removed, removals and additions stay inside Orca's caps,
 * and every replaced line must name a current fact. The landing is
 * ONE record change recorded as ONE upkeep history row;
 * filed lines land in their topic files and every other removed
 * line lands in the archive, marked replaced or moved.
 */
export function applyTidyUpDraft(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  before: string,
  draft: BotMemoryTidyUpDraft,
  now: Date
): BotMemoryAgentTidyOutcome {
  for (const name of draft.topics.keys()) {
    if (name === 'archive' || !TIDY_UP_TOPIC_NAME.test(name)) {
      return { refused: `Invalid tidy-up topic: ${name}` }
    }
  }
  const { lines: beforeLines } = splitLines(before)
  const beforeFacts = lineFacts(beforeLines)
  const lineOf = new Map<string, string>()
  beforeLines.forEach((line, index) => {
    const fact = beforeFacts[index]
    if (fact) lineOf.set(factKey(fact.text), line.trimEnd())
  })
  const topics = new Map<string, string[]>()
  for (const [name, lines] of draft.topics) {
    const copied: string[] = []
    for (const [at, line] of lines.entries()) {
      if (at === 0 && line.startsWith('# ')) {
        copied.push(line)
        continue
      }
      const key = rawFactKey(line)
      const source = key === null ? undefined : lineOf.get(key)
      if (source === undefined) {
        return { refused: 'A filed line is not a copy of a current MEMORY.md fact.' }
      }
      copied.push(source)
    }
    topics.set(name, copied)
  }
  const filedLines = [...topics.values()].flat()
  if (filedLines.length > TIDY_UP_MAX_FILED) {
    return { refused: `Too many filed lines: at most ${TIDY_UP_MAX_FILED}.` }
  }
  const currentKeys = new Set(lineOf.keys())
  const replacedKeys = new Set<string>()
  for (const line of draft.replaced) {
    const key = rawFactKey(line)
    if (key === null || !currentKeys.has(key)) {
      return { refused: 'A replaced line is not a current MEMORY.md fact.' }
    }
    replacedKeys.add(key)
  }
  const diff = botMemoryChange(before, draft.index)
  const undated = new Set(
    beforeFacts.flatMap((fact) => (fact && fact.date === null ? [factKey(fact.text)] : []))
  )
  const change: BotMemoryChange = {
    added: diff.added,
    removed: diff.removed.filter(({ line }) => {
      const key = rawFactKey(line)
      return key === null || !undated.has(key)
    })
  }
  const filedKeys = new Set(
    filedLines.flatMap((line) => {
      const key = rawFactKey(line)
      return key === null ? [] : [key]
    })
  )
  const facts = beforeFacts.filter((fact) => fact !== null).length
  const nonFiledRemovals = change.removed.filter(({ line }) => {
    const key = rawFactKey(line)
    return key === null || !filedKeys.has(key)
  })
  if (
    nonFiledRemovals.length >
    Math.max(Math.ceil(facts / 5), facts - TIDY_UP_TARGET_FACTS)
  ) {
    return { refused: 'The draft removes too many MEMORY.md lines.' }
  }
  if (change.added.length > change.removed.length + TIDY_UP_MAX_NEW_FACTS) {
    return { refused: 'The draft adds too many new MEMORY.md lines.' }
  }
  const landed = hostBotMemoryRecord.change(bot, { kind: 'upkeep' }, () => change)
  if (landed === null) return { refused: 'MEMORY.md could not be rewritten.' }
  const made = landed.change
  if (made.added.length === 0 && made.removed.length === 0) {
    return { rowId: null, learned: 0, replaced: 0, replacedFacts: [], moved: 0, filed: [] }
  }
  const today = now.toISOString().slice(0, 10)
  const removedKeys = new Set(
    made.removed.flatMap(({ line }) => {
      const key = rawFactKey(line)
      return key === null ? [] : [key]
    })
  )
  const filed: { topic: string; count: number }[] = []
  for (const [topic, lines] of topics) {
    const written = appendBotMemoryFileLines(bot.name, topic, lines)
    const gone = lines.filter((line) => {
      const key = rawFactKey(line)
      return key !== null && removedKeys.has(key)
    }).length
    const count = Math.max(written, gone)
    if (count > 0) filed.push({ topic, count })
  }
  const inTopics = new Set([...topics.values()].flat().map((line) => line.trimEnd()))
  // Archived lines split by kind as they are written: a replaced
  // line lands struck through, every other retired line as moved —
  // the review surface's counts read the same split.
  let moved = 0
  const archived = made.removed.flatMap(({ line }) => {
    const key = rawFactKey(line)
    if (key === null || (filedKeys.has(key) && inTopics.has(line.trimEnd()))) return []
    if (!replacedKeys.has(key)) {
      moved += 1
      return [`${line.trimEnd()} · moved ${today}`]
    }
    const fact = factParts(line)
    return [
      `- ${fact?.date ? `${fact.date} ` : ''}~~${fact?.text ?? line.trim()}~~ · replaced ${today}`
    ]
  })
  if (archived.length > 0) {
    appendBotMemoryFileLines(bot.name, 'archive', archived)
  }
  const replacedLines = made.removed.filter(({ line }) => {
    const key = rawFactKey(line)
    return key !== null && replacedKeys.has(key)
  })
  return {
    rowId: landed.rowId,
    learned: made.added.filter(({ line }) => !/memory\/[a-z0-9-]+\.md/.test(line)).length,
    replaced: replacedLines.length,
    replacedFacts: botMemoryFactWords(replacedLines),
    moved,
    filed
  }
}

/**
 * One memory-upkeep pass over MEMORY.md (S3; Orca's tidy-up,
 * reduced to the deterministic part of its brief — see
 * memory-upkeep.ts for the recorded scope): merge repeat facts
 * into their first occurrence, and move facts dated older than
 * UPKEEP_ARCHIVE_AFTER_DAYS to memory/archive.md. The whole pass
 * is ONE history row (author `upkeep`), so the review surface's
 * Undo reverts the MEMORY.md side of it through the ordinary undo
 * machinery; the archive keeps its copies either way (Orca's undo
 * restores MEMORY.md from its row the same way). Returns null when
 * the file is missing, kept changing, or there was nothing to do.
 */
export function tidyBotMemory(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  now: Date
): BotMemoryTidyResult | null {
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - UPKEEP_ARCHIVE_AFTER_DAYS)
  const cutoffDay = cutoff.toISOString().slice(0, 10)
  // The pass is computed inside the record's change step, against
  // the file as the step reads it; the stats describe that read.
  let merged = 0
  let moved: BotMemoryLine[] = []
  const landed = hostBotMemoryRecord.change(bot, { kind: 'upkeep' }, (current) => {
    merged = 0
    moved = []
    const { lines } = splitLines(current)
    const facts = lineFacts(lines)
    const seen = new Set<string>()
    const firstOf = new Map<string, BotMemoryLine>()
    let previous: string | null = null
    const added: BotMemoryLine[] = []
    const removed: BotMemoryLine[] = []
    facts.forEach((parts, index) => {
      const raw = lines[index] ?? ''
      if (parts) {
        const key = factKey(parts.text)
        if (seen.has(key)) {
          // A merge in key space (Orca's tidy-up change shape):
          // every copy leaves and the first one is asked back, so
          // exactly one copy survives, at the first copy's anchor.
          removed.push({ line: raw, after: previous })
          const first = firstOf.get(key)
          if (first && !added.includes(first)) added.push(first)
          merged += 1
        } else if (parts.date !== null && parts.date < cutoffDay) {
          const line: BotMemoryLine = { line: raw, after: previous }
          removed.push(line)
          moved.push(line)
        } else {
          seen.add(key)
          firstOf.set(key, { line: raw, after: previous })
        }
      }
      if (raw.trim() !== '') previous = raw
    })
    return { added, removed }
  })
  if (landed === null || isEmptyBotMemoryChange(landed.change)) return null
  const made = landed.change
  // Only the moved lines the landed change actually took out are
  // archived (the record's side of the diff may have held others).
  const taken = new Set(made.removed.map(({ line }) => rawFactKey(line)))
  const archived = moved.filter(({ line }) => taken.has(rawFactKey(line)))
  if (archived.length > 0) {
    try {
      const dir = join(botDir(bot.name), 'memory')
      mkdirSync(dir, { recursive: true })
      const path = join(dir, BOT_MEMORY_ARCHIVE_FILE)
      const existing = existsSync(path) ? readFileSync(path, 'utf8') : '# Archive\n'
      const addition = archived.map(({ line }) => line).join('\n')
      writeFileSync(path, `${existing.replace(/\s*$/, '')}\n${addition}\n`)
    } catch (error) {
      console.warn(`[bots] memory upkeep archive write failed for ${bot.name}`, error)
    }
  }
  return { change: made, rowId: landed.rowId, merged, moved: archived }
}

/** A history row as the Settings surface shows it: the row, plus whether an Undo already settled it. */
export type BotMemoryHistoryView = BotMemoryHistoryRow & { undone: boolean }

/** A bot's recorded MEMORY.md changes, newest first, with undo state resolved. */
export function listBotMemoryHistoryView(botId: string): BotMemoryHistoryView[] {
  const rows = listBotMemoryHistory(botId)
  const undone = new Set(
    rows.flatMap((row) => (row.by.kind === 'undo' ? [row.by.of] : []))
  )
  return rows.map((row) => ({ ...row, undone: undone.has(row.id) }))
}

/**
 * The owner's Undo of one history row (Orca's record undo): put back
 * what the row changed, but only where later changes have not
 * already touched those lines — a row whose additions are partly
 * gone from the file and the record, or rewritten since, is
 * superseded, and then none of its removals come back either. The
 * undo itself is a record change recorded as a new row
 * (`{ kind: 'undo', of }`), never by rewriting the row it settles.
 * Returns the change that landed, or null when there was nothing
 * left to undo.
 */
export function undoBotMemoryHistoryRow(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  rowId: string
): BotMemoryChange | null {
  return hostBotMemoryRecord.undo(bot, rowId)
}
