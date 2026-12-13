// Composer drafts (batch AG, AE #6): one draft slot per
// CONVERSATION, not per bot.
//
// Batches up to AF kept a single draft per bot (localStorage
// `manta.composer.drafts`, keyed by bot name), so half a message
// typed in the home conversation followed the owner into every
// side chat of that bot — and the side/group/worker composers kept
// no draft at all. Orca keys its native-chat drafts by the
// conversation surface they belong to; Manta's keys now do the
// same:
//
// - a bot conversation (main, side chat, worker): the tab's
//   unread key, `tabUnreadKey(botName, tab)` — one namespace the
//   tabs already own, so a draft's home is exactly the tab's home.
// - a group room: `group:<roomId>`. A room is one conversation
//   shared by its member bots, so its draft is the room's, not any
//   one bot's.
//
// The old store's shape is migrated DESTRUCTIVELY on load (the
// no-compat rule): a bare bot-name key was the main composer's
// draft, and the main composer was the only composer — so it
// becomes that bot's main-conversation draft. Keys in the new
// shapes pass through; anything else is dropped.

import { tabUnreadKey, type ConversationTabId } from './conversation-tabs'

/** The draft key of one of a bot's conversations. */
export function botDraftKey(botName: string, tab: ConversationTabId): string {
  return tabUnreadKey(botName, tab)
}

/** The draft key of a group room. */
export function groupDraftKey(groupId: string): string {
  return `group:${groupId}`
}

/** A stored draft record: draft key → text. */
export type ComposerDrafts = Record<string, string>

/** The localStorage key the whole draft record persists under. */
export const COMPOSER_DRAFTS_STORAGE_KEY = 'manta.composer.drafts'

/**
 * Typing coalescing window for draft persistence, mirroring Orca's
 * native-chat composer drafts (PERSIST_DEBOUNCE_MS in
 * native-chat-composer-draft-persistence.ts): Orca is MIT-licensed —
 * Copyright (c) 2026 Lovecast Inc. See THIRD-PARTY-NOTICES.md.
 * Manta wrote the whole record to localStorage synchronously on
 * every keystroke (JSON.stringify of every conversation's draft
 * plus a synchronous store write), so input latency grew with the
 * total size of the drafts left behind in other conversations —
 * the intermittently unresponsive composer. The in-memory record
 * still updates per keystroke (switching, sending and restoring
 * inside the run stay instant); only the durable write coalesces,
 * flushing ahead of the window ending, on pagehide/beforeunload,
 * and immediately for a clear (a sent draft must not resurrect
 * after a crash inside the window — Orca's immediate-clear rule).
 */
export const COMPOSER_DRAFT_PERSIST_DEBOUNCE_MS = 250

/** The subset of Storage the persister needs (localStorage in the app). */
export interface ComposerDraftStorage {
  setItem(key: string, value: string): void
}

export interface ComposerDraftPersister {
  /** Remember the latest record; write it when the window closes. */
  schedule(drafts: ComposerDrafts): void
  /** Write any pending record now (no-op when unchanged or empty). */
  flush(): void
  /** Stop accepting writes and cancel the pending timer. */
  dispose(): void
}

export function createComposerDraftPersister(
  storage: ComposerDraftStorage,
  options: {
    debounceMs?: number
    setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
    clearTimeout?: (id: ReturnType<typeof setTimeout>) => void
  } = {}
): ComposerDraftPersister {
  const debounceMs = options.debounceMs ?? COMPOSER_DRAFT_PERSIST_DEBOUNCE_MS
  const setTimer = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimeout ?? ((id) => clearTimeout(id))
  let pending: ComposerDrafts | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastWritten: string | null = null
  let disposed = false
  const flush = (): void => {
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
    if (pending === null || disposed) return
    const value = JSON.stringify(pending)
    if (value === lastWritten) {
      pending = null
      return
    }
    try {
      storage.setItem(COMPOSER_DRAFTS_STORAGE_KEY, value)
      lastWritten = value
      pending = null
    } catch {
      // A full or unavailable store: keep the record pending so the
      // next flush (window close or a later schedule) retries it;
      // drafts live in memory for the run either way.
    }
  }
  return {
    schedule(drafts) {
      if (disposed) return
      pending = drafts
      // Orca's coalescing: the first schedule arms the window; later
      // keystrokes inside it only replace the pending record, so a
      // burst costs one write per window, not one per key.
      if (timer === null) {
        timer = setTimer(() => {
          timer = null
          flush()
        }, debounceMs)
      }
    },
    flush,
    dispose() {
      disposed = true
      if (timer !== null) {
        clearTimer(timer)
        timer = null
      }
    }
  }
}

/**
 * The scoped external draft store (#127): Orca's
 * `native-chat-composer-draft-store.ts` (read directly in the
 * local Orca clone for this continuation) holds drafts in a
 * conversation-scoped external store so a keystroke notifies only
 * the composer subscribed to that conversation's scope
 * (`subscribeToNativeChatComposerDraft` + `useSyncExternalStore`
 * in `use-native-chat-draft.ts`); its persistence coalesces
 * typing for 250ms and writes empty-clears immediately
 * (`native-chat-composer-draft-persistence.ts`, Orca is MIT —
 * see THIRD-PARTY-NOTICES.md; the same shape was already
 * recorded in docs/BENCHMARK.md §109). Manta's store is the
 * text-only localStorage analogue: Orca's document/images/
 * pasted-files record fields, IndexedDB storage, cross-window
 * broadcast and submission hand-back journal are not carried
 * over (they have no counterpart in Manta's textarea drafts).
 *
 * This store is that shape with Manta's localStorage persister as
 * the durability layer (the recorded deviation at §109 stays):
 * `set` updates the in-memory record synchronously — the latest
 * value is readable the instant it is set, so send, switch-away
 * and restore never see a stale draft — but it notifies only the
 * subscribers of the edited key. A separate presence channel
 * fires only when the SET of non-empty keys changes (a draft
 * becoming empty or non-empty), never per keystroke: that is the
 * one signal the app shell legitimately needs (a side chat with
 * a draft stays reachable in the tree), and it keeps caret /
 * composition / ordinary typing from re-rendering the shell,
 * the history or the sidebar.
 */
export interface ComposerDraftStore {
  /** The latest draft for a key ('' when none). Always current. */
  get(key: string): string
  /** Replace one conversation's draft and notify only its subscribers. */
  set(key: string, value: string): void
  /** A copy of the whole in-memory record (non-empty drafts only). */
  getAll(): ComposerDrafts
  /** Whether the key currently holds a non-empty draft. */
  hasDraft(key: string): boolean
  /** Non-empty draft keys under a prefix ('' = all), for reachability. */
  draftKeysWithPrefix(prefix: string): string[]
  /** Subscribe to one key's changes. Returns the unsubscribe. */
  subscribeKey(key: string, listener: () => void): () => void
  /**
   * Subscribe to changes of the non-empty key SET (empty↔non-empty
   * transitions only). Returns the unsubscribe.
   */
  subscribePresence(listener: () => void): () => void
  /** A stable signature of the non-empty key set, for React snapshot reads. */
  getPresenceSignature(): string
  /** Flush any coalesced persistence write now. */
  flush(): void
  /** Flush, dispose the persister, and drop every subscriber. */
  dispose(): void
}

export function createComposerDraftStore(
  initial: ComposerDrafts,
  persister?: ComposerDraftPersister
): ComposerDraftStore {
  const record: ComposerDrafts = {}
  for (const [key, value] of Object.entries(initial)) {
    if (value) record[key] = value
  }
  const keyListeners = new Map<string, Set<() => void>>()
  const presenceListeners = new Set<() => void>()
  let disposed = false
  const presenceSignatureOf = (): string =>
    JSON.stringify(Object.keys(record).sort())
  let presenceSignature = presenceSignatureOf()

  const set = (key: string, value: string): void => {
    if (disposed) return
    const prev = record[key] ?? ''
    if (prev === value) return
    if (value) record[key] = value
    else delete record[key]
    // Durable write coalesces exactly as before (the persister's
    // 250ms window); a non-empty → empty transition is a send or
    // a clear and flushes immediately so sent text cannot
    // resurrect after a crash inside the window.
    if (persister) {
      persister.schedule({ ...record })
      if (prev !== '' && value === '') persister.flush()
    }
    const listeners = keyListeners.get(key)
    if (listeners) {
      for (const listener of [...listeners]) listener()
    }
    // The presence set can only change when this key flips
    // empty↔non-empty; ordinary typing must not re-derive the
    // signature over every other conversation's draft key.
    if ((prev === '') !== (value === '')) {
      const nextSignature = presenceSignatureOf()
      if (nextSignature !== presenceSignature) {
        presenceSignature = nextSignature
        for (const listener of [...presenceListeners]) listener()
      }
    }
  }

  return {
    get: (key) => record[key] ?? '',
    set,
    getAll: () => ({ ...record }),
    hasDraft: (key) => (record[key] ?? '') !== '',
    draftKeysWithPrefix: (prefix) =>
      Object.keys(record).filter((key) => key.startsWith(prefix)),
    subscribeKey: (key, listener) => {
      let listeners = keyListeners.get(key)
      if (!listeners) {
        listeners = new Set()
        keyListeners.set(key, listeners)
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) keyListeners.delete(key)
      }
    },
    subscribePresence: (listener) => {
      presenceListeners.add(listener)
      return () => {
        presenceListeners.delete(listener)
      }
    },
    getPresenceSignature: () => presenceSignature,
    flush: () => persister?.flush(),
    dispose: () => {
      if (disposed) return
      disposed = true
      persister?.flush()
      persister?.dispose()
      keyListeners.clear()
      presenceListeners.clear()
    }
  }
}

/**
 * The draft to restore after a failed send (#127 side-send
 * follow-up, Orca's submission-recovery shape): the recovered
 * sent text first, then anything typed while the send was in
 * flight — newer typing is never overwritten, and callers pass
 * only this conversation's own current draft, so another
 * conversation's text can never be mixed in.
 */
export function recoveredDraftAfterFailedSend(sent: string, current: string): string {
  return [sent, current].filter(Boolean).join('\n')
}

/**
 * Attachments to keep after a failed send: the recovered rows
 * first, then rows staged while the send was in flight (deduped
 * by path against the recovered rows).
 */
export function recoveredAttachmentsAfterFailedSend<T extends { path: string }>(
  recovered: readonly T[],
  current: readonly T[]
): T[] {
  return [
    ...recovered,
    ...current.filter((entry) => !recovered.some((row) => row.path === entry.path))
  ]
}

/**
 * Parse the persisted draft record, migrating the pre-AG shape
 * (bot name → text) into per-conversation keys as described above.
 * Non-string values and unrecognizable keys are dropped.
 */
export function parseComposerDrafts(raw: unknown): ComposerDrafts {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: ComposerDrafts = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string' || !value) continue
    if (key.includes('\n') || key.startsWith('group:')) {
      out[key] = value
    } else {
      // A bare key is a pre-AG per-bot draft: the main conversation's.
      out[botDraftKey(key, 'main')] = value
    }
  }
  return out
}
