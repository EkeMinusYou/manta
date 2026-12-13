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
 */

export const CODE_HIGHLIGHT_QUIET_MS = 300
export const CODE_HIGHLIGHT_CHANGED_QUIET_MS = 1000
export const CODE_HIGHLIGHT_CACHE_MAX_ENTRIES = 48
export const CODE_HIGHLIGHT_CACHE_MAX_BYTES = 8 * 1024 * 1024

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

  const clearTimer = (): void => {
    if (timer !== null) {
      timers.clearTimeout(timer)
      timer = null
    }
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

  const beginFlight = (): void => {
    if (disposed || latestKey === null || latestLang === null) {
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
      if (html) show(key, html)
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
        show(key, hit)
        return
      }
      showPlain()
      armQuiet()
    },
    dispose() {
      disposed = true
      clearTimer()
      if (queuedWaiter !== null) {
        queuedWaiter.cancelled = true
        queuedWaiter = null
      }
      releaseFlight()
    }
  }
}
