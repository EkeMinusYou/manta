"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PANEL_CHAT_SEARCH_WORKERS_PER_CHAT = void 0;
exports.panelWorkerLabel = panelWorkerLabel;
exports.panelChatWorkerHits = panelChatWorkerHits;
exports.panelWorkerConversationName = panelWorkerConversationName;
/**
 * The Bot panel Chats tab's search (batch AW, the AR §43 L-2
 * residual): Orca's BotChatsPanel field searches chats AND workers
 * (`bots.chats.search` matches every chat by title and every
 * worker by title). Manta's panel is local — chats filter by
 * title in the component; this module carries the worker side:
 * which workers hit, in what order, and what a hit's second line
 * names. Structural types only, so the renderer's summaries
 * satisfy them without main-process imports.
 */
const dispatch_chat_1 = require("./dispatch-chat");
/** Matching workers listed per dispatching conversation at most
 * (Orca's BOT_CHAT_SEARCH_WORKERS_PER_CHAT). */
exports.PANEL_CHAT_SEARCH_WORKERS_PER_CHAT = 8;
/** A worker's row label: its latest task's first line, else its
 * name — the same label the sidebar tree's worker rows carry. */
function panelWorkerLabel(worker) {
    return worker.lastTask?.task.split('\n')[0] || worker.workerName;
}
/**
 * The workers a needle hits: the needle (already trimmed and
 * lowered by the caller) matches the worker's name or its latest
 * task's brief. Newest first, capped per dispatching conversation
 * at PANEL_CHAT_SEARCH_WORKERS_PER_CHAT, Orca's per-chat cap.
 */
function panelChatWorkerHits(workers, needle) {
    if (!needle)
        return [];
    const hits = workers
        .filter((worker) => worker.workerName.toLowerCase().includes(needle) ||
        (worker.lastTask?.task.toLowerCase().includes(needle) ?? false))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const perConversation = new Map();
    return hits.filter((worker) => {
        const key = (0, dispatch_chat_1.dispatchChatKey)(worker.chat ?? { kind: 'home' });
        const count = perConversation.get(key) ?? 0;
        if (count >= exports.PANEL_CHAT_SEARCH_WORKERS_PER_CHAT)
            return false;
        perConversation.set(key, count + 1);
        return true;
    });
}
/**
 * What a worker hit's second line names: its dispatching
 * conversation (Orca's showChat rows name the chat first). A
 * conversation that no longer exists falls back to the home
 * label — batch AO's placement rule puts such a worker under
 * Home, so the name follows the placement.
 */
function panelWorkerConversationName(worker, names) {
    const origin = worker.chat;
    switch (origin?.kind) {
        case 'chat':
            return names.chats.get(origin.chatId) ?? names.homeLabel;
        case 'group':
            return names.groups.get(origin.groupId) ?? names.homeLabel;
        case 'schedule':
            return names.schedules.get(origin.scheduleId) ?? names.homeLabel;
        case 'worker':
            return names.workers.get(origin.workerId) ?? names.homeLabel;
        default:
            return names.homeLabel;
    }
}
