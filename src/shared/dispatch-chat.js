"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HOME_DISPATCH_CHAT = void 0;
exports.isDispatchChat = isDispatchChat;
exports.encodeDispatchChat = encodeDispatchChat;
exports.decodeDispatchChat = decodeDispatchChat;
exports.dispatchChatKey = dispatchChatKey;
exports.workerParentKey = workerParentKey;
exports.HOME_DISPATCH_CHAT = { kind: 'home' };
/** Structural check, for record files and RPC params. */
function isDispatchChat(value) {
    if (typeof value !== 'object' || value === null)
        return false;
    const chat = value;
    switch (chat['kind']) {
        case 'home':
            return true;
        case 'chat':
            return typeof chat['chatId'] === 'string' && chat['chatId'].length > 0;
        case 'group':
            return typeof chat['groupId'] === 'string' && chat['groupId'].length > 0;
        case 'schedule':
            return (typeof chat['scheduleId'] === 'string' &&
                chat['scheduleId'].length > 0 &&
                typeof chat['threadId'] === 'string' &&
                chat['threadId'].length > 0);
        case 'worker':
            return typeof chat['workerId'] === 'string' && chat['workerId'].length > 0;
        default:
            return false;
    }
}
/**
 * The env encoding a bot session carries (MANTA_CHAT) and the bot
 * CLI forwards verbatim to the orchestration server: one line, no
 * spaces, ids are host-generated and colon-free.
 */
function encodeDispatchChat(chat) {
    switch (chat.kind) {
        case 'home':
            return 'home';
        case 'chat':
            return `chat:${chat.chatId}`;
        case 'group':
            return `group:${chat.groupId}`;
        case 'schedule':
            return `schedule:${chat.scheduleId}:${chat.threadId}`;
        case 'worker':
            return `worker:${chat.workerId}`;
    }
}
/**
 * Decode a MANTA_CHAT value. Absent or malformed decodes to home —
 * the value is host-written, so a bad one means the caller is not a
 * bot session at all, and home is where Orca puts a dispatch with no
 * chat.
 */
function decodeDispatchChat(raw) {
    if (!raw)
        return exports.HOME_DISPATCH_CHAT;
    const parts = raw.split(':');
    if (parts[0] === 'chat' && parts.length === 2 && parts[1]) {
        return { kind: 'chat', chatId: parts[1] };
    }
    if (parts[0] === 'group' && parts.length === 2 && parts[1]) {
        return { kind: 'group', groupId: parts[1] };
    }
    if (parts[0] === 'schedule' && parts.length === 3 && parts[1] && parts[2]) {
        return { kind: 'schedule', scheduleId: parts[1], threadId: parts[2] };
    }
    if (parts[0] === 'worker' && parts.length === 2 && parts[1]) {
        return { kind: 'worker', workerId: parts[1] };
    }
    return exports.HOME_DISPATCH_CHAT;
}
/**
 * The sidebar tree's parent key for one conversation: every worker
 * dispatched from the same conversation groups under one key. A
 * schedule's runs share the schedule's key (the tree's node is the
 * schedule, not one run); a worker's key is the worker itself, so
 * its own workers nest under its row.
 */
function dispatchChatKey(chat) {
    switch (chat.kind) {
        case 'home':
            return 'home';
        case 'chat':
            return `chat:${chat.chatId}`;
        case 'group':
            return `group:${chat.groupId}`;
        case 'schedule':
            return `schedule:${chat.scheduleId}`;
        case 'worker':
            return `worker:${chat.workerId}`;
    }
}
/**
 * The tree parent key a worker renders under: its dispatching
 * conversation's key, or 'home' when that conversation is gone (a
 * deleted chat/group/schedule, a parent worker no longer listed) —
 * Orca's from-closed-chat placement, a permanent semantic rather
 * than a legacy path. A missing or malformed chat (a record the
 * one-time rewrite has not reached yet) lands at home the same way.
 */
function workerParentKey(chat, known) {
    if (!chat)
        return 'home';
    switch (chat.kind) {
        case 'home':
            return 'home';
        case 'chat':
            return known.chatIds.has(chat.chatId) ? `chat:${chat.chatId}` : 'home';
        case 'group':
            return known.groupIds.has(chat.groupId) ? `group:${chat.groupId}` : 'home';
        case 'schedule':
            return known.scheduleIds.has(chat.scheduleId)
                ? `schedule:${chat.scheduleId}`
                : 'home';
        case 'worker':
            return known.workerIds.has(chat.workerId) ? `worker:${chat.workerId}` : 'home';
    }
}
