import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
 * - Authors are `{ kind: 'chat', source }`, `{ kind: 'kept' }`,
 *   `{ kind: 'owner' }` (a Settings forget or edit) and
 *   `{ kind: 'undo', of }` (a Settings undo of another row), plus
 *   `{ kind: 'upkeep' }` (the nightly memory-upkeep pass, batch J —
 *   see tidyBotMemory below and memory-upkeep.ts). There is still
 *   no memory CLI. An owner edit made directly to the file
 *   between turns simply becomes the next turn's snapshot baseline;
 *   an owner change made through the Settings surface goes through
 *   forgetBotMemoryFact / undoBotMemoryHistoryRow below, is recorded,
 *   and is also applied to any in-flight turn's snapshot
 *   (SessionManager.noteOwnerMemoryChange), so the guard cannot put
 *   back what the owner just retired — Orca gets the same guarantee
 *   by routing every change through its one persistent record.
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
 * One compare-and-write mutation of MEMORY.md, the shape the guard
 * uses: `make` computes the next text from the current one, and the
 * write lands only if the file still holds what was read. Returns the
 * change that actually landed (possibly empty), or null when the file
 * is missing or kept changing under the mutation.
 */
function mutateBotMemory(
  botName: string,
  make: (current: string) => string
): BotMemoryChange | null {
  try {
    for (let attempt = 0; attempt < REWRITE_ATTEMPTS; attempt += 1) {
      const current = readBotMemoryText(botName)
      if (current === null) return null
      const next = make(current)
      if (next === current) return { added: [], removed: [] }
      if (readBotMemoryText(botName) !== current) continue
      writeFileSync(botMemoryPath(botName), next)
      if (readBotMemoryText(botName) !== next) continue
      return botMemoryChange(current, next)
    }
  } catch (error) {
    console.warn(`[bots] memory change failed for ${botName}`, error)
  }
  return null
}

/**
 * The owner's Forget (Orca's forgetBotMemoryFact through its record):
 * take one fact out of MEMORY.md for good and record the removal as
 * an owner change, so the movement is visible — and undoable — in the
 * history. The fact is found by its recorded line when that line
 * still holds the same fact, else by its words. Returns the change
 * that landed, or null when the fact is no longer there (or the file
 * could not be rewritten); the caller feeds a landed change to
 * SessionManager.noteOwnerMemoryChange so an in-flight turn's guard
 * cannot resurrect the fact.
 */
export function forgetBotMemoryFact(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  fact: { line: number; text: string }
): BotMemoryChange | null {
  const key = factKey(fact.text)
  const made = mutateBotMemory(bot.name, (current) => {
    const { lines, eol } = splitLines(current)
    const facts = lineFacts(lines)
    let at = -1
    if (facts[fact.line] && factKey(facts[fact.line]!.text) === key) {
      at = fact.line
    } else {
      at = facts.findIndex((parts) => parts !== null && factKey(parts.text) === key)
    }
    if (at < 0) return current
    lines.splice(at, 1)
    return lines.join(eol)
  })
  if (made === null || (made.added.length === 0 && made.removed.length === 0)) return null
  appendBotMemoryHistory(bot.id, { kind: 'owner' }, made)
  return made
}

/**
 * The owner's inline edit of one fact (Orca's `reword`, G12): the
 * fact is named by its words, as Orca names it — the bot may have
 * moved lines while the owner typed. The replacement keeps the
 * line's bullet, date and provenance suffix; only the words change.
 * A fact that is no longer there is saved as a new fact at the top
 * of the list, as Orca's editor does. The movement is recorded as
 * an owner change, and the caller feeds it to
 * SessionManager.noteOwnerMemoryChange like a forget. Returns the
 * change that landed, or null for an empty draft / a missing file /
 * a file that kept changing.
 */
export function editBotMemoryFact(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  fact: { text: string },
  newText: string
): BotMemoryChange | null {
  const words = oneLine(defusedSeparators(newText))
  if (!words) return null
  const key = factKey(fact.text)
  const made = mutateBotMemory(bot.name, (current) => {
    const { lines, eol } = splitLines(current)
    const facts = lineFacts(lines)
    const at = facts.findIndex((parts) => parts !== null && factKey(parts.text) === key)
    if (at >= 0) {
      const parts = facts[at]!
      lines[at] = factLine(parts.prefix, parts.date, words, parts.source)
      return lines.join(eol)
    }
    // Gone meanwhile: the edit lands as a new fact at the top of
    // the list (after the title/intro lines), newest first.
    const firstFact = facts.findIndex((parts) => parts !== null)
    const line = factLine('- ', null, words)
    if (firstFact >= 0) lines.splice(firstFact, 0, line)
    else lines.push(line)
    return lines.join(eol)
  })
  if (made === null || (made.added.length === 0 && made.removed.length === 0)) return null
  appendBotMemoryHistory(bot.id, { kind: 'owner' }, made)
  return made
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
 * ONE mutateBotMemory diff recorded as ONE upkeep history row;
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
  const made = mutateBotMemory(bot.name, (current) => applyBotMemoryChange(current, change))
  if (made === null) return { refused: 'MEMORY.md could not be rewritten.' }
  if (made.added.length === 0 && made.removed.length === 0) {
    return { rowId: null, learned: 0, replaced: 0, filed: [] }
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
  const archived = made.removed.flatMap(({ line }) => {
    const key = rawFactKey(line)
    if (key === null || (filedKeys.has(key) && inTopics.has(line.trimEnd()))) return []
    if (!replacedKeys.has(key)) return [`${line.trimEnd()} · moved ${today}`]
    const fact = factParts(line)
    return [
      `- ${fact?.date ? `${fact.date} ` : ''}~~${fact?.text ?? line.trim()}~~ · replaced ${today}`
    ]
  })
  if (archived.length > 0) {
    appendBotMemoryFileLines(bot.name, 'archive', archived)
  }
  const row = appendBotMemoryHistory(bot.id, { kind: 'upkeep' }, made)
  return {
    rowId: row?.id ?? null,
    learned: made.added.filter(({ line }) => !/memory\/[a-z0-9-]+\.md/.test(line)).length,
    replaced: made.removed.filter(({ line }) => {
      const key = rawFactKey(line)
      return key !== null && replacedKeys.has(key)
    }).length,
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
  let merged = 0
  const moved: BotMemoryLine[] = []
  const made = mutateBotMemory(bot.name, (current) => {
    const { lines, eol } = splitLines(current)
    const facts = lineFacts(lines)
    const seen = new Set<string>()
    const drop = new Set<number>()
    let previous: string | null = null
    facts.forEach((parts, index) => {
      const raw = lines[index] ?? ''
      if (parts) {
        const key = factKey(parts.text)
        if (seen.has(key)) {
          drop.add(index)
          merged += 1
        } else if (parts.date !== null && parts.date < cutoffDay) {
          drop.add(index)
          moved.push({ line: raw, after: previous })
        } else {
          seen.add(key)
        }
      }
      if (raw.trim() !== '') previous = raw
    })
    if (drop.size === 0) return current
    return lines.filter((_raw, index) => !drop.has(index)).join(eol)
  })
  if (made === null || (made.added.length === 0 && made.removed.length === 0)) return null
  if (moved.length > 0) {
    try {
      const dir = join(botDir(bot.name), 'memory')
      mkdirSync(dir, { recursive: true })
      const path = join(dir, BOT_MEMORY_ARCHIVE_FILE)
      const existing = existsSync(path) ? readFileSync(path, 'utf8') : '# Archive\n'
      const addition = moved.map(({ line }) => line).join('\n')
      writeFileSync(path, `${existing.replace(/\s*$/, '')}\n${addition}\n`)
    } catch (error) {
      console.warn(`[bots] memory upkeep archive write failed for ${bot.name}`, error)
    }
  }
  const row = appendBotMemoryHistory(bot.id, { kind: 'upkeep' }, made)
  return { change: made, rowId: row?.id ?? null, merged, moved }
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
 * The owner's Undo of one history row (Orca's record undo, adapted to
 * the per-turn snapshot model): put back what the row changed, but
 * only where later changes have not already touched those lines — a
 * row whose additions are partly gone or rewritten is superseded,
 * and then none of its removals come back either. The undo itself is
 * recorded as a new row (`{ kind: 'undo', of }`), never by rewriting
 * the row it settles. Returns the change that landed, or null when
 * there was nothing left to undo.
 */
export function undoBotMemoryHistoryRow(
  bot: Pick<BotDefinition, 'id' | 'name'>,
  rowId: string
): BotMemoryChange | null {
  const rows = listBotMemoryHistory(bot.id)
  const index = rows.findIndex((row) => row.id === rowId)
  const row = rows[index]
  if (!row || !row.undoable) return null
  if (rows.some((candidate) => candidate.by.kind === 'undo' && candidate.by.of === rowId)) {
    return null
  }
  const later = new Set(
    rows
      .slice(0, index)
      .flatMap(({ change }) => [...change.added, ...change.removed].map(({ line }) => rawFactKey(line)))
  )
  const made = mutateBotMemory(bot.name, (current) => {
    const present = new Set(lineKeys(splitLines(current).lines))
    const live = row.change.added.filter(({ line }) => {
      const key = rawFactKey(line)
      return key !== null && present.has(key) && !later.has(key)
    })
    const superseded = live.length < row.change.added.length
    return applyBotMemoryChange(current, {
      added: superseded
        ? []
        : row.change.removed.filter(({ line }) => !later.has(rawFactKey(line))),
      removed: live
    })
  })
  if (made === null || (made.added.length === 0 && made.removed.length === 0)) return null
  appendBotMemoryHistory(bot.id, { kind: 'undo', of: rowId }, made)
  return made
}
