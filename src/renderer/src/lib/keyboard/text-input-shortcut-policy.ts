/*
 * The prompt-occupation rule from Orca's text-input shortcut policy
 * (src/shared/keybindings/text-input-shortcut-policy.ts in Orca,
 * `nativeChatPromptClaimsShortcut`), narrowed to the one arbitration
 * Manta's window-level find handlers need. Orca is MIT-licensed —
 * Copyright (c) 2026 Lovecast Inc. See THIRD-PARTY-NOTICES.md at the
 * repository root.
 *
 * On macOS, Ctrl+letter inside a text field is the field's own
 * editing key (Ctrl+F moves the caret forward, Ctrl+A to the line
 * start, …) for the letters below. An app-wide handler must yield
 * those chords to the field; the app's find belongs to ⌘F, which the
 * field never claims. Manta ships on macOS only, so the darwin rule
 * applies unconditionally.
 */
import { isEditableTarget } from './editable-target'

/** Ctrl+letter chords a macOS text field owns as editing keys (Orca's darwin set). */
const DARWIN_EDITING_LETTERS = 'abdefhknoptvy'

/**
 * Whether this keydown's chord belongs to the text field it landed
 * in: Ctrl (never ⌘) plus one of the darwin editing letters, with an
 * editable target. Window-level shortcut handlers consult this before
 * claiming a chord — when it answers true, the field keeps its
 * native editing behavior and the handler stays out.
 */
export function textFieldClaimsCtrlChord(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || event.metaKey || event.altKey) return false
  if (!isEditableTarget(event.target)) return false
  const key = event.key.toLowerCase()
  return key.length === 1 && DARWIN_EDITING_LETTERS.includes(key)
}
