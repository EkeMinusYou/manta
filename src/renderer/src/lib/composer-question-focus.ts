/**
 * Issue #128: the Home composer's focus/selection memory across a
 * question card. Pure decisions only — App.tsx owns the refs, the
 * DOM writes and the React wiring; this module is what the unit QA
 * can prove without a renderer.
 *
 * Reference shapes (read in the local clones for this issue):
 *  - Orca keeps its editor in an owner registry keyed by draft scope
 *    (`native-chat-composer-mount.ts`: selection is read back from
 *    the registered owner that contains the active element, layout
 *    cleanup notes a focused draft leaving before the card replaces
 *    it, and a composer handoff waits while an IME composition is
 *    live). Its prompt card then takes focus itself — never a
 *    button when it replaced a focused draft, so keys meant for the
 *    draft cannot press an answer — unless focus is already in find
 *    or a queued-message edit (`use-native-chat-prompt-card-focus.ts`).
 *  - T3 Code's `useComposerFocus` schedules the focus restore on
 *    requestAnimationFrame and skips it while the model picker owns
 *    focus.
 * Manta's textarea is the editor and stays mounted (the draft-state
 * separation is #127's separate work), so the same outcomes are
 * reached by keeping the DOM node in place, holding it inert while
 * the question is answerable, and restoring only when nobody else
 * has taken focus in the meantime.
 *
 * Held keys (#128 follow-up): Orca's prompt-card focus guard also
 * listens in capture for held keys on card buttons — a held
 * Enter/Space auto-repeat must not press a button focus landed on,
 * and a Space released over a different node than it was pressed on
 * must not activate it. Manta applies the same boundary at the
 * question→composer hand-off: a key whose press began on the card
 * (and may have answered it) has its auto-repeats swallowed in the
 * restored composer until it is released. Keys pressed inside the
 * composer itself are untouched, so normal held-key editing,
 * Ctrl+B/H and IME confirmation all keep their existing paths.
 */

/** Where focus sits relative to the Home composer + its question card. */
export type ComposerFocusOwner = 'composer' | 'question' | 'none' | 'other'

/**
 * The composer's last known focus state, captured while it was the
 * focused element. `scopeKey` names the conversation surface it
 * belongs to (`<bot>\n<tab>`); a snapshot from another surface must
 * never restore into this one.
 */
export interface ComposerFocusSnapshot {
  scopeKey: string
  focused: boolean
  selectionStart: number
  selectionEnd: number
  composing: boolean
}

/** The slice of a textarea the capture reads (structural, for tests). */
export interface ComposerTextTarget {
  value: string
  selectionStart: number | null
  selectionEnd: number | null
}

function clampOffset(value: number | null, fallback: number, length: number): number {
  const offset = value === null || !Number.isFinite(value) ? fallback : Math.trunc(value)
  return Math.min(Math.max(offset, 0), length)
}

/** Clamp a captured range into the text it will be restored against. */
export function clampComposerSelection(
  snapshot: Pick<ComposerFocusSnapshot, 'selectionStart' | 'selectionEnd'>,
  textLength: number
): { start: number; end: number } {
  const start = clampOffset(snapshot.selectionStart, textLength, textLength)
  const end = Math.max(start, clampOffset(snapshot.selectionEnd, start, textLength))
  return { start, end }
}

/** Snapshot the target's current selection for a later conditional restore. */
export function captureComposerFocusSnapshot(
  target: ComposerTextTarget,
  scopeKey: string,
  focused: boolean,
  composing: boolean
): ComposerFocusSnapshot {
  const range = clampComposerSelection(
    {
      selectionStart: target.selectionStart ?? target.value.length,
      selectionEnd: target.selectionEnd ?? target.value.length
    },
    target.value.length
  )
  return {
    scopeKey,
    focused,
    selectionStart: range.start,
    selectionEnd: range.end,
    composing
  }
}

/**
 * The composer holds still (inert) while a question owns the slot —
 * except mid-IME-composition: Orca's handoff waits out a live
 * composition, and blurring the textarea would cancel the
 * conversion the owner is looking at. The inert state lands when
 * the composition settles.
 */
export function isComposerInertWhileQuestion(input: {
  questionPending: boolean
  composing: boolean
}): boolean {
  return input.questionPending && !input.composing
}

/**
 * Restore focus to the composer after the question clears only when
 * it is needed: the owner was in this very composer before the
 * question, the surface never changed, no follow-up question is
 * already standing, and focus has not since moved to some other
 * field or control ('other'). Focus resting on the body, on the
 * (now leaving) question card, or still on the composer itself is
 * the restorable set — Orca's picker focus-return makes the same
 * call (`focusedElsewhere` = interacted outside and the active
 * element is not the body).
 */
/** The slice of a keyboard event the held-key boundary reads. */
export interface HeldKeyEventLike {
  key: string
  repeat: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
}

function hasHeldModifier(event: HeldKeyEventLike): boolean {
  return event.ctrlKey === true || event.metaKey === true || event.altKey === true
}

/**
 * Remember a key whose press began on the question card. Only fresh,
 * unmodified presses are recorded: auto-repeats add nothing (the
 * press is already held) and modified chords (Ctrl+B/H etc.) keep
 * their native paths everywhere.
 */
export function noteQuestionKeyDown(held: Set<string>, event: HeldKeyEventLike): void {
  if (event.repeat || hasHeldModifier(event)) return
  held.add(event.key)
}

/** Forget a held key when it is released (seen by the card or the restored composer). */
export function noteQuestionKeyUp(held: Set<string>, key: string): void {
  held.delete(key)
}

/**
 * True while an auto-repeat belongs to a press that began on the
 * question card: the restored composer swallows it (no character
 * insertion, no picker/suggestion pick, no send) until release.
 * A fresh press in the composer clears the stale entry instead
 * (App-side), so later intentional held-key editing is unaffected.
 */
export function shouldSwallowHeldRepeat(held: Set<string>, event: HeldKeyEventLike): boolean {
  return event.repeat && !hasHeldModifier(event) && held.has(event.key)
}

export function shouldRestoreComposerFocus(input: {
  snapshot: ComposerFocusSnapshot | null
  scopeKey: string
  questionPending: boolean
  focusOwner: ComposerFocusOwner
}): boolean {
  const { snapshot } = input
  if (!snapshot || !snapshot.focused) return false
  if (snapshot.scopeKey !== input.scopeKey) return false
  if (input.questionPending) return false
  return input.focusOwner !== 'other'
}
