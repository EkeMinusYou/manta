// Conversation tabs (batch T): the pure open-set logic behind the
// tab bar above the chat area.
//
// Orca's tab bar is workspace-scoped: one strip holds every open
// surface (terminals, editors, browsers, bot homes) of a workspace,
// with the bot's Home pinned in a fixed slot at the left. Manta's
// adaptation (BENCHMARK §20): the strip is conversation-scoped — it
// holds the selected bot's open conversations only. The main (home)
// conversation plays the pinned home tab's role: always first,
// never closable, never stored. What IS stored, per bot, is the
// ordered set of opened side chats, group chats and worker
// conversations (batch AF); the strip is [main, ...openSet]. Which
// tab is active is NOT stored here — it stays derived from the
// app's existing selection state (activeGroupId, then the bot's
// activeWorkerId, then its activeChatId, then main), so the tab
// bar can never disagree with the view it labels.
//
// This module is deliberately free of React and IPC so the driver
// can exercise the semantics directly.

/** One openable conversation beside a bot's main conversation. */
export type ConversationTabRef =
  | { kind: 'chat'; id: string }
  | { kind: 'group'; id: string }
  | { kind: 'worker'; id: string }

/** A tab's identity in the strip: the main conversation, or a ref. */
export type ConversationTabId = 'main' | ConversationTabRef

export function sameTabRef(a: ConversationTabRef, b: ConversationTabRef): boolean {
  return a.kind === b.kind && a.id === b.id
}

/** The strip-wide key of a tab (also the unread-state key's tail). */
export function tabIdKey(tab: ConversationTabId): string {
  return tab === 'main' ? 'main' : `${tab.kind}:${tab.id}`
}

/** The unread-state key of one bot's one tab. */
export function tabUnreadKey(botName: string, tab: ConversationTabId): string {
  return `${botName}\n${tabIdKey(tab)}`
}

/**
 * Open a conversation: append its tab when absent (an already-open
 * tab keeps its place — opening is not a reorder).
 */
export function addOpenTab(
  list: readonly ConversationTabRef[],
  ref: ConversationTabRef
): ConversationTabRef[] {
  return list.some((tab) => sameTabRef(tab, ref)) ? [...list] : [...list, ref]
}

/** Close a tab: drop it from the open set. The conversation itself
 * is untouched — closing is a view operation, never a delete. */
export function removeOpenTab(
  list: readonly ConversationTabRef[],
  ref: ConversationTabRef
): ConversationTabRef[] {
  return list.filter((tab) => !sameTabRef(tab, ref))
}

/**
 * What to activate when the ACTIVE tab `ref` is closed: the tab
 * before it in strip order (the strip is [main, ...list], so the
 * first open tab's neighbor is main). Returns null when `ref` is
 * not in the set (the caller keeps its current activation).
 */
export function neighborAfterClose(
  list: readonly ConversationTabRef[],
  ref: ConversationTabRef
): ConversationTabId | null {
  const index = list.findIndex((tab) => sameTabRef(tab, ref))
  if (index < 0) return null
  return index === 0 ? 'main' : list[index - 1]
}

/**
 * Reorder the open set by drag (batch AG, AE #10): move `ref` to
 * `toIndex` in the OPEN SET (the strip's index minus the pinned
 * main tab — dropping on main therefore means index 0). The index
 * clamps into range; a ref that is not open, or a move that changes
 * nothing, returns the list as it stands. The persisted record
 * carries this order, so a drag survives a restart.
 */
export function moveOpenTab(
  list: readonly ConversationTabRef[],
  ref: ConversationTabRef,
  toIndex: number
): ConversationTabRef[] {
  const from = list.findIndex((tab) => sameTabRef(tab, ref))
  if (from < 0) return [...list]
  const target = Math.max(0, Math.min(list.length - 1, Math.trunc(toIndex)))
  if (target === from) return [...list]
  const next = [...list]
  const [moved] = next.splice(from, 1)
  next.splice(target, 0, moved)
  return next
}

/**
 * Keyboard cycling (batch AG, AE #10): the tab `direction` steps
 * from `active` in the full strip ([main, ...openSet]), wrapping at
 * both ends — Orca's Ctrl+Tab walk over the workspace's tabs,
 * scoped to the bot's conversations. A single-tab strip cycles to
 * itself.
 */
export function cycleConversationTab(
  openSet: readonly ConversationTabRef[],
  active: ConversationTabId,
  direction: 1 | -1
): ConversationTabId {
  const strip: ConversationTabId[] = ['main', ...openSet]
  const index =
    active === 'main'
      ? 0
      : strip.findIndex(
          (tab) => tab !== 'main' && sameTabRef(tab, active as ConversationTabRef)
        )
  const from = index < 0 ? 0 : index
  return strip[(from + direction + strip.length) % strip.length]
}

/**
 * Drop tabs whose conversation no longer exists (a side chat was
 * deleted from the panel, a group was disbanded). Runs when the
 * chat/group lists land; main is implicit and never pruned. Worker
 * tabs (batch AF) prune against the bot's worker list when it has
 * loaded; a null set keeps them (the list has not landed yet) — a
 * discarded worker keeps its tab, since its conversation stays
 * readable as a record.
 */
export function pruneOpenTabs(
  list: readonly ConversationTabRef[],
  validChatIds: ReadonlySet<string>,
  validGroupIds: ReadonlySet<string>,
  validWorkerIds?: ReadonlySet<string> | null
): ConversationTabRef[] {
  return list.filter((tab) => {
    if (tab.kind === 'chat') return validChatIds.has(tab.id)
    if (tab.kind === 'group') return validGroupIds.has(tab.id)
    return validWorkerIds == null || validWorkerIds.has(tab.id)
  })
}

/**
 * Parse the persisted open-tab record (localStorage JSON). Anything
 * malformed — a non-object root, non-array rows, refs without a
 * known kind and a non-empty string id — is dropped row by row, so
 * a corrupt store degrades to fewer tabs, never to a crash. Rows
 * are deduplicated (first occurrence wins).
 */
export function parseOpenTabsRecord(raw: unknown): Record<string, ConversationTabRef[]> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, ConversationTabRef[]> = {}
  for (const [botName, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) continue
    const seen = new Set<string>()
    const tabs: ConversationTabRef[] = []
    for (const row of value as unknown[]) {
      if (typeof row !== 'object' || row === null) continue
      const ref = row as Partial<ConversationTabRef>
      if (ref.kind !== 'chat' && ref.kind !== 'group' && ref.kind !== 'worker') continue
      if (typeof ref.id !== 'string' || !ref.id) continue
      const tab: ConversationTabRef = { kind: ref.kind, id: ref.id }
      const key = tabIdKey(tab)
      if (seen.has(key)) continue
      seen.add(key)
      tabs.push(tab)
    }
    if (tabs.length > 0) out[botName] = tabs
  }
  return out
}
