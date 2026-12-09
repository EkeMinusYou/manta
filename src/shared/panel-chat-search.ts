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
import { dispatchChatKey, type DispatchChat } from './dispatch-chat'

/** Matching workers listed per dispatching conversation at most
 * (Orca's BOT_CHAT_SEARCH_WORKERS_PER_CHAT). */
export const PANEL_CHAT_SEARCH_WORKERS_PER_CHAT = 8

export interface PanelSearchWorkerLike {
  id: string
  workerName: string
  updatedAt: string
  chat?: DispatchChat
  lastTask?: { task: string } | undefined
}

/** A worker's row label: its latest task's first line, else its
 * name — the same label the sidebar tree's worker rows carry. */
export function panelWorkerLabel(worker: PanelSearchWorkerLike): string {
  return worker.lastTask?.task.split('\n')[0] || worker.workerName
}

/**
 * The workers a needle hits: the needle (already trimmed and
 * lowered by the caller) matches the worker's name or its latest
 * task's brief. Newest first, capped per dispatching conversation
 * at PANEL_CHAT_SEARCH_WORKERS_PER_CHAT, Orca's per-chat cap.
 */
export function panelChatWorkerHits<W extends PanelSearchWorkerLike>(
  workers: readonly W[],
  needle: string
): W[] {
  if (!needle) return []
  const hits = workers
    .filter(
      (worker) =>
        worker.workerName.toLowerCase().includes(needle) ||
        (worker.lastTask?.task.toLowerCase().includes(needle) ?? false)
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const perConversation = new Map<string, number>()
  return hits.filter((worker) => {
    const key = dispatchChatKey(worker.chat ?? { kind: 'home' })
    const count = perConversation.get(key) ?? 0
    if (count >= PANEL_CHAT_SEARCH_WORKERS_PER_CHAT) return false
    perConversation.set(key, count + 1)
    return true
  })
}

/**
 * What a worker hit's second line names: its dispatching
 * conversation (Orca's showChat rows name the chat first). A
 * conversation that no longer exists falls back to the home
 * label — batch AO's placement rule puts such a worker under
 * Home, so the name follows the placement.
 */
export function panelWorkerConversationName(
  worker: PanelSearchWorkerLike,
  names: {
    chats: ReadonlyMap<string, string>
    groups: ReadonlyMap<string, string>
    schedules: ReadonlyMap<string, string>
    workers: ReadonlyMap<string, string>
    homeLabel: string
  }
): string {
  const origin = worker.chat
  switch (origin?.kind) {
    case 'chat':
      return names.chats.get(origin.chatId) ?? names.homeLabel
    case 'group':
      return names.groups.get(origin.groupId) ?? names.homeLabel
    case 'schedule':
      return names.schedules.get(origin.scheduleId) ?? names.homeLabel
    case 'worker':
      return names.workers.get(origin.workerId) ?? names.homeLabel
    default:
      return names.homeLabel
  }
}
