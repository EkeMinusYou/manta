/**
 * Tool-run folding for chat transcripts (#124).
 *
 * Consecutive tool calls of one response fold into one compact
 * header. The header always starts closed — while running and in
 * history alike — and only the owner's own toggle changes it: the
 * open state is derived from the first call's id (which stays put
 * while a run grows by appends) scoped to its conversation, so
 * appends, completions and streaming redraws never flip it, and a
 * toggle never carries into another conversation or response.
 * A single call stays an individual row in the 'full' display
 * (the 'compact' display opts into one line per call, as before).
 */

export type ToolActivityDisplay = 'full' | 'compact' | 'hidden'

export type ToolRunState = 'running' | 'completed' | 'failed'

export interface ToolRunItemLike {
  id: string
  state: ToolRunState
}

export interface ToolRunNode<Tool extends ToolRunItemLike> {
  kind: 'toolrun'
  items: Tool[]
}

export interface ToolRunSpan<Tool extends ToolRunItemLike> {
  /** The run's tool rows, in order. */
  items: Tool[]
  /** Raw row indices of those tool rows (empty-assistant rows between
   * them are transparent to the run and are not listed). */
  indices: number[]
}

export interface ToolRunSummary {
  count: number
  running: number
  failed: number
  completed: number
}

/** How many consecutive calls fold into one run, per display mode. */
export function toolRunFoldThreshold(display: ToolActivityDisplay): number {
  if (display === 'compact') return 1
  if (display === 'hidden') return Number.POSITIVE_INFINITY
  return 2
}

export function toolRunSummary(
  items: readonly ToolRunItemLike[]
): ToolRunSummary {
  let running = 0
  let failed = 0
  let completed = 0
  for (const item of items) {
    if (item.state === 'running') running += 1
    else if (item.state === 'failed') failed += 1
    else completed += 1
  }
  return { count: items.length, running, failed, completed }
}

/** The home conversation's fold scope for one bot. */
export function mainConversationToolRunScope(botName: string): string {
  return `${botName}\nmain`
}

/**
 * One run's state key: its conversation scope plus its first call's
 * id. Appends keep the first id, so the key — and with it the
 * owner's toggle — survives the run growing and completing.
 */
export function toolRunStateKey(
  scope: string,
  items: readonly ToolRunItemLike[]
): string | null {
  const first = items[0]
  return first ? `${scope}\n${first.id}` : null
}

/**
 * A run's effective open state: the owner's recorded open, or the
 * caller's default. The default is closed normally and open for
 * the find bar's current hit — like a settled turn's detail rows,
 * which find unfolds regardless of their recorded fold — so a
 * search result inside a closed run is never stranded invisible.
 * Find never writes the recorded state: closing find (or moving
 * the hit away) returns the run to whatever the owner last chose,
 * and a toggle clicked during find records the owner's intent for
 * when find moves on.
 */
export function toolRunEffectiveOpen(
  state: Readonly<Record<string, boolean>>,
  scope: string,
  items: readonly ToolRunItemLike[],
  defaultOpen: boolean
): boolean {
  const key = toolRunStateKey(scope, items)
  return defaultOpen || (key !== null && state[key] === true)
}

/** A run's open state: closed from the start unless the owner opened it. */
export function toolRunIsOpen(
  state: Readonly<Record<string, boolean>>,
  scope: string,
  items: readonly ToolRunItemLike[]
): boolean {
  return toolRunEffectiveOpen(state, scope, items, false)
}

/** Set a run's open state explicitly (the toggle's write side). */
export function withToolRunOpen(
  state: Readonly<Record<string, boolean>>,
  scope: string,
  items: readonly ToolRunItemLike[],
  open: boolean
): Record<string, boolean> {
  const key = toolRunStateKey(scope, items)
  if (key === null) return { ...state }
  return { ...state, [key]: open }
}

/** The owner's toggle: flips the run's effective state, nothing else. */
export function toggleToolRunState(
  state: Readonly<Record<string, boolean>>,
  scope: string,
  items: readonly ToolRunItemLike[]
): Record<string, boolean> {
  const key = toolRunStateKey(scope, items)
  if (key === null) return { ...state }
  return { ...state, [key]: !toolRunIsOpen(state, scope, items) }
}

/**
 * Fold a transcript's consecutive tool rows into run nodes (the home
 * transcript). Non-tool rows keep their order and split runs; an
 * empty assistant row is transparent — it renders nothing and does
 * not split a run (the behaviour the home fold has always had).
 * 'hidden' drops tool rows entirely.
 */
export function foldTranscriptToolRuns<
  Row extends { kind: string },
  Tool extends Row & ToolRunItemLike
>(
  rows: readonly Row[],
  display: ToolActivityDisplay,
  isToolRow: (row: Row) => row is Tool,
  isEmptyAssistantRow: (row: Row) => boolean
): (Row | ToolRunNode<Tool>)[] {
  const threshold = toolRunFoldThreshold(display)
  const items: (Row | ToolRunNode<Tool>)[] = []
  let run: Tool[] = []
  const flushRun = (): void => {
    if (display === 'hidden') {
      run = []
      return
    }
    if (run.length >= threshold) {
      items.push({ kind: 'toolrun', items: run })
    } else {
      for (const toolItem of run) items.push(toolItem)
    }
    run = []
  }
  for (const row of rows) {
    if (isEmptyAssistantRow(row)) continue
    if (isToolRow(row)) {
      run.push(row)
    } else {
      flushRun()
      items.push(row)
    }
  }
  flushRun()
  return items
}

/**
 * The same grouping for a transcript that must keep its raw row
 * indices (the side-chat transcript, whose find bar and turn groups
 * address rows by their position in the full list). Runs at or over
 * the threshold are keyed by their first row's raw index; every
 * later row of a run is "covered" (the run's header renders for the
 * whole span). Under 'hidden' every tool row is covered with no run.
 */
export function toolRunSpans<
  Row extends { kind: string },
  Tool extends Row & ToolRunItemLike
>(
  rows: readonly Row[],
  display: ToolActivityDisplay,
  isToolRow: (row: Row) => row is Tool,
  isEmptyAssistantRow: (row: Row) => boolean
): {
  runsByStart: Map<number, ToolRunSpan<Tool>>
  covered: Set<number>
} {
  const threshold = toolRunFoldThreshold(display)
  const runsByStart = new Map<number, ToolRunSpan<Tool>>()
  const covered = new Set<number>()
  let runItems: Tool[] = []
  let runIndices: number[] = []
  const flushRun = (): void => {
    if (display === 'hidden') {
      for (const index of runIndices) covered.add(index)
    } else if (runItems.length >= threshold) {
      const start = runIndices[0]
      if (start !== undefined) {
        runsByStart.set(start, { items: runItems, indices: runIndices })
        for (const index of runIndices.slice(1)) covered.add(index)
      }
    }
    runItems = []
    runIndices = []
  }
  rows.forEach((row, index) => {
    if (isEmptyAssistantRow(row)) return
    if (isToolRow(row)) {
      runItems.push(row)
      runIndices.push(index)
    } else {
      flushRun()
    }
  })
  flushRun()
  return { runsByStart, covered }
}
