// Streaming-text coalescing for the chat transcripts (#125).
//
// The providers emit assistant text as per-delta session events, and
// the renderer used to apply every delta immediately: one App render
// and one whole-bubble Markdown re-parse per chunk, at provider rate.
// While the owner types a follow-up during a long reply those renders
// queue ahead of the IME and the composer feels unresponsive, even
// though the text itself was arriving fine.
//
// Orca paces the same arrivals for its transcript instead
// (use-native-chat-paced-text.ts: text steps every 60 ms, and a step
// never takes a frame where input is already pending —
// native-chat-reveal-scheduler.ts's documentInputPending, Chromium's
// navigator.scheduling.isInputPending). This coalescer is the
// receiver-side equivalent, shaped like composer-drafts'
// persister: display-state only. The main process's journal and
// event order are untouched; the caller flushes a conversation's
// pending text synchronously ahead of every non-text event for that
// conversation (turn end, tool rows, appended notices…), so a flush
// never lands after a boundary it must precede, and a cleared
// conversation drops its pending text instead of resurrecting it.

/** One display step per window of arriving deltas (Orca's 60 ms arrival step). */
export const STREAM_TEXT_FLUSH_INTERVAL_MS = 60

/**
 * Long-reply pacing (#125 follow-up): a flush re-parses the whole
 * bubble, so its cost grows with the bubble. Measured on the 40k-char
 * synthetic reply (headless shell): from ~14k chars the commits land
 * ~90 ms apart despite the 60 ms timer (parse-bound, with >100 ms
 * long tasks in the late phase), while a forced layout read of the
 * completed transcript costs only ~5 ms — the parse, not layout,
 * dominates. Past the growth start the interval therefore steps up
 * with the delivered size, capped at the input-deferral bound, so
 * the main thread gets idle gaps between parses instead of back-to-
 * back parse tasks. Boundary flushes (turn end, tools, errors) are
 * unaffected: they always land immediately, and the caller resets
 * the size counter at turn boundaries via reset().
 */
export const STREAM_TEXT_FLUSH_GROWTH_START_CHARS = 8000
export const STREAM_TEXT_FLUSH_GROWTH_CHARS_PER_STEP = 4000
export const STREAM_TEXT_FLUSH_GROWTH_STEP_MS = 30
export const STREAM_TEXT_MAX_FLUSH_INTERVAL_MS = 300

/** Flush cadence for a key that has delivered `totalChars` this turn. */
export function streamFlushIntervalMs(
  totalChars: number,
  baseMs: number = STREAM_TEXT_FLUSH_INTERVAL_MS
): number {
  if (totalChars <= STREAM_TEXT_FLUSH_GROWTH_START_CHARS) return baseMs
  const steps = Math.floor(
    (totalChars - STREAM_TEXT_FLUSH_GROWTH_START_CHARS) /
      STREAM_TEXT_FLUSH_GROWTH_CHARS_PER_STEP
  )
  const grown = baseMs + steps * STREAM_TEXT_FLUSH_GROWTH_STEP_MS
  return Math.min(Math.max(baseMs, STREAM_TEXT_MAX_FLUSH_INTERVAL_MS), grown)
}

/**
 * Input-pending deferral never holds text longer than this: typing
 * bursts are short, and a reply that stays invisible past it reads
 * as stalled. (Orca likewise bounds how long slow replies may lag.)
 */
export const STREAM_TEXT_MAX_DELAY_MS = 300

/**
 * Whether input is already waiting for the main thread, where the
 * browser can tell (Chromium: navigator.scheduling.isInputPending,
 * as Orca's reveal scheduler reads it). A flush that would run its
 * Markdown parse in that frame goes after the input instead.
 */
export function documentInputPending(): boolean {
  if (typeof navigator === 'undefined' || !('scheduling' in navigator)) {
    return false
  }
  const { scheduling } = navigator
  return (
    typeof scheduling === 'object' &&
    scheduling !== null &&
    'isInputPending' in scheduling &&
    typeof scheduling.isInputPending === 'function' &&
    scheduling.isInputPending() === true
  )
}

export interface StreamTextCoalescerOptions {
  /** Flush cadence while deltas arrive. Default STREAM_TEXT_FLUSH_INTERVAL_MS. */
  intervalMs?: number
  /** Longest input-pending deferral before flushing anyway. Default STREAM_TEXT_MAX_DELAY_MS. */
  maxDelayMs?: number
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (id: ReturnType<typeof setTimeout>) => void
  /** True while the browser reports input waiting for the main thread. */
  inputPending?: () => boolean
}

export interface StreamTextCoalescer {
  /**
   * Buffer one arriving delta for `key`, replacing the flush callback
   * with the caller's latest (the callback receives the accumulated
   * text). Arms the cadence timer on the first delta of a burst.
   */
  push(key: string, text: string, flush: (key: string, text: string) => void): void
  /** Apply a key's buffered text now, ahead of its boundary event. */
  flush(key: string): void
  /** Apply every buffered key now (shutdown paths that must not lose text). */
  flushAll(): void
  /** Discard a key's buffered text (a cleared conversation must not resurrect it). */
  drop(key: string): void
  /**
   * Forget a key's delivered-size counter (a new turn starts a fresh
   * bubble whose first flushes pace at the base cadence again). The
   * caller invokes this at turn boundaries, after the boundary
   * flush has landed the pending text; non-text events mid-turn
   * (activity, tools) must not reset it.
   */
  reset(key: string): void
  /** Cancel timers and forget buffered text. Display-only: the journal is unaffected. */
  dispose(): void
  /** Whether text is buffered for `key` (tests/diagnostics). */
  hasPending(key: string): boolean
}

interface PendingStreamText {
  text: string
  flush: (key: string, text: string) => void
  /** When the burst's first delta arrived (the deferral cap counts from here). */
  firstAt: number
  timer: ReturnType<typeof setTimeout> | null
}

export function createStreamTextCoalescer(
  options: StreamTextCoalescerOptions = {}
): StreamTextCoalescer {
  const intervalMs = options.intervalMs ?? STREAM_TEXT_FLUSH_INTERVAL_MS
  const maxDelayMs = options.maxDelayMs ?? STREAM_TEXT_MAX_DELAY_MS
  const now = options.now ?? ((): number => Date.now())
  const setTimer = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimeout ?? ((id) => clearTimeout(id))
  const inputPending = options.inputPending ?? documentInputPending
  const pending = new Map<string, PendingStreamText>()
  /** Chars delivered per key since the last reset (the bubble-size proxy). */
  const deliveredChars = new Map<string, number>()
  let disposed = false

  const intervalFor = (key: string): number =>
    streamFlushIntervalMs(deliveredChars.get(key) ?? 0, intervalMs)

  const deliver = (key: string, entry: PendingStreamText): void => {
    // Delete first: a flush that synchronously pushes new deltas for
    // the same key starts a fresh burst entry instead of mutating
    // the one being delivered.
    pending.delete(key)
    if (entry.timer !== null) {
      clearTimer(entry.timer)
      entry.timer = null
    }
    if (entry.text) deliveredChars.set(key, (deliveredChars.get(key) ?? 0) + entry.text.length)
    if (entry.text) entry.flush(key, entry.text)
  }

  const arm = (key: string, entry: PendingStreamText, delayMs?: number): void => {
    entry.timer = setTimer(() => {
      entry.timer = null
      if (disposed || pending.get(key) !== entry) return
      // Input is waiting for this thread: the parse goes after it,
      // but never past the deferral cap measured from the burst's
      // first delta, so a continuous typing burst cannot starve
      // the reply indefinitely. The retry lands no later than the
      // cap even when the grown interval would overshoot it.
      const waited = now() - entry.firstAt
      if (inputPending() && waited < maxDelayMs) {
        arm(key, entry, Math.min(intervalFor(key), Math.max(1, maxDelayMs - waited)))
        return
      }
      deliver(key, entry)
    }, delayMs ?? intervalFor(key))
  }

  return {
    push(key, text, flush) {
      if (disposed || !text) return
      let entry = pending.get(key)
      if (!entry) {
        entry = { text: '', flush, firstAt: now(), timer: null }
        pending.set(key, entry)
        arm(key, entry)
      }
      entry.text += text
      entry.flush = flush
    },
    flush(key) {
      const entry = pending.get(key)
      if (entry) deliver(key, entry)
    },
    flushAll() {
      for (const key of [...pending.keys()]) {
        const entry = pending.get(key)
        if (entry) deliver(key, entry)
      }
      deliveredChars.clear()
    },
    drop(key) {
      deliveredChars.delete(key)
      const entry = pending.get(key)
      if (!entry) return
      pending.delete(key)
      if (entry.timer !== null) clearTimer(entry.timer)
    },
    reset(key) {
      deliveredChars.delete(key)
    },
    dispose() {
      disposed = true
      for (const entry of pending.values()) {
        if (entry.timer !== null) clearTimer(entry.timer)
      }
      pending.clear()
      deliveredChars.clear()
    },
    hasPending(key) {
      return pending.has(key)
    }
  }
}
