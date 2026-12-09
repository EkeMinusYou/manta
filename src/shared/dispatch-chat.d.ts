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
export type DispatchChat = {
    kind: 'home';
} | {
    kind: 'chat';
    chatId: string;
} | {
    kind: 'group';
    groupId: string;
} | {
    kind: 'schedule';
    scheduleId: string;
    threadId: string;
} | {
    kind: 'worker';
    workerId: string;
};
export declare const HOME_DISPATCH_CHAT: DispatchChat;
/** Structural check, for record files and RPC params. */
export declare function isDispatchChat(value: unknown): value is DispatchChat;
/**
 * The env encoding a bot session carries (MANTA_CHAT) and the bot
 * CLI forwards verbatim to the orchestration server: one line, no
 * spaces, ids are host-generated and colon-free.
 */
export declare function encodeDispatchChat(chat: DispatchChat): string;
/**
 * Decode a MANTA_CHAT value. Absent or malformed decodes to home —
 * the value is host-written, so a bad one means the caller is not a
 * bot session at all, and home is where Orca puts a dispatch with no
 * chat.
 */
export declare function decodeDispatchChat(raw: string | undefined | null): DispatchChat;
/**
 * The sidebar tree's parent key for one conversation: every worker
 * dispatched from the same conversation groups under one key. A
 * schedule's runs share the schedule's key (the tree's node is the
 * schedule, not one run); a worker's key is the worker itself, so
 * its own workers nest under its row.
 */
export declare function dispatchChatKey(chat: DispatchChat): string;
/** The conversations a tree knows still exist, for the home fallback. */
export interface DispatchChatKnown {
    chatIds: ReadonlySet<string>;
    groupIds: ReadonlySet<string>;
    scheduleIds: ReadonlySet<string>;
    workerIds: ReadonlySet<string>;
}
/**
 * The tree parent key a worker renders under: its dispatching
 * conversation's key, or 'home' when that conversation is gone (a
 * deleted chat/group/schedule, a parent worker no longer listed) —
 * Orca's from-closed-chat placement, a permanent semantic rather
 * than a legacy path. A missing or malformed chat (a record the
 * one-time rewrite has not reached yet) lands at home the same way.
 */
export declare function workerParentKey(chat: DispatchChat | undefined | null, known: DispatchChatKnown): string;
