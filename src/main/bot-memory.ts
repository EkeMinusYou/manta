import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { botDir, mantaHome, type BotDefinition } from './bots'

/**
 * Host-side protection for a bot's MEMORY.md, ported from Orca's bot
 * memory model (src/shared/bot-memory-lines.ts,
 * src/shared/bot-memory-fences.ts, src/shared/bot-memory-anchors.ts,
 * src/main/bots/bot-memory-record.ts and bot-memory-history.ts; MIT
 * License — see THIRD-PARTY-NOTICES.md).
 *
 * The model is deliberately narrow: MEMORY.md is one fact per line.
 * At the end of a conversational turn, facts that were present in the
 * snapshot taken when the turn was delivered and are missing from the
 * live file are put back at their old anchor, and genuinely new facts
 * receive a provenance suffix (` · from: <source>`) when the turn had
 * an outside source. Both the put-back and the additions are recorded
 * in a history file outside the bot home, keyed by the bot's stable
 * UUID, so the bot's own tools cannot rewrite the record.
 *
 * Manta adaptations, recorded in BENCHMARK.md / ORCA-ALIGNMENT.md:
 * - The snapshot is per turn (taken by SessionManager at delivery),
 *   rather than Orca's persistent cross-turn record. Manta loads
 *   MEMORY.md afresh at each session start, and this keeps the guard
 *   local to the turn that could have changed the file.
 * - Authors are `{ kind: 'chat', source }` and `{ kind: 'kept' }`.
 *   Orca's owner/bot/undo/tidy-up authors have no Manta surface yet:
 *   there is no memory CLI, Settings memory editor, forget action or
 *   tidy-up job. Until one exists, an owner edit made between turns
 *   simply becomes the next turn's snapshot baseline.
 * - History rows are not secret-redacted and are marked undoable in
 *   shape only: Manta has no redactor and no undo surface, and the
 *   history never leaves the owner's data folder. Adding either
 *   surface requires revisiting this.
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

function botMemoryPutBack(lines: string[]): (line: string, after: string | null) => void {
  const found = botMemoryFenceOpeners(lines)
  const openers = found.some((opener) => opener !== -1) ? found : null
  const isAnchorLine = (index: number): boolean =>
    openers === null || openers[index + 1] === -1
  const place = (after: string | null): number => {
    if (after === null) return 0
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      if (lines[index] === after && isAnchorLine(index)) return index + 1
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

function oneLine(fact: string): string {
  return fact.replace(/\s+/g, ' ').trim()
}

function factKey(text: string): string {
  return oneLine(text)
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
  const putBack = change.added.length > 0 ? botMemoryPutBack(kept) : () => {}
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
      const text = fact ? oneLine(defusedSeparators(fact.text)) : ''
      if (!fact || !text) return raw
      const kept = known.get(factKey(fact.text))
      return factLine(fact.prefix, fact.date, text, kept === undefined ? label : kept)
    })
    .join(eol)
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
  return (
    typeof row['id'] === 'string' &&
    typeof row['at'] === 'number' &&
    typeof row['undoable'] === 'boolean' &&
    !!by &&
    (by['kind'] === 'chat' || by['kind'] === 'kept') &&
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

function appendBotMemoryHistory(botId: string, by: BotMemoryAuthor, change: BotMemoryChange): void {
  if (change.added.length === 0 && change.removed.length === 0) return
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
}

/** Forget a deleted bot's out-of-home memory history (Orca's `removed`). */
export function removeBotMemoryHistory(botId: string): void {
  rmSync(botMemoryHistoryPath(botId), { force: true })
}

export interface BotMemoryGuardResult {
  text: string
  kept: BotMemoryChange
  added: BotMemoryChange
}

/**
 * Orca's tagBotMemoryFile, synchronously and against a per-turn
 * snapshot: put back the facts `before` had that the live file lost,
 * tag the facts it gained with `source` (null for the owner's own
 * turns), and record both movements in the out-of-home history.
 * Returns null when the file is missing or keeps changing under the
 * guard; the caller treats that as "try again next turn", never as a
 * turn failure.
 */
export function guardBotMemory(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  before: string | null,
  source: string | null
): BotMemoryGuardResult | null {
  if (before === null) return null
  try {
    for (let attempt = 0; attempt < REWRITE_ATTEMPTS; attempt += 1) {
      const current = readBotMemoryText(bot.name)
      if (current === null) return null
      if (current === before) return { text: current, kept: { added: [], removed: [] }, added: { added: [], removed: [] } }
      const lost = botMemoryChange(before, current).removed
      const restored = applyBotMemoryChange(current, { added: lost, removed: [] })
      const tagged = tagBotMemoryChanges(before, restored, source)
      const kept: BotMemoryChange = { added: botMemoryChange(current, restored).added, removed: [] }
      const added: BotMemoryChange = { added: botMemoryChange(before, tagged).added, removed: [] }
      if (tagged !== current) {
        // Compare-and-write, synchronously: if the file moved since
        // the read at the top of this attempt, start over with the
        // new current text rather than overwriting it.
        if (readBotMemoryText(bot.name) !== current) continue
        writeFileSync(botMemoryPath(bot.name), tagged)
        if (readBotMemoryText(bot.name) !== tagged) continue
      }
      appendBotMemoryHistory(bot.id, { kind: 'chat', source }, added)
      appendBotMemoryHistory(bot.id, { kind: 'kept' }, kept)
      return { text: tagged, kept, added }
    }
  } catch (error) {
    console.warn(`[bots] memory guard failed for ${bot.name}`, error)
  }
  return null
}
