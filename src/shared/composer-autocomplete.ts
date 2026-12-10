/**
 * Composer autocomplete grammar (batch BN-6 — ported from Orca's
 * src/shared/native-chat/input/composer/native-chat-picker-items.ts,
 * native-chat-composer-autocomplete.ts, native-chat-picker-triggers.ts,
 * agent-image-paste.ts and …/session-options/native-chat-model-search.ts;
 * Orca is MIT-licensed, Copyright (c) 2026 Lovecast Inc. — see
 * THIRD-PARTY-NOTICES.md).
 *
 * One ranking grammar for every composer picker: an exact name match
 * ranks 0, a prefix 1, a substring 2, a subsequence 3, an alias match
 * sits half a step below the same tier on the item's own name, and a
 * description-only match ranks 4. The slash picker and the model
 * picker both read their order from here, as Orca's do.
 */

/** A rankable picker row: a name, an optional description, optional aliases. */
export interface PickerRankable {
  name: string
  description?: string | null
  aliases?: readonly string[]
}

const NO_ALIASES: readonly string[] = []

function isSubsequence(query: string, value: string): boolean {
  let queryIndex = 0
  for (const character of value) {
    if (character === query[queryIndex]) {
      queryIndex += 1
    }
    if (queryIndex === query.length) {
      return true
    }
  }
  return false
}

function nameRank(name: string, query: string): number | null {
  if (name === query) {
    return 0
  }
  if (name.startsWith(query)) {
    return 1
  }
  if (name.includes(query)) {
    return 2
  }
  return isSubsequence(query, name) ? 3 : null
}

/**
 * Orca's getMatchRank: the row's rank for a query, or null when the
 * query does not match at all. `matchDescriptions=false` keeps a
 * `$`-style name-only search honest; the slash picker searches
 * descriptions for commands and skills alike.
 */
export function pickerMatchRank(
  item: PickerRankable,
  query: string,
  matchDescriptions = true
): number | null {
  const normalizedQuery = query.toLowerCase()
  let rank = nameRank(item.name.toLowerCase(), normalizedQuery)
  for (const alias of item.aliases ?? NO_ALIASES) {
    // A provider's own name match outranks an alias match of the same tier.
    const aliasRank = nameRank(alias.toLowerCase(), normalizedQuery)
    if (aliasRank !== null && (rank === null || aliasRank + 0.5 < rank)) {
      rank = aliasRank + 0.5
    }
  }
  if (rank !== null) {
    return rank
  }
  if (matchDescriptions && item.description?.toLowerCase().includes(normalizedQuery)) {
    return 4
  }
  return null
}

/**
 * Orca's rankItems: with an empty query the rows keep their given
 * order; otherwise matches sort by (rank, given order) and
 * non-matches drop out.
 */
export function rankPickerItems<T extends PickerRankable>(
  entries: readonly { item: T; stableOrder: number }[],
  query: string,
  matchDescriptions = true
): T[] {
  if (!query) {
    return entries.map((entry) => entry.item)
  }
  return entries
    .map((entry) => ({
      ...entry,
      rank: pickerMatchRank(entry.item, query, matchDescriptions)
    }))
    .filter(
      (entry): entry is typeof entry & { rank: number } => entry.rank !== null
    )
    .sort((a, b) => a.rank - b.rank || a.stableOrder - b.stableOrder)
    .map((entry) => entry.item)
}

/**
 * Orca's preferredNativeChatPickerIndex: the row a fresh query should
 * highlight — the best rank across ALL sections, so an exact skill
 * beats a fuzzy command even though commands list first.
 */
export function preferredPickerIndex<T extends PickerRankable>(
  items: readonly T[],
  query: string
): number {
  let bestIndex = 0
  let bestRank = Number.POSITIVE_INFINITY
  for (let index = 0; index < items.length; index += 1) {
    const rank = pickerMatchRank(items[index]!, query, true)
    if (rank !== null && rank < bestRank) {
      bestRank = rank
      bestIndex = index
    }
  }
  return bestIndex
}

// ---------------------------------------------------------------------------
// Model search (Orca's native-chat-model-search, verbatim logic).
// ---------------------------------------------------------------------------

// Spaces, dashes, slashes and dots inside a word read alike, so "anthropic/claude" and "gpt5" find their model.
const SEPARATORS = /[\s\-_/.:]+/g
// Between two digits a separator stays one mark, so "4.5" finds "4-5" but "5.1" never joins "4-20250514".
const BETWEEN_DIGITS = /(\d)[\s\-_/.:]+(?=\d)/g

function normalizeModelText(text: string): string {
  return text.toLowerCase().replace(BETWEEN_DIGITS, '$1\u0001').replace(SEPARATORS, '')
}

/** A model's id, label and description as one searchable string. */
export function modelSearchText(fields: readonly string[]): string {
  // Why: NUL between fields, so a term never matches across two of them.
  return normalizeModelText(fields.join('\u0000'))
}

/** A model search's test of `modelSearchText`, or null for an empty search. */
export function modelSearchMatcher(
  query: string
): ((text: string) => boolean) | null {
  // Words split only on spaces, so "gpt-5.5" stays one term and never matches gpt-5.6.
  const terms = query.split(/\s+/).map(normalizeModelText).filter(Boolean)
  if (terms.length === 0) {
    return null
  }
  return (text) => terms.every((term) => text.includes(term))
}

// ---------------------------------------------------------------------------
// Slash triggers (Orca's native-chat-picker-triggers, verbatim regexes).
// ---------------------------------------------------------------------------

/** A draft-leading `/` token: the one position a pick may dispatch from. */
export const LEADING_SLASH_TRIGGER = /^\/(\S*)$/
/** A mid-prompt `/` token after whitespace: insert-only, never dispatch. */
export const MID_PROMPT_SLASH_TRIGGER = /\s\/(skill:\S*|[^\s/]*)$/

// ---------------------------------------------------------------------------
// Mention trigger + completion (Orca's native-chat-composer-autocomplete).
// ---------------------------------------------------------------------------

// Room member names are short; a longer run after `@` is prose.
const MAX_SPACED_MENTION = 64

/**
 * The `@` token before the caret: one word, or several while
 * `nameMatches` says a pickable name still matches them (`@eng n`).
 * A space after a completed name ends the suggestion.
 */
export function matchMentionTrigger(
  before: string,
  nameMatches?: (query: string) => boolean
): { query: string; start: number } | null {
  const single = before.match(/(?:^|\s)@(\S*)$/)
  if (single) {
    return { query: single[1]!, start: before.length - single[1]!.length - 1 }
  }
  if (!nameMatches) {
    return null
  }
  const start = before.lastIndexOf('@')
  const query = before.slice(start + 1)
  if (
    start === -1 ||
    query.length > MAX_SPACED_MENTION ||
    (start > 0 && !/\s/.test(before[start - 1]!)) ||
    !/^[^\s][^\n]*$/.test(query) ||
    !nameMatches(query)
  ) {
    return null
  }
  return { query, start }
}

/** Replace the `@` token before the caret with a picked reference + one space. */
export function applyMentionSuggestion(
  draft: string,
  caret: number,
  token: string,
  nameMatches?: (query: string) => boolean
): { draft: string; caret: number } {
  const before = draft.slice(0, caret)
  const after = draft.slice(caret)
  const match = matchMentionTrigger(before, nameMatches)
  if (!match) {
    return { draft, caret }
  }
  const nextBefore = `${before.slice(0, match.start)}${token} `
  return { draft: nextBefore + after.replace(/^ /, ''), caret: nextBefore.length }
}

/**
 * Orca's formatNativeChatFileReference: a plain path rides as
 * `@path`; a path with spaces or `@` is quoted so it still reads as
 * one reference.
 */
export function formatFileReference(filePath: string): string {
  // A name that starts with a quote would otherwise read as a quoted reference.
  if (!/[\s@]/.test(filePath) && !/^["']/.test(filePath)) {
    return `@${filePath}`
  }
  if (!filePath.includes('"')) {
    return `@"${filePath}"`
  }
  if (!filePath.includes("'")) {
    return `@'${filePath}'`
  }
  const escaped = filePath.replace(/"/g, '\\"')
  return `@"${escaped}"`
}

/**
 * Replace the slash token before the caret with a picked item's
 * token (Orca's applyPickerSuggestion, minus its alias absorption —
 * Manta's picker rows carry no aliases): the rest of a typed name
 * the picked name contains is absorbed, plus one following space.
 */
export function applySlashSuggestion(
  draft: string,
  caret: number,
  token: string
): { draft: string; caret: number } {
  const before = draft.slice(0, caret)
  const slashMatch =
    before.match(LEADING_SLASH_TRIGGER) ?? before.match(MID_PROMPT_SLASH_TRIGGER)
  if (!slashMatch) {
    return { draft, caret }
  }
  const query = slashMatch[1] ?? ''
  const tokenStart = before.length - query.length - 1
  const rest = draft.slice(caret).match(/^[\w:-]*/)?.[0] ?? ''
  const typedName = `${query}${rest}`.toLowerCase()
  const completesName =
    query !== '' && token.slice(1).toLowerCase().includes(typedName)
  const nameEnd = caret + (completesName ? rest.length : 0)
  const replacedEnd = nameEnd + (draft[nameEnd] === ' ' ? 1 : 0)
  const nextBefore = `${before.slice(0, tokenStart)}${token} `
  return { draft: nextBefore + draft.slice(replacedEnd), caret: nextBefore.length }
}
