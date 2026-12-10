/**
 * Group pick rules (batch BN-5, cluster C §5; ported from Orca's
 * shared/bots/bot-group-pick.ts, MIT — see THIRD-PARTY-NOTICES.md):
 * the name field's limit, the roster size at which the filter
 * field appears, and the name suggestion built from picked bots.
 */

/** The group name field's limit, which a suggestion is cut to. */
export const BOT_GROUP_NAME_MAX_LENGTH = 64

/** The roster size past which the pick list shows its filter. */
export const BOT_GROUP_FILTER_FROM = 10

export type BotGroupNameSuggestion =
  | { key: 'suggestTwo'; values: { a: string; b: string } }
  | { key: 'suggestThree'; values: { a: string; b: string; c: string } }
  | { key: 'suggestMore'; values: { a: string; b: string; count: number } }

/** "Fern & Moss", "Fern, Moss & Ivy", "Fern, Moss & 3 more"; each client translates the key. */
export function botGroupNameSuggestion(
  names: readonly string[]
): BotGroupNameSuggestion | null {
  const [a, b, c] = names
  if (!a || !b) {
    return null
  }
  if (!c) {
    return { key: 'suggestTwo', values: { a, b } }
  }
  return names.length === 3
    ? { key: 'suggestThree', values: { a, b, c } }
    : { key: 'suggestMore', values: { a, b, count: names.length - 2 } }
}
