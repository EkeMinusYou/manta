/**
 * Which conversation dispatched a worker (batch AO; the AK audit's
 * OWNER-DECISION item, approved by the owner 2026-12-08).
 *
 * Orca's Dispatch record carries its creator — the chat session that
 * dispatched it, or the worker session that did — and its chats tree
 * nests each worker under the chat that started it (the placement
 * walk in Orca's bot-chat-dispatches.ts credits a worker's own
 * dispatches back through its creator chain). Manta's conversations
 * are host-side records, not provider sessions, so the identity is
 * the conversation itself:
 *
 * - `home` — the bot's main conversation.
 * - `chat` — one side chat, by its chat id.
 * - `group` — the bot's thread in one group room, by group id.
 * - `schedule` — one automation's run thread: the schedule's id (the
 *   tree groups a schedule's workers under the schedule) and the
 *   run's thread id (the exact conversation that dispatched).
 * - `worker` — a parent worker's conversation (batch AF's worker
 *   view): a worker dispatched from inside another worker's run
 *   nests under that worker, as Orca models the chain.
 *
 * A worker whose conversation no longer exists (a deleted chat,
 * group or schedule, a discarded parent) renders under Home — Orca's
 * rule for a worker without a chat ("anything without a chat goes
 * under Home Chat", its 'from-closed-chat' placement).
 */
export type DispatchChat =
  | { kind: 'home' }
  | { kind: 'chat'; chatId: string }
  | { kind: 'group'; groupId: string }
  | { kind: 'schedule'; scheduleId: string; threadId: string }
  | { kind: 'worker'; workerId: string }

export const HOME_DISPATCH_CHAT: DispatchChat = { kind: 'home' }

/** Structural check, for record files and RPC params. */
export function isDispatchChat(value: unknown): value is DispatchChat {
  if (typeof value !== 'object' || value === null) return false
  const chat = value as Record<string, unknown>
  switch (chat['kind']) {
    case 'home':
      return true
    case 'chat':
      return typeof chat['chatId'] === 'string' && chat['chatId'].length > 0
    case 'group':
      return typeof chat['groupId'] === 'string' && chat['groupId'].length > 0
    case 'schedule':
      return (
        typeof chat['scheduleId'] === 'string' &&
        chat['scheduleId'].length > 0 &&
        typeof chat['threadId'] === 'string' &&
        chat['threadId'].length > 0
      )
    case 'worker':
      return typeof chat['workerId'] === 'string' && chat['workerId'].length > 0
    default:
      return false
  }
}

/**
 * The env encoding a bot session carries (MANTA_CHAT) and the bot
 * CLI forwards verbatim to the orchestration server: one line, no
 * spaces, ids are host-generated and colon-free.
 */
export function encodeDispatchChat(chat: DispatchChat): string {
  switch (chat.kind) {
    case 'home':
      return 'home'
    case 'chat':
      return `chat:${chat.chatId}`
    case 'group':
      return `group:${chat.groupId}`
    case 'schedule':
      return `schedule:${chat.scheduleId}:${chat.threadId}`
    case 'worker':
      return `worker:${chat.workerId}`
  }
}

/**
 * Decode a MANTA_CHAT value. Absent or malformed decodes to home —
 * the value is host-written, so a bad one means the caller is not a
 * bot session at all, and home is where Orca puts a dispatch with no
 * chat.
 */
export function decodeDispatchChat(raw: string | undefined | null): DispatchChat {
  if (!raw) return HOME_DISPATCH_CHAT
  const parts = raw.split(':')
  if (parts[0] === 'chat' && parts.length === 2 && parts[1]) {
    return { kind: 'chat', chatId: parts[1] }
  }
  if (parts[0] === 'group' && parts.length === 2 && parts[1]) {
    return { kind: 'group', groupId: parts[1] }
  }
  if (parts[0] === 'schedule' && parts.length === 3 && parts[1] && parts[2]) {
    return { kind: 'schedule', scheduleId: parts[1], threadId: parts[2] }
  }
  if (parts[0] === 'worker' && parts.length === 2 && parts[1]) {
    return { kind: 'worker', workerId: parts[1] }
  }
  return HOME_DISPATCH_CHAT
}

/**
 * The sidebar tree's parent key for one conversation: every worker
 * dispatched from the same conversation groups under one key. A
 * schedule's runs share the schedule's key (the tree's node is the
 * schedule, not one run); a worker's key is the worker itself, so
 * its own workers nest under its row.
 */
export function dispatchChatKey(chat: DispatchChat): string {
  switch (chat.kind) {
    case 'home':
      return 'home'
    case 'chat':
      return `chat:${chat.chatId}`
    case 'group':
      return `group:${chat.groupId}`
    case 'schedule':
      return `schedule:${chat.scheduleId}`
    case 'worker':
      return `worker:${chat.workerId}`
  }
}

/** The conversations a tree knows still exist, for the home fallback. */
export interface DispatchChatKnown {
  chatIds: ReadonlySet<string>
  groupIds: ReadonlySet<string>
  scheduleIds: ReadonlySet<string>
  workerIds: ReadonlySet<string>
}

/**
 * The tree parent key a worker renders under: its dispatching
 * conversation's key, or 'home' when that conversation is gone (a
 * deleted chat/group/schedule, a parent worker no longer listed) —
 * Orca's from-closed-chat placement, a permanent semantic rather
 * than a legacy path. A missing or malformed chat (a record the
 * one-time rewrite has not reached yet) lands at home the same way.
 */
export function workerParentKey(
  chat: DispatchChat | undefined | null,
  known: DispatchChatKnown
): string {
  if (!chat) return 'home'
  switch (chat.kind) {
    case 'home':
      return 'home'
    case 'chat':
      return known.chatIds.has(chat.chatId) ? `chat:${chat.chatId}` : 'home'
    case 'group':
      return known.groupIds.has(chat.groupId) ? `group:${chat.groupId}` : 'home'
    case 'schedule':
      return known.scheduleIds.has(chat.scheduleId)
        ? `schedule:${chat.scheduleId}`
        : 'home'
    case 'worker':
      return known.workerIds.has(chat.workerId) ? `worker:${chat.workerId}` : 'home'
  }
}
