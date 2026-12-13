import { isValidElement, memo, useContext, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AlertCircle,
  ArrowUp,
  Bot,
  Check,
  ChevronRight,
  Clock,
  Copy,
  GitFork,
  History,
  Info,
  ListTodo,
  Paperclip,
  Reply,
  RotateCcw,
  X
} from 'lucide-react'
import { CodeBlock } from '@renderer/components/CodeBlock'
import { BotAvatar } from '@renderer/components/bot-avatar'
import { LinkPeek } from '@renderer/components/LinkPeek'
import { replyQuoteOf } from '@shared/reply-quote'
import {
  botMemoryUpdatedRows,
  botMemoryUpdatedSummary,
  type BotMemoryUpdatedNote,
  type BotTidyUpNote
} from '@shared/memory-notes'
import {
  formatTurnDuration,
  settledTurnSeconds,
  turnForkOffered,
  turnRewindOffered,
  turnStatusKey,
  type TurnRecord
} from '@shared/turns'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/class-names'
import { t as translate, useLocale } from '@renderer/lib/i18n'
import type { BotMemorySurface, MemoryUpkeepView } from '@renderer/types'
import type { ChatItem, DeliveryNotice } from '@renderer/lib/chat-item'
import { formatDateTime, formatTime } from '@renderer/lib/format-datetime'
import { failureNotice } from '@renderer/components/chat/FailureNotices'
import { ChatBehaviorContext } from '@renderer/lib/app-contexts'

/**
 * A settled turn's completion header (batch BJ; Orca's
 * NativeChatWorkingStatus settled bar): the bot's face, the
 * 「{duration} で完了」 label, and the chevron that folds the turn's
 * detail rows. Heads the block below its opener row.
 */
export const TurnHeader = memo(function TurnHeader(props: {
  botName: string
  avatar: string | null
  avatarSrc?: string | null
  color?: string | null
  record: TurnRecord
  expanded: boolean
  onToggle: (turnId: string) => void
}): React.JSX.Element {
  useLocale()
  const seconds = settledTurnSeconds(props.record)
  const label =
    seconds === null
      ? ''
      : translate(turnStatusKey(props.record.outcome), {
          value: formatTurnDuration(seconds)
        })
  return (
    <button
      type="button"
      data-turn-header={props.record.turnId}
      aria-expanded={props.expanded}
      aria-label={`${props.botName}, ${label}, ${translate('ターンの詳細を切り替えます')}`}
      onClick={() => props.onToggle(props.record.turnId)}
      className="flex min-h-6 w-full items-center gap-1 text-left font-sans text-sm text-chat-foreground-faint tabular-nums"
    >
      <span className="mr-1 inline-flex">
        <BotAvatar
          name={props.botName}
          avatar={props.avatar}
          uploadSrc={props.avatarSrc}
          color={props.color}
          className="size-6 text-[10px]"
        />
      </span>
      <span>{label}</span>
      <ChevronRight
        className={cn('size-3.5 shrink-0', props.expanded && 'rotate-90')}
      />
    </button>
  )
})

/**
 * remark plugin (batch AM): single newlines become line breaks.
 * Orca renders chat Markdown with remark-breaks so a message keeps
 * the line shape its author typed; Manta's dependency set has no
 * remark-breaks, so the transform is hand-rolled here — split `text`
 * nodes on newlines and interleave `break` nodes. Code nodes carry
 * their text in `value` with no children, so fenced and inline code
 * are never touched. Used for the owner's messages (see
 * UserMessageText); assistant rendering is unchanged.
 */
function remarkLineBreaks() {
  interface LooseNode {
    type?: string
    value?: string
    children?: LooseNode[]
  }
  const visit = (node: LooseNode): void => {
    if (!Array.isArray(node.children)) return
    const next: LooseNode[] = []
    for (const child of node.children) {
      if (
        child.type === 'text' &&
        typeof child.value === 'string' &&
        child.value.includes('\n')
      ) {
        child.value.split('\n').forEach((part, index) => {
          if (index > 0) next.push({ type: 'break' })
          if (part !== '') next.push({ type: 'text', value: part })
        })
      } else {
        visit(child)
        next.push(child)
      }
    }
    node.children = next
  }
  return (tree: LooseNode): void => visit(tree)
}

export const MarkdownMessage = memo(function MarkdownMessage(props: { text: string; userText?: boolean }): React.JSX.Element {
  useLocale()
  // Inline visuals (batch R; Orca's §4 row): while off, an image in
  // a message renders as its alt text with the destination named,
  // instead of loading inline.
  const behavior = useContext(ChatBehaviorContext)
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={props.userText ? [remarkGfm, remarkLineBreaks] : [remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <LinkPeek href={href} enabled={behavior.linkPreviews}>
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            </LinkPeek>
          ),
          img: ({ src, alt }) =>
            behavior.inlineVisuals ? (
              <img src={src} alt={alt ?? ''} />
            ) : (
              <a href={src} target="_blank" rel="noreferrer">
                {alt ? translate('画像: {alt}', { alt: alt }) : translate('画像')}
              </a>
            ),
          // Tables scroll inside their own wrapper (#139, Orca's
          // document variant): a wide GFM table scrolls sideways
          // instead of widening the chat column at narrow widths.
          table: ({ children }) => (
            <div className="markdown-table-wrap">
              <table>{children}</table>
            </div>
          ),
          // Fenced blocks render as CodeBlock (highlighting + copy,
          // batch F): the <pre> carries a single <code> child whose
          // class names the language.
          pre: ({ children }) => {
            const codeEl = Array.isArray(children) ? children[0] : children
            if (isValidElement(codeEl)) {
              const codeProps = codeEl.props as {
                className?: string
                children?: React.ReactNode
              }
              const language = /language-(\S+)/.exec(codeProps.className ?? '')?.[1]
              return (
                <CodeBlock
                  code={String(codeProps.children ?? '').replace(/\n$/, '')}
                  language={language}
                />
              )
            }
            return <pre>{children}</pre>
          }
        }}
      >
        {props.text}
      </ReactMarkdown>
    </div>
  )
})

/**
 * The compact reply chip (batch AM, Orca's NativeChatReplyQuote):
 * a Reply glyph, who the message answers, and the quoted words —
 * one excerpt line in the bubble (the full excerpt rides the title),
 * the whole excerpt in the composer's target chip. With `onClear`
 * it is the composer's chip and the × cancels the reply.
 */
export function ReplyQuoteChip(props: {
  author: 'agent' | 'user'
  label: string | null
  excerpt: string
  onClear?: () => void
}): React.JSX.Element {
  const firstLine = props.excerpt.split('\n')[0] ?? ''
  return (
    <div
      className="reply-quote-chip mb-1 flex items-start gap-1.5 rounded-md bg-foreground/5 px-2 py-1"
      title={props.excerpt}
    >
      <Reply className="mt-0.5 size-3 shrink-0 text-chat-foreground-faint" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs font-medium text-chat-foreground">
          {props.author === 'agent' && props.label
            ? translate('{name} への返信', { name: props.label })
            : translate('自分のメッセージへの返信')}
        </span>
        {firstLine && (
          <span className="truncate text-xs text-chat-foreground-faint">{firstLine}</span>
        )}
      </span>
      {props.onClear && (
        <button
          type="button"
          aria-label={translate('返信を取り消す')}
          title={translate('返信を取り消す')}
          onClick={props.onClear}
          className="flex size-5 shrink-0 items-center justify-center rounded-full text-chat-foreground-faint hover:bg-foreground/10 hover:text-chat-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  )
}

/**
 * The owner's own message text (batch AM; batch AI's linkified plain
 * text before it): Orca renders user messages as full Markdown, so a
 * quote the owner writes shows as a quote — with remark-breaks
 * keeping single newlines, and MarkdownMessage's `a` renderer still
 * carrying the link peek bare URLs get through GFM autolinking. A
 * reply prefix (shared/reply-quote) reads back into the compact
 * chip over the rest of the message.
 */
export function UserMessageText(props: { text: string }): React.JSX.Element {
  const quote = replyQuoteOf(props.text)
  if (!quote) return <MarkdownMessage text={props.text} userText />
  return (
    <>
      <ReplyQuoteChip author={quote.author} label={quote.label} excerpt={quote.excerpt} />
      {quote.rest !== '' && <MarkdownMessage text={quote.rest} userText />}
    </>
  )
}

// Keep the row's closures inside its memo boundary. Editing the composer
// and appending stream chunks leave previous message objects unchanged.
export const HomeMessageRow = memo(function HomeMessageRow(props: {
  item: Extract<ChatItem, { kind: 'message' }>
  botName: string
  canBranch: boolean
  openerId?: string
  finalId?: string
  latest: boolean
  onReply: (item: ChatItem) => void
  onFork: (botName: string, turnId: string) => void
  onRewind: (botName: string, turnId: string) => void
}): React.JSX.Element | null {
  useLocale()
  const { item } = props
  if (item.role === 'user') {
    const rewind = props.canBranch && props.openerId && turnRewindOffered({
      role: item.role,
      turnId: item.turnId,
      steered: item.steered,
      hostTurn: item.hostTurn,
      scheduleId: item.scheduleName
    }, true) ? props.openerId : undefined
    return (
      <div className="group relative flex w-full flex-col items-end">
        <div className="min-w-0 max-w-[80%] rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground-strong">
          {item.steered && (
            <div className="message-steered mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
              <ArrowUp className="size-3" />
              {translate('実行中のターンへ割り込み')}</div>
          )}
          <div className="break-words">
            <UserMessageText text={item.text} />
          </div>
          {item.attachments && item.attachments.length > 0 && (
            <div className="message-attachments mt-1.5 flex flex-wrap gap-1">
              {item.attachments.map((name) => (
                <span
                  key={name}
                  className="flex items-center gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs text-chat-foreground-faint"
                >
                  <Paperclip className="size-3" />
                  {name}
                </span>
              ))}
            </div>
          )}
        </div>
        <MessageActions
          text={item.text}
          at={item.at}
          align="end"
          onRewind={rewind ? () => props.onRewind(props.botName, rewind) : undefined}
        />
      </div>
    )
  }
  if (!item.text && !item.scheduleResult) return null
  const fork = props.canBranch && props.finalId && turnForkOffered(true, item.scheduleResult === true)
    ? props.finalId : undefined
  return (
    <div
      data-quote-source
      className="group relative max-w-full text-sm leading-relaxed text-chat-foreground select-text"
    >
      {item.scheduleResult && item.scheduleName && (
        <div className="message-schedule-result mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
          <Clock className="size-3" />
          {translate('スケジュール「')}{item.scheduleName}{translate('」の結果')}</div>
      )}
      {item.text ? (
        <>
          <MarkdownMessage text={item.text} />
          <MessageActions
            text={item.text}
            at={item.at}
            onReply={() => props.onReply(item)}
            alwaysVisible={props.latest}
            scrollToTop
            onFork={fork ? () => props.onFork(props.botName, fork) : undefined}
          />
        </>
      ) : null}
    </div>
  )
})

/**
 * The hover affordances of a message row (batch F, Orca's response
 * actions): a copy button and the time, hung under the row and shown
 * while the row is hovered (the row carries the `group` class).
 */
export function MessageActions(props: {
  text: string
  at?: string
  /** Set this message as the composer's reply target (batch AM). */
  onReply?: () => void
  /** Batch BI: the latest assistant response keeps its controls in
   * flow (Orca's NativeChatAgentControls); earlier rows stay hover-only. */
  alwaysVisible?: boolean
  /** Batch BI: Orca's agent controls carry a scroll-this-message-to-top button. */
  scrollToTop?: boolean
  /**
   * Fork the conversation from this response (batch BJ; Orca's
   * NativeChatForkAction): offered on a settled turn's final
   * assistant row, it branches a new side chat ending at this turn.
   */
  onFork?: () => void
  /**
   * Rewind the conversation to this message (batch BJ; Orca's
   * NativeChatRewindAction): offered on a settled turn's own user
   * opener row.
   */
  onRewind?: () => void
  /** User rows hang their actions at the bubble's right edge (Orca's
   * UserMessageMeta); assistant rows at the text's left edge. */
  align?: 'start' | 'end'
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const copy = (): void => {
    void navigator.clipboard
      .writeText(props.text)
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => undefined)
  }
  return (
    <div
      className={cn(
        'flex select-none items-center gap-1',
        props.align === 'end' ? '-mr-[5px] justify-end' : '-ml-[5px]',
        props.alwaysVisible
          ? 'h-5 opacity-100'
          : // #139 (Orca's NativeChatAgentControls / UserMessageMeta):
            // a non-latest row's actions take no height — a 16px strip
            // in the gap below the row, buttons overhanging it evenly —
            // instead of an invisible in-flow h-5 that inflated every
            // inter-message gap by 20px. Focus inside the row reveals
            // them too, so keyboard users never tab to invisible controls.
            'absolute inset-x-0 top-full z-10 h-4 opacity-0 transition-opacity pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100'
      )}
    >
      <button
        type="button"
        aria-label={translate('メッセージをコピー')}
        title={translate('コピー')}
        onClick={copy}
        className="flex size-6 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
      {props.onReply && (
        <button
          type="button"
          aria-label={translate('返信')}
          title={translate('返信')}
          onClick={props.onReply}
          className="flex size-6 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
        >
          <Reply className="size-3.5" />
        </button>
      )}
      {props.scrollToTop && (
        <button
          type="button"
          aria-label={translate('このメッセージを一番上までスクロールします')}
          title={translate('このメッセージを一番上までスクロールします')}
          onClick={(event) => {
            const row = event.currentTarget.closest('.group')
            if (row instanceof HTMLElement) row.scrollIntoView({ block: 'start' })
          }}
          className="flex size-6 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
        >
          <ArrowUp className="size-3.5" />
        </button>
      )}
      {props.onFork && (
        <button
          type="button"
          aria-label={translate('この応答から分岐')}
          title={translate('この応答から分岐します。新しいチャットには、このターンの終わりまでの応答全体が含まれます。')}
          onClick={props.onFork}
          className="flex size-6 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
        >
          <GitFork className="size-3.5" />
        </button>
      )}
      {props.onRewind && (
        <button
          type="button"
          aria-label={translate('ここに巻き戻す')}
          title={translate('ここに巻き戻す')}
          onClick={props.onRewind}
          className="flex size-6 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
        >
          <History className="size-3.5" />
        </button>
      )}
      {props.at && (
        <span className="text-xs text-chat-foreground-faint tabular-nums">{formatTime(props.at)}</span>
      )}
    </div>
  )
}

/**
 * A system line as Orca's notice row: a tone icon and the text, with a
 * failed turn's row lifted into the bordered notice box that carries
 * the failure guidance.
 */
/**
 * The text a host-injected turn shows as its system notice (batch
 * AC). The compact kinds announce Manta's own action — the wire
 * text '/compact' would read as a command the owner typed, and the
 * compaction's own seam line (会話をコンパクトしました。) follows as
 * the result. Every other kind shows the turn's text itself: it is
 * the content, and its "[Manta: …]" framing names the sender.
 */
export function hostTurnNoticeText(item: { hostTurn?: string; text: string }): string {
  switch (item.hostTurn) {
    case 'compact':
      return translate('Manta: 会話をコンパクトします。')
    case 'compact-idle':
      return translate('Manta: しばらく使われていない会話をコンパクトします。')
    default:
      return item.text
  }
}

/** Orca's sender row: the notice is quiet until opened or found. */
export function DeliveryNoticeRow(props: {
  onOpenItem?: () => void
  notice: DeliveryNotice
  text: string
  at?: string
  findCurrent: boolean
}): React.JSX.Element {
  const { notice, text, at, findCurrent } = props
  const [expanded, setExpanded] = useState(false)
  const Icon = notice.kind === 'worker' ? Bot : notice.kind === 'item' ? ListTodo : Clock
  const label = notice.kind === 'worker'
    ? translate('ワーカー「{workerName}」', { workerName: [...new Set(notice.names)].join(', ') })
    : notice.kind === 'item'
      ? [translate('項目'), notice.number !== undefined && `#${notice.number}`, notice.title]
          .filter(Boolean).join(' ')
      : notice.kind === 'schedule'
        ? translate('スケジュール「') + notice.name + translate('」')
        : translate('使用量制限のリセット後に自動再開')
  const open = expanded || findCurrent
  return (
    <div className="min-w-0 text-xs text-chat-foreground-faint" data-delivery-notice={notice.kind}>
      <button
        type="button"
        className="flex max-w-full items-center gap-1.5 rounded-md px-1 py-1 hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        aria-expanded={open}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
        {notice.kind === 'worker' && notice.names.length > 1 && (
          <span className="shrink-0 tabular-nums">{translate('{count} 件', { count: notice.names.length })}</span>
        )}
        {at && <span className="shrink-0 tabular-nums">{formatTime(at)}</span>}
        <ChevronRight className={cn('size-3 shrink-0', open && 'rotate-90')} />
      </button>
      {props.onOpenItem && (
        <Button size="xs" variant="ghost-muted" onClick={props.onOpenItem}>
          {translate('項目を開く')} <ChevronRight />
        </Button>
      )}
      {open && (
        <div className="scrollbar-sleek mt-1 max-h-60 overflow-y-auto border-l border-border pl-3 whitespace-pre-wrap text-chat-foreground select-text [overflow-wrap:anywhere]">
          {text}
        </div>
      )}
    </div>
  )
}

export function SystemRow(props: {
  item: Extract<ChatItem, { kind: 'message' }>
  failureGuidance: React.ReactNode
}): React.JSX.Element {
  const { item } = props
  const notice = item.failure
    ? failureNotice(item.failure)
    : item.tone === 'error'
      ? { Icon: AlertCircle, className: 'text-destructive' }
      : { Icon: Info, className: 'text-chat-foreground-faint' }
  const Icon = notice.Icon
  const body = (
    <>
      <Icon className={cn('mt-0.5 size-4 shrink-0', notice.className)} />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="break-words whitespace-pre-wrap">{item.text}</div>
        {props.failureGuidance}
      </div>
    </>
  )
  if (item.failure) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-border bg-muted/20 p-3 text-sm text-chat-foreground">
        {body}
      </div>
    )
  }
  return (
    <div className="flex items-start gap-2 text-sm text-chat-foreground">{body}</div>
  )
}

/**
 * A creation kickoff's stand-in row (batch BF; Orca's
 * NativeChatBotCreatedRow): the conversation's FIRST kickoff shows
 * only the centered timestamp — when the chat started is the whole
 * statement — while a later kickoff (the one retry) is a labeled
 * divider naming the bot, the label Orca gives its subsequent setup
 * turns.
 */
export function KickoffRow(props: {
  item: Extract<ChatItem, { kind: 'message' }>
  first: boolean
  botName: string
}): React.JSX.Element {
  const { item } = props
  const stamp = item.at ? formatDateTime(item.at) : ''
  if (props.first) {
    return (
      <time
        dateTime={item.at}
        data-kickoff-row="first"
        className="mx-auto block w-fit pb-3 text-xs whitespace-nowrap text-chat-foreground-faint tabular-nums"
      >
        {stamp}
      </time>
    )
  }
  const label = translate('{name} がセットアップをもう一度始めました', {
    name: props.botName
  })
  return (
    <div
      role="separator"
      aria-label={label}
      data-kickoff-row="again"
      className="flex items-center gap-3 py-2 text-xs text-chat-foreground-faint"
    >
      <span className="h-px flex-1 bg-border" />
      <span className="flex items-center gap-1">
        {label}
        {stamp ? <span aria-hidden>·</span> : null}
        {stamp ? <time dateTime={item.at}>{stamp}</time> : null}
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** A recorded memory line's fact words (the record's line format, bot-memory.ts). */
function memoryFactText(line: string): string {
  return line
    .replace(/^\s*[-*]\s+/, '')
    .replace(/^\d{4}-\d{2}-\d{2}(?:\s*[:–—-]\s*|\s+)/, '')
    .replace(/\s+·\s+from:\s+.*$/, '')
}

/**
 * A turn end's memory receipt (batch AS; Orca's
 * NativeChatMemoryUpdatedRow): the summary line, expandable to the
 * changes themselves — added words, removed words struck through,
 * changed notes in mono, an index-change line when MEMORY.md moved
 * outside the facts — and the open-memory action landing on the
 * settings memory page.
 */
export function MemoryUpdatedRow(props: {
  note: BotMemoryUpdatedNote
  onOpenMemory: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const rows = botMemoryUpdatedRows(props.note)
  return (
    <div className="text-sm text-chat-foreground">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>{botMemoryUpdatedSummary(props.note, translate)}</span>
        <ChevronRight
          className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
        />
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col items-start gap-1 border-l-2 border-border pl-3">
          {rows.map((row) => (
            <div key={row.key} className="flex items-baseline gap-2">
              <span className="shrink-0 text-xs text-chat-foreground-faint">
                {row.change === 'added'
                  ? translate('追加')
                  : row.change === 'removed'
                    ? translate('削除')
                    : translate('メモを変更')}
              </span>
              <span
                className={cn(
                  row.change === 'noteChanged' && 'font-mono text-xs',
                  row.change === 'removed' && 'line-through'
                )}
              >
                {row.text}
              </span>
            </div>
          ))}
          {props.note.otherChanges > 0 && (
            <div className="text-xs text-chat-foreground-faint">
              {translate('MEMORY.md を変更')}
            </div>
          )}
          <button
            type="button"
            className="text-sm underline"
            onClick={props.onOpenMemory}
          >
            {translate('メモリーを開く')}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * An upkeep run's tidy-up line (batch AS; Orca's BotTidyUpLine):
 * a quiet line whose change count opens the run's review dialog.
 */
export function TidyUpLine(props: {
  note: BotTidyUpNote
  onOpenReview: () => void
}): React.JSX.Element {
  return (
    <p className="text-sm text-chat-foreground-faint">
      {translate('メモリーを整理しました · ')}
      <button
        type="button"
        className="underline"
        aria-label={translate('{count} 件の変更を確認', { count: props.note.changes })}
        onClick={props.onOpenReview}
      >
        {translate('{count} 件の変更', { count: props.note.changes })}
      </button>
    </p>
  )
}

/**
 * The tidy-up review (batch AS; Orca's BotTidyUpReview): the last
 * run's shape, read from the upkeep state and the record's own
 * history row for that run — what it learned, what it tidied — with
 * the run's Undo going through the record like every other history
 * undo. Fetched when opened: the dialog always shows the run as it
 * stands now, undone state included.
 */
export function TidyUpReviewDialog(props: {
  botName: string | null
  onClose: () => void
  onOpenHistory: (botName: string) => void
  onUndoApplied: (botName: string, surface: BotMemorySurface) => void
}): React.JSX.Element {
  const botName = props.botName
  const [upkeep, setUpkeep] = useState<MemoryUpkeepView | null>(null)
  const [surface, setSurface] = useState<BotMemorySurface | null>(null)
  const [undoing, setUndoing] = useState(false)
  useEffect(() => {
    if (!botName) {
      setUpkeep(null)
      setSurface(null)
      return
    }
    let live = true
    void (async () => {
      try {
        const [view, memory] = await Promise.all([
          window.manta.getMemoryUpkeep(botName),
          window.manta.getBotMemory(botName)
        ])
        if (live) {
          setUpkeep(view)
          setSurface(memory)
        }
      } catch {
        // The dialog keeps its empty state; the records are in main.
      }
    })()
    return () => {
      live = false
    }
  }, [botName])
  const last = upkeep?.last ?? null
  const row = last?.rowId
    ? (surface?.history.find((entry) => entry.id === last.rowId) ?? null)
    : null
  const undone = row?.undone ?? false
  const learned = row
    ? row.change.added
        .map((entry) => memoryFactText(entry.line))
        .filter((text) => !/memory\/[a-z0-9-]+\.md/.test(text))
    : []
  const tidied: string[] = []
  if (last) {
    if (last.merged > 0) {
      tidied.push(
        translate('重複していた {count} 行をまとめました', { count: last.merged })
      )
    }
    for (const fact of last.replacedFacts ?? []) {
      tidied.push(translate('置き換え済みにしました: {fact}', { fact }))
    }
    for (const entry of last.filed ?? []) {
      tidied.push(
        translate('{count} 行を memory/{topic}.md に整理しました', {
          count: entry.count,
          topic: entry.topic
        })
      )
    }
    if (last.moved > 0) {
      tidied.push(
        translate('古い {count} 行を memory/archive.md に移動しました', {
          count: last.moved
        })
      )
    }
  }
  const title =
    last && new Date(last.at).getHours() < 9
      ? translate('昨夜の整理')
      : translate('前回の整理')
  const undo = async (): Promise<void> => {
    if (!botName || !last?.rowId || undone || undoing) return
    setUndoing(true)
    try {
      const fresh = await window.manta.undoBotMemoryHistoryRow(botName, last.rowId)
      setSurface(fresh)
      props.onUndoApplied(botName, fresh)
    } catch {
      // The dialog keeps its state; the record is unchanged.
    } finally {
      setUndoing(false)
    }
  }
  return (
    <Dialog
      open={botName !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {last && <DialogDescription>{formatDateTime(last.at)}</DialogDescription>}
        </DialogHeader>
        {last === null ? (
          <p className="text-sm text-muted-foreground">
            {translate('まだ整理は走っていません')}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {learned.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">
                  {translate('チャットから学んだこと')}
                </p>
                {learned.map((line, index) => (
                  <p key={index} className="text-sm">
                    {line}
                  </p>
                ))}
              </div>
            )}
            {tidied.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">
                  {translate('整理済み')}
                </p>
                {tidied.map((line, index) => (
                  <p key={index} className="text-sm">
                    {line}
                  </p>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {undone
                ? translate('元に戻しました: MEMORY.md はこの整理の前の状態に戻っています。')
                : translate('元に戻すと、MEMORY.md がこの整理の前の状態に一括で戻ります。トピックファイルとアーカイブのコピーはそのまま残ります。')}
            </p>
          </div>
        )}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={undone || !last?.rowId || undoing}
            onClick={() => void undo()}
          >
            <RotateCcw />
            {translate('整理を元に戻す')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              if (botName) {
                props.onOpenHistory(botName)
                props.onClose()
              }
            }}
          >
            {translate('履歴を開く')}
          </Button>
          <DialogClose asChild>
            <Button>{translate('完了')}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
