/*
 * The keybinding grammar (batch BN-7): a port of Orca's
 * src/shared/keybindings/ — parser.ts, normalization.ts, input.ts,
 * matching-key.ts, formatting.ts, effective.ts and
 * modifier-double-tap-detector.ts — narrowed to the actions Manta's
 * engine actually dispatches. Orca is MIT-licensed — Copyright (c)
 * 2026 Lovecast Inc. See THIRD-PARTY-NOTICES.md at the repository
 * root.
 *
 * Narrowings, each recorded in BENCHMARK §71:
 *  - Platform is fixed to darwin (Manta ships on macOS only), so
 *    `Mod` always resolves to Cmd and no platform parameter exists.
 *  - The definition catalog lists only the window-global actions
 *    Manta's dispatch sites honor. Scope-local fixed grammars
 *    (composer Enter, approval-card Enter/Esc, question digits,
 *    ItemPane j/k) are not catalog actions — Orca hardcodes those
 *    too, outside its keybinding catalog.
 *  - Overrides live in the host settings file (Orca's
 *    KeybindingOverrides shape), not a keybindings.json file.
 */

// ------------------------------------------------------------------ types

export type KeybindingActionId =
  | 'app.settings'
  | 'sidebar.left.toggle'
  | 'sidebar.right.toggle'
  | 'zoom.in'
  | 'zoom.out'
  | 'zoom.reset'
  | 'tab.cycleNext'
  | 'tab.cyclePrevious'
  | 'chat.find'
  | 'automations.search'

/** Orca's overrides shape: an action's full replacement binding list.
 *  An empty list means explicitly unassigned; an absent key means the
 *  definition's defaults apply. */
export type KeybindingOverrides = Partial<Record<KeybindingActionId, string[]>>

export type ModifierToken = 'Mod' | 'Cmd' | 'Ctrl' | 'Alt' | 'Shift'
export type PhysicalModifierToken = Exclude<ModifierToken, 'Mod'>

export interface ParsedKeybinding {
  mod: boolean
  meta: boolean
  control: boolean
  alt: boolean
  shift: boolean
  key: string
  doubleTapModifier?: ModifierToken
}

export interface KeybindingDefinition {
  id: KeybindingActionId
  /** Japanese catalog key for the row title. */
  title: string
  /** Japanese catalog key for the group heading. */
  group: string
  searchKeywords: readonly string[]
  defaultBindings: readonly string[]
  /** Conflict domain: chords only collide inside one context. The
   *  two find actions share Mod+F by default because they answer in
   *  different views. */
  context: 'window' | 'chat' | 'automations'
  /** Bare keys (no modifier) may be captured for this action
   *  (Orca's allowBareKeybindings + isSafeBareKey rule). */
  allowBareKeybindings?: boolean
}

/** The minimal event shape the matcher and capture read. */
export interface KeyEventLike {
  key: string
  code: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  repeat?: boolean
}

// ------------------------------------------------------------- definitions

export const KEYBINDING_DEFINITIONS: readonly KeybindingDefinition[] = [
  {
    id: 'app.settings',
    title: '設定を開く',
    group: '全般',
    searchKeywords: ['settings', 'preferences', '設定'],
    defaultBindings: ['Mod+Comma'],
    context: 'window'
  },
  {
    id: 'sidebar.left.toggle',
    title: 'サイドバーを表示 / 隠す',
    group: '全般',
    searchKeywords: ['sidebar', 'left', 'サイドバー'],
    defaultBindings: ['Mod+B'],
    context: 'window'
  },
  {
    id: 'sidebar.right.toggle',
    title: 'Bot パネルを表示 / 隠す',
    group: '全般',
    searchKeywords: ['sidebar', 'right', 'panel', 'パネル'],
    defaultBindings: ['A'],
    context: 'window',
    allowBareKeybindings: true
  },
  {
    id: 'zoom.in',
    title: '拡大',
    group: '全般',
    searchKeywords: ['zoom', 'in', 'scale', '拡大'],
    defaultBindings: ['Mod+Equal', 'Mod+Shift+Plus', 'Mod+NumpadAdd'],
    context: 'window'
  },
  {
    id: 'zoom.out',
    title: '縮小',
    group: '全般',
    searchKeywords: ['zoom', 'out', 'scale', '縮小'],
    defaultBindings: ['Mod+Minus', 'Mod+NumpadSubtract'],
    context: 'window'
  },
  {
    id: 'zoom.reset',
    title: '表示倍率をリセット',
    group: '全般',
    searchKeywords: ['zoom', 'reset', 'size', '倍率'],
    defaultBindings: ['Mod+0'],
    context: 'window'
  },
  {
    id: 'tab.cycleNext',
    title: '次の会話タブ',
    group: 'チャット',
    searchKeywords: ['tab', 'next', 'conversation', 'タブ'],
    defaultBindings: ['Ctrl+Tab'],
    context: 'window'
  },
  {
    id: 'tab.cyclePrevious',
    title: '前の会話タブ',
    group: 'チャット',
    searchKeywords: ['tab', 'previous', 'conversation', 'タブ'],
    defaultBindings: ['Ctrl+Shift+Tab'],
    context: 'window'
  },
  {
    id: 'chat.find',
    title: 'チャット内を検索',
    group: 'チャット',
    searchKeywords: ['find', 'search', '検索'],
    defaultBindings: ['Mod+F'],
    context: 'chat'
  },
  {
    id: 'automations.search',
    title: 'オートメーションを検索',
    group: 'チャット',
    searchKeywords: ['find', 'search', 'automations', '検索'],
    defaultBindings: ['Mod+F'],
    context: 'automations'
  }
]

export const KEYBINDING_DEFINITIONS_BY_ID: ReadonlyMap<KeybindingActionId, KeybindingDefinition> =
  new Map(KEYBINDING_DEFINITIONS.map((definition) => [definition.id, definition]))

export function isKeybindingActionId(value: string): value is KeybindingActionId {
  return KEYBINDING_DEFINITIONS_BY_ID.has(value as KeybindingActionId)
}

// ----------------------------------------------------------------- parser
// Ported from Orca's parser.ts (subset: no parse cache — the live set
// is ten actions).

const SIMPLE_KEY_TOKENS = new Map<string, string>(
  Object.entries({
    '[': 'BracketLeft',
    ']': 'BracketRight',
    '{': 'BracketLeft',
    '}': 'BracketRight',
    '-': 'Minus',
    _: 'Underscore',
    '=': 'Equal',
    '+': 'Plus',
    ',': 'Comma',
    '.': 'Period',
    '/': 'Slash',
    '\\': 'Backslash',
    ';': 'Semicolon',
    "'": 'Quote',
    '`': 'Backquote',
    RETURN: 'Enter',
    ESC: 'Escape',
    SPACEBAR: 'Space',
    PGUP: 'PageUp',
    PGDN: 'PageDown',
    PLUS: 'Plus',
    MINUS: 'Minus',
    EQUAL: 'Equal',
    UNDERSCORE: 'Underscore',
    ARROWLEFT: 'ArrowLeft',
    LEFT: 'ArrowLeft',
    ARROWRIGHT: 'ArrowRight',
    RIGHT: 'ArrowRight',
    ARROWUP: 'ArrowUp',
    UP: 'ArrowUp',
    ARROWDOWN: 'ArrowDown',
    DOWN: 'ArrowDown',
    PAGEUP: 'PageUp',
    PAGEDOWN: 'PageDown',
    HOME: 'Home',
    END: 'End',
    BACKSPACE: 'Backspace',
    DELETE: 'Delete',
    DEL: 'Delete',
    INSERT: 'Insert',
    INS: 'Insert',
    ENTER: 'Enter',
    TAB: 'Tab',
    ESCAPE: 'Escape',
    SPACE: 'Space',
    BRACKETLEFT: 'BracketLeft',
    BRACKETRIGHT: 'BracketRight',
    NUMPADADD: 'NumpadAdd',
    NUMPADSUBTRACT: 'NumpadSubtract',
    ADD: 'NumpadAdd',
    SUBTRACT: 'NumpadSubtract',
    COMMA: 'Comma',
    PERIOD: 'Period',
    SLASH: 'Slash',
    BACKSLASH: 'Backslash',
    SEMICOLON: 'Semicolon',
    QUOTE: 'Quote',
    BACKQUOTE: 'Backquote'
  })
)

function isFunctionKeyToken(key: string): boolean {
  return /^F([1-9]|1[0-9]|2[0-4])$/.test(key)
}

export function normalizeKeyToken(token: string): string | null {
  if (token === ' ') {
    return 'Space'
  }
  const trimmed = token.trim()
  if (!trimmed) {
    return null
  }
  const upper = trimmed.toUpperCase()
  if (upper.length === 1 && upper >= 'A' && upper <= 'Z') {
    return upper
  }
  if (upper.length === 1 && upper >= '0' && upper <= '9') {
    return upper
  }
  if (isFunctionKeyToken(upper)) {
    return upper
  }
  return SIMPLE_KEY_TOKENS.get(upper) ?? null
}

export function parseModifierToken(rawPart: string): ModifierToken | null {
  const part = rawPart.toLowerCase()
  if (part === 'mod' || part === 'cmdorctrl' || part === 'commandorcontrol') {
    return 'Mod'
  }
  if (part === 'cmd' || part === 'command' || part === 'meta' || rawPart === '⌘') {
    return 'Cmd'
  }
  if (part === 'ctrl' || part === 'control' || rawPart === '⌃') {
    return 'Ctrl'
  }
  if (part === 'alt' || part === 'option' || part === 'opt' || rawPart === '⌥') {
    return 'Alt'
  }
  if (part === 'shift' || rawPart === '⇧') {
    return 'Shift'
  }
  return null
}

function applyModifierToken(parsed: ParsedKeybinding, modifier: ModifierToken): void {
  if (modifier === 'Mod') {
    parsed.mod = true
  } else if (modifier === 'Cmd') {
    parsed.meta = true
  } else if (modifier === 'Ctrl') {
    parsed.control = true
  } else if (modifier === 'Alt') {
    parsed.alt = true
  } else {
    parsed.shift = true
  }
}

function emptyParsedKeybinding(): ParsedKeybinding {
  return { mod: false, meta: false, control: false, alt: false, shift: false, key: '' }
}

function parseDoubleTapKeybinding(rawParts: string[]): ParsedKeybinding | null {
  const modifiers: ModifierToken[] = []
  let sawDoubleTap = false
  for (const rawPart of rawParts) {
    if (rawPart.toLowerCase() === 'doubletap') {
      if (sawDoubleTap) {
        return null
      }
      sawDoubleTap = true
      continue
    }
    const modifier = parseModifierToken(rawPart)
    if (!modifier) {
      return null
    }
    modifiers.push(modifier)
  }
  if (modifiers.length === 0) {
    return null
  }
  const parsed = emptyParsedKeybinding()
  for (const modifier of modifiers) {
    applyModifierToken(parsed, modifier)
  }
  if (parsed.mod && (parsed.meta || parsed.control)) {
    parsed.doubleTapModifier = 'Mod'
    return parsed
  }
  if (modifiers.length > 1) {
    return null
  }
  parsed.doubleTapModifier = modifiers[0]
  return parsed
}

/** `+` is both the separator and the Plus key: a trailing `+` right
 *  after a separator (`Mod++`) is the key. */
export function endsWithPlusKey(binding: string): boolean {
  const trimmed = binding.trimEnd()
  if (!trimmed.endsWith('+')) {
    return false
  }
  const beforeKey = trimmed.slice(0, -1).trimEnd()
  return beforeKey === '' || beforeKey.endsWith('+')
}

export function parseKeybinding(binding: string): ParsedKeybinding | null {
  const rawParts = binding
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
  if (rawParts.some((part) => part.toLowerCase() === 'doubletap')) {
    return parseDoubleTapKeybinding(rawParts)
  }
  const parsed = emptyParsedKeybinding()
  for (const rawPart of rawParts) {
    const modifier = parseModifierToken(rawPart)
    if (modifier) {
      applyModifierToken(parsed, modifier)
      continue
    }
    if (parsed.key) {
      return null
    }
    const key = normalizeKeyToken(rawPart)
    if (!key) {
      return null
    }
    parsed.key = key
  }
  if (!parsed.key && endsWithPlusKey(binding)) {
    parsed.key = 'Plus'
  }
  return parsed.key ? parsed : null
}

export function canonicalizeParsedKeybinding(parsed: ParsedKeybinding): string {
  if (parsed.doubleTapModifier) {
    return `DoubleTap+${parsed.doubleTapModifier}`
  }
  const parts: string[] = []
  if (parsed.mod) {
    parts.push('Mod')
  }
  if (parsed.meta) {
    parts.push('Cmd')
  }
  if (parsed.control) {
    parts.push('Ctrl')
  }
  if (parsed.alt) {
    parts.push('Alt')
  }
  if (parsed.shift) {
    parts.push('Shift')
  }
  parts.push(parsed.key)
  return parts.join('+')
}

export function isSafeBareKey(parsed: ParsedKeybinding): boolean {
  if (parsed.mod || parsed.meta || parsed.control || parsed.alt) {
    return false
  }
  if (parsed.shift) {
    return isFunctionKeyToken(parsed.key)
  }
  return (
    isFunctionKeyToken(parsed.key) ||
    [
      'Backspace',
      'Delete',
      'Enter',
      'Escape',
      'Tab',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'PageUp',
      'PageDown'
    ].includes(parsed.key)
  )
}

export function isDoubleTapBinding(binding: string): boolean {
  return Boolean(parseKeybinding(binding)?.doubleTapModifier)
}

// ------------------------------------------------------------ normalization

export type KeybindingValidationResult =
  | { ok: true; value: string }
  | { ok: false; error: 'invalidFormat' | 'mixedModifiers' | 'modifierRequired' | 'modifierOnly' }

export function normalizeKeybindingWithOptions(
  binding: string,
  options: { allowBareKeybindings?: boolean } = {}
): KeybindingValidationResult {
  const parsed = parseKeybinding(binding)
  if (!parsed) {
    return { ok: false, error: 'invalidFormat' }
  }
  if (parsed.mod && (parsed.meta || parsed.control)) {
    return { ok: false, error: 'mixedModifiers' }
  }
  if (parsed.doubleTapModifier) {
    return { ok: true, value: canonicalizeParsedKeybinding(parsed) }
  }
  const isBareAllowed = options.allowBareKeybindings === true && isSafeBareKey(parsed)
  if (
    !parsed.mod &&
    !parsed.meta &&
    !parsed.control &&
    !parsed.alt &&
    !isBareAllowed
  ) {
    return { ok: false, error: 'modifierRequired' }
  }
  return { ok: true, value: canonicalizeParsedKeybinding(parsed) }
}

export function normalizeKeybindingArrayForAction(
  actionId: KeybindingActionId,
  input: readonly string[]
): KeybindingValidationResult | string[] {
  const definition = KEYBINDING_DEFINITIONS_BY_ID.get(actionId)
  const normalized: string[] = []
  for (const binding of input) {
    const result = normalizeKeybindingWithOptions(binding, {
      allowBareKeybindings: definition?.allowBareKeybindings === true
    })
    if (!result.ok) {
      return result
    }
    if (!normalized.includes(result.value)) {
      normalized.push(result.value)
    }
  }
  return normalized
}

/** Read-side normalization for the stored overrides: unknown actions
 *  and unparseable chords drop out; a surviving empty list keeps its
 *  "explicitly unassigned" meaning. */
export function normalizeKeybindingOverrides(raw: unknown): KeybindingOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const overrides: KeybindingOverrides = {}
  for (const [actionId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isKeybindingActionId(actionId) || !Array.isArray(value)) {
      continue
    }
    const strings = value.filter((entry): entry is string => typeof entry === 'string')
    const normalized = normalizeKeybindingArrayForAction(actionId, strings)
    if (Array.isArray(normalized)) {
      overrides[actionId] = normalized
    }
  }
  return overrides
}

// ---------------------------------------------------------------- effective

export function getEffectiveKeybindings(
  actionId: KeybindingActionId,
  overrides?: KeybindingOverrides
): string[] {
  const override = overrides?.[actionId]
  if (override) {
    return [...override]
  }
  const definition = KEYBINDING_DEFINITIONS_BY_ID.get(actionId)
  return definition ? [...definition.defaultBindings] : []
}

export function isModifiedKeybinding(
  actionId: KeybindingActionId,
  overrides?: KeybindingOverrides
): boolean {
  return overrides?.[actionId] !== undefined
}

export interface KeybindingConflict {
  binding: string
  actionIds: KeybindingActionId[]
}

/**
 * Conflicts follow Orca's rule: a shared chord is only a conflict
 * when at least one side is customized (an override) — factory
 * defaults that share a chord across contexts are by design. Chords
 * only collide inside one context.
 */
export function findKeybindingConflicts(
  overrides?: KeybindingOverrides
): KeybindingConflict[] {
  const owners = new Map<string, { binding: string; actionIds: Set<KeybindingActionId> }>()
  for (const definition of KEYBINDING_DEFINITIONS) {
    for (const binding of getEffectiveKeybindings(definition.id, overrides)) {
      const parsed = parseKeybinding(binding)
      if (!parsed) {
        continue
      }
      const identity = `${definition.context}|${canonicalizeParsedKeybinding(parsed)}`
      const current = owners.get(identity) ?? { binding, actionIds: new Set() }
      current.actionIds.add(definition.id)
      owners.set(identity, current)
    }
  }
  return Array.from(owners.values())
    .filter(
      ({ actionIds }) =>
        actionIds.size > 1 &&
        Array.from(actionIds).some((actionId) => isModifiedKeybinding(actionId, overrides))
    )
    .map(({ binding, actionIds }) => ({ binding, actionIds: Array.from(actionIds) }))
}

// ------------------------------------------------------- event key identity

const MODIFIER_KEYS = new Set([
  'Alt',
  'AltGraph',
  'Control',
  'Meta',
  'Shift',
  'OS',
  'Fn',
  'FnLock',
  'Hyper',
  'Super',
  'Symbol',
  'SymbolLock'
])

const SHIFTED_PUNCTUATION_KEY_TOKENS: Record<string, string> = {
  '<': 'Comma',
  '>': 'Period',
  '?': 'Slash',
  '|': 'Backslash',
  ':': 'Semicolon',
  '"': 'Quote',
  '~': 'Backquote'
}

/** The event's logical key token (Orca's logicalKeyTokenFromInput):
 *  what the key means, not where it sits. */
export function logicalKeyTokenFromEvent(event: KeyEventLike): string | null {
  const key = event.key ?? ''
  if (MODIFIER_KEYS.has(key)) {
    return null
  }
  const normalized = normalizeKeyToken(key)
  if (normalized) {
    return normalized
  }
  if (event.shiftKey) {
    return SHIFTED_PUNCTUATION_KEY_TOKENS[key] ?? null
  }
  return null
}

/** The physical fallback (Orca's physicalCodeKeyTokenFromInput,
 *  narrowed): the KeyboardEvent.code name, for when the logical key
 *  is composed away (macOS Option+letter) or unavailable. */
export function physicalKeyTokenFromEvent(event: KeyEventLike): string | null {
  const code = event.code ?? ''
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3)
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5)
  }
  // Unknown codes (MetaLeft, ShiftRight, …) are not keys: Orca's
  // physicalCodeKeyTokenFromInput returns null for them, which is
  // what makes a modifier-only press read as modifierOnly on capture.
  return normalizeKeyToken(code)
}

function eventKeyTokens(event: KeyEventLike): string[] {
  const logical = logicalKeyTokenFromEvent(event)
  const physical = physicalKeyTokenFromEvent(event)
  const tokens: string[] = []
  if (logical) {
    tokens.push(logical)
  }
  if (physical && physical !== logical) {
    tokens.push(physical)
  }
  return tokens
}

// ---------------------------------------------------------------- matching
// Ported from Orca's matching-input.ts / matching-key.ts: modifier
// state must match exactly after Mod resolves to Cmd (darwin), and
// Plus/Underscore are shift-agnostic because Shift is how US layouts
// spell them.

const SHIFT_AGNOSTIC_KEY_TOKENS = new Set(['Plus', 'Underscore'])

export function keybindingMatchesEvent(binding: string, event: KeyEventLike): boolean {
  const parsed = parseKeybinding(binding)
  if (!parsed || parsed.doubleTapModifier) {
    return false
  }
  const expectedMeta = parsed.meta || parsed.mod
  const expectedControl = parsed.control
  if (event.metaKey !== expectedMeta || event.ctrlKey !== expectedControl) {
    return false
  }
  if (event.altKey !== parsed.alt) {
    return false
  }
  if (!SHIFT_AGNOSTIC_KEY_TOKENS.has(parsed.key) && event.shiftKey !== parsed.shift) {
    return false
  }
  return eventKeyTokens(event).includes(parsed.key)
}

/** The first action (in the given order) whose effective bindings
 *  match the event, or null. Bare bindings (no modifier at all) only
 *  match when `allowBare` — the dispatch sites pass false while the
 *  owner is typing, which is how the bare `a` panel toggle has always
 *  behaved. */
export function matchKeybindingAction(
  event: KeyEventLike,
  actionIds: readonly KeybindingActionId[],
  overrides: KeybindingOverrides | undefined,
  allowBare: boolean
): KeybindingActionId | null {
  for (const actionId of actionIds) {
    for (const binding of getEffectiveKeybindings(actionId, overrides)) {
      const parsed = parseKeybinding(binding)
      if (!parsed || parsed.doubleTapModifier) {
        continue
      }
      const bare = !parsed.mod && !parsed.meta && !parsed.control && !parsed.alt && !parsed.shift
      if (bare && !allowBare) {
        continue
      }
      if (keybindingMatchesEvent(binding, event)) {
        return actionId
      }
    }
  }
  return null
}

// ----------------------------------------------------------------- capture
// Ported from Orca's input.ts keybindingFromInputWithOptions: on
// darwin a lone Cmd canonicalizes to Mod; Cmd+Ctrl names both.

export function keybindingFromEvent(
  event: KeyEventLike,
  actionId: KeybindingActionId
): KeybindingValidationResult {
  const definition = KEYBINDING_DEFINITIONS_BY_ID.get(actionId)
  const key = logicalKeyTokenFromEvent(event) ?? physicalKeyTokenFromEvent(event)
  if (!key) {
    return { ok: false, error: 'modifierOnly' }
  }
  const parts: string[] = []
  if (event.metaKey && event.ctrlKey) {
    parts.push('Cmd', 'Ctrl')
  } else if (event.metaKey) {
    parts.push('Mod')
  } else if (event.ctrlKey) {
    parts.push('Ctrl')
  }
  if (event.altKey) {
    parts.push('Alt')
  }
  if (event.shiftKey) {
    parts.push('Shift')
  }
  parts.push(key)
  return normalizeKeybindingWithOptions(parts.join('+'), {
    allowBareKeybindings: definition?.allowBareKeybindings === true
  })
}

// --------------------------------------------------------------- formatting
// Ported from Orca's formatting.ts (darwin glyphs; Manta is mac-only).

function formatModifierGlyph(modifier: ModifierToken): string {
  switch (modifier) {
    case 'Mod':
      return '⌘'
    case 'Cmd':
      return '⌘'
    case 'Ctrl':
      return '⌃'
    case 'Alt':
      return '⌥'
    case 'Shift':
      return '⇧'
  }
}

const KEY_TOKEN_LABELS: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Underscore: '_',
  Equal: '=',
  Plus: '+',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  NumpadAdd: 'Numpad +',
  NumpadSubtract: 'Numpad -',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Enter: 'Enter',
  Backspace: '⌫',
  Delete: 'Delete',
  Insert: 'Insert',
  Tab: 'Tab',
  Escape: 'Esc',
  Space: 'Space'
}

/** One binding as display parts (one entry per key cap). */
export function formatKeybinding(binding: string): string[] {
  const parsed = parseKeybinding(binding)
  if (!parsed) {
    return [binding]
  }
  if (parsed.doubleTapModifier) {
    const glyph = formatModifierGlyph(parsed.doubleTapModifier)
    return [glyph, glyph]
  }
  const parts: string[] = []
  if (parsed.mod) {
    parts.push('⌘')
  }
  if (parsed.meta) {
    parts.push('⌘')
  }
  if (parsed.control) {
    parts.push('⌃')
  }
  if (parsed.alt) {
    parts.push('⌥')
  }
  if (parsed.shift) {
    parts.push('⇧')
  }
  parts.push(KEY_TOKEN_LABELS[parsed.key] ?? parsed.key)
  return parts
}

export function formatKeybindingList(bindings: readonly string[]): string {
  if (bindings.length === 0) {
    return 'Unassigned'
  }
  return bindings
    .map((binding) => formatKeybinding(binding).join(isDoubleTapBinding(binding) ? ' ' : ''))
    .join(', ')
}

// ------------------------------------------------- modifier double-tap
// Ported verbatim in shape from Orca's
// modifier-double-tap-detector.ts.

const DOUBLE_TAP_WINDOW_MS = 300

export type ModifierDoubleTapEventType = 'keyDown' | 'keyUp'

export interface ModifierDoubleTapEvent {
  type: ModifierDoubleTapEventType
  modifier: PhysicalModifierToken | null
  isModifierOnly: boolean
  isAutoRepeat: boolean
}

export interface DetectedDoubleTap {
  modifier: PhysicalModifierToken
}

const MODIFIER_BY_CODE: Record<string, PhysicalModifierToken> = {
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Alt',
  MetaLeft: 'Cmd',
  MetaRight: 'Cmd'
}

const MODIFIER_BY_KEY: Record<string, PhysicalModifierToken> = {
  Shift: 'Shift',
  Control: 'Ctrl',
  Alt: 'Alt',
  Meta: 'Cmd'
}

export function modifierFromKeyEvent(
  code: string | undefined,
  key: string | undefined
): PhysicalModifierToken | null {
  if (code && MODIFIER_BY_CODE[code]) {
    return MODIFIER_BY_CODE[code]
  }
  return key ? (MODIFIER_BY_KEY[key] ?? null) : null
}

function otherModifierHeld(event: KeyEventLike, modifier: PhysicalModifierToken): boolean {
  if (modifier !== 'Shift' && event.shiftKey) {
    return true
  }
  if (modifier !== 'Ctrl' && event.ctrlKey) {
    return true
  }
  if (modifier !== 'Alt' && event.altKey) {
    return true
  }
  if (modifier !== 'Cmd' && event.metaKey) {
    return true
  }
  return false
}

export function toModifierDoubleTapEvent(
  type: ModifierDoubleTapEventType,
  event: KeyEventLike
): ModifierDoubleTapEvent {
  const modifier = modifierFromKeyEvent(event.code, event.key)
  return {
    type,
    modifier,
    isModifierOnly: modifier !== null && !otherModifierHeld(event, modifier),
    isAutoRepeat: Boolean(event.repeat)
  }
}

type DetectorState =
  | { phase: 'idle' }
  | { phase: 'down1'; modifier: PhysicalModifierToken }
  | { phase: 'armed'; modifier: PhysicalModifierToken; deadlineMs: number }

export class ModifierDoubleTapDetector {
  private state: DetectorState = { phase: 'idle' }

  process(event: ModifierDoubleTapEvent, timestampMs: number): DetectedDoubleTap | null {
    if (event.modifier === null || !event.isModifierOnly) {
      this.state = { phase: 'idle' }
      return null
    }
    if (event.type === 'keyUp') {
      this.onModifierUp(event.modifier, timestampMs)
      return null
    }
    return this.onModifierDown(event.modifier, event.isAutoRepeat, timestampMs)
  }

  reset(): void {
    this.state = { phase: 'idle' }
  }

  private onModifierDown(
    modifier: PhysicalModifierToken,
    isAutoRepeat: boolean,
    timestampMs: number
  ): DetectedDoubleTap | null {
    if (
      this.state.phase === 'armed' &&
      this.state.modifier === modifier &&
      !isAutoRepeat &&
      timestampMs <= this.state.deadlineMs
    ) {
      this.state = { phase: 'idle' }
      return { modifier }
    }
    if (isAutoRepeat) {
      this.state = { phase: 'idle' }
      return null
    }
    this.state = { phase: 'down1', modifier }
    return null
  }

  private onModifierUp(modifier: PhysicalModifierToken, timestampMs: number): void {
    if (this.state.phase === 'down1' && this.state.modifier === modifier) {
      this.state = { phase: 'armed', modifier, deadlineMs: timestampMs + DOUBLE_TAP_WINDOW_MS }
      return
    }
    if (this.state.phase === 'armed' && this.state.modifier === modifier) {
      this.state = { phase: 'idle' }
    }
  }
}

/** The physical modifier a double-tap binding names (darwin): Mod
 *  resolves to Cmd; physical tokens stand as themselves. */
export function doubleTapPhysicalModifier(binding: string): PhysicalModifierToken | null {
  const parsed = parseKeybinding(binding)
  if (!parsed?.doubleTapModifier) {
    return null
  }
  return parsed.doubleTapModifier === 'Mod' ? 'Cmd' : parsed.doubleTapModifier
}

/** The canonical binding for a detected double-tap (Orca's
 *  canonicalDoubleTapToken: the platform primary canonicalizes to
 *  Mod — Cmd on darwin). */
export function doubleTapBindingForModifier(modifier: PhysicalModifierToken): string {
  return `DoubleTap+${modifier === 'Cmd' ? 'Mod' : modifier}`
}

/** Whether any effective binding for the actions is a double-tap
 *  binding — dispatch sites only feed their detector then. */
export function hasDoubleTapBinding(
  actionIds: readonly KeybindingActionId[],
  overrides: KeybindingOverrides | undefined
): boolean {
  return actionIds.some((actionId) =>
    getEffectiveKeybindings(actionId, overrides).some((binding) => isDoubleTapBinding(binding))
  )
}

/** The action a detected double-tap fires, or null. */
export function matchDoubleTapAction(
  detected: DetectedDoubleTap,
  actionIds: readonly KeybindingActionId[],
  overrides: KeybindingOverrides | undefined
): KeybindingActionId | null {
  for (const actionId of actionIds) {
    for (const binding of getEffectiveKeybindings(actionId, overrides)) {
      if (doubleTapPhysicalModifier(binding) === detected.modifier) {
        return actionId
      }
    }
  }
  return null
}
