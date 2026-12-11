/**
 * Per-chat folds in the sidebar tree (batch BR; Orca's fold model
 * in shared/bots/bot-sidebar-tree.ts + the fold summary in
 * shared/bots/bot-chat-tree.ts, MIT).
 *
 * Orca's sidebar tree folds every chat that has workspaces, and a
 * chat starts FOLDED: its worker rows render only once the owner
 * opens the fold. While folded, the row's trailing text is not the
 * chat's time but a work summary — how many of its workers wait on
 * the owner and how many are running — so a folded chat still
 * announces work that needs the owner. Manta's tree rendered every
 * worker unconditionally (batch AO) and had no fold at all; the
 * summary strings existed only in the worker dock.
 *
 * The fold applies to conversation-like parents — the home chat,
 * side chats, group rooms, and schedule headers. Workers nested
 * under a worker keep Manta's always-render: Orca's worktree lines
 * do not fold either, and a nested worker's own row is the surface
 * that carries its state.
 */

export interface ChatFoldWorker {
  id: string
  status: string
}

export interface ChatFoldCounts {
  /** Workers parked on the owner (a question or an approval). */
  waiting: number
  /** Workers actively running (a waiting worker is not running). */
  running: number
}

/**
 * The fold summary's counts over one parent's workers (Orca's
 * chatWaitingCount / chatRunningCount): waiting = the workers the
 * asking map parks on the owner; running = status 'running' and
 * not waiting.
 */
export function chatFoldCounts(
  workers: readonly ChatFoldWorker[],
  asking: Readonly<Record<string, boolean>>
): ChatFoldCounts {
  let waiting = 0
  let running = 0
  for (const worker of workers) {
    if (asking[worker.id]) {
      waiting += 1
    } else if (worker.status === 'running') {
      running += 1
    }
  }
  return { waiting, running }
}

/**
 * The folded row's trailing summary (Orca's chatFoldSummary): the
 * non-zero parts joined by ' · ', waiting first; null when nothing
 * under the chat waits or runs — the row then shows its time, as
 * an unfolded row does.
 */
export function chatFoldSummary(
  counts: ChatFoldCounts,
  words: { waiting: string; running: string }
): string | null {
  const parts: string[] = []
  if (counts.waiting > 0) parts.push(words.waiting)
  if (counts.running > 0) parts.push(words.running)
  return parts.length > 0 ? parts.join(' · ') : null
}

/** A fold state record's key: one bot, one tree parent. */
export function chatFoldKey(botName: string, parentKey: string): string {
  return `${botName}\n${parentKey}`
}
