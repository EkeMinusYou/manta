import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeJsonFileAtomic } from './accounts'
import { botDir } from './bots'
import { isValidThreadId, journalPath, sessionStatePath } from './journal'
import { t } from './i18n'
import { sliceAtCodeUnitLimit } from './text-slice'

/**
 * A bot's conversation tree (batch K, G10 — Orca's chat tree:
 * home chat + side chats, `BotChatsPanel` / `bot-chat-tree.ts`).
 *
 * Orca's chats carry an origin (home / side / automation / …) and
 * live in one tree the panel lists. Manta's substrate already had the
 * storage half: a ConversationScope thread id selects a conversation's
 * own journal stream and provider session under `threads/` (stage 2,
 * built for scheduled runs). This module is the registry half: the
 * bot's side chats, listed in `<botDir>/chats.json`, each chat's id
 * doubling as its thread id (`chat-…`), so a side chat is a thread
 * scope the owner talks to interactively (sessions.ts's chat
 * sessions) instead of a one-shot run.
 *
 * The home conversation is not a row here — it is the bot's main
 * journal, addressed with no scope, exactly as before. Scheduled-run
 * threads are not rows either: they are run records, listed by the
 * scheduler's history, not conversations the owner opens.
 */
export interface BotChatRecord {
  /** The chat's id — also its journal thread id (`chat-…`). */
  id: string
  title: string
  createdAt: string
  updatedAt: string
  /** Only an untouched blank launcher tab. Never infer this from a numbered title. */
  unused?: true
  /**
   * This conversation's own model choice (batch N), present only
   * once the owner picks one in the chat's composer: a string is the
   * chosen model, null is an explicit return to the provider
   * default, and an absent field means the chat follows the bot
   * record's model like any fresh conversation. The chat record is
   * the substrate that persists it — a side chat's choice survives
   * restarts the way its title does.
   */
  model?: string | null
  /** This conversation's own effort choice; same presence rules as `model`. */
  effort?: string | null
}

/** A chat row dressed for the renderer, with its live state. */
export interface BotChatSummary extends BotChatRecord {
  /** A turn is running in this chat right now. */
  busy: boolean
}

interface ChatsFile {
  chats: BotChatRecord[]
}

function chatsPath(botName: string): string {
  return join(botDir(botName), 'chats.json')
}

function threadsDir(botName: string): string {
  return join(botDir(botName), 'threads')
}

/** The bot's side chats, oldest first. A malformed file reads as none. */
export function listBotChats(botName: string): BotChatRecord[] {
  const file = chatsPath(botName)
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ChatsFile>
    if (!Array.isArray(parsed.chats)) return []
    const out: BotChatRecord[] = []
    for (const raw of parsed.chats) {
      if (typeof raw !== 'object' || raw === null) continue
      const row = raw as Partial<BotChatRecord>
      if (typeof row.id !== 'string' || !isValidThreadId(row.id)) continue
      if (typeof row.title !== 'string' || !row.title) continue
      out.push({
        id: row.id,
        title: row.title,
        ...(row.unused === true && row.createdAt === row.updatedAt &&
          !('model' in row) && !('effort' in row) &&
          !existsSync(journalPath(botName, { threadId: row.id })) &&
          !existsSync(sessionStatePath(botName, { threadId: row.id }))
          ? { unused: true as const } : {}),
        createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
        // The conversation's own model/effort choices ride along
        // only when the record carries them (batch N): a non-empty
        // string is a pick, an explicit null is the owner's return
        // to the provider default, anything else is dropped (the
        // field reads as never set, not as a default pick).
        ...(typeof row.model === 'string' && row.model.trim()
          ? { model: row.model.trim() }
          : row.model === null
            ? { model: null }
            : {}),
        ...(typeof row.effort === 'string' && row.effort.trim()
          ? { effort: row.effort.trim().toLowerCase() }
          : row.effort === null
            ? { effort: null }
            : {})
      })
    }
    return out
  } catch {
    return []
  }
}

function writeChats(botName: string, chats: BotChatRecord[]): BotChatRecord[] {
  writeJsonFileAtomic(chatsPath(botName), { chats } satisfies ChatsFile)
  return chats
}

/** One chat by id, or null. */
export function getBotChat(botName: string, chatId: string): BotChatRecord | null {
  return listBotChats(botName).find((chat) => chat.id === chatId) ?? null
}

/** Open a new side chat. The title defaults to a numbered label. */
export function createBotChat(botName: string, title?: string, blankTab = false): BotChatRecord {
  const chats = listBotChats(botName)
  const now = new Date().toISOString()
  const trimmed = sliceAtCodeUnitLimit((title ?? '').trim(), 80)
  const chat: BotChatRecord = {
    id: `chat-${randomUUID()}`,
    title: trimmed || t('サイド会話 {count}', { count: chats.length + 1 }),
    ...(blankTab && !trimmed ? { unused: true as const } : {}),
    createdAt: now,
    updatedAt: now
  }
  writeChats(botName, [...chats, chat])
  return chat
}

/** Rename a side chat. */
export function renameBotChat(
  botName: string,
  chatId: string,
  title: string
): BotChatRecord {
  const chats = listBotChats(botName)
  const chat = chats.find((candidate) => candidate.id === chatId)
  if (!chat) throw new Error(`Unknown chat: ${chatId}`)
  const trimmed = sliceAtCodeUnitLimit(title.trim(), 80)
  if (!trimmed) throw new Error('A chat title is required.')
  chat.title = trimmed
  delete chat.unused
  chat.updatedAt = new Date().toISOString()
  writeChats(botName, chats)
  return chat
}

/**
 * Set a chat's own model and/or effort choice (batch N): the side
 * chat composer's pickers write here, so the choice is the chat's
 * durable state, not session state. A key present in the patch is
 * set (null = the owner's explicit return to the provider default);
 * an absent key is left alone.
 */
export function updateBotChatChoices(
  botName: string,
  chatId: string,
  patch: { model?: string | null; effort?: string | null }
): BotChatRecord {
  const chats = listBotChats(botName)
  const chat = chats.find((candidate) => candidate.id === chatId)
  if (!chat) throw new Error(`Unknown chat: ${chatId}`)
  if ('model' in patch) {
    chat.model =
      typeof patch.model === 'string' && patch.model.trim()
        ? patch.model.trim()
        : null
  }
  if ('effort' in patch) {
    chat.effort =
      typeof patch.effort === 'string' && patch.effort.trim()
        ? patch.effort.trim().toLowerCase()
        : null
  }
  delete chat.unused
  chat.updatedAt = new Date().toISOString()
  writeChats(botName, chats)
  return chat
}

/** Note activity in a chat (a message was sent): bumps its updatedAt. */
export function touchBotChat(botName: string, chatId: string): void {
  const chats = listBotChats(botName)
  const chat = chats.find((candidate) => candidate.id === chatId)
  if (!chat) return
  delete chat.unused
  chat.updatedAt = new Date().toISOString()
  writeChats(botName, chats)
}

/**
 * Delete a side chat. The conversation's journal is archived by
 * rename (never destroyed — Manta's records posture, the same move
 * `/clear` makes), its provider session file is removed, and the
 * registry row goes away. The caller drops the live session first.
 */
export function deleteBotChat(botName: string, chatId: string): void {
  const chats = listBotChats(botName)
  if (!chats.some((chat) => chat.id === chatId)) {
    throw new Error(`Unknown chat: ${chatId}`)
  }
  writeChats(
    botName,
    chats.filter((chat) => chat.id !== chatId)
  )
  const dir = threadsDir(botName)
  const journal = join(dir, `${chatId}.jsonl`)
  if (existsSync(journal)) {
    const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)
    renameSync(journal, join(dir, `${chatId}.archived-${stamp}.jsonl`))
  }
  const session = join(dir, `${chatId}.session.json`)
  if (existsSync(session)) rmSync(session)
}
