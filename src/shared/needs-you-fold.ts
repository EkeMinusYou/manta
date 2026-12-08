// How the panel's Needs you list folds: approvals first, five rows,
// then "Show N more". Ported from Orca's
// src/shared/bots/needs-you-fold.ts (batch AR); Manta's rows carry no
// keyboard-focus key, so the fold keeps approvals and the cap only.

import { shownRowCount, visibleWithOverflow } from './list-overflow'

/** The rows a bot's Needs you list shows before "Show N more". */
export const NEEDS_YOU_CAP = 5

export type NeedsYouFoldRow = {
  key: string
  /** Approvals sort first and are never folded away. */
  approval: boolean
}

export type NeedsYouFold<T extends NeedsYouFoldRow> = {
  /** Every row, approvals first. Render in this order. */
  ordered: T[]
  /** The keys showing now; the rest render folded. */
  visible: ReadonlySet<string>
  /** Rows the fold hides — what "Show N more" stands for. 0: no footer. */
  hidden: number
  /** The list folds at all: a footer belongs under it in some state. */
  folds: boolean
}

/**
 * The Needs you fold. Approvals lead and never fold, so the cap is a
 * floor: with more approvals than the cap, all of them show. Expanded
 * (or showAll) shows every row.
 */
export function needsYouFold<T extends NeedsYouFoldRow>(
  rows: readonly T[],
  opts: { expanded: boolean; showAll?: boolean }
): NeedsYouFold<T> {
  const ordered = [...rows].sort(
    (a, b) => Number(b.approval) - Number(a.approval)
  )
  const approvals = ordered.filter((row) => row.approval).length
  if (opts.expanded || opts.showAll) {
    return {
      ordered,
      visible: new Set(ordered.map((row) => row.key)),
      hidden: 0,
      folds: ordered.length > shownRowCount(ordered.length, NEEDS_YOU_CAP)
    }
  }
  const { visible, hiddenCount } = visibleWithOverflow(
    ordered,
    Math.max(NEEDS_YOU_CAP, approvals),
    (row) => row.approval
  )
  return {
    ordered,
    visible: new Set(visible.map((row) => row.key)),
    hidden: hiddenCount,
    folds: hiddenCount > 0
  }
}
