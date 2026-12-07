import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { botDir, botItemsStaleDays, getBotById, type BotDefinition } from './bots'
import { repairJsonlTail } from './journal'
import { t } from './i18n'
import { ellipsizeCodeUnits } from './text-slice'

/**
 * Bot items: the persistent work-item board (Orca's bot items, ported).
 *
 * What a bot is doing for its owner and what it needs from them,
 * as durable records rather than transient chat cards: an item has a
 * status (planned / working / waiting / needs_you / done / canceled),
 * a Waiting reason, a comment thread, links (workers, PRs, URLs,
 * files, schedules), an assignee (the owning bot by default, the
 * owner, or another bot), and a snooze. Reassigning an item to
 * another bot hands it over and wakes that bot; the wake is a tagged
 * message in the target bot's own conversation (Orca's owed mail,
 * translated to Manta's no-mail model — see index.ts).
 *
 * Orca's host keeps one SQLite store per profile and item numbers
 * are global to it. Manta's records are plain files in each bot's
 * home (the journal/queue precedent), so the store is one append-only
 * event log per bot — `<botDir>/items.jsonl` — and numbers are
 * per-bot sequential. Item state folds from its events, the way
 * Orca's item view folds its event table; rows are never rewritten.
 * The integrity contract is the conversation journal's (journal.ts):
 * a torn final line is a crash mid-append and is dropped silently;
 * any other unreadable line is corruption — reads keep every
 * readable event and report the count, and appends refuse
 * (ItemsIntegrityError) rather than pile rows onto a file this build
 * cannot read.
 *
 * The pure derivations (status groups, stale, snooze presets) are
 * ports of Orca's shared/bots/bot-item-groups.ts, bot-items.ts and
 * bot-item-snooze.ts (MIT; see THIRD-PARTY-NOTICES.md), trimmed to
 * what Manta's surfaces use: no people/teammates (no sharing), no PR
 * cache (link views carry no live PR state), no quick-reply question
 * decisions (the owner answers a question as a normal comment, which
 * is Orca's other documented answer path).
 */

export const BOT_ITEM_STATUSES = [
  'planned',
  'working',
  'waiting',
  'needs_you',
  'done',
  'canceled'
] as const
export type BotItemStatus = (typeof BOT_ITEM_STATUSES)[number]

export const BOT_ITEM_OPEN_STATUSES: readonly BotItemStatus[] = [
  'planned',
  'working',
  'waiting',
  'needs_you'
]

export function isOpenBotItemStatus(status: BotItemStatus): boolean {
  return BOT_ITEM_OPEN_STATUSES.includes(status)
}

export const BOT_ITEM_EVENT_KINDS = [
  'made',
  'edited',
  'status',
  'commented',
  'linked',
  'reassigned',
  'snoozed',
  'unsnoozed',
  'wait_ended'
] as const
export type BotItemEventKind = (typeof BOT_ITEM_EVENT_KINDS)[number]

/** Text bounds, Orca's BOT_ITEM_LIMITS (bot-items.ts). */
export const BOT_ITEM_LIMITS = {
  title: 200,
  description: 20_000,
  doneMeans: 2_000,
  text: 8_000,
  wait: 200,
  links: 1_000
} as const

export type BotItemAssignee =
  | { kind: 'bot'; botId: string; name: string | null }
  | { kind: 'owner' }

export type BotItemActor =
  | { kind: 'bot'; botId: string }
  | { kind: 'owner' }
  | { kind: 'manta'; why: string }

export const BOT_ITEM_LINK_KINDS = ['dispatch', 'pr', 'url', 'file', 'automation'] as const
export type BotItemLinkKind = (typeof BOT_ITEM_LINK_KINDS)[number]

/** A link as stored on the item: just its kind and its reference. */
export interface BotItemLink {
  kind: BotItemLinkKind
  ref: string
}

/** A worker's state as an item link sees it (Orca's BotItemWorkerState). */
export type BotItemWorkerState =
  | 'working'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'unknown'
  | 'missing'

/** A linked worker that may still be working: running, or unreadable. */
export function isLiveBotItemWorker(state: BotItemWorkerState): boolean {
  return state === 'working' || state === 'unknown'
}

/** A link dressed for display: dispatch links carry their live state. */
export type BotItemLinkView =
  | {
      kind: 'dispatch'
      ref: string
      state: BotItemWorkerState
      /** The linked task's brief head, when the dispatch was found. */
      title: string | null
    }
  | { kind: 'pr'; ref: string; url: string | null }
  | { kind: 'url'; ref: string }
  | { kind: 'file'; ref: string }
  | { kind: 'automation'; ref: string }

export interface BotItemEvent {
  /** `e<n>`, the event's id in its store. */
  id: string
  kind: BotItemEventKind
  actor: BotItemActor
  data: Record<string, unknown>
  /** Millisecond timestamp. */
  at: number
}

export interface BotItem {
  uid: string
  /** Per-bot sequential number, shown as `#<number>`. */
  number: number
  /** The bot whose store holds this item. */
  ownerBotId: string
  ownerBotName: string | null
  /** Who acts on it; null reads as the owning bot (Orca's default). */
  assignee: BotItemAssignee | null
  title: string
  description: string | null
  doneMeans: string | null
  status: BotItemStatus
  madeBy: { kind: 'bot'; botId: string; name: string | null } | { kind: 'owner' } | null
  /** Needs you: the bot's open question to the owner, when one waits. */
  question: { eventId: string; text: string } | null
  closeNote: string | null
  /** Waiting: what it waits on, and when that was set. */
  wait: { text: string; at: number } | null
  links: BotItemLink[]
  /** The item's event count — the optimistic-concurrency token. */
  version: number
  lastEventId: string
  /** The newest event anyone but the owner made (the unseen mark). */
  othersLastEventId: string
  snoozedUntil: number | null
  lastActivityAt: number
  createdAt: number
  updatedAt: number
  closedAt: number | null
  /** Set when a reassignment moved this item to another bot's store. */
  movedToBotId: string | null
}

/** An item dressed for a surface: links resolved to their views,
 * plus the board derivations (group, snooze and stale state) so a
 * surface never re-derives them differently. */
export interface BotItemView extends Omit<BotItem, 'links'> {
  links: BotItemLinkView[]
  group: BotItemGroupId
  snoozed: boolean
  stale: boolean
}

/** Who an item is assigned to, with the default applied (Orca's botItemAssignee). */
export function botItemAssignee(item: Pick<BotItem, 'ownerBotId' | 'ownerBotName' | 'assignee'>): BotItemAssignee {
  return item.assignee ?? { kind: 'bot', botId: item.ownerBotId, name: item.ownerBotName }
}

/** A refusal with one of Orca's item error codes (bot-items.ts). */
export class BotItemError extends Error {
  constructor(
    readonly code:
      | 'not_found'
      | 'item_closed'
      | 'not_owner'
      | 'item_changed'
      | 'item_has_open_work'
      | 'invalid_argument'
      | 'items_unavailable',
    message: string
  ) {
    super(message)
    this.name = 'BotItemError'
  }
}

/** Thrown when the store on disk is unreadable (see the header contract). */
export class ItemsIntegrityError extends Error {
  constructor(botName: string) {
    super(
      `Item store for bot "${botName}" contains unreadable lines; ` +
        'refusing to append so the damage is not compounded.'
    )
    this.name = 'ItemsIntegrityError'
  }
}

// ─── Derivations (ports of bot-item-groups.ts / bot-items.ts) ────────

export const BOT_ITEM_GROUP_IDS = [
  'needs_you',
  'working',
  'waiting',
  'planned',
  'snoozed',
  'stale',
  'closed'
] as const
export type BotItemGroupId = (typeof BOT_ITEM_GROUP_IDS)[number]

/** Groups that start folded (Orca's BOT_ITEM_GROUPS_FOLDED_BY_DEFAULT). */
export const BOT_ITEM_GROUPS_FOLDED_BY_DEFAULT: ReadonlySet<BotItemGroupId> = new Set([
  'planned',
  'snoozed',
  'stale',
  'closed'
])

/** Orca's default stale window; a bot's own setting overrides it (batch R). */
export const BOT_ITEM_DEFAULT_STALE_DAYS = 5
/** Planned items wait this many times longer before they are stale. */
export const BOT_ITEM_PLANNED_STALE_FACTOR = 3

const DAY_MS = 24 * 60 * 60_000

/** Snoozed is derived, never a status (Orca's isBotItemSnoozed). */
export function isBotItemSnoozed(
  item: Pick<BotItem, 'status' | 'snoozedUntil'>,
  now: number
): boolean {
  return isOpenBotItemStatus(item.status) && item.snoozedUntil !== null && item.snoozedUntil > now
}

/** What an item's age and order count from (Orca's botItemActivityAt). */
export function botItemActivityAt(
  item: Pick<BotItem, 'lastActivityAt' | 'snoozedUntil'>,
  now: number
): number {
  return item.snoozedUntil !== null && item.snoozedUntil <= now
    ? Math.max(item.lastActivityAt, item.snoozedUntil)
    : item.lastActivityAt
}

/**
 * Stale is derived, never a status (Orca's isBotItemStale, with the
 * default window): working/waiting untouched for the window with no
 * live linked worker; planned for three windows; needs_you never.
 * `liveDispatchRefs` names the dispatch links currently live — the
 * caller resolves them from the worker records.
 */
export function isBotItemStale(
  item: BotItem,
  now: number,
  liveDispatchRefs: ReadonlySet<string> = new Set(),
  staleDays: number = BOT_ITEM_DEFAULT_STALE_DAYS
): boolean {
  if (isBotItemSnoozed(item, now)) return false
  const idle = now - botItemActivityAt(item, now)
  switch (item.status) {
    case 'working':
    case 'waiting':
      return (
        idle >= staleDays * DAY_MS &&
        !item.links.some((link) => link.kind === 'dispatch' && liveDispatchRefs.has(link.ref))
      )
    case 'planned':
      return idle >= staleDays * BOT_ITEM_PLANNED_STALE_FACTOR * DAY_MS
    default:
      return false
  }
}

export function botItemGroupOf(
  item: BotItem,
  now: number,
  liveDispatchRefs: ReadonlySet<string> = new Set(),
  staleDays: number = BOT_ITEM_DEFAULT_STALE_DAYS
): BotItemGroupId {
  if (item.status === 'done' || item.status === 'canceled') return 'closed'
  if (isBotItemSnoozed(item, now)) return 'snoozed'
  return isBotItemStale(item, now, liveDispatchRefs, staleDays) ? 'stale' : item.status
}

export type BotItemGroups = Record<BotItemGroupId, BotItem[]>

/**
 * One bot's items grouped and ordered the way Orca's tab orders them:
 * snoozed soonest-back first; the rest by latest activity, then by
 * number (the unseen-first ordering needs the owner's seen mark,
 * which Manta does not track — recorded in BENCHMARK).
 */
export function groupBotItems(
  items: readonly BotItem[],
  now: number,
  liveDispatchRefs: ReadonlySet<string> = new Set(),
  staleDays: number = BOT_ITEM_DEFAULT_STALE_DAYS
): BotItemGroups {
  const groups: BotItemGroups = {
    needs_you: [],
    working: [],
    waiting: [],
    planned: [],
    snoozed: [],
    stale: [],
    closed: []
  }
  for (const item of items) {
    groups[botItemGroupOf(item, now, liveDispatchRefs, staleDays)].push(item)
  }
  for (const [id, rows] of Object.entries(groups)) {
    rows.sort(
      id === 'snoozed'
        ? (a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0) || b.number - a.number
        : (a, b) =>
            botItemActivityAt(b, now) - botItemActivityAt(a, now) || b.number - a.number
    )
  }
  return groups
}

/** The board's badge: items in Needs you that aren't snoozed (Orca's count). */
export function botItemsNeedingOwner(
  items: readonly BotItem[],
  now: number,
  liveDispatchRefs: ReadonlySet<string> = new Set()
): number {
  return items.filter((item) => botItemGroupOf(item, now, liveDispatchRefs) === 'needs_you')
    .length
}

// ─── Snooze presets (port of bot-item-snooze.ts, picker subset) ──────

/** The latest a snooze may reach, so a typo can't hide an item for years. */
export const BOT_ITEM_SNOOZE_MAX_MS = 366 * DAY_MS

export type BotItemSnoozePresetId = 'later' | 'tomorrow' | 'monday' | 'week'
export interface BotItemSnoozePreset {
  id: BotItemSnoozePresetId
  at: number
  inHours?: number
}

const MORNING_HOUR = 9
const EVENING_HOUR = 18
const LATER_CUTOFF_HOUR = 17
const LATER_HOURS = 3

function atHour(day: Date, hour: number): number {
  const time = new Date(day)
  time.setHours(hour, 0, 0, 0)
  return time.getTime()
}

/** The picker's presets, resolved in this device's time zone (Orca's picker set). */
export function botItemSnoozePickerPresets(now: number): BotItemSnoozePreset[] {
  const today = new Date(now)
  const later: BotItemSnoozePreset =
    today.getHours() < LATER_CUTOFF_HOUR
      ? { id: 'later', at: atHour(today, EVENING_HOUR) }
      : {
          id: 'later',
          at: atHour(today, today.getHours() + LATER_HOURS + (today.getMinutes() > 0 ? 1 : 0)),
          inHours: LATER_HOURS
        }
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)
  const monday = new Date(today)
  monday.setDate(today.getDate() + ((8 - today.getDay()) % 7 || 7))
  const week = new Date(today)
  week.setDate(week.getDate() + 7)
  const inAWeek = atHour(week, MORNING_HOUR)
  const presets: BotItemSnoozePreset[] = [
    later,
    { id: 'tomorrow', at: atHour(tomorrow, MORNING_HOUR) }
  ]
  const mondayAt = atHour(monday, MORNING_HOUR)
  if (mondayAt !== presets[1]!.at && mondayAt !== inAWeek) {
    presets.push({ id: 'monday', at: mondayAt })
  }
  presets.push({ id: 'week', at: inAWeek })
  return presets.filter((preset) => preset.at > now && preset.at <= now + BOT_ITEM_SNOOZE_MAX_MS)
}

/** A preset's menu name, in the current UI language (batch S). */
export function botItemSnoozePresetName(preset: BotItemSnoozePreset): string {
  switch (preset.id) {
    case 'later':
      return preset.inHours ? t('{hours}時間後', { hours: preset.inHours }) : t('今日の後で')
    case 'tomorrow':
      return t('明日')
    case 'monday':
      return t('月曜日')
    case 'week':
      return t('1週間後')
  }
}

// ─── Link references (Orca's bot item link grammar, Manta's subset) ──

/** `owner/repo#n` for a GitHub pull request URL; null otherwise (Orca's). */
export function botItemPrRefOfUrl(url: string): string | null {
  const match = /^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(
    url.trim()
  )
  return match ? `${match[1]}#${match[2]}` : null
}

export function botItemPrUrl(ref: string): string | null {
  const match = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref.trim())
  return match ? `https://github.com/${match[1]}/pull/${match[2]}` : null
}

/**
 * Parse a link reference the way Orca's `bot item link` takes it:
 * `dispatch:<id>`, `automation:<id>`, `pr:<owner/repo#n>` (or the PR
 * URL), any other URL, or a file path.
 */
export function parseBotItemLinkRef(raw: string): BotItemLink {
  const ref = raw.trim()
  if (!ref) throw new BotItemError('invalid_argument', 'A link reference must not be empty.')
  if (ref.startsWith('dispatch:')) return { kind: 'dispatch', ref: ref.slice('dispatch:'.length) }
  if (ref.startsWith('automation:')) {
    return { kind: 'automation', ref: ref.slice('automation:'.length) }
  }
  if (ref.startsWith('pr:')) return { kind: 'pr', ref: ref.slice('pr:'.length) }
  const prRef = botItemPrRefOfUrl(ref)
  if (prRef) return { kind: 'pr', ref: prRef }
  if (/^https?:\/\//i.test(ref)) return { kind: 'url', ref }
  return { kind: 'file', ref }
}

// ─── The store: one append-only event log per bot ────────────────────

export function itemsPath(botName: string): string {
  return join(botDir(botName), 'items.jsonl')
}

interface StoredItemEvent extends BotItemEvent {
  itemUid: string
}

const EVENT_KIND_SET: ReadonlySet<string> = new Set(BOT_ITEM_EVENT_KINDS)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toActor(value: unknown): BotItemActor | null {
  if (!isRecord(value)) return null
  if (value['kind'] === 'bot' && typeof value['botId'] === 'string') {
    return { kind: 'bot', botId: value['botId'] }
  }
  if (value['kind'] === 'owner') return { kind: 'owner' }
  if (value['kind'] === 'manta') {
    return { kind: 'manta', why: typeof value['why'] === 'string' ? value['why'] : '' }
  }
  return null
}

function toStoredEvent(parsed: unknown): StoredItemEvent | null {
  if (!isRecord(parsed)) return null
  if (parsed['v'] !== 1) return null
  const id = parsed['id']
  const kind = parsed['kind']
  const itemUid = parsed['itemUid']
  const at = parsed['at']
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) return null
  if (typeof kind !== 'string' || !EVENT_KIND_SET.has(kind)) return null
  if (typeof itemUid !== 'string' || !itemUid) return null
  if (typeof at !== 'number') return null
  const actor = toActor(parsed['actor'])
  if (!actor) return null
  return {
    id: `e${id}`,
    kind: kind as BotItemEventKind,
    actor,
    data: isRecord(parsed['data']) ? parsed['data'] : {},
    at,
    itemUid
  }
}

interface ItemsScan {
  events: StoredItemEvent[]
  /** Unreadable lines that are NOT a torn final line (see header). */
  corruptCount: number
}

/** Corruption verdicts, cached per store file (this process is the only writer). */
const integrityVerdicts = new Map<string, boolean>()

function scanItems(path: string): ItemsScan {
  const scan: ItemsScan = { events: [], corruptCount: 0 }
  if (!existsSync(path)) return scan
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return scan
  }
  const lines = raw.split('\n')
  const tornTailIndex = raw.endsWith('\n') || raw === '' ? -1 : lines.length - 1
  lines.forEach((line, index) => {
    if (!line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      if (index !== tornTailIndex) scan.corruptCount += 1
      return
    }
    const event = toStoredEvent(parsed)
    if (event) scan.events.push(event)
    else scan.corruptCount += 1
  })
  return scan
}

function storeIsCorrupt(path: string): boolean {
  let verdict = integrityVerdicts.get(path)
  if (verdict === undefined) {
    verdict = scanItems(path).corruptCount > 0
    integrityVerdicts.set(path, verdict)
  }
  return verdict
}

/** The store's health for surfaces: how many lines this build cannot read. */
export function itemsStoreCorruptCount(botName: string): number {
  const path = itemsPath(botName)
  const scan = scanItems(path)
  integrityVerdicts.set(path, scan.corruptCount > 0)
  return scan.corruptCount
}

// ─── Folding events into items ───────────────────────────────────────

function assigneeOf(value: unknown): BotItemAssignee | null {
  if (!isRecord(value)) return null
  if (value['kind'] === 'owner') return { kind: 'owner' }
  if (value['kind'] === 'bot' && typeof value['botId'] === 'string') {
    return {
      kind: 'bot',
      botId: value['botId'],
      name: typeof value['name'] === 'string' ? value['name'] : null
    }
  }
  return null
}

function linkOf(value: unknown): BotItemLink | null {
  if (!isRecord(value)) return null
  const kind = value['kind']
  const ref = value['ref']
  if (
    typeof ref === 'string' &&
    ref &&
    (kind === 'dispatch' || kind === 'pr' || kind === 'url' || kind === 'file' || kind === 'automation')
  ) {
    return { kind, ref }
  }
  return null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function foldItem(
  bot: BotDefinition,
  uid: string,
  events: readonly StoredItemEvent[]
): BotItem | null {
  let item: BotItem | null = null
  for (const event of events) {
    const data = event.data
    if (event.kind === 'made') {
      const number = data['number']
      if (typeof number !== 'number') return null
      const status = data['status']
      item = {
        uid,
        number,
        ownerBotId: bot.id,
        ownerBotName: bot.name,
        assignee: assigneeOf(data['assignee']),
        title: typeof data['title'] === 'string' ? data['title'] : '',
        description: stringOrNull(data['description']),
        doneMeans: stringOrNull(data['doneMeans']),
        status: (BOT_ITEM_STATUSES as readonly string[]).includes(status as string)
          ? (status as BotItemStatus)
          : 'planned',
        madeBy:
          event.actor.kind === 'bot'
            ? { kind: 'bot', botId: event.actor.botId, name: null }
            : event.actor.kind === 'owner'
              ? { kind: 'owner' }
              : null,
        question: null,
        closeNote: null,
        wait: null,
        links: [],
        version: 0,
        lastEventId: event.id,
        othersLastEventId: '',
        snoozedUntil: null,
        lastActivityAt: event.at,
        createdAt: event.at,
        updatedAt: event.at,
        closedAt: null,
        movedToBotId: null
      }
      if (Array.isArray(data['links'])) {
        for (const raw of data['links']) {
          const link = linkOf(raw)
          if (link) item.links.push(link)
        }
      }
    }
    if (!item) continue
    item.version += 1
    item.lastEventId = event.id
    item.updatedAt = event.at
    item.lastActivityAt = event.at
    if (event.actor.kind !== 'owner') item.othersLastEventId = event.id
    switch (event.kind) {
      case 'edited': {
        if (typeof data['title'] === 'string') item.title = data['title']
        if ('description' in data) item.description = stringOrNull(data['description'])
        if ('doneMeans' in data) item.doneMeans = stringOrNull(data['doneMeans'])
        break
      }
      case 'status': {
        const to = data['to']
        if ((BOT_ITEM_STATUSES as readonly string[]).includes(to as string)) {
          const next = to as BotItemStatus
          item.status = next
          if (next === 'waiting') {
            const note = stringOrNull(data['note'])
            item.wait = note ? { text: note, at: event.at } : item.wait
          } else {
            item.wait = null
          }
          if (next === 'done' || next === 'canceled') {
            item.closedAt = event.at
            item.closeNote = stringOrNull(data['note'])
            item.question = null
            item.snoozedUntil = null
          } else {
            item.closedAt = null
            item.closeNote = null
          }
          if (next === 'needs_you') {
            const ask = stringOrNull(data['ask'])
            if (ask) item.question = { eventId: event.id, text: ask }
          } else if (item.question) {
            // Any other status drops the standing question: it was
            // answered by the move, or the asker changed their mind.
            item.question = null
          }
        }
        break
      }
      case 'commented': {
        // Comments carry no state change in the fold: the manager
        // appends an explicit status event when an owner's comment
        // answers a Needs you question (it moves to In progress).
        break
      }
      case 'linked': {
        const link = linkOf(data['link'])
        if (link && !item.links.some((l) => l.kind === link.kind && l.ref === link.ref)) {
          item.links.push(link)
        }
        break
      }
      case 'reassigned': {
        const to = assigneeOf(data['to'])
        if (to) item.assignee = to
        if (typeof data['toBotId'] === 'string' && data['toBotId'] !== bot.id) {
          item.movedToBotId = data['toBotId']
        }
        break
      }
      case 'snoozed': {
        const until = data['until']
        if (typeof until === 'number') item.snoozedUntil = until
        break
      }
      case 'unsnoozed': {
        item.snoozedUntil = null
        break
      }
      default:
        break
    }
  }
  if (item && item.madeBy?.kind === 'bot') {
    // The maker's display name is its bot's current name; resolve at read.
    const maker = getBotById(item.madeBy.botId)
    item.madeBy = { kind: 'bot', botId: item.madeBy.botId, name: maker?.name ?? null }
  }
  return item
}

interface StoreRead {
  items: BotItem[]
  eventsByItem: Map<string, StoredItemEvent[]>
  nextEventId: number
  nextNumber: number
  corruptCount: number
}

/** A bot's folded items, read without a manager (the session preamble's listing). */
export function readBotItems(bot: BotDefinition): BotItem[] {
  return readStore(bot).items
}

function readStore(bot: BotDefinition): StoreRead {
  const path = itemsPath(bot.name)
  const scan = scanItems(path)
  integrityVerdicts.set(path, scan.corruptCount > 0)
  const eventsByItem = new Map<string, StoredItemEvent[]>()
  let maxEventId = 0
  let maxNumber = 0
  for (const event of scan.events) {
    const numeric = Number(event.id.slice(1))
    if (Number.isInteger(numeric) && numeric > maxEventId) maxEventId = numeric
    const rows = eventsByItem.get(event.itemUid) ?? []
    rows.push(event)
    eventsByItem.set(event.itemUid, rows)
    if (event.kind === 'made' && typeof event.data['number'] === 'number') {
      maxNumber = Math.max(maxNumber, event.data['number'])
    }
  }
  const items: BotItem[] = []
  for (const [uid, events] of eventsByItem) {
    const item = foldItem(bot, uid, events)
    if (item && !item.movedToBotId) items.push(item)
  }
  items.sort((a, b) => a.number - b.number)
  return {
    items,
    eventsByItem,
    nextEventId: maxEventId + 1,
    nextNumber: maxNumber + 1,
    corruptCount: scan.corruptCount
  }
}

/** Append one event row; refuses into a corrupt store (see header). */
function appendStoreEvent(
  bot: BotDefinition,
  itemUid: string,
  kind: BotItemEventKind,
  actor: BotItemActor,
  data: Record<string, unknown>,
  at: number,
  eventId: number
): StoredItemEvent {
  const path = itemsPath(bot.name)
  if (storeIsCorrupt(path)) throw new ItemsIntegrityError(bot.name)
  repairJsonlTail(path)
  const row = { v: 1, id: eventId, itemUid, kind, actor, data, at }
  appendFileSync(path, JSON.stringify(row) + '\n')
  return { id: `e${eventId}`, kind, actor, data, at, itemUid }
}

// ─── Views ───────────────────────────────────────────────────────────

/** The minimal dispatch facts a link view needs (workers.ts's records). */
export interface ItemDispatchFact {
  id: string
  workerId?: string
  status: 'running' | 'done' | 'failed'
  discarded?: boolean
  task: string
}

function dispatchStateOf(
  fact: ItemDispatchFact | undefined
): { state: BotItemWorkerState; title: string | null } {
  if (!fact) return { state: 'missing', title: null }
  const title = fact.task.length > 80 ? ellipsizeCodeUnits(fact.task, 79) : fact.task
  switch (fact.status) {
    case 'running':
      return { state: 'working', title }
    case 'done':
      return { state: 'completed', title }
    case 'failed':
      return { state: 'failed', title }
    default:
      return { state: 'unknown', title }
  }
}

/** Dress an item's links for display, resolving dispatch states. */
export function viewItem(
  item: BotItem,
  dispatches: readonly ItemDispatchFact[] = [],
  now: number = Date.now(),
  staleDays: number = BOT_ITEM_DEFAULT_STALE_DAYS
): BotItemView {
  const links: BotItemLinkView[] = item.links.map((link) => {
    switch (link.kind) {
      case 'dispatch': {
        const fact =
          dispatches.find((d) => d.id === link.ref) ??
          dispatches.find((d) => d.workerId === link.ref)
        const { state, title } = dispatchStateOf(fact?.discarded ? undefined : fact)
        return { kind: 'dispatch', ref: link.ref, state, title }
      }
      case 'pr':
        return { kind: 'pr', ref: link.ref, url: botItemPrUrl(link.ref) }
      default:
        return { kind: link.kind, ref: link.ref }
    }
  })
  const liveRefs = liveDispatchRefs([item], dispatches)
  return {
    ...item,
    links,
    group: botItemGroupOf(item, now, liveRefs, staleDays),
    snoozed: isBotItemSnoozed(item, now),
    stale: isBotItemStale(item, now, liveRefs, staleDays)
  }
}

/** The dispatch refs among an item set whose workers may still be live. */
export function liveDispatchRefs(
  items: readonly BotItem[],
  dispatches: readonly ItemDispatchFact[]
): Set<string> {
  const live = new Set<string>()
  for (const item of items) {
    for (const link of item.links) {
      if (link.kind !== 'dispatch') continue
      const fact =
        dispatches.find((d) => d.id === link.ref) ??
        dispatches.find((d) => d.workerId === link.ref)
      if (fact && !fact.discarded && fact.status === 'running') live.add(link.ref)
    }
  }
  return live
}

// ─── The manager: every mutation, with Orca's write rules ────────────

export interface ItemHooks {
  /**
   * A bot should be woken with an item handoff/answer. The host
   * delivers `text` into that bot's own conversation (tagged as an
   * item wake); nothing else executes.
   */
  onWake?: (bot: BotDefinition, item: BotItem, text: string) => void
  /** An item store changed (its panel surfaces should reload). */
  onChange?: (botName: string) => void
  /** A bot's Needs you count moved (the attention/badge sync). */
  onAttention?: (botName: string, needsYouCount: number) => void
}

export interface ItemPorts {
  /** Live dispatch facts for a bot's items (link views + close guard). */
  dispatches?: (botName: string) => readonly ItemDispatchFact[]
  /** Clock, injectable for drivers. */
  now?: () => number
}

export interface AddItemInput {
  title: string
  description?: string | null
  doneMeans?: string | null
  status?: BotItemStatus
  links?: BotItemLink[]
  /** Who acts on it from the start (default: the owning bot). */
  assignee?: BotItemAssignee
}

export interface SetItemPatch {
  title?: string
  description?: string | null
  doneMeans?: string | null
  status?: BotItemStatus
  /** The Waiting reason (required when status becomes waiting) or the close note. */
  note?: string
  /** A Needs you question for the owner (with status needs_you). */
  ask?: string
  /** A comment recorded with the change (Orca's set --comment). */
  comment?: string
  expectedVersion?: number
  /**
   * The caller already ran the open-work guard with force (the
   * done/cancel paths): the status write itself must not re-refuse.
   */
  forceClose?: boolean
}

function ownerActor(): BotItemActor {
  return { kind: 'owner' }
}

function botActor(bot: BotDefinition): BotItemActor {
  return { kind: 'bot', botId: bot.id }
}

function checkText(
  label: string,
  value: string | null | undefined,
  limit: number,
  required: boolean
): string | null {
  if (value === undefined || value === null) {
    if (required) throw new BotItemError('invalid_argument', `${label} is required.`)
    return null
  }
  const text = value.trim()
  if (required && !text) throw new BotItemError('invalid_argument', `${label} must not be empty.`)
  if (text.length > limit) {
    throw new BotItemError('invalid_argument', `${label} is over ${limit} characters.`)
  }
  return text || null
}

export class ItemManager {
  constructor(
    private hooks: ItemHooks = {},
    private ports: ItemPorts = {}
  ) {}

  private now(): number {
    return this.ports.now ? this.ports.now() : Date.now()
  }

  // ── Reads ──────────────────────────────────────────────────────────

  /** All of a bot's items (moved-away items stay in their new store). */
  listItems(bot: BotDefinition): BotItem[] {
    return readStore(bot).items
  }

  /** Items dressed for display, with the store's corruption count. */
  listItemViews(bot: BotDefinition): { items: BotItemView[]; corruptCount: number } {
    const read = readStore(bot)
    const facts = this.ports.dispatches?.(bot.name) ?? []
    const now = this.now()
    return {
      items: read.items.map((item) =>
        viewItem(item, facts, now, botItemsStaleDays(bot))
      ),
      corruptCount: read.corruptCount
    }
  }

  /** One item by uid or by its `#<number>` in this bot's store. */
  getItem(bot: BotDefinition, ref: string | number): BotItem {
    const read = readStore(bot)
    const item =
      typeof ref === 'number'
        ? read.items.find((candidate) => candidate.number === ref)
        : (read.items.find((candidate) => candidate.uid === ref) ??
          read.items.find((candidate) => candidate.number === Number(ref)))
    if (!item) {
      throw new BotItemError('not_found', `Item ${ref} is not in ${bot.name}'s items.`)
    }
    return item
  }

  /** An item with its full event history (the item view's activity). */
  showItem(
    bot: BotDefinition,
    ref: string | number
  ): { item: BotItemView; events: BotItemEvent[] } {
    const read = readStore(bot)
    const item = this.getItem(bot, ref)
    const facts = this.ports.dispatches?.(bot.name) ?? []
    const events = (read.eventsByItem.get(item.uid) ?? []).map((event) => ({
      id: event.id,
      kind: event.kind,
      actor: event.actor,
      data: event.data,
      at: event.at
    }))
    return {
      item: viewItem(item, facts, this.now(), botItemsStaleDays(bot)),
      events
    }
  }

  /** The bot's Needs you count, for the badge/attention sync. */
  needsYouCount(bot: BotDefinition, now = this.now()): number {
    const items = readStore(bot).items
    const facts = this.ports.dispatches?.(bot.name) ?? []
    return botItemsNeedingOwner(items, now, liveDispatchRefs(items, facts))
  }

  // ── Writes ─────────────────────────────────────────────────────────

  /**
   * Create an item in a bot's store. A bot creating for another bot
   * (`forBot`) is Orca's `add --for`: the item lands in the target's
   * store made by the caller, and the target is woken with it.
   */
  addItem(
    storeBot: BotDefinition,
    actor: BotItemActor,
    input: AddItemInput,
    options: { forBot?: boolean } = {}
  ): BotItem {
    const title = checkText('Title', input.title, BOT_ITEM_LIMITS.title, true)!
    const description = checkText('Description', input.description, BOT_ITEM_LIMITS.description, false)
    const doneMeans = checkText('Done-means', input.doneMeans, BOT_ITEM_LIMITS.doneMeans, false)
    const status = input.status ?? 'planned'
    if (status !== 'planned' && status !== 'working') {
      throw new BotItemError(
        'invalid_argument',
        'A new item starts as planned or working (Orca\u2019s add statuses).'
      )
    }
    const links = (input.links ?? []).slice(0, BOT_ITEM_LIMITS.links)
    const read = readStore(storeBot)
    const uid = randomUUID()
    const at = this.now()
    this.append(storeBot, read, uid, 'made', actor, {
      number: read.nextNumber,
      title,
      description,
      doneMeans,
      status,
      ...(input.assignee ? { assignee: input.assignee } : {}),
      ...(links.length > 0 ? { links } : {})
    }, at)
    const item = this.getItem(storeBot, uid)
    this.afterMutation(storeBot)
    if (options.forBot && actor.kind === 'bot') {
      const maker = getBotById(actor.botId)
      this.wake(
        storeBot,
        item,
        itemHandoffText(item, {
          verb: 'made this item for you',
          fromName: maker?.name ?? null,
          note: null
        })
      )
    }
    return item
  }

  /**
   * Change an item: fields, status, an accompanying comment, a Needs
   * you question. Orca's write rules: a bot writes only its own
   * store's items; a closed item's fields change only with a reopen;
   * waiting needs its reason; cancel needs its reason.
   */
  setItem(
    storeBot: BotDefinition,
    actor: BotItemActor,
    ref: string | number,
    patch: SetItemPatch
  ): BotItem {
    const read = readStore(storeBot)
    const item = this.getItem(storeBot, ref)
    this.assertWritable(storeBot, actor, item)
    if (patch.expectedVersion !== undefined && patch.expectedVersion !== item.version) {
      throw new BotItemError(
        'item_changed',
        `Item #${item.number} changed since it was read (version ${item.version}, expected ${patch.expectedVersion}). Read it again and decide whether the update still applies.`
      )
    }
    const closed = !isOpenBotItemStatus(item.status)
    const reopens =
      patch.status !== undefined && isOpenBotItemStatus(patch.status) && patch.status !== item.status
    if (closed && !reopens && (patch.title !== undefined || patch.description !== undefined || patch.doneMeans !== undefined)) {
      throw new BotItemError(
        'item_closed',
        `Item #${item.number} is ${item.status}; reopen it (set its status to planned or working) to change its fields.`
      )
    }
    const at = this.now()
    let eventId = read.nextEventId
    const append = (
      kind: BotItemEventKind,
      data: Record<string, unknown>,
      forUid: string = item.uid
    ): void => {
      try {
        appendStoreEvent(storeBot, forUid, kind, actor, data, at, eventId)
      } catch (err) {
        if (err instanceof ItemsIntegrityError) {
          throw new BotItemError('items_unavailable', err.message)
        }
        throw err
      }
      eventId += 1
    }
    const edited: Record<string, unknown> = {}
    if (patch.title !== undefined) {
      edited['title'] = checkText('Title', patch.title, BOT_ITEM_LIMITS.title, true)
    }
    if (patch.description !== undefined) {
      edited['description'] = checkText('Description', patch.description, BOT_ITEM_LIMITS.description, false)
    }
    if (patch.doneMeans !== undefined) {
      edited['doneMeans'] = checkText('Done-means', patch.doneMeans, BOT_ITEM_LIMITS.doneMeans, false)
    }
    if (Object.keys(edited).length > 0) append('edited', edited)
    if (patch.comment !== undefined) {
      const text = checkText('Comment', patch.comment, BOT_ITEM_LIMITS.text, true)!
      append('commented', { text })
    }
    if (patch.status !== undefined && patch.status !== item.status) {
      const noteLimit = patch.status === 'waiting' ? BOT_ITEM_LIMITS.wait : BOT_ITEM_LIMITS.text
      const note = patch.note !== undefined ? checkText('Note', patch.note, noteLimit, false) : null
      if (patch.status === 'waiting' && !note) {
        throw new BotItemError(
          'invalid_argument',
          'A Waiting item needs its reason: what it waits on, in one line.'
        )
      }
      if (patch.status === 'canceled' && !note) {
        throw new BotItemError('invalid_argument', 'Canceling an item needs its reason.')
      }
      if ((patch.status === 'done' || patch.status === 'canceled') && !patch.forceClose) {
        this.assertNoOpenWork(storeBot, item, false)
      }
      const ask =
        patch.status === 'needs_you' && patch.ask !== undefined
          ? checkText('Question', patch.ask, BOT_ITEM_LIMITS.text, true)
          : null
      append('status', {
        from: item.status,
        to: patch.status,
        ...(note ? { note } : {}),
        ...(ask ? { ask } : {})
      })
    } else if (patch.ask !== undefined && item.status === 'needs_you') {
      const ask = checkText('Question', patch.ask, BOT_ITEM_LIMITS.text, true)!
      append('status', { from: item.status, to: item.status, ask })
    }
    const updated = this.getItem(storeBot, item.uid)
    this.afterMutation(storeBot)
    return updated
  }

  /** Close an item as done, with Orca's open-work guard. */
  doneItem(
    storeBot: BotDefinition,
    actor: BotItemActor,
    ref: string | number,
    options: { note?: string; force?: boolean; reason?: string } = {}
  ): BotItem {
    const item = this.getItem(storeBot, ref)
    this.assertWritable(storeBot, actor, item)
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError('item_closed', `Item #${item.number} is already ${item.status}.`)
    }
    if (!options.force) this.assertNoOpenWork(storeBot, item, false)
    else if (!options.reason) {
      throw new BotItemError('invalid_argument', 'Closing with open work (--force) needs its reason.')
    }
    const note = options.force ? options.reason : options.note
    return this.setItem(storeBot, actor, item.uid, {
      status: 'done',
      forceClose: options.force === true,
      ...(note ? { note } : {})
    })
  }

  /** Close an item as canceled, with its reason (Orca's cancel). */
  cancelItem(
    storeBot: BotDefinition,
    actor: BotItemActor,
    ref: string | number,
    options: { reason?: string; force?: boolean } = {}
  ): BotItem {
    const item = this.getItem(storeBot, ref)
    this.assertWritable(storeBot, actor, item)
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError('item_closed', `Item #${item.number} is already ${item.status}.`)
    }
    const reason = checkText('Reason', options.reason, BOT_ITEM_LIMITS.text, true)!
    if (!options.force) this.assertNoOpenWork(storeBot, item, false)
    return this.setItem(storeBot, actor, item.uid, {
      status: 'canceled',
      note: reason,
      forceClose: options.force === true
    })
  }

  /**
   * Add a comment. Allowed in any status, closed included (Orca).
   * An owner's comment on a Needs you item with an open question is
   * the answer: the question clears and the item moves back to In
   * progress, and the assigned bot is woken with the answer. Any
   * owner comment wakes the assigned bot (Orca's change mail);
   * a bot's own comment never wakes anyone.
   */
  commentItem(
    storeBot: BotDefinition,
    actor: BotItemActor,
    ref: string | number,
    text: string
  ): BotItem {
    const item = this.getItem(storeBot, ref)
    if (actor.kind === 'bot') this.assertWritable(storeBot, actor, item)
    const body = checkText('Comment', text, BOT_ITEM_LIMITS.text, true)!
    const read = readStore(storeBot)
    const at = this.now()
    this.append(storeBot, read, item.uid, 'commented', actor, { text: body }, at)
    let updated = this.getItem(storeBot, item.uid)
    const answered = actor.kind === 'owner' && item.status === 'needs_you' && item.question !== null
    if (answered) {
      const read2 = readStore(storeBot)
      this.append(storeBot, read2, item.uid, 'status', actor, {
        from: 'needs_you',
        to: 'working',
        answered: true
      }, at)
      updated = this.getItem(storeBot, item.uid)
    }
    this.afterMutation(storeBot)
    if (actor.kind === 'owner') {
      const assignee = botItemAssignee(updated)
      if (assignee.kind === 'bot') {
        const target = getBotById(assignee.botId)
        if (target) {
          this.wake(
            target,
            updated,
            itemCommentWakeText(updated, { answered, text: body })
          )
        }
      }
    }
    return updated
  }

  /** Link a worker, PR, URL, file or schedule to an item. */
  linkItem(
    storeBot: BotDefinition,
    actor: BotItemActor,
    ref: string | number,
    rawRef: string
  ): BotItem {
    const item = this.getItem(storeBot, ref)
    this.assertWritable(storeBot, actor, item)
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError('item_closed', `Item #${item.number} is ${item.status}; reopen it to link.`)
    }
    if (item.links.length >= BOT_ITEM_LIMITS.links) {
      throw new BotItemError('invalid_argument', `Item #${item.number} already has ${BOT_ITEM_LIMITS.links} links.`)
    }
    const link = parseBotItemLinkRef(rawRef)
    const read = readStore(storeBot)
    this.append(storeBot, read, item.uid, 'linked', actor, { link }, this.now())
    const updated = this.getItem(storeBot, item.uid)
    this.afterMutation(storeBot)
    return updated
  }

  /** Hide an open item until a time, keeping its status (owner action). */
  snoozeItem(storeBot: BotDefinition, ref: string | number, until: number): BotItem {
    const item = this.getItem(storeBot, ref)
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError('item_closed', `Item #${item.number} is ${item.status}; only open items snooze.`)
    }
    const now = this.now()
    if (until <= now || until > now + BOT_ITEM_SNOOZE_MAX_MS) {
      throw new BotItemError('invalid_argument', 'A snooze must end within the next year.')
    }
    const read = readStore(storeBot)
    this.append(storeBot, read, item.uid, 'snoozed', ownerActor(), { until }, now)
    const updated = this.getItem(storeBot, item.uid)
    this.afterMutation(storeBot)
    return updated
  }

  unsnoozeItem(storeBot: BotDefinition, ref: string | number): BotItem {
    const item = this.getItem(storeBot, ref)
    const read = readStore(storeBot)
    this.append(storeBot, read, item.uid, 'unsnoozed', ownerActor(), {}, this.now())
    const updated = this.getItem(storeBot, item.uid)
    this.afterMutation(storeBot)
    return updated
  }

  /**
   * Reassign an open item: to the owner (records the assignee, no
   * wake), or to another bot — the item moves to that bot's store
   * with its whole history, under a fresh number there, and the
   * target bot is woken with the handoff (Orca's reassign).
   * Reassigning back from the owner to the owning bot also wakes it.
   */
  reassignItem(
    storeBot: BotDefinition,
    actor: BotItemActor,
    ref: string | number,
    target: BotItemAssignee,
    note?: string
  ): BotItem {
    const item = this.getItem(storeBot, ref)
    if (actor.kind === 'bot') this.assertWritable(storeBot, actor, item)
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError(
        'item_closed',
        `Item #${item.number} is ${item.status}; reopen it before reassigning.`
      )
    }
    const noteText = note !== undefined ? checkText('Note', note, BOT_ITEM_LIMITS.text, false) : null
    const current = botItemAssignee(item)
    const at = this.now()
    if (target.kind === 'owner') {
      if (current.kind === 'owner') {
        throw new BotItemError('invalid_argument', `Item #${item.number} is already assigned to you.`)
      }
      const read = readStore(storeBot)
      this.append(storeBot, read, item.uid, 'reassigned', actor, {
        from: current,
        to: { kind: 'owner' },
        ...(noteText ? { note: noteText } : {})
      }, at)
      const updated = this.getItem(storeBot, item.uid)
      this.afterMutation(storeBot)
      return updated
    }
    const targetBot = getBotById(target.botId)
    if (!targetBot) {
      throw new BotItemError('not_found', `Unknown bot: ${target.botId}`)
    }
    if (targetBot.id === storeBot.id) {
      // Same store: only meaningful as "back from the owner".
      if (current.kind === 'bot' && current.botId === storeBot.id) {
        throw new BotItemError(
          'invalid_argument',
          `Item #${item.number} is already assigned to ${storeBot.name}.`
        )
      }
      const read = readStore(storeBot)
      this.append(storeBot, read, item.uid, 'reassigned', actor, {
        from: current,
        to: { kind: 'bot', botId: storeBot.id, name: storeBot.name },
        ...(noteText ? { note: noteText } : {})
      }, at)
      const updated = this.getItem(storeBot, item.uid)
      this.afterMutation(storeBot)
      this.wake(
        storeBot,
        updated,
        itemHandoffText(updated, { verb: 'assigned this item back to you', fromName: null, note: noteText })
      )
      return updated
    }
    // Cross-bot: copy the full history into the target store under a
    // fresh number, then mark the source copy moved.
    const sourceRead = readStore(storeBot)
    const history = sourceRead.eventsByItem.get(item.uid) ?? []
    const targetRead = readStore(targetBot)
    let eventId = targetRead.nextEventId
    const newNumber = targetRead.nextNumber
    for (const past of history) {
      const data = { ...past.data }
      if (past.kind === 'made') data['number'] = newNumber
      appendStoreEvent(targetBot, item.uid, past.kind, past.actor, data, past.at, eventId)
      eventId += 1
    }
    appendStoreEvent(targetBot, item.uid, 'reassigned', actor, {
      from: current,
      to: { kind: 'bot', botId: targetBot.id, name: targetBot.name },
      fromBotId: storeBot.id,
      ...(noteText ? { note: noteText } : {})
    }, at, eventId)
    const sourceRead2 = readStore(storeBot)
    this.append(storeBot, sourceRead2, item.uid, 'reassigned', actor, {
      from: current,
      to: { kind: 'bot', botId: targetBot.id, name: targetBot.name },
      toBotId: targetBot.id,
      newNumber,
      ...(noteText ? { note: noteText } : {})
    }, at)
    const moved = this.getItem(targetBot, item.uid)
    this.afterMutation(storeBot)
    this.afterMutation(targetBot)
    const fromName = actor.kind === 'bot' ? (getBotById(actor.botId)?.name ?? null) : null
    this.wake(
      targetBot,
      moved,
      itemHandoffText(moved, {
        verb: 'reassigned this item to you',
        fromName,
        note: noteText
      })
    )
    return moved
  }

  // ── Internals ────────────────────────────────────────────────────

  private append(
    bot: BotDefinition,
    read: StoreRead,
    uid: string,
    kind: BotItemEventKind,
    actor: BotItemActor,
    data: Record<string, unknown>,
    at: number
  ): void {
    try {
      appendStoreEvent(bot, uid, kind, actor, data, at, read.nextEventId)
    } catch (err) {
      if (err instanceof ItemsIntegrityError) {
        throw new BotItemError('items_unavailable', err.message)
      }
      throw err
    }
  }

  /** A bot actor writes only items in its own store (Orca's not_owner). */
  private assertWritable(bot: BotDefinition, actor: BotItemActor, item: BotItem): void {
    if (actor.kind === 'bot' && actor.botId !== bot.id) {
      throw new BotItemError(
        'not_owner',
        `Item #${item.number} belongs to ${bot.name}; a bot writes only its own items.`
      )
    }
  }

  /** Orca's close guard: no closing while a linked worker may still be working. */
  private assertNoOpenWork(bot: BotDefinition, item: BotItem, _force: boolean): void {
    const facts = this.ports.dispatches?.(bot.name) ?? []
    const live = liveDispatchRefs([item], facts)
    if (live.size > 0) {
      throw new BotItemError(
        'item_has_open_work',
        `Item #${item.number} still has a working worker linked (${[...live].join(', ')}). Let it settle, or close with --force --reason.`
      )
    }
  }

  private afterMutation(bot: BotDefinition): void {
    this.hooks.onChange?.(bot.name)
    this.hooks.onAttention?.(bot.name, this.needsYouCount(bot))
  }

  private wake(bot: BotDefinition, item: BotItem, text: string): void {
    try {
      this.hooks.onWake?.(bot, item, text)
    } catch {
      // A failing wake must not break the write that caused it; the
      // item itself is durable and visible in the bot's preamble.
    }
  }
}

// ─── Wake texts (Orca's botItemChangeMail shapes, Manta's wording) ───

/** The handoff brief delivered to a bot an item was given to. */
export function itemHandoffText(
  item: BotItem,
  options: { verb: string; fromName: string | null; note: string | null }
): string {
  const lines = [
    `[Manta: ${options.fromName ? `${options.fromName} ` : 'Your owner '}${options.verb}: item #${item.number} — "${item.title}".]`
  ]
  if (item.description) lines.push(`Description:\n${item.description}`)
  if (item.doneMeans) lines.push(`Done means: ${item.doneMeans}`)
  lines.push(`Status: ${item.status}${item.wait ? ` — waiting on ${item.wait.text}` : ''}`)
  if (options.note) lines.push(`Note: ${options.note}`)
  lines.push(
    `See the whole item with ./manta orchestration item-show --item ${item.number}; update it with ./manta orchestration item-set --item ${item.number} or comment with ./manta orchestration item-comment --item ${item.number} --text "...".`
  )
  return lines.join('\n')
}

/** The brief delivered to a bot when the owner comments on its item. */
export function itemCommentWakeText(
  item: BotItem,
  options: { answered: boolean; text: string }
): string {
  const lines = [
    options.answered
      ? `[Manta: your owner answered item #${item.number} — "${item.title}". It is back In progress.]`
      : `[Manta: your owner commented on item #${item.number} — "${item.title}".]`,
    `Comment: ${options.text}`,
    `See the whole item with ./manta orchestration item-show --item ${item.number}.`
  ]
  return lines.join('\n')
}

/** Owner-side actor for IPC call sites. */
export function ownerItemActor(): BotItemActor {
  return ownerActor()
}

/** Bot-side actor for CLI call sites. */
export function botItemActor(bot: BotDefinition): BotItemActor {
  return botActor(bot)
}
