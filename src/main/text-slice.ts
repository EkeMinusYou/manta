// UTF-16 slice bounds can split astral characters and leave lone
// surrogates rendered as U+FFFD. Ported from Orca's
// src/shared/text/surrogate-safe-text-slice.ts (batch X: Orca cut its
// bot-group thread titles surrogate-safely in the v1.4.215+ delta;
// Manta's stored titles now cut the same way).

/** Cut to `limit` UTF-16 code units without splitting a trailing surrogate pair. */
export function sliceAtCodeUnitLimit(value: string, limit: number): string {
  if (limit <= 0) {
    return ''
  }
  if (value.length <= limit) {
    return value
  }
  const end = isHighSurrogate(value.charCodeAt(limit - 1)) ? limit - 1 : limit
  return value.slice(0, end)
}

/** Cut to `limit` code units, then append an ellipsis past the limit only when the text was longer. */
export function ellipsizeCodeUnits(value: string, limit: number): string {
  return value.length > limit ? `${sliceAtCodeUnitLimit(value, limit)}…` : value
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}
