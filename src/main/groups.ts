import { t } from './i18n'
import {
  botGroupAudience,
  botGroupReplyMentions,
  GroupMentionError
} from '../shared/group-mentions'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeJsonFileAtomic } from './accounts'
import { getBotById, mantaHome, type BotDefinition } from './bots'
import {
  botMemoryUpdatedSummary,
  readBotMemoryUpdatedNote,
  type BotMemoryUpdatedNote
} from '../shared/memory-notes'
import { attachmentSourceNames, stageAttachmentFiles } from './attachments'
import type { SessionAttachment } from './sessions'
import { sliceAtCodeUnitLimit } from './text-slice'

/**
 * Group chats (batch K, G15 — Orca's BotGroupChat): several bots in
 * one thread, each answering in its own session on its own account.
 *
 * Orca's group is a record with members (each holding a session in
 * the room) and a reply mode — one named bot, all members, or
 * mentions only (`BotGroupReplyMode`). Manta's local core keeps that
 * shape and drops only what the no-relay invariant already excludes
 * (remote members on paired computers, room mail between members):
 *
 * - The group record and its shared journal live under
 *   <MANTA_HOME>/groups/<id>/ (group.json + journal.jsonl): the room's
 *   transcript, owner lines and member replies attributed by bot.
 * - Each member answers through a persistent thread conversation in
 *   its OWN bot home (thread id `grp-<groupId>`, sessions.ts's group
 *   sessions): its own journal stream, provider session and account —
 *   the physical separation is untouched by the shared room.
 * - A round delivers sequentially in member order, and each later
 *   member's prompt carries the replies already given in the round,
 *   so the room is shared context, not parallel monologues.
 * - Reply picking follows the group's mode; mentions are read by
 *   the one parser (shared/group-mentions.ts, batch AI — Orca's
 *   bot-group-mentions port): a mention in the owner's message
 *   narrows the round to the mentioned members in every mode, an
 *   ambiguous or leading-unknown mention refuses the send, and a
 *   member's reply naming another member hands the round to it.
 *   The audience is computed at send time (Orca reserves its turns
 *   at send) and travels with the queued round.
 */

export type GroupReplyMode =
  | { kind: 'all' }
  | { kind: 'mentions' }
  | { kind: 'bot'; botId: string }

export interface BotGroupRecord {
  id: string
  name: string
  /** Member bot ids (stable UUIDs), in reply order. */
  memberBotIds: string[]
  replyMode: GroupReplyMode
  createdAt: string
  updatedAt: string
}

/** One line of a group's shared journal. */
export interface GroupJournalLine {
  role: 'user' | 'assistant' | 'system'
  /** The answering bot, on assistant lines. */
  botId?: string
  botName?: string
  text: string
  /**
   * System lines only: the memory-updated receipt a member's group
   * turn end left (batch AS; shared/memory-notes.ts), attributed to
   * the member by botName like its other system lines. The line's
   * `text` is the summary; the room renders the note itself.
   */
  memoryUpdated?: BotMemoryUpdatedNote
  /**
   * Names of the files the owner attached to a user line (batch Y).
   * Names only: the room has no folder of its own — each responder
   * receives its own staged copy, made from the source path at
   * delivery time, inside its own attachments directory.
   */
  attachments?: string[]
  at: string
}

/** A group row dressed for the renderer. */
export interface BotGroupSummary extends BotGroupRecord {
  /** A round is being answered right now. */
  busy: boolean
  /** The newest journal line, cut for the row preview. */
  latest?: { authorName: string | null; text: string; at: string }
}

function groupsDir(): string {
  return join(mantaHome(), 'groups')
}

function groupDir(id: string): string {
  return join(groupsDir(), id)
}

function groupPath(id: string): string {
  return join(groupDir(id), 'group.json')
}

function groupJournalPath(id: string): string {
  return join(groupDir(id), 'journal.jsonl')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeReplyMode(raw: unknown, memberBotIds: string[]): GroupReplyMode {
  if (isRecord(raw)) {
    if (raw['kind'] === 'mentions') return { kind: 'mentions' }
    if (
      raw['kind'] === 'bot' &&
      typeof raw['botId'] === 'string' &&
      memberBotIds.includes(raw['botId'])
    ) {
      return { kind: 'bot', botId: raw['botId'] }
    }
  }
  return { kind: 'all' }
}

function normalizeGroup(raw: unknown): BotGroupRecord | null {
  if (!isRecord(raw)) return null
  const id = raw['id']
  const name = raw['name']
  if (typeof id !== 'string' || !/^g-[a-z0-9-]+$/.test(id)) return null
  if (typeof name !== 'string' || !name) return null
  const memberBotIds = Array.isArray(raw['memberBotIds'])
    ? [
        ...new Set(
          raw['memberBotIds'].filter(
            (entry): entry is string => typeof entry === 'string' && entry.length > 0
          )
        )
      ]
    : []
  return {
    id,
    name: sliceAtCodeUnitLimit(name, 80),
    memberBotIds,
    replyMode: normalizeReplyMode(raw['replyMode'], memberBotIds),
    createdAt: typeof raw['createdAt'] === 'string' ? raw['createdAt'] : '',
    updatedAt: typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : ''
  }
}

/** Every group on this host, oldest first. */
export function listGroups(): BotGroupRecord[] {
  const dir = groupsDir()
  if (!existsSync(dir)) return []
  const out: BotGroupRecord[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = groupPath(entry.name)
    if (!existsSync(file)) continue
    try {
      const group = normalizeGroup(JSON.parse(readFileSync(file, 'utf8')))
      if (group) out.push(group)
    } catch {
      // A group whose record cannot be read is skipped, never fatal.
    }
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** One group by id, or null. */
export function getGroup(id: string): BotGroupRecord | null {
  const file = groupPath(id)
  if (!existsSync(file)) return null
  try {
    return normalizeGroup(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return null
  }
}

function writeGroup(group: BotGroupRecord): BotGroupRecord {
  mkdirSync(groupDir(group.id), { recursive: true })
  writeJsonFileAtomic(groupPath(group.id), group)
  return group
}

export interface CreateGroupInput {
  name: string
  memberBotIds: string[]
  replyMode?: GroupReplyMode
}

/** Create a group. Members must be existing bots; at least two. */
export function createGroup(input: CreateGroupInput): BotGroupRecord {
  const name = sliceAtCodeUnitLimit(input.name.trim(), 80)
  if (!name) throw new Error('A group name is required.')
  const memberBotIds = [...new Set(input.memberBotIds)]
  if (memberBotIds.length < 2) {
    throw new Error('A group needs at least two bots.')
  }
  for (const botId of memberBotIds) {
    if (!getBotById(botId)) throw new Error(`Unknown bot id: ${botId}`)
  }
  const now = new Date().toISOString()
  return writeGroup({
    id: `g-${randomUUID().slice(0, 8)}`,
    name,
    memberBotIds,
    replyMode: normalizeReplyMode(input.replyMode, memberBotIds),
    createdAt: now,
    updatedAt: now
  })
}

/** Update a group's name, members, or reply mode. */
export function updateGroup(
  id: string,
  patch: Partial<CreateGroupInput>
): BotGroupRecord {
  const group = getGroup(id)
  if (!group) throw new Error(`Unknown group: ${id}`)
  if (patch.name !== undefined) {
    const name = sliceAtCodeUnitLimit(patch.name.trim(), 80)
    if (!name) throw new Error('A group name is required.')
    group.name = name
  }
  if (patch.memberBotIds !== undefined) {
    const memberBotIds = [...new Set(patch.memberBotIds)]
    if (memberBotIds.length < 2) {
      throw new Error('A group needs at least two bots.')
    }
    for (const botId of memberBotIds) {
      if (!getBotById(botId)) throw new Error(`Unknown bot id: ${botId}`)
    }
    group.memberBotIds = memberBotIds
  }
  if (patch.replyMode !== undefined) {
    group.replyMode = normalizeReplyMode(patch.replyMode, group.memberBotIds)
  } else if (
    patch.memberBotIds !== undefined &&
    group.replyMode.kind === 'bot' &&
    !group.memberBotIds.includes(group.replyMode.botId)
  ) {
    // The member the room answered through left: Orca's members
    // dialog says the removal "changes Replies to Only when
    // mentioned" — the mode becomes mentions-only, never a silent
    // widening to everyone (batch AU; the read-path normalizer's
    // 'all' fallback stays a repair for unreadable records only).
    group.replyMode = { kind: 'mentions' }
  }
  group.updatedAt = new Date().toISOString()
  return writeGroup(group)
}

/**
 * Delete a group: its folder is archived under groups-archive/
 * (records are never destroyed), so the room's history survives the
 * sidebar row.
 */
export function deleteGroup(id: string): void {
  const group = getGroup(id)
  if (!group) throw new Error(`Unknown group: ${id}`)
  const archive = join(mantaHome(), 'groups-archive')
  mkdirSync(archive, { recursive: true })
  renameSync(groupDir(id), join(archive, id))
}

/** Append one line to a group's shared journal. */
export function appendGroupLine(id: string, line: GroupJournalLine): void {
  mkdirSync(groupDir(id), { recursive: true })
  appendFileSync(groupJournalPath(id), JSON.stringify(line) + '\n')
}

/** A group's shared journal, oldest first. */
export function loadGroupJournal(id: string): GroupJournalLine[] {
  const file = groupJournalPath(id)
  if (!existsSync(file)) return []
  const out: GroupJournalLine[] = []
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    if (!raw.trim()) continue
    try {
      const parsed = JSON.parse(raw) as Partial<GroupJournalLine>
      if (
        (parsed.role === 'user' || parsed.role === 'assistant' || parsed.role === 'system') &&
        typeof parsed.text === 'string'
      ) {
        const memoryUpdated = readBotMemoryUpdatedNote(parsed.memoryUpdated)
        out.push({
          role: parsed.role,
          ...(typeof parsed.botId === 'string' ? { botId: parsed.botId } : {}),
          ...(typeof parsed.botName === 'string' ? { botName: parsed.botName } : {}),
          text: parsed.text,
          ...(memoryUpdated ? { memoryUpdated } : {}),
          ...(Array.isArray(parsed.attachments) &&
          parsed.attachments.every((name) => typeof name === 'string')
            ? { attachments: parsed.attachments }
            : {}),
          at: typeof parsed.at === 'string' ? parsed.at : ''
        })
      }
    } catch {
      // A torn or foreign line is skipped; the room's record keeps
      // every readable line (the group journal is a transcript copy —
      // each bot's own journal carries the integrity contract).
    }
  }
  return out
}

/** The thread id of one member's group conversation in its own home. */
export function groupThreadId(groupId: string): string {
  return `grp-${groupId}`
}

/** Hooks the host wires around the group manager (index.ts). */
export interface GroupHooks {
  /** A line landed in a group's journal (the renderer hears it live). */
  onLine?: (group: BotGroupRecord, line: GroupJournalLine) => void
  /**
   * Deliver one member's turn: the member answers in its own group
   * thread (sessions.sendGroupTurn). The callback fires exactly once
   * with the reply text ('' when the member said nothing) and whether
   * the turn failed.
   */
  deliver: (
    bot: BotDefinition,
    group: BotGroupRecord,
    prompt: string,
    attachments: SessionAttachment[] | undefined,
    onSettled: (reply: { text: string; failed: boolean }) => void
  ) => void
}

/**
 * The group conversation engine: owner sends, reply picking, and the
 * sequential round. One round at a time per group; a send during a
 * round queues behind it, in order.
 */
/** Orca's correction copy for a refused group send (bot-failure-copy). */
function mentionRefusalCopy(kind: GroupMentionError['kind']): string {
  switch (kind) {
    case 'ambiguous':
      return t('送信する前に、あいまいなボットのメンションを修正してください。')
    case 'unavailable':
      return t('送信する前に、利用できないかあいまいなボットのメンションを修正してください。')
    case 'replierNotMember':
      return t('応答できる Bot がいません。')
  }
}

/** The room's current members as bot definitions, in reply order. */
function memberBots(group: BotGroupRecord): BotDefinition[] {
  return group.memberBotIds
    .map((botId) => getBotById(botId))
    .filter((bot): bot is BotDefinition => bot !== null)
}

export class GroupManager {
  private rounds = new Map<
    string,
    {
      queue: { text: string; audienceIds: string[]; sourcePaths?: string[] }[]
      running: boolean
    }
  >()

  constructor(private hooks: GroupHooks) {}

  /** Groups dressed for the renderer, with live state. */
  summaries(): BotGroupSummary[] {
    return listGroups().map((group) => {
      const journal = loadGroupJournal(group.id)
      const last = journal[journal.length - 1]
      return {
        ...group,
        busy: this.rounds.get(group.id)?.running ?? false,
        ...(last
          ? {
              latest: {
                authorName: last.role === 'assistant' ? (last.botName ?? null) : null,
                text: sliceAtCodeUnitLimit(last.text, 500),
                at: last.at
              }
            }
          : {})
      }
    })
  }

  /** Whether a round is being answered in this group right now. */
  isBusy(groupId: string): boolean {
    return this.rounds.get(groupId)?.running ?? false
  }

  /**
   * The owner speaks in a group. The line is journaled at once; the
   * round it opens runs in the background (or queues behind the round
   * in flight). Attachments arrive as SOURCE paths (batch Y): the
   * journal names the files that pass the staging checks, and each
   * responder's staged copy is made from the source at delivery —
   * the room itself owns no folder a file could be staged into.
   */
  send(groupId: string, text: string, sourcePaths?: string[]): void {
    const group = getGroup(groupId)
    if (!group) throw new Error(`Unknown group: ${groupId}`)
    const trimmed = text.trim()
    if (!trimmed) throw new Error('A message is required.')
    // The audience is read before the line is journaled (Orca's
    // send computes it first and a refused mention stores nothing):
    // an ambiguous mention, or an unknown name in the leading
    // address list, refuses the send with Orca's correction copy.
    let audienceIds: string[]
    try {
      audienceIds = botGroupAudience(
        trimmed,
        { memberIds: group.memberBotIds, replyMode: group.replyMode },
        memberBots(group).map((bot) => ({ id: bot.id, name: bot.name }))
      )
    } catch (error) {
      if (error instanceof GroupMentionError) {
        throw new Error(mentionRefusalCopy(error.kind))
      }
      throw error
    }
    const names = sourcePaths && sourcePaths.length > 0 ? attachmentSourceNames(sourcePaths) : []
    this.append(group, {
      role: 'user',
      text: trimmed,
      ...(names.length > 0 ? { attachments: names } : {}),
      at: new Date().toISOString()
    })
    let state = this.rounds.get(groupId)
    if (!state) {
      state = { queue: [], running: false }
      this.rounds.set(groupId, state)
    }
    state.queue.push({
      text: trimmed,
      audienceIds,
      ...(sourcePaths ? { sourcePaths } : {})
    })
    if (!state.running) this.runNext(group)
  }

  private append(group: BotGroupRecord, line: GroupJournalLine): void {
    appendGroupLine(group.id, line)
    this.hooks.onLine?.(group, line)
  }

  /**
   * Record a system line in a room on a member's behalf (batch N):
   * a member session's own notices — above all the unknown-model
   * fallback notice — belong in the room's transcript, attributed
   * to the member, the same way a paused or failed member already
   * lands here. The session manager forwards the notice; the host
   * (index.ts) hands it over through this method.
   */
  noteSystem(groupId: string, botName: string, text: string): void {
    const group = getGroup(groupId)
    if (!group) return
    this.append(group, {
      role: 'system',
      botName,
      text,
      at: new Date().toISOString()
    })
  }

  /**
   * Record a member's memory-updated receipt in the room (batch AS):
   * the member's group turn end changed its MEMORY.md, and the room
   * shows the same receipt its own transcript does, attributed to
   * the member. The line's text is the summary; the note rides along
   * for the room's renderer. The session manager forwards the turn
   * end; the host (index.ts) hands it over through this method.
   */
  noteMemory(groupId: string, botName: string, note: BotMemoryUpdatedNote): void {
    const group = getGroup(groupId)
    if (!group) return
    this.append(group, {
      role: 'system',
      botName,
      text: botMemoryUpdatedSummary(note, t),
      memoryUpdated: note,
      at: new Date().toISOString()
    })
  }

  private runNext(group: BotGroupRecord): void {
    const state = this.rounds.get(group.id)
    if (!state) return
    const next = state.queue.shift()
    if (next === undefined) {
      state.running = false
      return
    }
    const text = next.text
    state.running = true
    const fresh = getGroup(group.id) ?? group
    const members = memberBots(fresh)
    const memberShapes = members.map((bot) => ({ id: bot.id, name: bot.name }))
    const roomShape = { memberIds: fresh.memberBotIds, replyMode: fresh.replyMode }
    // The round's speakers, in audience order (mention order when
    // the message addressed anyone, reply order otherwise). A
    // member's reply can extend the list (handoffs, below); the
    // set keeps one turn per member per round — Manta's round
    // mechanic, unchanged.
    const targets = next.audienceIds
      .map((botId) => members.find((bot) => bot.id === botId))
      .filter((bot): bot is BotDefinition => bot !== undefined)
    const spokenOrQueued = new Set(targets.map((bot) => bot.id))
    if (targets.length === 0) {
      this.append(fresh, {
        role: 'system',
        text:
          fresh.replyMode.kind === 'mentions'
            ? t('メンションされた Bot がいないため、返答はありません。')
            : t('応答できる Bot がいません。'),
        at: new Date().toISOString()
      })
      this.runNext(fresh)
      return
    }
    const replies: { botName: string; text: string }[] = []
    const step = (index: number): void => {
      if (index >= targets.length) {
        this.runNext(fresh)
        return
      }
      const bot = targets[index]!
      if (bot.paused) {
        this.append(fresh, {
          role: 'system',
          botName: bot.name,
          text: t('{name} は一時停止中のため応答しませんでした。', { name: bot.name }),
          at: new Date().toISOString()
        })
        step(index + 1)
        return
      }
      const promptLines = [
        `[Group "${fresh.name}" — a group chat with ${targets.map((member) => member.name).join(', ')}. ` +
          `Your owner said:]`,
        text
      ]
      if (replies.length > 0) {
        promptLines.push(
          '',
          'Replies already given in this round:',
          ...replies.map((reply) => `${reply.botName}: ${reply.text}`)
        )
      }
      promptLines.push('', 'Answer as yourself, briefly, for the whole room.')
      // This member's own staged copies of the owner's files (batch
      // Y): staged now, from the source paths, into THIS bot's
      // attachments directory — the containment rule is per bot, so
      // a room attachment is one copy per responder, never a shared
      // path handed across bots. A file that fails staging for this
      // bot simply doesn't ride along for it (the picker's rule).
      const attachments =
        next.sourcePaths && next.sourcePaths.length > 0
          ? stageAttachmentFiles(bot.name, next.sourcePaths)
          : undefined
      this.hooks.deliver(bot, fresh, promptLines.join('\n'), attachments, (reply) => {
        if (reply.failed) {
          this.append(fresh, {
            role: 'system',
            botName: bot.name,
            text: t('{name} は応答できませんでした。', { name: bot.name }),
            at: new Date().toISOString()
          })
        } else if (reply.text.trim()) {
          replies.push({ botName: bot.name, text: reply.text.trim() })
          this.append(fresh, {
            role: 'assistant',
            botId: bot.id,
            botName: bot.name,
            text: reply.text.trim(),
            at: new Date().toISOString()
          })
          // Handoffs (Orca's bot-group-mention-handoffs): a reply
          // naming another member wakes it under the same post.
          // A member already speaking in this round is not woken
          // twice. The woken member's prompt carries the naming
          // reply through the round's shared replies list, as
          // Orca's woken context carries it.
          for (const handoff of botGroupReplyMentions(
            reply.text,
            roomShape,
            memberShapes,
            bot.id
          )) {
            if (spokenOrQueued.has(handoff.id)) continue
            const member = members.find((candidate) => candidate.id === handoff.id)
            if (!member) continue
            spokenOrQueued.add(handoff.id)
            targets.push(member)
          }
        }
        step(index + 1)
      })
    }
    step(0)
  }
}
