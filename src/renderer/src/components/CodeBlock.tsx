import { t } from '../lib/i18n'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import {
  highlightCode,
  normalizeLanguage,
  planHighlightedChunks
} from '../lib/syntax-highlight'
import {
  createCodeHighlightGate,
  peekCodeHighlight,
  sharedUserInputActivity,
  type CodeHighlightGate
} from '../lib/code-block-highlight'

/**
 * A fenced code block in an assistant reply (batch F, Orca's
 * NativeChatCodeBlock): a header strip with the language and a copy
 * button over the highlighted code. Highlighting is async (shiki
 * init/conversion run in a Web Worker, #144); the block shows plain
 * code until its highlight lands, and stays plain if the worker is
 * unavailable — never a synchronous main-thread conversion.
 *
 * Streaming (#126): while the reply is still arriving, `code`
 * changes on every chunk and a whole-block shiki pass costs
 * ~77–104ms for 400 lines (#122), so the gate in
 * lib/code-block-highlight only highlights once the code has been
 * quiet — briefly for a block first seen unchanged, longer once
 * the code has been observed changing (the #125 paced display
 * flushes every ~60ms and holds up to ~300ms while typing; the
 * longer window never fires at those hold boundaries). One
 * persistent gate per block tracks that history; flights are
 * single-file globally, stale results discarded, finished HTML
 * cached for history. The plain fallback below is what streams,
 * so generated code stays readable (and the copy button always
 * copies the latest text) until the settled block colors in its
 * theme/language.
 *
 * Input priority + chunked application (#144): the gate defers
 * starting a flight and applying its result while the owner is
 * typing or composing (see code-block-highlight). A long finished
 * block is then applied in line slices (planHighlightedChunks):
 * each frame one more `<pre>` fragment replaces the matching
 * plain tail lines, yielding between slices and pausing while
 * input is active. The plain tail keeps every line visible at
 * full height throughout, so selection, scroll position and the
 * copy button (always props.code) never observe a partial block.
 */
export function CodeBlock(props: {
  code: string
  language?: string
}): React.JSX.Element {
  const lang = normalizeLanguage(props.language)
  // Settled HTML is keyed to the exact code/lang it was made for, so
  // a chunk landing between render and effect can never paint the
  // previous text's colors over the new plain code.
  const [settled, setSettled] = useState<{
    code: string
    lang: string | null
    html: string
  } | null>(() => {
    const html = peekCodeHighlight(props.code, lang)
    return html ? { code: props.code, lang, html } : null
  })
  const [copied, setCopied] = useState(false)
  const html =
    settled && settled.code === props.code && settled.lang === lang
      ? settled.html
      : null

  // Long blocks apply progressively: the plan is derived during
  // render (a string split of the finished HTML), so the first
  // paint after `html` arrives is already the chunked container
  // with the plain tail — never a one-shot full insertion.
  const chunkPlan = useMemo(
    () => (html ? planHighlightedChunks(html, props.code) : null),
    [html, props.code]
  )
  const [chunkProgress, setChunkProgress] = useState<{
    code: string
    lang: string | null
    html: string
    done: number
  } | null>(null)
  const chunkDone =
    chunkProgress &&
    chunkProgress.code === props.code &&
    chunkProgress.lang === lang &&
    chunkProgress.html === html
      ? chunkProgress.done
      : 0

  // One persistent gate per mounted block, so its seen-changing
  // history (and any in-flight/queued flight) survives code
  // updates. The gate is held in state so StrictMode's simulated
  // remount (dispose + recreate) re-runs the update effect below
  // with the fresh gate instead of a disposed one. Callbacks read
  // the latest code/lang from refs, updated below before every
  // gate.update.
  const codeRef = useRef(props.code)
  const langRef = useRef(lang)
  const [gate, setGate] = useState<CodeHighlightGate | null>(null)
  useEffect(() => {
    const created = createCodeHighlightGate({
      highlight: highlightCode,
      onHtml: (next) => {
        const code = codeRef.current
        const currentLang = langRef.current
        setSettled((prev) => {
          if (next) return { code, lang: currentLang, html: next }
          return prev && prev.code === code && prev.lang === currentLang
            ? null
            : prev
        })
      }
    })
    setGate(created)
    return () => {
      created.dispose()
      setGate(null)
    }
  }, [])
  useEffect(() => {
    codeRef.current = props.code
    langRef.current = lang
    gate?.update(props.code, lang)
  }, [gate, props.code, lang])

  // Advance the chunked application one slice per frame, pausing
  // while the owner is entering text (the plain tail stays fully
  // readable in the meantime). Cleanup cancels pending work, so a
  // superseded html/code never receives a late slice.
  useEffect(() => {
    if (!html || !chunkPlan) return
    let done = chunkDone
    if (done >= chunkPlan.chunks.length) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let frameId: number | null = null
    const clearScheduled = (): void => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      if (frameId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId)
        frameId = null
      }
    }
    const advance = (): void => {
      if (cancelled) return
      done++
      setChunkProgress({ code: props.code, lang, html, done })
      if (done < chunkPlan.chunks.length) step()
    }
    const step = (): void => {
      if (cancelled) return
      if (sharedUserInputActivity().isActive()) {
        timer = setTimeout(step, 120)
        return
      }
      if (typeof requestAnimationFrame === 'function') {
        frameId = requestAnimationFrame(() => {
          frameId = null
          advance()
        })
      } else {
        timer = setTimeout(advance, 16)
      }
    }
    step()
    return () => {
      cancelled = true
      clearScheduled()
    }
    // chunkDone is read once at effect start; `done` tracks progress
    // in the closure and html/plan identity restarts it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, chunkPlan, props.code, lang])

  const copy = (): void => {
    void navigator.clipboard
      .writeText(props.code)
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => undefined)
  }

  const bodyClassName =
    'code-block-body overflow-x-auto p-2.5 font-mono text-chat-code leading-relaxed [&_pre]:bg-transparent'

  return (
    <div className="code-block my-2 overflow-hidden rounded-lg border border-chat-code-border bg-chat-code-surface">
      <div className="flex items-center justify-between border-b border-chat-code-border px-2.5 py-1">
        <span className="text-xs text-chat-foreground-faint">
          {props.language ?? 'text'}
        </span>
        <button
          type="button"
          aria-label={t('コードをコピー')}
          title={t('コードをコピー')}
          onClick={copy}
          className="flex size-6 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </button>
      </div>
      {html ? (
        chunkPlan ? (
          <div className={bodyClassName}>
            {chunkPlan.chunks.slice(0, chunkDone).map((chunk, index) => (
              <Fragment key={index}>
                <div dangerouslySetInnerHTML={{ __html: chunk }} />
                {index + 1 < chunkPlan.chunks.length ? '\n' : null}
              </Fragment>
            ))}
            {chunkDone < chunkPlan.chunks.length ? (
              <pre className="overflow-x-auto font-mono text-chat-code leading-relaxed text-chat-code-foreground">
                <code>
                  {props.code
                    .split('\n')
                    .slice(chunkDone * chunkPlan.linesPerChunk)
                    .join('\n')}
                </code>
              </pre>
            ) : null}
          </div>
        ) : (
          <div
            className={bodyClassName}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        )
      ) : (
        <pre className="overflow-x-auto p-2.5 font-mono text-chat-code leading-relaxed text-chat-code-foreground">
          <code>{props.code}</code>
        </pre>
      )}
    </div>
  )
}
