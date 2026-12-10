/**
 * Find-in-chat text folding (batch BN-5, cluster C §2; ported from
 * Orca's shared/locale-lowercase-index.ts, MIT — see
 * THIRD-PARTY-NOTICES.md): the fold both sides of a find comparison
 * pass through, so a search for a straight quote finds the curly
 * quote a model actually typed, and a final sigma matches its
 * medial form. Case folding uses the runtime's locale lowercase —
 * the same operation Orca's index and Manta's matcher both read.
 *
 * Orca also folds with NFKC in its composer search index; the find
 * bar's own fold (use-native-chat-find) is this one — curly quotes
 * to straight, final sigma to sigma, then locale lowercase — and
 * the bar is the surface this module serves.
 */

/** One code point's fold: curly quotes straighten; final sigma unifies. */
export function foldSearchCodePoint(char: string): string {
  switch (char) {
    case '‘':
    case '’':
      return "'"
    case '“':
    case '”':
      return '"'
    case 'ς':
      return 'σ'
    default:
      return char
  }
}

/** Fold a whole string for find comparison (Orca's foldSearchText). */
export function foldSearchText(text: string): string {
  let folded = ''
  for (const char of text) folded += foldSearchCodePoint(char)
  return folded.toLocaleLowerCase()
}
