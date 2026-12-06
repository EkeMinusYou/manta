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
import { isValidThreadId } from './journal'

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
        createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : ''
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
export function createBotChat(botName: string, title?: string): BotChatRecord {
  const chats = listBotChats(botName)
  const now = new Date().toISOString()
  const trimmed = (title ?? '').trim().slice(0, 80)
  const chat: BotChatRecord = {
    id: `chat-${randomUUID().slice(0, 8)}`,
    title: trimmed || `サイド会話 ${chats.length + 1}`,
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
  const trimmed = title.trim().slice(0, 80)
  if (!trimmed) throw new Error('A chat title is required.')
  chat.title = trimmed
  chat.updatedAt = new Date().toISOString()
  writeChats(botName, chats)
  return chat
}

/** Note activity in a chat (a message was sent): bumps its updatedAt. */
export function touchBotChat(botName: string, chatId: string): void {
  const chats = listBotChats(botName)
  const chat = chats.find((candidate) => candidate.id === chatId)
  if (!chat) return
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
