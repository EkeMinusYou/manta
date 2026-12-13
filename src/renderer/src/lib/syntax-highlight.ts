/**
 * Syntax highlighting for chat code blocks (batch F, Orca's
 * NativeChatCodeBlock over its syntax-highlighting lib): shiki with
 * the two GitHub themes, emitted as CSS variables (defaultColor:
 * false) so the app's own `.dark` class picks the theme — the same
 * dual-theme trick Orca's highlighted code uses.
 *
 * #144: shiki initialization and conversion run in a dedicated Web
 * Worker (syntax-highlight-worker.ts), never on the UI thread. The
 * #143 measurement showed the first whole-block pass (highlighter
 * creation plus codeToHtml for a 400-line / ~33k-char block) blocking
 * the renderer for hundreds of milliseconds while the owner was
 * typing — keystrokes, IME conversion and independent timers all
 * stalled behind it. The worker absorbs that cost on its own
 * thread; this module only sends the code over and receives HTML.
 *
 * There is deliberately NO main-thread fallback: if the worker
 * cannot be created or fails, `highlightCode` rejects and the
 * caller keeps showing the plain code (readable and copyable)
 * instead of paying a heavy synchronous conversion on the UI
 * thread. Importing shiki here would also pull the whole grammar
 * bundle into the UI chunk; only the worker entry imports it.
 */

/** Languages bundled into the highlight worker. */
export const SYNTAX_HIGHLIGHT_LANGUAGES = [
  'typescript',
  'tsx',
  'javascript',
  'jsx',
  'json',
  'bash',
  'python',
  'rust',
  'go',
  'swift',
  'kotlin',
  'java',
  'c',
  'cpp',
  'csharp',
  'ruby',
  'php',
  'html',
  'css',
  'scss',
  'yaml',
  'toml',
  'markdown',
  'sql',
  'diff',
  'dockerfile',
  'xml'
] as const

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  'c++': 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  py: 'python',
  rs: 'rust',
  kt: 'kotlin'
}

/** The bundled language for a fence info string, or null to render plain. */
export function normalizeLanguage(raw: string | undefined): string | null {
  if (!raw) return null
  const key = raw.toLowerCase()
  const lang = LANGUAGE_ALIASES[key] ?? key
  return (SYNTAX_HIGHLIGHT_LANGUAGES as readonly string[]).includes(lang)
    ? lang
    : null
}

/** Request/response wire shape shared with syntax-highlight-worker.ts. */
export interface HighlightWorkerRequest {
  id: number
  code: string
  lang: string
}

export interface HighlightWorkerResponse {
  id: number
  ok: boolean
  html?: string
  error?: string
}

/** The slice of the Worker API the client needs (fakes satisfy it in tests). */
export interface HighlightWorkerLike {
  postMessage(message: HighlightWorkerRequest): void
  terminate(): void
  addEventListener(
    type: 'message',
    listener: (event: { data: HighlightWorkerResponse }) => void
  ): void
  addEventListener(type: 'error' | 'messageerror', listener: () => void): void
}

export type HighlightWorkerFactory = () => HighlightWorkerLike

export interface HighlightWorkerClient {
  highlight(code: string, lang: string): Promise<string>
  dispose(): void
}

/**
 * A small request/response client over one dedicated worker.
 * The worker is created lazily through the factory on the first
 * highlight and reused. Any failure — the factory throwing, the
 * worker reporting an error, or an error response — rejects the
 * pending calls, terminates the worker and latches the client into
 * its failed state: later calls reject immediately without
 * retrying creation, so a broken worker degrades to plain code
 * instead of spawning a fresh worker (and its script load) per
 * block. No code path falls back to synchronous highlighting.
 */
export function createHighlightWorkerClient(
  createWorker: HighlightWorkerFactory
): HighlightWorkerClient {
  let worker: HighlightWorkerLike | null = null
  let failed = false
  let disposed = false
  let nextId = 0
  const pending = new Map<
    number,
    { resolve: (html: string) => void; reject: (error: Error) => void }
  >()

  const asError = (error: unknown): Error =>
    error instanceof Error ? error : new Error(String(error))

  const failAll = (error: Error): void => {
    failed = true
    const waiters = [...pending.values()]
    pending.clear()
    for (const waiter of waiters) waiter.reject(error)
    if (worker !== null) {
      try {
        worker.terminate()
      } catch {
        // Terminating a broken worker must not mask the failure.
      }
      worker = null
    }
  }

  const ensureWorker = (): HighlightWorkerLike => {
    if (disposed) throw new Error('highlight worker client disposed')
    if (failed) throw new Error('highlight worker unavailable')
    if (worker !== null) return worker
    let created: HighlightWorkerLike
    try {
      created = createWorker()
    } catch (error) {
      failed = true
      throw asError(error)
    }
    worker = created
    created.addEventListener('message', (event) => {
      const data = event.data
      if (!data || typeof data.id !== 'number') return
      const waiter = pending.get(data.id)
      if (!waiter) return
      pending.delete(data.id)
      if (data.ok && typeof data.html === 'string') {
        waiter.resolve(data.html)
      } else {
        waiter.reject(new Error(data.error || 'highlight failed'))
      }
    })
    const onWorkerError = (): void => {
      failAll(new Error('highlight worker failed'))
    }
    created.addEventListener('error', onWorkerError)
    created.addEventListener('messageerror', onWorkerError)
    return created
  }

  return {
    highlight(code, lang) {
      let target: HighlightWorkerLike
      try {
        target = ensureWorker()
      } catch (error) {
        return Promise.reject(asError(error))
      }
      const id = ++nextId
      return new Promise<string>((resolve, reject) => {
        pending.set(id, { resolve, reject })
        try {
          target.postMessage({ id, code, lang })
        } catch (error) {
          pending.delete(id)
          failAll(asError(error))
          reject(asError(error))
        }
      })
    },
    dispose() {
      disposed = true
      failAll(new Error('highlight worker disposed'))
    }
  }
}

let defaultClient: HighlightWorkerClient | null = null

function createDefaultWorker(): HighlightWorkerLike {
  if (typeof Worker === 'undefined') {
    throw new Error('Web Worker unavailable')
  }
  return new Worker(new URL('./syntax-highlight-worker.ts', import.meta.url), {
    type: 'module'
  }) as unknown as HighlightWorkerLike
}

/**
 * Highlight one block to HTML with --shiki-light/--shiki-dark spans,
 * converting in the dedicated worker thread. Rejects when no worker
 * is available or the worker fails — callers render plain code in
 * that case and never convert synchronously on the UI thread.
 */
export function highlightCode(code: string, lang: string): Promise<string> {
  defaultClient ??= createHighlightWorkerClient(createDefaultWorker)
  return defaultClient.highlight(code, lang)
}

/**
 * Splitting highlighted HTML for progressive rendering (#144):
 * shiki emits one `<span class="line">` per source line inside a
 * single `<pre><code>`, with tokens already split per line (a
 * multi-line string or block comment becomes one closed span set
 * per line), so the whole-block HTML can be cut at line boundaries
 * without disturbing the syntax context the worker computed.
 * Anything that does not match that exact shape yields null and
 * the caller renders the HTML whole, as before.
 */
export interface HighlightedHtmlParts {
  /** Everything before the first line span (`<pre …><code>`). */
  prefix: string
  /** One entry per source line, each a complete line span. */
  lines: string[]
  suffix: string
}

const LINE_SPAN_PREFIX = '<span class="line"'
const HTML_SUFFIX = '</code></pre>'

export function splitHighlightedHtml(html: string): HighlightedHtmlParts | null {
  if (!html.endsWith(HTML_SUFFIX)) return null
  const first = html.indexOf(LINE_SPAN_PREFIX)
  if (first <= 0) return null
  const prefix = html.slice(0, first)
  if (!prefix.startsWith('<pre') || !prefix.endsWith('<code>')) return null
  const body = html.slice(first, html.length - HTML_SUFFIX.length)
  const lines = body.split('\n')
  if (lines.some((line) => !line.startsWith(LINE_SPAN_PREFIX))) return null
  return { prefix, lines, suffix: HTML_SUFFIX }
}

/** Whole-block HTML at or above this many lines is applied in slices. */
export const HIGHLIGHT_CHUNK_MIN_LINES = 120
/** Lines per applied slice; each slice yields a frame before the next. */
export const HIGHLIGHT_CHUNK_LINES = 40

export interface HighlightedChunkPlan {
  /** Complete `<pre><code>…</code></pre>` fragments, in line order. */
  chunks: string[]
  linesPerChunk: number
  totalLines: number
}

/**
 * Plan the progressive application of a finished highlight: chunk
 * fragments of `linesPerChunk` lines for blocks of at least
 * `minLines` lines whose shiki line count still matches the exact
 * code (so empty lines and a trailing newline keep their places).
 * Returns null for anything that should render whole — short
 * blocks, unrecognized HTML shapes, or a line-count mismatch.
 */
export function planHighlightedChunks(
  html: string,
  code: string,
  options?: { minLines?: number; linesPerChunk?: number }
): HighlightedChunkPlan | null {
  const parts = splitHighlightedHtml(html)
  if (!parts) return null
  if (parts.lines.length !== code.split('\n').length) return null
  const minLines = options?.minLines ?? HIGHLIGHT_CHUNK_MIN_LINES
  if (parts.lines.length < minLines) return null
  const linesPerChunk = Math.max(
    1,
    options?.linesPerChunk ?? HIGHLIGHT_CHUNK_LINES
  )
  const chunks: string[] = []
  for (let at = 0; at < parts.lines.length; at += linesPerChunk) {
    chunks.push(
      parts.prefix +
        parts.lines.slice(at, at + linesPerChunk).join('\n') +
        parts.suffix
    )
  }
  return { chunks, linesPerChunk, totalLines: parts.lines.length }
}
