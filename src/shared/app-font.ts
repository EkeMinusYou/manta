// The app font family (batch BL): Orca's app-font machinery, ported
// from shared/app-lifecycle/appearance/app-font-family.ts,
// shared/styles/font-family-list.ts and the settings appearance
// fonts helpers (font-suggestions.ts, font-suggestion-filter.ts).
// Orca is MIT-licensed — see THIRD-PARTY-NOTICES.md.
//
// The stored setting is a free family list ("Cascadia Mono",
// D2Coding); the APPLIED value is always the built list: the named
// families (quoted unless they are CSS keywords) followed by every
// fallback they do not already name, Geist first.

export const DEFAULT_APP_FONT_FAMILY = 'Geist'

const APP_FONT_FALLBACKS = [
  DEFAULT_APP_FONT_FAMILY,
  '-apple-system',
  'BlinkMacSystemFont',
  'Segoe UI',
  'sans-serif'
] as const

// Why unquoted: CSS reads a quoted generic or vendor keyword as a plain family name.
const CSS_FONT_KEYWORDS = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'blinkmacsystemfont'
])

function isCssFontKeyword(fontFamily: string): boolean {
  return fontFamily.startsWith('-') || CSS_FONT_KEYWORDS.has(fontFamily.toLowerCase())
}

/** Quotes a family name, leaving a CSS generic or vendor keyword bare. */
function quoteFontFamilyOrKeyword(fontFamily: string): string {
  return isCssFontKeyword(fontFamily) ? fontFamily : JSON.stringify(fontFamily)
}

const isQuote = (char: string): boolean => char === '"' || char === "'"

// Why each end on its own, without a regex: `D2Coding", "Consolas` splits into `D2Coding"` and `"Consolas`.
function unquoteFontFamily(fontFamily: string): string {
  const trimmed = fontFamily.trim()
  let start = 0
  let end = trimmed.length
  while (start < end && isQuote(trimmed[start])) {
    start++
  }
  while (end > start && isQuote(trimmed[end - 1])) {
    end--
  }
  return trimmed.slice(start, end).trim()
}

/** The family names a setting such as `"Cascadia Mono", D2Coding` lists, unquoted. */
export function splitFontFamilyList(fontFamily: string): string[] {
  return fontFamily.split(',').map(unquoteFontFamily).filter(Boolean)
}

type FontFallback = { lower: string; quoted: string }

function prepareFontFallbacks(fallbacks: readonly string[]): FontFallback[] {
  return fallbacks.map((fallback) => ({
    lower: fallback.toLowerCase(),
    quoted: quoteFontFamilyOrKeyword(fallback)
  }))
}

const PREPARED_APP_FONT_FALLBACKS = prepareFontFallbacks(APP_FONT_FALLBACKS)

/** Each family quoted unless it is a keyword, then each fallback the families do not name. */
export function buildAppFontFamily(fontFamily: string | null | undefined): string {
  const families = splitFontFamilyList(fontFamily ?? '')
  const listed = new Set(families.map((family) => family.toLowerCase()))
  return [
    ...families.map(quoteFontFamilyOrKeyword),
    ...PREPARED_APP_FONT_FALLBACKS.filter(({ lower }) => !listed.has(lower)).map(
      ({ quoted }) => quoted
    )
  ].join(', ')
}

/** Geist first, then the installed families, then any previously offered ones. */
export function mergeFontSuggestions(
  systemFonts: readonly string[],
  previousFonts: readonly string[]
): string[] {
  // Keep every installed font searchable even if rendering is capped later.
  return Array.from(new Set([DEFAULT_APP_FONT_FAMILY, ...systemFonts, ...previousFonts]))
}

/** The curated seed list shown before the installed fonts load (Orca's per-platform terminal fonts). */
export function getFallbackTerminalFonts(platform: string): string[] {
  const normalizedPlatform = platform.toLowerCase()
  if (normalizedPlatform.includes('mac')) {
    return ['SF Mono', 'Menlo', 'Monaco', 'JetBrains Mono', 'Fira Code']
  }
  if (normalizedPlatform.includes('win')) {
    return ['Cascadia Mono', 'Consolas', 'Lucida Console', 'JetBrains Mono', 'Fira Code']
  }
  return [
    'JetBrains Mono',
    'Fira Code',
    'DejaVu Sans Mono',
    'Liberation Mono',
    'Ubuntu Mono',
    'Noto Sans Mono'
  ]
}

export const FONT_SUGGESTION_RENDER_LIMIT = 320

const FONT_SUGGESTION_QUERY_MAX_BYTES = 2 * 1024

/** Trimmed, lowercased query; null when the query is too large to filter with. */
export function normalizeFontSuggestionQuery(query: string): string | null {
  if (new TextEncoder().encode(query).length > FONT_SUGGESTION_QUERY_MAX_BYTES) {
    return null
  }
  return query.trim().toLowerCase()
}

/** Starts-with matches first, then contains matches (Orca's filterFontSuggestions). */
export function filterFontSuggestions(
  suggestions: readonly string[],
  query: string
): string[] {
  const normalizedQuery = normalizeFontSuggestionQuery(query)
  if (normalizedQuery === null) {
    return []
  }
  if (!normalizedQuery) {
    return [...suggestions]
  }
  const startsWith: string[] = []
  const includes: string[] = []
  for (const font of suggestions) {
    const normalizedFont = font.toLowerCase()
    if (normalizedFont.startsWith(normalizedQuery)) {
      startsWith.push(font)
    } else if (normalizedFont.includes(normalizedQuery)) {
      includes.push(font)
    }
  }
  return [...startsWith, ...includes]
}

export type RenderedFontSuggestion = {
  font: string
  sourceIndex: number
}

/** The rendered window over the suggestions: capped, with the highlighted row swapped in. */
export function getRenderedFontSuggestions(
  suggestions: readonly string[],
  highlightedIndex: number,
  limit = FONT_SUGGESTION_RENDER_LIMIT
): RenderedFontSuggestion[] {
  const cappedLength = Math.min(suggestions.length, limit)
  if (cappedLength <= 0) {
    return []
  }
  const sourceIndexes = Array.from({ length: cappedLength }, (_value, index) => index)
  if (highlightedIndex >= cappedLength && highlightedIndex < suggestions.length) {
    sourceIndexes[cappedLength - 1] = highlightedIndex
  }
  return sourceIndexes.map((sourceIndex) => ({
    font: suggestions[sourceIndex] ?? '',
    sourceIndex
  }))
}
