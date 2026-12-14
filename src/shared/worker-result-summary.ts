/**
 * List-boundary summaries for worker result bodies (#156).
 *
 * The screen's list IPCs (`workers:list`, `workers:listWorkers`)
 * carry every dispatch's result text, so one bot's history could
 * ship megabytes of already-finished prose on every refresh. The
 * list views only ever read a dispatch's brief (`task`), status,
 * failure headline and identity fields from those payloads — the
 * full result is detail, fetched on demand (`workers:read` for a
 * worker's conversation, `workers:progress` for one dispatch).
 *
 * This module is that boundary's only transform: a pure copy that
 * cuts `resultText`/`result` to a short grapheme-safe summary and
 * flags the cut via the dedicated `resultSummarized` — never via
 * `resultTruncated`, which stays the display-cap fact from main
 * (the two must not be conflated: a list copy of a 10k result is
 * summarized but was never display-capped). It never mutates its input
 * (the manager's records and the renderer copies already held keep
 * their full text), never touches the brief, failure fields,
 * counts or any other field, and is applied ONLY at the list IPC
 * handlers in main/index.ts — the CLI/API path
 * (orchestration-server `worker.list`) keeps the full payload.
 */

/** Summary length in graphemes (Orca's 280-character list bound). */
export const WORKER_RESULT_SUMMARY_GRAPHEMES = 280

/** The result-bearing fields of a dispatch summary, structurally. */
export interface DispatchResultLike {
  result?: string
  resultText?: string
  resultTruncated?: boolean
  /** Set only on copies that crossed the list boundary (see header). */
  resultSummarized?: boolean
}

/** A worker summary carrying its most recent task, structurally. */
export interface WorkerLastTaskLike {
  lastTask?: DispatchResultLike | undefined
}

let segmenter: Intl.Segmenter | null | undefined

function graphemeSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null
  }
  return segmenter
}

/** Marks/ZWJ/selectors that can join a neighbour into one grapheme. */
const JOINING_HEAD = /[\p{M}‍️⃣]/u

/** Numeric joining checks (astral planes, Hangul jamo syllables). */
function hasJoiningCodePoint(chars: readonly string[]): boolean {
  for (const ch of chars) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp > 0xffff) return true // astral: emoji/flags/modifiers live here
    if (
      (cp >= 0x1160 && cp <= 0x11ff) || // Hangul jamo join syllables
      (cp >= 0xa960 && cp <= 0xa97c) ||
      (cp >= 0xd7b0 && cp <= 0xd7fb)
    ) {
      return true
    }
  }
  return JOINING_HEAD.test(chars.join(''))
}

/**
 * `text` cut to a summary of at most `max` graphemes (the ellipsis
 * included in the bound), or the text itself when it already fits.
 * The cut never splits a grapheme cluster — a joined emoji or a
 * combining sequence at the boundary stays whole, as does none of
 * the text past it. Only the head of a long text is scanned, so a
 * 20k-character result costs a bounded scan, not a full one:
 * a text whose code-unit length fits the bound needs no scan at
 * all, and a head of plain single-code-point characters (the
 * common Japanese/ASCII/CJK case) is cut by code point, falling
 * back to grapheme segmentation the moment a joining character
 * (combining mark, ZWJ emoji, flag, jamo…) appears in the head.
 */
export function summarizeResultText(
  text: string,
  max: number = WORKER_RESULT_SUMMARY_GRAPHEMES
): string {
  if (max <= 0) return ''
  if (text.length <= max) return text
  // Collect only the first max+1 code points, then judge the head
  // as a whole: one joining character anywhere in it sends the
  // text down the grapheme path below.
  const headChars: string[] = []
  for (const ch of text) {
    headChars.push(ch)
    if (headChars.length > max) break
  }
  if (headChars.length > max && !hasJoiningCodePoint(headChars)) {
    return `${headChars.slice(0, max - 1).join('')}…`
  }
  // The head turned complex (or ran out) before the bound: decide
  // by grapheme, still only scanning as far as the bound.
  const seg = graphemeSegmenter()
  const parts: string[] = []
  let seen = 0
  const visit = (part: string): boolean => {
    seen += 1
    if (seen > max) return false
    if (seen < max) parts.push(part)
    return true
  }
  if (seg) {
    for (const piece of seg.segment(text)) {
      if (!visit(piece.segment)) break
    }
  } else {
    for (const piece of Array.from(text)) {
      if (!visit(piece)) break
    }
  }
  if (seen <= max) return text
  return `${parts.join('')}…`
}

/**
 * A copy of one dispatch summary for a list payload: `result` and
 * `resultText` summarized and `resultSummarized` set when the
 * summary cut either. `resultTruncated` is carried over untouched
 * — it remains the display-cap fact, so a dispatch can be both
 * summarized (list copy) and display-capped (over the cap), and a
 * detail read that returns the full display text clears only the
 * summary flag. Returns the input itself when nothing was cut, and
 * never mutates it — every other field (brief, failure
 * headline/kind, result file, session stamps) passes through.
 */
export function summarizeDispatchForList<T extends DispatchResultLike>(dispatch: T): T {
  let cut = false
  let result = dispatch.result
  let resultText = dispatch.resultText
  if (typeof result === 'string' && typeof resultText === 'string' && result === resultText) {
    // Inline results carry the same body in both fields; summarize
    // the shared string once instead of scanning it twice.
    const summarized = summarizeResultText(result)
    if (summarized !== result) cut = true
    result = summarized
    resultText = summarized
  } else {
    if (typeof result === 'string') {
      const summarized = summarizeResultText(result)
      if (summarized !== result) cut = true
      result = summarized
    }
    if (typeof resultText === 'string') {
      const summarized = summarizeResultText(resultText)
      if (summarized !== resultText) cut = true
      resultText = summarized
    }
  }
  if (result === dispatch.result && resultText === dispatch.resultText) return dispatch
  return { ...dispatch, result, resultText, resultSummarized: true }
}

/** Every dispatch in a list payload, summarized (length unchanged). */
export function summarizeDispatchesForList<T extends DispatchResultLike>(dispatches: readonly T[]): T[] {
  return dispatches.map((dispatch) => summarizeDispatchForList(dispatch))
}

/**
 * A copy of one worker summary for a list payload: only its
 * `lastTask`'s result bodies are summarized. The worker's own
 * fields — task count, reuse judgement, approval mode, resumable
 * task — are carried over untouched, as is the brief the panel
 * search matches on. A worker with no task is returned as-is.
 */
export function summarizeWorkerForList<T extends WorkerLastTaskLike>(worker: T): T {
  if (!worker.lastTask) return worker
  const lastTask = summarizeDispatchForList(worker.lastTask)
  if (lastTask === worker.lastTask) return worker
  return { ...worker, lastTask }
}

/** Every worker in a list payload, summarized (length unchanged). */
export function summarizeWorkersForList<T extends WorkerLastTaskLike>(workers: readonly T[]): T[] {
  return workers.map((worker) => summarizeWorkerForList(worker))
}
