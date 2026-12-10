/*
 * Ported from Orca (src/renderer/src/components/settings/form-controls/
 * settings-form-option-filter.ts), MIT — see THIRD-PARTY-NOTICES.md.
 * The one adaptation: Orca's isClipboardTextByteLengthOverLimit lives
 * in its shared clipboard module, which Manta does not carry; the
 * UTF-8 byte measure is inlined here with the same semantics
 * (UTF-16 length over the cap, or UTF-8 byte length over the cap).
 */

export const SETTINGS_FORM_OPTION_QUERY_MAX_BYTES = 2 * 1024

function utf8ByteLengthOver(text: string, maxBytes: number): boolean {
  // Early-exit measure: only the comparison against the cap matters.
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      i++ // low surrogate rides with the pair
    } else bytes += 3
    if (bytes > maxBytes) return true
  }
  return bytes > maxBytes
}

export function isSettingsFormOptionQueryTooLarge(
  query: string,
  maxBytes = SETTINGS_FORM_OPTION_QUERY_MAX_BYTES
): boolean {
  return query.length > maxBytes || utf8ByteLengthOver(query, maxBytes)
}

export function normalizeSettingsFormOptionQuery(query: string): string | null {
  if (isSettingsFormOptionQueryTooLarge(query)) {
    return null
  }
  const trimmed = query.trim()
  return trimmed.toLowerCase()
}

/** Keeps options whose label, keywords or group heading contain every query term; drops empty groups. */
export function filterSearchableSelectGroups<
  TOption extends { label: string; keywords?: readonly string[] },
  TGroup extends { heading?: string; options: readonly TOption[] }
>(groups: readonly TGroup[], query: string): TGroup[] {
  const normalizedQuery = normalizeSettingsFormOptionQuery(query)
  if (normalizedQuery === null) {
    return []
  }
  const terms = normalizedQuery.split(/\s+/).filter(Boolean)
  if (terms.length === 0) {
    return groups.filter((group) => group.options.length > 0)
  }
  return groups.flatMap((group) => {
    const options = group.options.filter((option) => {
      const text =
        `${option.label} ${option.keywords?.join(' ') ?? ''} ${group.heading ?? ''}`.toLowerCase()
      return terms.every((term) => text.includes(term))
    })
    return options.length > 0 ? [{ ...group, options }] : []
  })
}
