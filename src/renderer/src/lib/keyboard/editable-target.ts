/**
 * Whether a keyboard event's target is a place the user types:
 * an input, textarea, select, or contentEditable element. Card-level
 * shortcuts (approval Enter/Esc, question digit keys) consult this
 * so they never fire while the user is typing — the composer-focus
 * safety rule. Mirrors the guard shape of Orca's
 * use-native-chat-question-keys.ts.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}
