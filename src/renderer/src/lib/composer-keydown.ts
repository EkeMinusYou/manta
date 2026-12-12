import type { KeyboardEvent } from 'react'

import { isImeCompositionKeyDown } from './text-input/ime/ime-composition-keyboard-event'

/** Composition keys belong to the IME. Native text editing remains with the field. */
export function isComposerComposing(
  event: KeyboardEvent<HTMLTextAreaElement>,
  composing: boolean
): boolean {
  return composing || isImeCompositionKeyDown(event)
}
