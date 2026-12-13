/**
 * Streaming suppression for CodeBlock highlighting.
 *
 * Orca's NativeChatCodeBlock tokenizes incrementally (per-line
 * TextMate tokens in 4–6ms slices through a shared scheduler), so a
 * growing block only ever pays for its new tail. Manta's CodeBlock
 * instead highlights whole blocks with shiki (batch F: one
 * codeToHtml per block, dual github themes as CSS variables), which
 * costs ~77–104ms for a 400-line block (#122 measurement). Re-running
 * that on every streamed chunk is the waste this module removes:
 * a block is highlighted only once its code has stopped changing,
 * one flight at a time across ALL blocks, with stale results
 * discarded and finished HTML cached (bounded) for history
 * remounts.
 *
 * Two quiet windows (#126 follow-up, #125 pacing): the live
 * transcript batches streamed text to the app every ~60ms, and
 * holds batches up to ~300ms while the owner is typing. A block
 * seen once, unchanged (static history, settled-at-mount) settles
 * after CODE_HIGHLIGHT_QUIET_MS. A block whose code has already
 * changed is, by observation, still generating, so it waits
 * CODE_HIGHLIGHT_CHANGED_QUIET_MS — safely past the 300ms hold —
 * instead of firing a ~100ms synchronous pass at every hold
 * boundary, exactly when input matters most. Completion, stop and
 * error all simply stop the code from changing, so the final
 * display settles the same way in every case.
 *
 * No streaming flag is threaded in: the per-bot busy state lives in
 * App and is not per-code-block, and completion, stop and error all
 * simply stop the code from changing — so the quiet periods settle
 * the final display identically in every case, on every surface
 * that renders MarkdownMessage. While a block is unsettled it shows
 * plain code (the caller's fallback), which stays readable and
 * copyable throughout.
 *
 * Input priority (#144): the quiet windows above are measured from
 * the code's last change, but that is exactly when the owner starts
 * typing the reply (#143: stream ends, keys every ~180ms, and the
 * settled pass fired mid-typing). The gate therefore also defers
 * both starting a flight and applying its result while the owner
 * is actively entering text — keystrokes, beforeinput and IME
 * composition tracked by `sharedUserInputActivity` — and resumes
 * once input has been idle for CODE_HIGHLIGHT_INPUT_IDLE_MS. The
 * conversion itself now runs in a Web Worker
 * (syntax-highlight.ts), so the deferred application is the only
 * UI-thread work left to schedule around typing, and long results
 * are applied in line slices by the caller (planHighlightedChunks).
 */

export const CODE_HIGHLIGHT_QUIET_MS = 300
export const CODE_HIGHLIGHT_CHANGED_QUIET_MS = 1000
export const CODE_HIGHLIGHT_CACHE_MAX_ENTRIES = 48
export const CODE_HIGHLIGHT_CACHE_MAX_BYTES = 8 * 1024 * 1024
/**
 * Input is "active" from the last keystroke / beforeinput /
 * composition activity until this much quiet has passed (and for
 * the whole IME composition, however long). Flights neither start
 * nor apply while active; a settled block waits for real idle.
 */
export const CODE_HIGHLIGHT_INPUT_IDLE_MS = 600
/** Poll cadence for a gate deferred by active input. */
export const CODE_HIGHLIGHT_INPUT_RECHECK_MS = 120

export type CodeHighlightFn = (code: string, lang: string) => Promise<string>

export interface CodeHighlightTimers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

const defaultTimers: CodeHighlightTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>)
}

/** What the gate asks before starting a flight or applying a result. */
export interface CodeHighlightInputActivity {
  isActive(): boolean
}

export interface UserInputActivityTracker extends CodeHighlightInputActivity {
  /** A keydown; lone modifier presses do not count as entering text. */
  noteKeydown(key?: string): void
  noteBeforeInput(): void
  noteCompositionStart(): void
  noteCompositionEnd(): void
}

const MODIFIER_ONLY_KEYS = new Set([
  'Control',
  'Meta',
  'Shift',
  'Alt',
  'CapsLock'
])

/**
 * Pure activity tracker (clock injectable for tests): active while
 * an IME composition is open, or within `idleMs` of the last
 * keystroke / beforeinput / composition event.
 */
export function createUserInputActivityTracker(options?: {
  idleMs?: number
  now?: () => number
}): UserInputActivityTracker {
  const idleMs = options?.idleMs ?? CODE_HIGHLIGHT_INPUT_IDLE_MS
  const now = options?.now ?? (() => Date.now())
  let lastActivityAt: number | null = null
  let composing = false
  const note = (): void => {
    lastActivityAt = now()
  }
  return {
    isActive() {
      if (composing) return true
      return lastActivityAt !== null && now() - lastActivityAt < idleMs
    },
    noteKeydown(key) {
      if (key !== undefined && MODIFIER_ONLY_KEYS.has(key)) return
      note()
    },
    noteBeforeInput() {
      note()
    },
    noteCompositionStart() {
      composing = true
      note()
    },
    noteCompositionEnd() {
      composing = false
      note()
    }
  }
}

let sharedTracker: UserInputActivityTracker | null = null
let sharedTrackerInstalled = false

/**
 * The app-wide tracker the gates (and the caller's chunked
 * application) consult. Document listeners are installed exactly
 * once, on first use: keydown and beforeinput in the capture
 * phase (noted before any composer handler runs), plus
 * compositionstart/end so IME conversion blocks settling for its
 * whole duration. Outside a DOM (Node tests) it simply never
 * becomes active unless noted by hand.
 */
export function sharedUserInputActivity(): UserInputActivityTracker {
  sharedTracker ??= createUserInputActivityTracker()
  if (!sharedTrackerInstalled) {
    sharedTrackerInstalled = true
    const doc = (globalThis as { document?: Document }).document
    if (doc && typeof doc.addEventListener === 'function') {
      const tracker = sharedTracker
      doc.addEventListener(
        'keydown',
        (event) => tracker.noteKeydown((event as KeyboardEvent).key),
        { capture: true, passive: true }
      )
      doc.addEventListener('beforeinput', () => tracker.noteBeforeInput(), {
        capture: true,
        passive: true
      })
      doc.addEventListener(
        'compositionstart',
        () => tracker.noteCompositionStart(),
        { capture: true, passive: true }
      )
      doc.addEventListener(
        'compositionend',
        () => tracker.noteCompositionEnd(),
        { capture: true, passive: true }
      )
    }
  }
  return sharedTracker
}

/** Finished HTML by `lang\ncode`, shared across blocks and remounts. */
const sharedCache = new Map<string, string>()

function cacheKey(code: string, lang: string): string {
  return `${lang}\n${code}`
}

function cacheBytes(cache: Map<string, string>): number {
  let bytes = 0
  for (const [key, html] of cache) bytes += (key.length + html.length) * 2
  return bytes
}

function cacheRead(cache: Map<string, string>, key: string): string | undefined {
  const html = cache.get(key)
  if (html !== undefined) {
    // Refresh recency so history blocks still in view survive eviction.
    cache.delete(key)
    cache.set(key, html)
  }
  return html
}

function cacheWrite(
  cache: Map<string, string>,
  key: string,
  html: string,
  maxEntries: number,
  maxBytes: number
): void {
  if (!html) return
  cache.delete(key)
  cache.set(key, html)
  while (
    cache.size > maxEntries ||
    (cache.size > 1 && cacheBytes(cache) > maxBytes)
  ) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) return
    cache.delete(oldest)
  }
}

/** Settled HTML for unchanged code, or null while it still needs a flight. */
export function peekCodeHighlight(
  code: string,
  lang: string | null,
  cache: Map<string, string> = sharedCache
): string | null {
  if (!code || !lang) return null
  return cacheRead(cache, cacheKey(code, lang)) ?? null
}

/**
 * One highlight flight at a time across every block: shiki passes
 * are synchronous CPU, so a screenful of blocks settling together
 * (history load) queue FIFO behind the lock instead of freezing
 * the renderer in back-to-back passes, with a macrotask yield
 * between flights so input and paint can interleave. Orca's shared
 * scheduler slices one budget across blocks; whole-block passes
 * cannot slice, so they take turns.
 */
interface FlightWaiter {
  cancelled: boolean
  begin: () => void
}

let flightBusy = false
const flightWaiters: FlightWaiter[] = []

function pumpFlights(timers: CodeHighlightTimers): void {
  if (flightBusy) return
  while (flightWaiters.length > 0) {
    const waiter = flightWaiters.shift() as FlightWaiter
    if (waiter.cancelled) continue
    flightBusy = true
    timers.setTimeout(() => {
      if (waiter.cancelled) {
        flightBusy = false
        pumpFlights(timers)
        return
      }
      waiter.begin()
    }, 0)
    return
  }
}

export interface CodeHighlightGateOptions {
  highlight: CodeHighlightFn
  /** Shown HTML for the latest code; null means show the code plain. */
  onHtml: (html: string | null) => void
  /** Quiet window for a block first seen unchanged (static history). */
  quietMs?: number
  /** Quiet window once a block's code has changed (still generating). */
  changedQuietMs?: number
  /**
   * Owner text-entry activity; while active, flights do not start
   * and finished results (including cache hits) are not applied.
   * Defaults to the shared document tracker.
   */
  inputActivity?: CodeHighlightInputActivity
  /** Recheck cadence while deferred by active input. */
  inputRecheckMs?: number
  timers?: CodeHighlightTimers
  cache?: Map<string, string>
  cacheMaxEntries?: number
  cacheMaxBytes?: number
}

export interface CodeHighlightGate {
  update: (code: string, lang: string | null) => void
  dispose: () => void
}

/**
 * One block's highlight gate. `update` is called with the latest
 * code on every render; repeated updates with the same code are
 * no-ops, rapid distinct updates only re-arm the quiet timer, and
 * at most one highlight flight runs at a time (globally, see
 * above). A flight that resolves for superseded code is cached
 * (its HTML stays valid for that exact text) but never shown.
 */
export function createCodeHighlightGate(
  options: CodeHighlightGateOptions
): CodeHighlightGate {
  const timers = options.timers ?? defaultTimers
  const quietMs = options.quietMs ?? CODE_HIGHLIGHT_QUIET_MS
  const changedQuietMs = options.changedQuietMs ?? CODE_HIGHLIGHT_CHANGED_QUIET_MS
  const cache = options.cache ?? sharedCache
  const maxEntries = options.cacheMaxEntries ?? CODE_HIGHLIGHT_CACHE_MAX_ENTRIES
  const maxBytes = options.cacheMaxBytes ?? CODE_HIGHLIGHT_CACHE_MAX_BYTES
  const inputActivity = options.inputActivity ?? sharedUserInputActivity()
  const inputRecheckMs =
    options.inputRecheckMs ?? CODE_HIGHLIGHT_INPUT_RECHECK_MS

  let disposed = false
  let latestKey: string | null = null
  let latestCode = ''
  let latestLang: string | null = null
  let generation = 0
  let sightings = 0
  let quietElapsed = false
  let timer: unknown = null
  let inFlightKey: string | null = null
  let shownKey: string | null = null
  let queuedWaiter: FlightWaiter | null = null
  let holdsFlight = false
  let inputTimer: unknown = null
  /** Finished HTML waiting for an idle moment before it is shown. */
  let pendingShow: { key: string; generation: number; html: string } | null =
    null

  const clearTimer = (): void => {
    if (timer !== null) {
      timers.clearTimeout(timer)
      timer = null
    }
  }

  const inputActiveNow = (): boolean => {
    try {
      return inputActivity.isActive()
    } catch {
      return false
    }
  }

  const clearInputTimer = (): void => {
    if (inputTimer !== null) {
      timers.clearTimeout(inputTimer)
      inputTimer = null
    }
  }

  const armInputRecheck = (): void => {
    if (disposed || inputTimer !== null) return
    inputTimer = timers.setTimeout(onInputRecheck, inputRecheckMs)
  }

  const showPlain = (): void => {
    if (shownKey !== null) {
      shownKey = null
      options.onHtml(null)
    }
  }

  const show = (key: string, html: string): void => {
    shownKey = key
    options.onHtml(html)
  }

  const releaseFlight = (): void => {
    if (!holdsFlight) return
    holdsFlight = false
    flightBusy = false
    pumpFlights(timers)
  }

  const armQuiet = (): void => {
    clearTimer()
    quietElapsed = false
    const wait = sightings >= 2 ? changedQuietMs : quietMs
    timer = timers.setTimeout(onQuiet, wait)
  }

  function applyPendingShow(): void {
    const pending = pendingShow
    if (!pending) return
    if (pending.generation !== generation || pending.key !== latestKey) {
      pendingShow = null
      return
    }
    if (inputActiveNow()) {
      armInputRecheck()
      return
    }
    pendingShow = null
    if (shownKey !== pending.key) show(pending.key, pending.html)
  }

  function onInputRecheck(): void {
    inputTimer = null
    if (disposed) return
    if (pendingShow !== null) {
      applyPendingShow()
      return
    }
    requestFlight()
  }

  const beginFlight = (): void => {
    if (disposed || latestKey === null || latestLang === null) {
      releaseFlight()
      return
    }
    // The global pump may start this flight after the owner resumed
    // typing since queueing; hand the flight back and retry at idle
    // instead of converting (or applying a cache hit) under the keys.
    if (inputActiveNow()) {
      armInputRecheck()
      releaseFlight()
      return
    }
    const hit = cacheRead(cache, latestKey)
    if (hit !== undefined) {
      if (shownKey !== latestKey) show(latestKey, hit)
      releaseFlight()
      return
    }
    const key = latestKey
    const code = latestCode
    const lang = latestLang
    const flightGeneration = generation
    inFlightKey = key
    const finish = (html: string | null): void => {
      inFlightKey = null
      if (html) cacheWrite(cache, key, html, maxEntries, maxBytes)
      releaseFlight()
      if (disposed) return
      if (flightGeneration !== generation || key !== latestKey) {
        requestFlight()
        return
      }
      // Failure for the latest code stays plain; only a distinct
      // later update retries (via its own quiet window).
      if (html) {
        // Typing resumed while the flight ran: the HTML is already
        // cached, but applying it waits for an idle moment.
        if (inputActiveNow()) {
          pendingShow = { key, generation: flightGeneration, html }
          armInputRecheck()
          return
        }
        show(key, html)
      }
    }
    let flight: Promise<string>
    try {
      flight = Promise.resolve(options.highlight(code, lang))
    } catch (error) {
      flight = Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    flight.then(finish, () => finish(null))
  }

  const requestFlight = (): void => {
    if (disposed || inFlightKey !== null || queuedWaiter !== null) return
    if (!quietElapsed || latestKey === null || latestLang === null) return
    if (inputActiveNow()) {
      armInputRecheck()
      return
    }
    const hit = cacheRead(cache, latestKey)
    if (hit !== undefined) {
      if (shownKey !== latestKey) show(latestKey, hit)
      return
    }
    const waiter: FlightWaiter = {
      cancelled: false,
      begin: () => {
        queuedWaiter = null
        holdsFlight = true
        beginFlight()
      }
    }
    if (!flightBusy && flightWaiters.length === 0) {
      flightBusy = true
      waiter.begin()
      return
    }
    queuedWaiter = waiter
    flightWaiters.push(waiter)
  }

  function onQuiet(): void {
    timer = null
    quietElapsed = true
    requestFlight()
  }

  return {
    update(code, lang) {
      if (disposed) return
      const key = code && lang ? cacheKey(code, lang) : null
      if (key === latestKey) return
      generation++
      // A deferred application belonged to the superseded code.
      pendingShow = null
      if (key !== null) sightings++
      latestKey = key
      latestCode = code
      latestLang = lang
      if (key === null) {
        clearTimer()
        quietElapsed = false
        showPlain()
        return
      }
      const hit = cacheRead(cache, key)
      if (hit !== undefined) {
        clearTimer()
        quietElapsed = true
        if (inputActiveNow()) {
          pendingShow = { key, generation, html: hit }
          armInputRecheck()
          return
        }
        show(key, hit)
        return
      }
      showPlain()
      armQuiet()
    },
    dispose() {
      disposed = true
      clearTimer()
      clearInputTimer()
      pendingShow = null
      if (queuedWaiter !== null) {
        queuedWaiter.cancelled = true
        queuedWaiter = null
      }
      releaseFlight()
    }
  }
}
