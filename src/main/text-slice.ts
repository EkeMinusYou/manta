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

/**
 * Keep only the last `limit` UTF-16 code units without splitting a
 * surrogate pair at the start. A raw `slice(-limit)` can begin with a
 * lone low surrogate, rendered as U+FFFD — the tail-direction twin of
 * the head cap Orca fixed for provider stderr detail in `2fff67ec1`
 * (providerStderrDetail, daily watch 2026-12-12).
 */
export function sliceTailAtCodeUnitLimit(value: string, limit: number): string {
  if (limit <= 0) {
    return ''
  }
  if (value.length <= limit) {
    return value
  }
  let start = value.length - limit
  const code = value.charCodeAt(start)
  if (code >= 0xdc00 && code <= 0xdfff) {
    start += 1
  }
  return value.slice(start)
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}
