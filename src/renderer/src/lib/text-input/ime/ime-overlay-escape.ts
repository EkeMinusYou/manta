/*
 * Ported verbatim from Orca (src/renderer/src/lib/text-input/ime/ime-overlay-escape.ts).
 * Orca is MIT-licensed — Copyright (c) 2026 Lovecast Inc.
 * See THIRD-PARTY-NOTICES.md at the repository root.
 */
import { isImeOwnedKeyboardEvent } from './ime-composition-keyboard-event'

/** Overlay dismissal runs in document capture, before a text field can stop propagation. */
export function handleImeOverlayEscape(
  event: KeyboardEvent,
  onEscapeKeyDown?: (event: KeyboardEvent) => void
): void {
  if (isImeOwnedKeyboardEvent(event)) {
    event.preventDefault()
    return
  }
  onEscapeKeyDown?.(event)
}
