import { memo, useEffect, useState } from 'react'
import { Paperclip, Reply } from 'lucide-react'
import {
  composerComposingInLine,
  composerLines,
  type ComposerLine
} from '@shared/composer-markdown'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'

/**
 * The composer's Markdown input rules (batch R; Orca's §4
 * `composerMarkdown`): Cmd+B / Cmd+I wrap the selection in ** / *,
 * and Enter inside a list line continues the list (an empty list
 * line ends it). Returns true when the key was consumed — the
 * caller then skips its own Enter handling (the send). Callers gate
 * on the setting and on IME composition, as their handlers do.
 */
export function applyComposerMarkdownKey(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  setValue: (next: string) => void
): boolean {
  const el = event.currentTarget
  const start = el.selectionStart ?? value.length
  const end = el.selectionEnd ?? start
  if (
    (event.metaKey && event.key === 'b') ||
    ((event.metaKey || event.ctrlKey) && event.key === 'i')
  ) {
    event.preventDefault()
    const marker = event.key === 'b' ? '**' : '*'
    setValue(
      value.slice(0, start) + marker + value.slice(start, end) + marker + value.slice(end)
    )
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + marker.length, end + marker.length)
    })
    return true
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1
    const line = value.slice(lineStart, start)
    const listMatch = /^(\s*)([-*]|\d+\.)(\s+)(.*)$/.exec(line)
    if (listMatch) {
      event.preventDefault()
      const [, indent, bullet, , rest] = listMatch
      if (!rest.trim()) {
        // An empty list line ends the list: the marker goes away.
        setValue(value.slice(0, lineStart) + value.slice(start))
        requestAnimationFrame(() => {
          el.focus()
          el.setSelectionRange(lineStart, lineStart)
        })
        return true
      }
      const nextBullet = /^\d+\.$/.test(bullet)
        ? `${Number.parseInt(bullet, 10) + 1}.`
        : bullet
      const insert = `\n${indent}${nextBullet} `
      setValue(value.slice(0, start) + insert + value.slice(end))
      requestAnimationFrame(() => {
        el.focus()
        const caret = start + insert.length
        el.setSelectionRange(caret, caret)
      })
      return true
    }
  }
  return false
}

/**
 * The drop affordance shown while a file drag hovers a conversation
 * surface (batch Y): Orca's native-chat drop overlay — a dashed
 * card centered over the pane, pointer-transparent so the drag
 * never interacts with it.
 */
export function DropAttachOverlay(): React.JSX.Element {
  return (
    <div className="drop-overlay pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-chat-canvas/80">
      <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-foreground/30 bg-card px-8 py-5 text-center shadow-md">
        <span className="mb-1 flex size-9 items-center justify-center rounded-full bg-foreground/10">
          <Paperclip className="size-4" />
        </span>
        <span className="text-sm font-medium">{translate('ドロップして添付')}</span>
        <span className="text-xs text-muted-foreground">
          {translate('ファイルはコピーされ、メッセージに添付されます')}
        </span>
      </div>
    </div>
  )
}

/**
 * The composer's live-Markdown backdrop (batch AM): Orca decorates
 * the draft in its ProseMirror composer — headings grow, quote
 * lines gain a bar and mute, marks style with faint delimiters,
 * fences read as code. Manta's composers are textareas, whose caret
 * model forbids touching the text layout, so the same reading
 * (shared/composer-markdown) is painted on a backdrop behind the
 * textarea and the textarea's own text goes transparent. Two
 * adaptations, both forced by the textarea (BENCHMARK §38): markers
 * stay visible but faint (Orca hides them off the caret line, which
 * would shift glyphs against the caret), and a quote line's text is
 * not indented (the bar rides in the padding gutter instead), so
 * the caret always sits exactly on the glyph it edits.
 *
 * The caller mirrors the textarea's text metrics in
 * `metricsClassName` and syncs scroll through `innerRef`.
 *
 * Issue #62: the backdrop used to hide while an IME composition
 * was live, with the textarea's own (opaque) text showing instead.
 * Every Japanese conversion therefore swapped the whole draft's
 * painting twice — the quote bar and faint quote text vanished,
 * headings shrank, then it all snapped back — which read as the
 * quote part blinking while typing. Orca's editor never swaps
 * layers (its decorations stay up through a composition), and the
 * backdrop can do the same: while composing, the caller passes the
 * live composition (shared/composer-markdown's
 * ComposerLiveComposition — the DOM text as it stands right now,
 * so the backdrop tracks the conversion even before the draft
 * state catches up) and the composing segment is underlined. The
 * textarea's text stays transparent throughout, so nothing ever
 * swaps or double-paints.
 */
export const ComposerBackdrop = memo(function ComposerBackdrop(props: {
  text: string
  metricsClassName: string
  /** The quote bar's offset from the text's left edge (gutter side). */
  barLeft: number
  innerRef?: React.RefObject<HTMLDivElement | null>
  /** The live IME composition range (normalized offsets), if any. */
  composing?: { from: number; to: number } | null
}): React.JSX.Element {
  const normalized = props.text.replace(/\r\n?/g, '\n')
  const lines = composerLines(normalized)
  const rawLines = normalized.split('\n')
  let lineStart = 0
  return (
    <div
      aria-hidden
      className="composer-backdrop pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div
        ref={props.innerRef}
        className={cn('whitespace-pre-wrap break-words', props.metricsClassName)}
      >
        {lines.map((line, index) => {
          const text = rawLines[index] ?? ''
          // Only the intersection with this line (clamped to its
          // bounds — composerComposingInLine): passing a range
          // clamped only from below handed every line above the
          // conversion a fresh whole-text `to` per keystroke,
          // defeating the line memo for all preceding lines during
          // IME input (#92 follow-up).
          const composing = composerComposingInLine(
            lineStart,
            text.length,
            props.composing
          )
          lineStart += text.length + 1
          return (
            <ComposerBackdropLine
              key={index}
              text={text}
              line={line}
              barLeft={props.barLeft}
              composing={composing}
            />
          )
        })}
      </div>
    </div>
  )
})

const BACKDROP_FAINT = 'text-chat-foreground-faint'

const BACKDROP_MARK_CLASS: Record<string, string> = {
  strong: 'font-semibold text-chat-foreground-strong',
  emphasis: 'italic',
  strike: 'line-through',
  code: 'rounded-[3px] bg-foreground/10 px-0.5 font-mono text-[0.95em]'
}

const ComposerBackdropLine = memo(function ComposerBackdropLine(props: {
  text: string
  line: ComposerLine
  barLeft: number
  /** The composing segment within this line (line-local offsets). */
  composing?: { from: number; to: number }
}): React.JSX.Element {
  const { text, line } = props
  // Paint by segments cut at every boundary (marker, mark
  // delimiters and contents, the composing segment): each glyph
  // gets exactly one painting — the marker and mark delimiters
  // faint, mark contents styled, and the composing segment
  // underlined on top of whichever of those it falls in (issue
  // #62: the underline is what the native composition rendering
  // showed while the backdrop was swapped out). An overlap (a mark
  // touching the marker) can never double-paint a glyph.
  const points = new Set<number>([0, text.length])
  const addPoint = (at: number): void => {
    if (at > 0 && at < text.length) points.add(at)
  }
  if (line.marker) {
    addPoint(line.marker.from)
    addPoint(line.marker.to)
  }
  for (const mark of line.marks) {
    addPoint(mark.from)
    addPoint(mark.from + mark.open)
    addPoint(mark.to - mark.close)
    addPoint(mark.to)
  }
  if (props.composing) {
    addPoint(props.composing.from)
    addPoint(props.composing.to)
  }
  const cuts = [...points].sort((a, b) => a - b)
  const nodes: React.ReactNode[] = []
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    const from = cuts[i] ?? 0
    const to = cuts[i + 1] ?? from
    if (to <= from) continue
    const inMarker =
      !!line.marker && from >= line.marker.from && from < line.marker.to
    const mark = line.marks.find((m) => from >= m.from && from < m.to)
    const inDelimiters =
      !!mark && (from < mark.from + mark.open || from >= mark.to - mark.close)
    let segmentClass: string | undefined
    if (inMarker || inDelimiters) segmentClass = BACKDROP_FAINT
    else if (mark) segmentClass = BACKDROP_MARK_CLASS[mark.kind]
    if (
      props.composing &&
      from >= props.composing.from &&
      from < props.composing.to
    ) {
      segmentClass = cn(segmentClass, 'underline underline-offset-2')
    }
    nodes.push(
      <span key={from} className={segmentClass}>
        {text.slice(from, to)}
      </span>
    )
  }
  const lineClass = cn(
    'relative',
    line.style === 'heading1' && 'text-[1.2857em] font-semibold text-chat-foreground-strong',
    line.style === 'heading2' && 'text-[1.1429em] font-semibold text-chat-foreground-strong',
    line.style === 'heading3' && 'text-[1.0714em] font-semibold text-chat-foreground-strong',
    line.style === 'quote' && 'text-chat-foreground-faint',
    line.style === 'code' && 'bg-foreground/[0.05] font-mono',
    line.style === 'fence' && 'bg-foreground/[0.05] font-mono text-chat-foreground-faint',
    line.style === 'rule' && 'text-chat-foreground-faint'
  )
  return (
    <div className={lineClass}>
      {line.style === 'quote' && (
        <span
          className="absolute top-0 bottom-0 w-[2px] bg-border"
          style={{ left: props.barLeft }}
        />
      )}
      {line.style === 'rule' && (
        <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-chat-foreground-faint/50" />
      )}
      {nodes.length > 0 ? nodes : '​'}
    </div>
  )
}, (before, after) =>
  // Identical source lines have identical marks. A fence edited above
  // the line can still change its style without changing its text.
  // The composing segment (issue #62) is part of the painting too.
  before.text === after.text && before.barLeft === after.barLeft &&
  before.composing?.from === after.composing?.from &&
  before.composing?.to === after.composing?.to &&
  before.line.style === after.line.style)

/**
 * The selection-quote popover (batch AM, Orca's
 * SelectionAddToChatPopover): when a selection settles inside an
 * assistant message (marked `data-quote-source`), a small
 * "add to chat" action floats over the selection's top edge;
 * choosing it appends the selection to the draft as a Markdown
 * quote. The host renders one over each transcript surface and
 * wires `onAdd` to that surface's composer.
 */
export function SelectionQuotePopover(props: {
  containerRef: React.RefObject<HTMLElement | null>
  onAdd: (text: string) => void
}): React.JSX.Element | null {
  const [offer, setOffer] = useState<{ text: string; x: number; y: number } | null>(null)
  useEffect(() => {
    const read = (): void => {
      const container = props.containerRef.current
      const selection = window.getSelection()
      if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        setOffer(null)
        return
      }
      const range = selection.getRangeAt(0)
      const anchor = range.commonAncestorContainer
      const anchorEl =
        anchor instanceof Element ? anchor : (anchor.parentElement ?? null)
      if (!anchorEl || !container.contains(anchorEl) || !anchorEl.closest('[data-quote-source]')) {
        setOffer(null)
        return
      }
      const text = selection.toString()
      if (text.trim() === '') {
        setOffer(null)
        return
      }
      const rect = range.getBoundingClientRect()
      setOffer({ text, x: rect.left + rect.width / 2, y: rect.top })
    }
    const onMouseUp = (): void => read()
    const onSelectionChange = (): void => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) setOffer(null)
    }
    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [props.containerRef])
  if (!offer) return null
  return (
    <button
      type="button"
      className="selection-quote-popover fixed z-50 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-full bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md ring-1 ring-border/50"
      style={{ left: offer.x, top: offer.y - 6 }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        props.onAdd(offer.text)
        window.getSelection()?.removeAllRanges()
        setOffer(null)
      }}
    >
      <Reply className="size-3" />
      {translate('チャットに追加')}
    </button>
  )
}

/**
 * One bot's side chat (batch K, G10): its own conversation — own
 * journal stream, own provider session — beside the home chat. The
 * header returns to the home conversation; the composer is the
 * chat's own, with its own model/effort catalog since batch N (the
 * choices persist on the chat's record; drafts and queue remain
 * per-surface renderer state).
 */
/**
 * The prompt suggestion's ghost (batch AG, AE #15; source replaced
 * in batch BP): while a composer is empty, the agent's generated
 * guess at the next prompt shows as faint ghost text in the input,
 * with Orca's Tab badge at its end. Accepting (Tab, ArrowRight, or
 * the badge) fills the draft — it never sends. The overlay mirrors
 * the textarea's text metrics (the caller passes them); the
 * textarea itself shows no placeholder while the ghost is up.
 */
export function PromptSuggestionGhost(props: {
  suggestion: string
  metricsClassName: string
  onAccept: () => void
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden',
        props.metricsClassName
      )}
    >
      <span className="whitespace-pre-wrap break-words text-chat-foreground-faint">
        {props.suggestion}
      </span>{' '}
      <button
        type="button"
        tabIndex={-1}
        aria-label={translate('提案を受け入れる')}
        onClick={props.onAccept}
        className="pointer-events-auto inline-flex -translate-y-px items-center rounded border border-border bg-background px-1 py-px align-middle text-[10px] font-medium text-muted-foreground hover:text-foreground"
      >
        Tab
      </button>
    </div>
  )
}
