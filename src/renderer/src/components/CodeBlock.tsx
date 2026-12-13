import { t } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { highlightCode, normalizeLanguage } from '../lib/syntax-highlight'
import {
  createCodeHighlightGate,
  peekCodeHighlight,
  type CodeHighlightGate
} from '../lib/code-block-highlight'

/**
 * A fenced code block in an assistant reply (batch F, Orca's
 * NativeChatCodeBlock): a header strip with the language and a copy
 * button over the highlighted code. Highlighting is async (shiki
 * loads lazily); the block shows plain code until its highlight
 * lands, and stays plain for languages Manta does not bundle.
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

  const copy = (): void => {
    void navigator.clipboard
      .writeText(props.code)
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => undefined)
  }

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
        <div
          className="code-block-body overflow-x-auto p-2.5 font-mono text-chat-code leading-relaxed [&_pre]:bg-transparent"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="overflow-x-auto p-2.5 font-mono text-chat-code leading-relaxed text-chat-code-foreground">
          <code>{props.code}</code>
        </pre>
      )}
    </div>
  )
}
