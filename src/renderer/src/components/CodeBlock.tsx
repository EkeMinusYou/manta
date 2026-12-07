import { t } from '../lib/i18n'
import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { highlightCode, normalizeLanguage } from '../lib/syntax-highlight'

/**
 * A fenced code block in an assistant reply (batch F, Orca's
 * NativeChatCodeBlock): a header strip with the language and a copy
 * button over the highlighted code. Highlighting is async (shiki
 * loads lazily); the block shows plain code until its highlight
 * lands, and stays plain for languages Manta does not bundle.
 */
export function CodeBlock(props: {
  code: string
  language?: string
}): React.JSX.Element {
  const [html, setHtml] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const lang = normalizeLanguage(props.language)

  useEffect(() => {
    let live = true
    setHtml(null)
    if (lang) {
      highlightCode(props.code, lang)
        .then((result) => {
          if (live) setHtml(result)
        })
        .catch(() => undefined)
    }
    return () => {
      live = false
    }
  }, [props.code, lang])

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
