import type { KeyboardEvent } from 'react'

import { isImeCompositionKeyDown } from './text-input/ime/ime-composition-keyboard-event'

/** Return true when the IME owns the key or Ctrl+B handled it. Leave
 * IME events untouched, including the keyCode 229 fallback. */
export function interceptComposerKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  composing: boolean,
  markdown: boolean
): boolean {
  if (composing || isImeCompositionKeyDown(event)) return true
  if (
    !event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== 'b'
  ) {
    return false
  }

  // Native editing keeps undo history and fires input for the draft and pickers.
  const field = event.currentTarget
  const { selectionStart: start, selectionEnd: end } = field
  if (start !== end && !markdown) return false

  event.preventDefault()
  if (start === end) {
    // Native Backspace handles grapheme clusters and repeated keydowns.
    if (start > 0) field.ownerDocument.execCommand('delete')
  } else {
    const selected = field.value.slice(start, end)
    if (field.ownerDocument.execCommand('insertText', false, '**' + selected + '**')) {
      field.setSelectionRange(start + 2, end + 2)
    }
  }
  return true
}
