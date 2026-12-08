/**
 * The item pane's walk (batch AT, SW-04; Orca's bot-item-walk,
 * reduced to Manta's board, which always holds the whole list):
 * the board's shown items flattened in board order — groups in the
 * board's group order, items in surface order inside each group,
 * the panel's items filter applied (batch AR's Needs you only).
 * Panel asks are not items and never join the walk.
 *
 * The walk is a snapshot taken when the item opens (Orca's walk is
 * a snapshot of its section list too); stepping consults the live
 * board only to skip uids it no longer holds — an item deleted or
 * moved to another bot while the pane is open is stepped over,
 * never landed on.
 */

/** Flatten per-group uid lists (in board group order) into the walk. */
export function itemWalkOf(groups: readonly (readonly string[])[]): string[] {
  const walk: string[] = []
  for (const group of groups) walk.push(...group)
  return walk
}

/** The open item's 1-based place in the walk, or null outside it. */
export function itemWalkPlace(
  walk: readonly string[],
  uid: string
): { index: number; total: number } | null {
  const at = walk.indexOf(uid)
  return at < 0 ? null : { index: at + 1, total: walk.length }
}

/**
 * The uid a step lands on: the next walk entry in `direction` that
 * the live board still holds, or null at the walk's end. The open
 * item itself need not be live (it may have just been closed by the
 * step's own action is not a case — closing leaves the pane).
 */
export function itemWalkStep(
  walk: readonly string[],
  live: ReadonlySet<string>,
  uid: string,
  direction: 1 | -1
): string | null {
  const at = walk.indexOf(uid)
  if (at < 0) return null
  for (let next = at + direction; next >= 0 && next < walk.length; next += direction) {
    const candidate = walk[next]
    if (candidate !== undefined && live.has(candidate)) return candidate
  }
  return null
}

/** Whether a step in `direction` can land anywhere (the stepper's disabled state). */
export function itemWalkCanStep(
  walk: readonly string[],
  live: ReadonlySet<string>,
  uid: string,
  direction: 1 | -1
): boolean {
  return itemWalkStep(walk, live, uid, direction) !== null
}
