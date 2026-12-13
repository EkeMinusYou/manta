// Localized draft subscriptions (#127): a composer subscribes to
// its OWN conversation's draft key only (Orca's scoped external
// store shape — see lib/composer-drafts.ts), so typing re-renders
// that composer and nothing above it. The app shell subscribes
// to the presence signature instead, which changes only when a
// draft becomes empty or non-empty.
import { useCallback, useSyncExternalStore } from 'react'

import type { ComposerDraftStore } from './composer-drafts'

/** The draft text of one conversation, kept current by the store. */
export function useComposerDraft(store: ComposerDraftStore, key: string): string {
  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribeKey(key, onStoreChange),
    [store, key]
  )
  const getSnapshot = useCallback(() => store.get(key), [store, key])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * The non-empty draft key set's signature: changes only on
 * empty↔non-empty transitions, so the shell re-renders when a
 * draft appears or is sent — never per keystroke or caret move.
 */
export function useComposerDraftPresence(store: ComposerDraftStore): string {
  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribePresence(onStoreChange),
    [store]
  )
  const getSnapshot = useCallback(
    () => store.getPresenceSignature(),
    [store]
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
