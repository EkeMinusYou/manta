/**
 * Link peek (batch AI, D1 — adapted from Orca's NativeChatLinkPeek /
 * NativeChatWebLinkPeek at Manta's scale; Orca is MIT-licensed,
 * Copyright (c) 2026 Lovecast Inc. — see THIRD-PARTY-NOTICES.md).
 *
 * Hovering or focusing a web link in a chat message opens a card
 * with what the page says about itself (favicon + site, title,
 * description, declared image), fetched by the main process
 * through the guarded link-preview path. While the page has not
 * answered the card shows the site header and a skeleton; a page
 * with nothing to show degrades to a plain "no preview" line —
 * the link itself always stays a plain link. Orca's GitHub-repo
 * peek has no Manta counterpart (no chat repo context), so GitHub
 * links take the web treatment like any other page.
 */
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { Globe } from 'lucide-react'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger
} from '@renderer/components/ui/hover-card'
import {
  loadWebLinkPreview,
  previewableWebUrl,
  readCachedWebLinkPreview
} from '@renderer/lib/link-preview'
import { t as translate } from '@renderer/lib/i18n'
import type { LinkPreview } from '@shared/link-preview'

type HoverPreviewState =
  | { status: 'loading' }
  | { status: 'ready'; value: LinkPreview }
  | { status: 'failed' }

/** Paints a cached answer at once, then refreshes it (Orca's useNativeChatHoverPreview). */
function useHoverPreview(
  key: string,
  read: () => LinkPreview | null,
  load: () => Promise<LinkPreview | null>
): { state: HoverPreviewState } {
  const [state, setState] = useState<HoverPreviewState>(() => {
    const cached = read()
    return cached ? { status: 'ready', value: cached } : { status: 'loading' }
  })
  const startLoad = useEffectEvent(load)
  useEffect(() => {
    let cancelled = false
    startLoad().then(
      (value) => !cancelled && setState(value ? { status: 'ready', value } : { status: 'failed' }),
      () => !cancelled && setState({ status: 'failed' })
    )
    return () => {
      cancelled = true
    }
  }, [key])
  return { state }
}

/** Title, description and image a page declares about itself, fetched by the chat's host. */
function WebLinkPeekBody({ url }: { url: string }): React.JSX.Element {
  const { state } = useHoverPreview(
    url,
    () => readCachedWebLinkPreview(url),
    () => loadWebLinkPreview(url)
  )
  const preview = state.status === 'ready' ? state.value : null
  const host = new URL(url).hostname.replace(/^www\./, '')
  return (
    <div className="flex flex-col gap-1.5">
      {preview?.imageDataUrl ? (
        <div className="-mx-4 -mt-4 mb-1.5 overflow-hidden rounded-t-md border-b border-border">
          <img src={preview.imageDataUrl} alt="" className="aspect-[1.91/1] w-full object-cover" />
        </div>
      ) : null}
      {/* Known from the URL, so the card has a header before the page answers. */}
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {preview?.faviconDataUrl ? (
          <img src={preview.faviconDataUrl} alt="" className="size-3.5 shrink-0 rounded-sm" />
        ) : (
          <Globe className="size-3.5 shrink-0" aria-hidden />
        )}
        <span className="min-w-0 truncate">{preview?.siteName ?? host}</span>
      </div>
      {preview ? (
        <>
          {preview.title ? (
            <div className="line-clamp-2 text-sm font-semibold text-foreground">
              {preview.title}
            </div>
          ) : null}
          {preview.description ? (
            <div className="line-clamp-3 text-xs text-muted-foreground">{preview.description}</div>
          ) : null}
        </>
      ) : state.status === 'loading' ? (
        <div aria-hidden className="flex flex-col gap-1.5 motion-safe:animate-pulse">
          <div className="h-3.5 w-11/12 rounded bg-muted" />
          <div className="h-3 w-full rounded bg-muted" />
          <div className="h-3 w-2/3 rounded bg-muted" />
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">
          {translate('このページのプレビューはありません。')}
        </div>
      )}
    </div>
  )
}

/**
 * Wraps a link so hovering or focusing it previews the page.
 * `enabled` is the chat behaviour toggle; a URL the preview path
 * refuses (private host, credentials, IP literal) renders the
 * children untouched.
 */
export function LinkPeek(props: {
  href: string | undefined
  enabled: boolean
  children: ReactNode
}): React.JSX.Element {
  const url = props.enabled ? previewableWebUrl(props.href) : null
  if (!url) {
    return <>{props.children}</>
  }
  return (
    <HoverCard openDelay={300} closeDelay={100}>
      <HoverCardTrigger asChild>{props.children}</HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="link-peek-card">
        <WebLinkPeekBody url={url} />
      </HoverCardContent>
    </HoverCard>
  )
}

const BARE_URL = /https?:\/\/[^\s<>"'）」]+/g
const TRAILING_PUNCT = /[.,;:!?)\]}]+$/

/**
 * Plain message text with its bare URLs turned into links (each
 * carrying the peek). Used by the non-Markdown message surfaces —
 * the owner's own lines in bot chats and group rooms; assistant
 * text goes through MarkdownMessage, whose `a` renderer peeks.
 */
export function LinkifiedText(props: {
  text: string
  enabled: boolean
}): React.JSX.Element {
  const parts: ReactNode[] = []
  let cursor = 0
  let index = 0
  for (const match of props.text.matchAll(BARE_URL)) {
    const raw = match[0]
    const trailing = TRAILING_PUNCT.exec(raw)?.[0] ?? ''
    const url = trailing ? raw.slice(0, -trailing.length) : raw
    if (match.index > cursor) {
      parts.push(<span key={index++}>{props.text.slice(cursor, match.index)}</span>)
    }
    parts.push(
      <LinkPeek key={index++} href={url} enabled={props.enabled}>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="text-chat-foreground-strong underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground/60"
        >
          {url}
        </a>
      </LinkPeek>
    )
    if (trailing) {
      parts.push(<span key={index++}>{trailing}</span>)
    }
    cursor = match.index + raw.length
  }
  if (cursor < props.text.length) {
    parts.push(<span key={index++}>{props.text.slice(cursor)}</span>)
  }
  return <>{parts}</>
}
