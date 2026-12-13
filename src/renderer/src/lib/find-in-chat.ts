import { useEffect, useRef, useState } from 'react'
import { foldSearchText } from '@shared/find-fold'
import { textFieldClaimsCtrlChord } from '@renderer/lib/keyboard/text-input-shortcut-policy'
import {
  isShortcutRecordingActive,
  useKeybindingOverrides
} from '@renderer/lib/keyboard/keybindings-store'
import {
  ModifierDoubleTapDetector,
  hasDoubleTapBinding,
  matchDoubleTapAction,
  matchKeybindingAction,
  toModifierDoubleTapEvent
} from '@shared/keybindings'

/**
 * Find in chat (batch R; Orca's §24 page search): Cmd+F opens a bar
 * over the conversation; matches are counted over the rows' text,
 * Enter / Shift+Enter (or the bar's buttons) walk them with
 * wrap-around, and the current row is ringed and scrolled into view.
 * Matching is row-level — a transcript row is the unit the owner
 * reads — and the same hook serves the main, side and group
 * transcripts. `enabled` keeps one bar per frontmost surface: only
 * the surface the owner is looking at answers Cmd+F.
 */
export interface FindInChat {
  open: boolean
  setOpen: (open: boolean) => void
  /** Close and return focus to the element that held it at open
   * (batch BN-5, cluster C §2; Orca's find close). `setOpen` stays
   * the raw setter — the batch BF scope reset closes without a
   * focus restore. */
  close: () => void
  /** The bar's root element, registered by FindBar: the close's
   * focus test and the Escape reach read it. */
  barRef: React.RefObject<HTMLDivElement | null>
  query: string
  setQuery: (query: string) => void
  matchCount: number
  /** 0-based position within the matches, -1 while there are none. */
  current: number
  /** The row index of the current match, or null. */
  currentRow: number | null
  next: () => void
  prev: () => void
}

export function useFindInChat(texts: readonly string[], enabled: boolean): FindInChat {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const barRef = useRef<HTMLDivElement | null>(null)
  const openRef = useRef(false)
  openRef.current = open
  /** The element that held focus when the bar opened (BN-5 §2). */
  const focusBeforeOpenRef = useRef<HTMLElement | null>(null)
  const openFind = (): void => {
    if (!openRef.current) {
      const active = document.activeElement
      focusBeforeOpenRef.current =
        active instanceof HTMLElement ? active : null
    }
    setOpen(true)
  }
  const close = (): void => {
    setOpen(false)
    // Orca's restore: only while focus sits in the bar or on the
    // body (a close from elsewhere leaves the owner's place alone),
    // and only to a recorded element still in the document.
    const active = document.activeElement
    const inBar =
      barRef.current !== null && active !== null && barRef.current.contains(active)
    if (!inBar && active !== document.body) return
    const recorded = focusBeforeOpenRef.current
    focusBeforeOpenRef.current = null
    if (recorded && recorded.isConnected) recorded.focus()
  }
  // The find chord is the catalog's chat.find action (batch BN-7);
  // the overrides store keeps every find bar on the same binding.
  const keybindingOverrides = useKeybindingOverrides()
  const keybindingOverridesRef = useRef(keybindingOverrides)
  keybindingOverridesRef.current = keybindingOverrides
  const findDoubleTapRef = useRef<ModifierDoubleTapDetector | null>(null)
  if (!findDoubleTapRef.current) {
    findDoubleTapRef.current = new ModifierDoubleTapDetector()
  }
  // Matching folds both sides (batch BN-5, cluster C §2; Orca's
  // foldSearchText): curly quotes read as straight, a final sigma
  // as sigma, case by locale lowercase — a search for a straight
  // quote finds the curly one a model typed.
  const needle = foldSearchText(query.trim())
  const matches: number[] = []
  if (needle) {
    texts.forEach((text, row) => {
      if (foldSearchText(text).includes(needle)) matches.push(row)
    })
  }
  const current = matches.length === 0 ? -1 : Math.min(index, matches.length - 1)
  const currentRow = current === -1 ? null : matches[current]
  useEffect(() => {
    if (!enabled) return
    const onKey = (event: KeyboardEvent): void => {
      if (isShortcutRecordingActive()) return
      // Ctrl+F inside a text field is the field's own caret-forward
      // on macOS (Orca's prompt-claim policy, text-input-shortcut-
      // policy.ts): the field keeps the chord, find stays closed.
      // ⌘F is never claimed and opens find as before.
      if (textFieldClaimsCtrlChord(event)) return
      if (
        matchKeybindingAction(event, ['chat.find'], keybindingOverridesRef.current, true) !==
        'chat.find'
      ) {
        // Batch BF fallthrough, restored at the batch BO ship: a plain
        // Ctrl+F on a NON-editable target still opens find (the
        // editable case returned above under the prompt-claim policy).
        // The catalog binding governs the primary chord; Ctrl+F stays
        // as the long-standing extra alias from before the catalog.
        if (
          event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          (event.key === 'f' || event.key === 'F')
        ) {
          event.preventDefault()
          openFind()
        }
        return
      }
      event.preventDefault()
      openFind()
    }
    const detector = findDoubleTapRef.current
    const onTapKey =
      (type: 'keyDown' | 'keyUp') =>
      (event: KeyboardEvent): void => {
        if (!detector) return
        if (isShortcutRecordingActive()) {
          detector.reset()
          return
        }
        const overridesNow = keybindingOverridesRef.current
        if (!hasDoubleTapBinding(['chat.find'], overridesNow)) {
          detector.reset()
          return
        }
        const detected = detector.process(toModifierDoubleTapEvent(type, event), Date.now())
        if (
          detected &&
          matchDoubleTapAction(detected, ['chat.find'], overridesNow) === 'chat.find'
        ) {
          openFind()
        }
      }
    const onKeyDownTap = onTapKey('keyDown')
    const onKeyUpTap = onTapKey('keyUp')
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onKeyDownTap)
    window.addEventListener('keyup', onKeyUpTap)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onKeyDownTap)
      window.removeEventListener('keyup', onKeyUpTap)
    }
  }, [enabled])
  useEffect(() => {
    if (!open || currentRow === null) return
    const row = document.querySelector('[data-find-current="true"]')
    row?.scrollIntoView({ block: 'center' })
  }, [open, currentRow, query])
  const step = (delta: number): void => {
    if (matches.length === 0) return
    setIndex(((current + delta) % matches.length + matches.length) % matches.length)
  }
  return {
    open,
    setOpen,
    close,
    barRef,
    query,
    setQuery: (value) => {
      setQuery(value)
      setIndex(0)
    },
    matchCount: matches.length,
    current,
    currentRow,
    next: () => step(1),
    prev: () => step(-1)
  }
}

/** Whether a key event's target keeps Escape for itself (Orca's
 * ownsEscape): an editable element whose popup is expanded — a
 * select, a combobox — closes its own layer first. */
export function findTargetOwnsEscape(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const editable =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  return editable && target.getAttribute('aria-expanded') === 'true'
}

/** The ring a find-current row carries (shared by the three transcripts). */
export function findRowClass(current: boolean): string | undefined {
  return current ? 'rounded-lg ring-2 ring-primary/60' : undefined
}
