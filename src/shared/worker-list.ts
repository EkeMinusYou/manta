/**
 * Ordering and naming rules for one bot's registered worker
 * definitions (the settings ワーカー page). The definitions array's
 * order is the order everywhere else: the owner's dispatch picker,
 * the bot's delegation prompt list, and the settings list itself all
 * read it in stored order, so reordering the array (and saving it
 * through the same setBotWorkers path as every other edit) is the
 * whole persistence story — no separate position field exists.
 */

/** The workers with `name` moved to `toIndex` (clamped); a copy when the name is unknown. */
export function moveWorkerToIndex<T extends { name: string }>(
  workers: readonly T[],
  name: string,
  toIndex: number
): T[] {
  const from = workers.findIndex((worker) => worker.name === name)
  if (from === -1) return [...workers]
  const to = Math.max(0, Math.min(workers.length - 1, toIndex))
  const next = [...workers]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

/**
 * The insertion boundary a pointer over row `rowIndex` selects: the
 * row's top half inserts before it, the bottom half after it. The
 * boundary counts slots between rows (0..length), so row i's halves
 * are boundaries i and i+1.
 */
export function workerInsertIndexAt(
  rowIndex: number,
  clientY: number,
  top: number,
  height: number
): number {
  return clientY < top + height / 2 ? rowIndex : rowIndex + 1
}

/**
 * The workers with `name` moved to the insertion boundary
 * `insertIndex` (clamped to 0..length, the slot the drop line was
 * drawn at). A boundary that resolves to the worker's own edge
 * leaves the order untouched, as does an unknown name.
 */
export function moveWorkerToInsertIndex<T extends { name: string }>(
  workers: readonly T[],
  name: string,
  insertIndex: number
): T[] {
  const from = workers.findIndex((worker) => worker.name === name)
  if (from === -1) return [...workers]
  const boundary = Math.max(0, Math.min(workers.length, insertIndex))
  const to = boundary > from ? boundary - 1 : boundary
  const next = [...workers]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

/** The workers with `name` stepped by `delta` places toward either end. */
export function moveWorkerBy<T extends { name: string }>(
  workers: readonly T[],
  name: string,
  delta: number
): T[] {
  const from = workers.findIndex((worker) => worker.name === name)
  if (from === -1) return [...workers]
  return moveWorkerToIndex(workers, name, from + delta)
}

/**
 * Whether `candidate` names a different registered worker than the
 * one being edited (`editingName`, null when adding). When a rename
 * has already landed on disk but its follow-up default-worker fix
 * failed, the save path re-points `editingName` at the landed name,
 * so a retry reads its own row as itself — never as a clash, and a
 * further rename onto another row still clashes.
 */
export function workerNameTaken<T extends { name: string }>(
  workers: readonly T[],
  candidate: string,
  editingName: string | null
): boolean {
  return (
    candidate !== '' &&
    candidate !== editingName &&
    workers.some((worker) => worker.name === candidate)
  )
}
