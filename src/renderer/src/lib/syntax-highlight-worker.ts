/**
 * Dedicated Web Worker entry for syntax highlighting (#144).
 *
 * Shiki initialization (grammar/theme loading) and whole-block
 * conversion run here, on a separate thread, so neither can block
 * the renderer UI while the owner types. The main-thread client in
 * syntax-highlight.ts owns the Worker object and forwards
 * {id, code, lang} requests; this entry replies with the finished
 * dual-theme HTML (or a structured error) per id. The highlighter
 * is created once, lazily on the first request, and shared.
 *
 * Importing this module outside a worker (Node tests exercise
 * `highlightCodeWithShiki` directly) must be inert: the message
 * wiring is installed only when the global scope looks like a
 * DedicatedWorkerGlobalScope (a message port, and no `document`).
 */
import { createHighlighter, type Highlighter } from 'shiki'
import { SYNTAX_HIGHLIGHT_LANGUAGES } from './syntax-highlight'

let highlighterPromise: Promise<Highlighter> | null = null

function loadHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= createHighlighter({
    themes: ['github-light', 'github-dark'],
    langs: [...SYNTAX_HIGHLIGHT_LANGUAGES]
  })
  return highlighterPromise
}

/** Highlight one block with the shared worker-thread highlighter. */
export async function highlightCodeWithShiki(
  code: string,
  lang: string
): Promise<string> {
  const highlighter = await loadHighlighter()
  return highlighter.codeToHtml(code, {
    lang,
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: false
  })
}

export interface SyntaxHighlightWorkerRequest {
  id: number
  code: string
  lang: string
}

export interface SyntaxHighlightWorkerResponse {
  id: number
  ok: boolean
  html?: string
  error?: string
}

interface WorkerScopeLike {
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent<SyntaxHighlightWorkerRequest>) => void
  ): void
  postMessage(message: SyntaxHighlightWorkerResponse): void
}

const scope = globalThis as unknown as Partial<WorkerScopeLike> & {
  document?: unknown
}

if (
  typeof scope.addEventListener === 'function' &&
  typeof scope.postMessage === 'function' &&
  typeof scope.document === 'undefined'
) {
  const workerScope = scope as WorkerScopeLike
  workerScope.addEventListener('message', (event) => {
    const data = event.data
    if (!data || typeof data.id !== 'number') return
    const { id } = data
    void highlightCodeWithShiki(String(data.code ?? ''), String(data.lang ?? '')).then(
      (html) => workerScope.postMessage({ id, ok: true, html }),
      (error: unknown) =>
        workerScope.postMessage({
          id,
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        })
    )
  })
}
