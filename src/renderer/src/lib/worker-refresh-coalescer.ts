import type { DispatchSummary, WorkerReadResult, WorkerSummary } from '../types'

// Worker-event refresh coalescing (#155), shaped on Orca's
// orchestration-session-workers feed (renderer/src/lib/
// orchestration-session-workers.ts): one read per key at a time,
// notifications that arrive mid-read collapse into a single queued
// re-read, and a result equal to the last applied one never
// notifies — so a burst of worker events costs at most two reads
// per key instead of one read per event, and an unchanged list
// keeps its previous reference (no re-render, no progress-poll
// restart in the caller).
//
// Orca differences, deliberate: Manta keys the list read per bot
// and the detail read per selected worker (the caller chooses the
// key), and an apply that lands while input is already pending is
// deferred to the next idle step, bounded by a cap measured from
// the settle — Orca's stream pacing rule (stream-text-coalescer.ts
// in this lib). The cap keeps a continuous typing burst from
// starving an approval or settle notice: the final state always
// lands, at the latest when the cap expires.
//
// Generation management is the caller's (#149, now in App via
// lib/worker-list's WorkerListGenerations): this module does not
// mint generations. A request may carry an `isCurrent` guard; the
// guard travels with the read it started (or the trailing re-read
// it queued) and is re-checked when that read settles and again
// before a deferred apply. A later request's guard never replaces
// an in-flight or input-held read's guard — it owns only the
// trailing re-read. `invalidate(key)` is the deletion-time
// equivalent: it bumps the key's epoch so an in-flight result can
// never apply.
//
// The optional `equals` compares against the last value this
// coalescer applied. A caller whose state is also written by
// other paths must NOT rely on it alone: an external write can
// move the state away from the coalescer's cache, and suppressing
// the next apply then loses a needed update. Such callers omit
// `equals` and compare against the latest state inside `apply`
// (the worker list does exactly this via mergeWorkers plus a
// structural check in App's applyWorkersList).

/** Longest an apply waits behind pending input before landing anyway. */
export const WORKER_REFRESH_MAX_INPUT_DELAY_MS = 300
/** How often a deferred apply re-checks whether input is still pending. */
export const WORKER_REFRESH_INPUT_RETRY_MS = 60

export interface KeyedReadCoalescerOptions<Key, Value> {
  /** Fetch one key's value. Called synchronously by the first request. */
  load: (key: Key) => Promise<Value>
  /** Deliver a settled, current value. */
  apply: (key: Key, value: Value) => void
  /**
   * True when `previous` (last applied by this coalescer) already
   * equals `next`: skip the apply. Only sound when this coalescer
   * is the sole writer of the caller's state for the key — see the
   * header note on comparing against the latest state in `apply`.
   */
  equals?: (previous: Value, next: Value) => boolean
  /** Browser-reported pending input; an apply behind it waits, capped. */
  inputPending?: () => boolean
  /** Cap on that wait, from the settle. Default WORKER_REFRESH_MAX_INPUT_DELAY_MS. */
  maxInputDelayMs?: number
  /** Re-check cadence while waiting. Default WORKER_REFRESH_INPUT_RETRY_MS. */
  inputRetryMs?: number
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (id: ReturnType<typeof setTimeout>) => void
  /** A load failed (or apply threw). Display state keeps its last value. */
  onError?: (key: Key, error: unknown) => void
}

export interface KeyedReadRequestOptions {
  /**
   * Caller-owned freshness guard (e.g. a generation check): bound
   * to the read this request starts, or to the trailing re-read it
   * queues when one is already in flight. Re-checked at settle and
   * before a deferred apply; never overwritten by a later request
   * for a read that is already outstanding. False means "this
   * result is stale; drop it".
   */
  isCurrent?: () => boolean
}

export type KeyedReadRequestOutcome = 'started' | 'trailing' | 'disposed'

export interface KeyedReadCoalescer<Key> {
  /**
   * Ask for one key's read. While a read (or a deferred apply) for
   * the key is outstanding, further requests collapse into the one
   * queued trailing re-read; otherwise a read starts immediately.
   */
  request: (key: Key, options?: KeyedReadRequestOptions) => KeyedReadRequestOutcome
  /**
   * Like `request`, but the promise resolves once the key goes
   * idle — after the trailing re-read this request queued (if
   * any) has settled and applied. The awaited-refresh contract:
   * a caller awaiting the newest state never resolves on the
   * pre-trailing snapshot. Resolves (never rejects) on load
   * failure (nothing applied), on invalidation, on suspend, and
   * on dispose. While suspended it resolves immediately.
   */
  refresh: (key: Key, options?: KeyedReadRequestOptions) => Promise<void>
  /**
   * Bar every outstanding settle without closing the coalescer:
   * timers are cancelled, input-held applies are dropped, awaited
   * refreshes resolve, and reads settling afterwards are
   * discarded even if `resume` runs before they land. For React
   * effect cleanup under StrictMode's setup→cleanup→setup cycle,
   * where the instance held in state must serve the re-setup.
   */
  suspend: () => void
  /** Re-enable a suspended coalescer. No-op after `dispose`. */
  resume: () => void
  /** Drop the key's queued re-read and bar its in-flight result from applying. */
  invalidate: (key: Key) => void
  /** Invalidate every key matching `predicate` (e.g. one bot's worker details). */
  invalidateWhere: (predicate: (key: Key) => boolean) => void
  /** A read or deferred apply is outstanding for the key. */
  isBusy: (key: Key) => boolean
  /** A trailing re-read is queued behind the outstanding read/apply. */
  hasTrailing: (key: Key) => boolean
  /**
   * Permanently close: cancel timers, bar every outstanding
   * result, resolve awaiters, forget the keys. `resume` after
   * dispose does nothing. For instances being discarded for good.
   */
  dispose: () => void
}

interface KeyedReadEntry<Value> {
  reading: boolean
  trailing: boolean
  epoch: number
  hasValue: boolean
  lastValue: Value | undefined
  /** Guard of the trailing re-read, set by the latest queued request. */
  nextGuard: (() => boolean) | undefined
  pendingApply: {
    value: Value
    epoch: number
    life: number
    guard: (() => boolean) | undefined
    firstAt: number
  } | null
  applyTimer: ReturnType<typeof setTimeout> | null
  waiters: Set<() => void>
}

export function createKeyedReadCoalescer<Key, Value>(
  options: KeyedReadCoalescerOptions<Key, Value>
): KeyedReadCoalescer<Key> {
  const maxInputDelayMs = options.maxInputDelayMs ?? WORKER_REFRESH_MAX_INPUT_DELAY_MS
  const inputRetryMs = options.inputRetryMs ?? WORKER_REFRESH_INPUT_RETRY_MS
  const now = options.now ?? ((): number => Date.now())
  const setTimer = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimeout ?? ((id) => clearTimeout(id))
  const inputPending = options.inputPending ?? ((): boolean => false)
  const entries = new Map<Key, KeyedReadEntry<Value>>()
  /** Permanently closed by dispose(); resume cannot reopen. */
  let closed = false
  /** Temporarily barred by suspend(); resume re-enables. */
  let suspended = false
  /**
   * Bumped on every suspend/dispose. A read captures the life at
   * start; a settle from an older life is discarded untouched —
   * crucially without clearing the `reading` flag a post-resume
   * read now owns.
   */
  let life = 0

  const entryFor = (key: Key): KeyedReadEntry<Value> => {
    let entry = entries.get(key)
    if (!entry) {
      entry = {
        reading: false,
        trailing: false,
        epoch: 0,
        hasValue: false,
        lastValue: undefined,
        nextGuard: undefined,
        pendingApply: null,
        applyTimer: null,
        waiters: new Set()
      }
      entries.set(key, entry)
    }
    return entry
  }

  const busy = (entry: KeyedReadEntry<Value>): boolean =>
    entry.reading || entry.pendingApply !== null

  const resolveWaiters = (entry: KeyedReadEntry<Value>): void => {
    if (entry.waiters.size === 0) return
    const waiters = [...entry.waiters]
    entry.waiters.clear()
    for (const resolve of waiters) resolve()
  }

  /** Resolve awaited refreshes once nothing is outstanding for the key. */
  const resolveWaitersIfIdle = (entry: KeyedReadEntry<Value>): void => {
    if (!busy(entry) && !entry.trailing) resolveWaiters(entry)
  }

  const deliver = (key: Key, entry: KeyedReadEntry<Value>, value: Value): void => {
    // Retain the last applied value only when an `equals` compare
    // will read it. Without one (the App wiring compares against
    // latest state in apply), holding it would keep a second copy
    // of payloads like a worker's full task history for nothing.
    if (options.equals) {
      entry.lastValue = value
      entry.hasValue = true
    }
    try {
      options.apply(key, value)
    } catch (error) {
      options.onError?.(key, error)
    }
  }

  const runTrailing = (key: Key, entry: KeyedReadEntry<Value>): void => {
    if (closed || suspended || !entry.trailing) return
    entry.trailing = false
    const guard = entry.nextGuard
    entry.nextGuard = undefined
    start(key, entry, guard)
  }

  const finishAfterSettle = (key: Key, entry: KeyedReadEntry<Value>): void => {
    runTrailing(key, entry)
    resolveWaitersIfIdle(entry)
  }

  const scheduleApplyRetry = (key: Key, entry: KeyedReadEntry<Value>): void => {
    entry.applyTimer = setTimer(() => {
      entry.applyTimer = null
      if (closed || suspended) return
      const pending = entry.pendingApply
      if (!pending || pending.life !== life) return
      // Invalidated while waiting, or the held read's OWN guard
      // went stale: drop the held value. A guard queued by a later
      // request belongs to the trailing re-read and must not be
      // substituted here — neither to veto this apply nor to
      // rescue it. A re-read queued behind the drop still runs.
      if (pending.epoch !== entry.epoch || (pending.guard && !pending.guard())) {
        entry.pendingApply = null
        finishAfterSettle(key, entry)
        return
      }
      if (inputPending() && now() - pending.firstAt < maxInputDelayMs) {
        scheduleApplyRetry(key, entry)
        return
      }
      entry.pendingApply = null
      deliver(key, entry, pending.value)
      finishAfterSettle(key, entry)
    }, inputRetryMs)
  }

  const settleValue = (
    key: Key,
    entry: KeyedReadEntry<Value>,
    epoch: number,
    settleLife: number,
    guard: (() => boolean) | undefined,
    value: Value
  ): void => {
    // Suspended/disposed (or resumed) since this read started:
    // discard it untouched — a post-resume read may own the
    // entry's reading flag and waiters by now.
    if (closed || settleLife !== life) return
    entry.reading = false
    // Invalidated during the read (deletion): never apply, but a
    // re-read requested after the invalidation still runs fresh.
    if (epoch !== entry.epoch) {
      finishAfterSettle(key, entry)
      return
    }
    // Caller-owned generation guard, captured when this read
    // started: a stale result is dropped, not delivered — the
    // request that made it stale already queued the trailing
    // re-read that lands the final state.
    if (guard && !guard()) {
      finishAfterSettle(key, entry)
      return
    }
    if (entry.hasValue && options.equals && options.equals(entry.lastValue as Value, value)) {
      finishAfterSettle(key, entry)
      return
    }
    // Input is already waiting for this thread: the apply (and the
    // render it carries) goes after the input, never past the cap.
    // The held value keeps THIS read's guard for the retry check.
    if (inputPending()) {
      entry.pendingApply = { value, epoch, life: settleLife, guard, firstAt: now() }
      scheduleApplyRetry(key, entry)
      return
    }
    deliver(key, entry, value)
    finishAfterSettle(key, entry)
  }

  const settleError = (
    key: Key,
    entry: KeyedReadEntry<Value>,
    epoch: number,
    settleLife: number,
    guard: (() => boolean) | undefined,
    error: unknown
  ): void => {
    if (closed || settleLife !== life) return
    entry.reading = false
    // Invalidated during the read (deletion) or superseded by a
    // newer generation: the failure is as stale as a success
    // would be — never report it, or a deleted/superseded key's
    // error could land after its successor. A re-read requested
    // afterwards still runs via trailing and reports its own.
    if (epoch !== entry.epoch || (guard && !guard())) {
      finishAfterSettle(key, entry)
      return
    }
    options.onError?.(key, error)
    // A failed read applies nothing and keeps the last value; a
    // queued trailing re-read is the recovery, so the final state
    // still lands on the next read instead of being lost with the
    // failure. No trailing means no retry loop: the next event
    // requests again.
    finishAfterSettle(key, entry)
  }

  const start = (
    key: Key,
    entry: KeyedReadEntry<Value>,
    guard: (() => boolean) | undefined
  ): void => {
    entry.reading = true
    const epoch = entry.epoch
    const startLife = life
    let promise: Promise<Value>
    try {
      promise = Promise.resolve(options.load(key))
    } catch (error) {
      promise = Promise.reject(error)
    }
    promise.then(
      (value) => settleValue(key, entry, epoch, startLife, guard, value),
      (error) => settleError(key, entry, epoch, startLife, guard, error)
    )
  }

  const invalidate = (key: Key): void => {
    const entry = entries.get(key)
    if (!entry) return
    entry.epoch += 1
    entry.trailing = false
    entry.nextGuard = undefined
    entry.hasValue = false
    entry.lastValue = undefined
    entry.pendingApply = null
    if (entry.applyTimer !== null) {
      clearTimer(entry.applyTimer)
      entry.applyTimer = null
    }
    // Awaiters of a deleted key must not hang on its corpse read.
    resolveWaiters(entry)
  }

  const suspend = (): void => {
    if (closed || suspended) return
    suspended = true
    life += 1
    for (const entry of entries.values()) {
      if (entry.applyTimer !== null) {
        clearTimer(entry.applyTimer)
        entry.applyTimer = null
      }
      entry.pendingApply = null
      entry.trailing = false
      entry.nextGuard = undefined
      // Logically idle from here on; the physical load may still
      // land, but its older-life settle is discarded untouched.
      entry.reading = false
      resolveWaiters(entry)
    }
  }

  const requestInternal = (
    key: Key,
    requestOptions?: KeyedReadRequestOptions
  ): KeyedReadRequestOutcome => {
    if (closed || suspended) return 'disposed'
    const entry = entryFor(key)
    if (busy(entry)) {
      // Queue exactly one trailing re-read. Its guard is the
      // latest queued request's; the outstanding read keeps its
      // own guard untouched.
      entry.trailing = true
      entry.nextGuard = requestOptions?.isCurrent
      return 'trailing'
    }
    start(key, entry, requestOptions?.isCurrent)
    return 'started'
  }

  return {
    request(key, requestOptions) {
      return requestInternal(key, requestOptions)
    },
    refresh(key, requestOptions) {
      if (closed || suspended) return Promise.resolve()
      const entry = entryFor(key)
      const done = new Promise<void>((resolve) => {
        entry.waiters.add(resolve)
      })
      requestInternal(key, requestOptions)
      return done
    },
    suspend,
    resume() {
      if (!closed) suspended = false
    },
    invalidate,
    invalidateWhere(predicate) {
      for (const key of [...entries.keys()]) {
        if (predicate(key)) invalidate(key)
      }
    },
    isBusy(key) {
      const entry = entries.get(key)
      return !!entry && busy(entry)
    },
    hasTrailing(key) {
      return entries.get(key)?.trailing ?? false
    },
    dispose() {
      closed = true
      suspended = true
      life += 1
      for (const entry of entries.values()) {
        if (entry.applyTimer !== null) clearTimer(entry.applyTimer)
        entry.applyTimer = null
        entry.pendingApply = null
        entry.trailing = false
        entry.nextGuard = undefined
        resolveWaiters(entry)
      }
      entries.clear()
    }
  }
}

/**
 * Structural equality over IPC-shaped (plain JSON) values, with
 * early exit. `undefined` members count as absent, matching what
 * a structured-clone round trip preserves. This is the "nothing
 * changed" test that lets the caller keep the previous reference:
 * stringify would allocate both sides whole; recursion stops at
 * the first difference.
 */
function jsonDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index += 1) {
      if (!jsonDeepEqual(a[index], b[index])) return false
    }
    return true
  }
  const aRecord = a as Record<string, unknown>
  const bRecord = b as Record<string, unknown>
  const aKeys = Object.keys(aRecord).filter((key) => aRecord[key] !== undefined)
  const bKeys = Object.keys(bRecord).filter((key) => bRecord[key] !== undefined)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!(key in bRecord) || !jsonDeepEqual(aRecord[key], bRecord[key])) return false
  }
  return true
}

/** Worker list equality: same workers, same fields, any key order. */
export function workerSummaryListsEqual(
  a: readonly WorkerSummary[] | undefined,
  b: readonly WorkerSummary[]
): boolean {
  if (a === b) return true
  if (!a || a.length !== b.length) return false
  return jsonDeepEqual(a, b)
}

/** Worker detail equality: worker summary plus the whole task list. */
export function workerReadResultsEqual(
  a: WorkerReadResult | undefined,
  b: WorkerReadResult
): boolean {
  if (a === b) return true
  if (!a) return false
  return jsonDeepEqual(a, b)
}

/** Dispatch list equality, for keeping the previous list (and its poll) intact. */
export function dispatchSummariesEqual(
  a: readonly DispatchSummary[] | undefined,
  b: readonly DispatchSummary[]
): boolean {
  if (a === b) return true
  if (!a || a.length !== b.length) return false
  return jsonDeepEqual(a, b)
}
