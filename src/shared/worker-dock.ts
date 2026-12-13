/**
 * Batch BB (AZ-F2): the worker dock's pill and roster logic, ported
 * from Orca's worker dock (its worker-dock-card-order /
 * worker-dock-summary / orchestration dock grouping). Orca floats a
 * collapsed chip at the transcript's end — a worst-state dot, a count
 * label, a chevron — that opens upward into the roster of the open
 * conversation's workers, with the workers running under other chats
 * as read-only "elsewhere" rows.
 *
 * Manta's shape differences (BENCHMARK §53): the roster carries
 * workers only (Orca also docks background commands — Manta has no
 * such surface). Clear acknowledges a single failed dispatch. Discard
 * remains a separate worktree lifecycle action.
 */
import { dispatchChatKey, workerParentKey, type DispatchChat } from './dispatch-chat'
import type { LocaleKey, LocaleVars } from './locales'

export const WORKER_DOCK_FAILURE_MS = 4 * 60 * 60_000
export const WORKER_DOCK_FAILURE_LIMIT = 4

export type WorkerDockGlyph = 'ask' | 'failed' | 'running' | 'queued' | 'done'

/** The fields of a worker the dock derives its display from. */
export interface WorkerDockWorkerView {
  id: string
  failure?: { key: string; taskId: string; expiresAt: number }
  workerName: string
  projectName: string
  /** The worker instance's status (WorkerStatus). */
  status: string
  /** The conversation the worker was dispatched from. */
  chat: DispatchChat
  /** The latest dispatch's status, when the worker has run a task. */
  lastTaskStatus?: 'running' | 'done' | 'failed'
  /** The latest dispatch's brief, the row's title when present. */
  lastTaskText?: string
  approvalMode?: import('../main/workers').WorkerSummary['approvalMode']
  /** Owner briefs queued behind a running task. */
  queuedBriefs: number
  /** A prompt (approval or question) is parked with the owner. */
  ask: boolean
  /** The parked prompt's one-line form, the row's title while it waits. */
  askLabel?: string
  /** ISO timestamp of the worker's last change. */
  updatedAt: string
}

type Translate = (key: LocaleKey, vars?: LocaleVars) => string

/**
 * A worker's dock state (Orca's glyph derivation): a parked prompt
 * outranks everything, a failed latest task outranks a live one only
 * when the worker itself is not running, queued briefs wait, and
 * everything else has settled.
 */
export function workerDockGlyphOf(view: WorkerDockWorkerView): WorkerDockGlyph {
  if (view.ask) return 'ask'
  if (view.lastTaskStatus === 'failed' && view.status !== 'running') {
    return 'failed'
  }
  if (view.status === 'running') return 'running'
  if (view.queuedBriefs > 0) return 'queued'
  return 'done'
}

/** Orca's card-order tiers: ask, failed, running, queued, done. */
export const WORKER_DOCK_GLYPH_TIER: Record<WorkerDockGlyph, number> = {
  ask: 0,
  failed: 1,
  running: 2,
  queued: 3,
  done: 4
}

/** Roster order: worst tier first, then most recently changed. */
export function compareWorkerDockRows(
  a: WorkerDockWorkerView,
  b: WorkerDockWorkerView
): number {
  const tier =
    WORKER_DOCK_GLYPH_TIER[workerDockGlyphOf(a)] -
    WORKER_DOCK_GLYPH_TIER[workerDockGlyphOf(b)]
  if (tier !== 0) return tier
  const recency = b.updatedAt.localeCompare(a.updatedAt)
  if (recency !== 0) return recency
  if (a.failure && b.failure) {
    // Dispatch IDs are ASCII. Match Orca's binary tie break.
    return a.failure.taskId < b.failure.taskId ? -1 : a.failure.taskId > b.failure.taskId ? 1 : 0
  }
  return a.id.localeCompare(b.id)
}

export interface WorkerDockSummary {
  failures: number
  needsYou: number
  running: number
  total: number
}

export function workerDockSummaryOf(
  views: readonly WorkerDockWorkerView[]
): WorkerDockSummary {
  const summary: WorkerDockSummary = {
    failures: 0,
    needsYou: 0,
    running: 0,
    total: views.length
  }
  for (const view of views) {
    const glyph = workerDockGlyphOf(view)
    if (glyph === 'failed') summary.failures++
    else if (glyph === 'ask') summary.needsYou++
    else if (glyph === 'running') summary.running++
  }
  return summary
}

/**
 * The chip's label (Orca's workerDockChipLabel, workers-only kind
 * set): an all-failed roster reads as its failures, any attention
 * reads as its waiting count (alone when it is the whole roster, else
 * joined with the worker count), a clean running roster reads as its
 * running count, and anything else as the plain worker count.
 * Elsewhere running workers append Orca's `· +N`; with no workers of
 * its own, the chip reads as the elsewhere running count.
 *
 * #138: the running branches name the subject ("ワーカー N 件が実行中")
 * instead of Orca's bare running count — in Manta the chip shares the
 * view with a tool run's own "実行中 N 件", and the identical phrase
 * for two different subjects is exactly what read as one run.
 */
export function workerDockChipLabel(
  summary: WorkerDockSummary,
  elsewhereRunning: number,
  t: Translate
): string {
  if (summary.total === 0) {
    return t('ワーカー {count} 件が実行中', { count: elsewhereRunning })
  }
  let label: string
  if (summary.failures === summary.total) {
    label = t('失敗 {count} 件', { count: summary.total })
  } else {
    const attention = summary.failures + summary.needsYou
    if (attention > 0) {
      label =
        attention === summary.total
          ? t('{count} 件の対応待ち', { count: attention })
          : `${t('{count} 件の対応待ち', { count: attention })} · ${t('{count} 件のワーカー', { count: summary.total })}`
    } else if (summary.running > 0) {
      label = t('ワーカー {count} 件が実行中', { count: summary.running })
    } else {
      label = t('{count} 件のワーカー', { count: summary.total })
    }
  }
  return elsewhereRunning > 0 ? `${label} · +${elsewhereRunning}` : label
}

/** The chip dot: the worst glyph across the roster and elsewhere. */
export function workerDockWorstGlyph(
  own: readonly WorkerDockWorkerView[],
  elsewhereRunning: number
): WorkerDockGlyph {
  let worst: WorkerDockGlyph | null = null
  for (const view of own) {
    const glyph = workerDockGlyphOf(view)
    if (
      worst === null ||
      WORKER_DOCK_GLYPH_TIER[glyph] < WORKER_DOCK_GLYPH_TIER[worst]
    ) {
      worst = glyph
    }
  }
  if (elsewhereRunning > 0) {
    if (
      worst === null ||
      WORKER_DOCK_GLYPH_TIER.running < WORKER_DOCK_GLYPH_TIER[worst]
    ) {
      worst = 'running'
    }
  }
  return worst ?? 'done'
}

export interface WorkerDockElsewhereGroup {
  /** The origin conversation's key (dispatchChatKey form). */
  key: string
  /** Workers running under that conversation. */
  running: number
}

export interface WorkerDockGroups {
  /** The open conversation's workers, in roster order. */
  own: WorkerDockWorkerView[]
  /** Other conversations with running workers, most recent first. */
  elsewhere: WorkerDockElsewhereGroup[]
}

/**
 * Split a bot's workers into the open conversation's roster and the
 * elsewhere groups (Orca's dock grouping): a worker belongs to the
 * conversation that dispatched it (workerParentKey, with its
 * home fallback for a conversation that is gone), and an elsewhere
 * group exists only while workers run under it.
 */
export function workerDockGroups(
  views: readonly WorkerDockWorkerView[],
  currentKey: string,
  known: Parameters<typeof workerParentKey>[1]
): WorkerDockGroups {
  const own: WorkerDockWorkerView[] = []
  const elsewhereByKey = new Map<string, { running: number; latest: string }>()
  for (const view of views) {
    // Settled instances remain addressable in worker history.
    if (workerDockGlyphOf(view) === 'done') continue
    // Conversation lists can still be loading. Never offer a side chat's
    // settlement to Home's bulk action during the temporary fallback.
    const key = view.failure ? dispatchChatKey(view.chat) : workerParentKey(view.chat, known)
    if (key === currentKey) {
      own.push(view)
      continue
    }
    if (workerDockGlyphOf(view) !== 'running') continue
    const group = elsewhereByKey.get(key) ?? { running: 0, latest: '' }
    group.running++
    if (view.updatedAt > group.latest) group.latest = view.updatedAt
    elsewhereByKey.set(key, group)
  }
  own.sort(compareWorkerDockRows)
  const elsewhere = [...elsewhereByKey.entries()]
    .map(([key, group]) => ({ key, running: group.running, latest: group.latest }))
    .sort((a, b) => b.latest.localeCompare(a.latest))
    .map(({ key, running }) => ({ key, running }))
  // Limit after scope, acknowledgments and owner prompts. A clear may
  // reveal older rows. Only the rendered identities enter the count.
  let failed = 0
  const visible = own.filter(view =>
    workerDockGlyphOf(view) !== 'failed' || ++failed <= WORKER_DOCK_FAILURE_LIMIT)
  return { own: visible, elsewhere }
}

/**
 * A roster row's second line: the state word for every state but a
 * plain running one, plus the queued-briefs note (Orca draws the
 * second line only for a non-running state or a note). Settled
 * workers keep Manta's established words （完了 / 終了 / 待機中）.
 */
export function workerDockRowState(
  view: WorkerDockWorkerView,
  t: Translate
): string | null {
  const glyph = workerDockGlyphOf(view)
  if (glyph === 'ask') return t('対応待ち')
  if (glyph === 'failed') return t('失敗')
  if (glyph === 'queued') {
    return t('送信待ち {count} 件', { count: view.queuedBriefs })
  }
  if (glyph === 'running') {
    return view.queuedBriefs > 0
      ? t('送信待ち {count} 件', { count: view.queuedBriefs })
      : null
  }
  if (view.lastTaskStatus === 'done') return t('完了')
  if (view.status === 'closed') return t('終了')
  return t('待機中')
}

/** A roster row's title: the parked prompt while it waits, else the latest brief, else the worker's name. */
export function workerDockRowTitle(view: WorkerDockWorkerView): string {
  if (view.ask && view.askLabel) return view.askLabel
  return view.lastTaskText ?? view.workerName
}
