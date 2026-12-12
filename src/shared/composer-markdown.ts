/**
 * Composer live-Markdown line syntax (batch AM — the line model
 * behind the composer's decoration backdrop, following Orca's
 * native-chat-composer-markdown-syntax.ts; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 *
 * Orca reads the draft with a Markdown parser and decorates the
 * ProseMirror document: headings, quote lines, rules, list markers,
 * task boxes, code fences, and the inline marks (strong, emphasis,
 * strike, code). Manta's composers are plain textareas — the text
 * itself must stay exactly where the caret model puts it — so this
 * module reduces the same reading to a per-line model the renderer
 * paints on a backdrop behind the (transparent-text) textarea:
 *
 * - every line gets a style (heading level, quote, rule, code, fence);
 * - a line's marker (the `###`, the `>`, the bullet, the task box)
 *   gets its own span, painted faint — Orca hides markers off the
 *   caret line, which a textarea cannot do without breaking caret
 *   mapping, so Manta paints them faint instead (BENCHMARK §38);
 * - inline marks carry their delimiter lengths so the renderer can
 *   paint delimiters faint and the content styled.
 *
 * The parser is line-based and dependency-free. It deliberately
 * covers the constructs Orca's composer decorates; anything else
 * stays plain, which is also Orca's fallback for unparseable drafts.
 */

export type ComposerLineStyle =
  | 'plain'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'quote'
  | 'rule'
  | 'code'
  | 'fence'

export type ComposerMarkKind = 'strong' | 'emphasis' | 'strike' | 'code'

export interface ComposerMark {
  /** Span start, delimiters included. */
  from: number
  /** Span end (exclusive), delimiters included. */
  to: number
  /** Opening delimiter length. */
  open: number
  /** Closing delimiter length. */
  close: number
  kind: ComposerMarkKind
}

export interface ComposerLine {
  style: ComposerLineStyle
  /** Marker span (heading #'s, quote `>`, bullet, task box), if any. */
  marker?: { from: number; to: number }
  /** For task lines: whether the box is checked. */
  taskChecked?: boolean
  marks: ComposerMark[]
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const HEADING = /^(\s{0,3})(#{1,6})(\s|$)/
const QUOTE = /^(\s{0,3})(>)( ?)/ 
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const BULLET = /^(\s*)([-*+])(\s+)/
const ORDERED = /^(\s*)(\d{1,9}[.)])(\s+)/
const TASK = /^\[([ xX])\](\s+)/

/** Inline marks on one line, code spans first (nothing nests in code). */
export function composerInlineMarks(line: string): ComposerMark[] {
  const marks: ComposerMark[] = []
  let i = 0
  const push = (from: number, to: number, open: number, close: number, kind: ComposerMarkKind) => {
    marks.push({ from, to, open, close, kind })
  }
  while (i < line.length) {
    const ch = line[i] ?? ''
    if (ch === '`') {
      const run = /^`+/.exec(line.slice(i))?.[0] ?? '`'
      const closer = line.indexOf(run, i + run.length)
      if (closer >= 0) {
        push(i, closer + run.length, run.length, run.length, 'code')
        i = closer + run.length
        continue
      }
      i += run.length
      continue
    }
    if ((ch === '*' || ch === '_') && line[i + 1] === ch) {
      const delim = ch + ch
      const closer = line.indexOf(delim, i + 2)
      if (closer > i + 2) {
        push(i, closer + 2, 2, 2, 'strong')
        i = closer + 2
        continue
      }
      i += 2
      continue
    }
    if (ch === '~' && line[i + 1] === '~') {
      const closer = line.indexOf('~~', i + 2)
      if (closer > i + 2) {
        push(i, closer + 2, 2, 2, 'strike')
        i = closer + 2
        continue
      }
      i += 2
      continue
    }
    if (ch === '*' || ch === '_') {
      // A single underscore inside a word is not emphasis (mdast agrees).
      if (ch === '_' && i > 0 && /[A-Za-z0-9]/.test(line[i - 1] ?? '')) {
        i += 1
        continue
      }
      const closer = line.indexOf(ch, i + 1)
      if (closer > i + 1) {
        push(i, closer + 1, 1, 1, 'emphasis')
        i = closer + 1
        continue
      }
      i += 1
      continue
    }
    i += 1
  }
  return marks
}

/**
 * A live IME composition (issue #62): the text exactly as the
 * textarea's DOM holds it while a conversion is in flight, plus the
 * range being composed, in the normalized text's offsets. The
 * renderer paints this on the backdrop (with the composing segment
 * underlined) instead of swapping the backdrop off and the
 * textarea's own text on for the duration of every conversion —
 * that swap was the blink: the quote bar, the faint quote text and
 * the heading sizes vanished and returned on each conversion cycle.
 */
export interface ComposerLiveComposition {
  /** The draft text as the DOM holds it, line endings normalized. */
  text: string
  /** Composing range start (normalized offset into `text`). */
  from: number
  /** Composing range end, exclusive (normalized offset). */
  to: number
}

/**
 * Map a raw textarea index (the DOM value's coordinates, CRLF kept)
 * to its index in the line-ending-normalized text the line model
 * uses. Only a CRLF pair shrinks (2 -> 1); a lone CR becomes LF at
 * the same length. A caret between CR and LF maps after the CR's LF.
 */
function normalizedComposerIndex(text: string, rawIndex: number): number {
  const end = Math.max(0, Math.min(rawIndex, text.length))
  let removed = 0
  for (let i = 0; i < end; i += 1) {
    if (text[i] === '\r' && text[i + 1] === '\n' && i + 1 < end) removed += 1
  }
  return end - removed
}

/**
 * Post-input DOM snapshot. The end of the composition can differ
 * from selectionEnd when the IME moves the caret within the preedit.
 */
export function composerLiveComposition(
  text: string,
  compositionEnd: number | null,
  dataLength: number
): ComposerLiveComposition {
  const normalized = text.replace(/\r\n?/g, '\n')
  const to = Math.min(
    normalizedComposerIndex(text, compositionEnd ?? text.length),
    normalized.length
  )
  const span = Math.max(0, dataLength)
  return { text: normalized, from: Math.max(0, to - span), to }
}

/**
 * The part of a live composition that intersects one backdrop line,
 * in line-local offsets — or undefined when the composition does
 * not touch the line at all.
 *
 * The backdrop used to pass every line a range clamped only from
 * below (`from` at 0, `to` still in whole-text offsets): a line
 * above the conversion received `{from: 0, to: 残り全体}` with a
 * fresh `to` on every keystroke, so the memoized line re-rendered
 * for every preceding line on every IME key — 8,669 renders over
 * 24 keys of a 360-line draft (#92 follow-up). Orca maps its
 * decorations per line the same way: only lines the range actually
 * intersects carry a segment, clamped to the line's own bounds.
 * Lines before, after, or merely touching the range at a boundary
 * get undefined, so their memoized painting is untouched.
 * Offsets are the normalized text's (see ComposerLiveComposition);
 * `lineStart` is the line's start offset in that text and
 * `lineLength` excludes the following newline.
 */
export function composerComposingInLine(
  lineStart: number,
  lineLength: number,
  composing: { from: number; to: number } | null | undefined
): { from: number; to: number } | undefined {
  if (!composing) return undefined
  const from = Math.max(composing.from, lineStart) - lineStart
  const to = Math.min(composing.to, lineStart + lineLength) - lineStart
  return to > from ? { from, to } : undefined
}

/** The full line model for a draft, fences tracked across lines. */
export function composerLines(text: string): ComposerLine[] {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: ComposerLine[] = []
  let inFence = false
  for (const line of rawLines) {
    if (FENCE.test(line)) {
      out.push({ style: 'fence', marks: [] })
      inFence = !inFence
      continue
    }
    if (inFence) {
      out.push({ style: 'code', marks: [] })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      const level = Math.min(heading[2]?.length ?? 1, 3)
      const from = heading[1]?.length ?? 0
      out.push({
        style: `heading${level}` as ComposerLineStyle,
        marker: { from, to: from + (heading[2]?.length ?? 0) + 1 },
        marks: composerInlineMarks(line)
      })
      continue
    }
    if (RULE.test(line)) {
      out.push({ style: 'rule', marks: [] })
      continue
    }
    const quote = QUOTE.exec(line)
    if (quote) {
      const from = quote[1]?.length ?? 0
      out.push({
        style: 'quote',
        marker: { from, to: from + 1 + (quote[3] === ' ' ? 1 : 0) },
        marks: composerInlineMarks(line)
      })
      continue
    }
    const bullet = BULLET.exec(line) ?? ORDERED.exec(line)
    if (bullet) {
      const from = bullet[1]?.length ?? 0
      const markerEnd = from + (bullet[2]?.length ?? 0)
      const afterMarker = line.slice(markerEnd + (bullet[3]?.length ?? 0))
      const task = BULLET.test(line) ? TASK.exec(afterMarker) : null
      if (task) {
        const taskStart = markerEnd + (bullet[3]?.length ?? 0)
        out.push({
          style: 'plain',
          marker: { from, to: taskStart + 3 },
          taskChecked: (task[1] ?? ' ') !== ' ',
          marks: composerInlineMarks(line)
        })
        continue
      }
      out.push({
        style: 'plain',
        marker: { from, to: markerEnd },
        marks: composerInlineMarks(line)
      })
      continue
    }
    out.push({ style: 'plain', marks: composerInlineMarks(line) })
  }
  return out
}
