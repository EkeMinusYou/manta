import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CircleCheck, ChevronRight, Paperclip, UserRound, Bot } from 'lucide-react'
import { botItemCommentImages, type BotItemCommentImage } from '@shared/item-comment'
import { cn } from '@renderer/lib/class-names'
import { getLocale, t, useLocale } from '@renderer/lib/i18n'
import type { itemActivity } from '@renderer/lib/item-activity'
import { useDispatchResultDetail } from '@renderer/lib/use-dispatch-result-detail'
import type { BotItemDetail, BotSummary, DispatchSummary } from '../types'
import { BotAvatar } from './bot-avatar'
import { ImageViewer } from './AttachmentChips'
import { Dialog, DialogTrigger } from './ui/dialog'

export function itemTime(at: number): string {
  const date = new Date(at)
  const today = new Date()
  const time = date.toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
  if (date.toDateString() === today.toDateString()) return time
  today.setDate(today.getDate() - 1)
  return (
    (date.toDateString() === today.toDateString() ? t('昨日') : date.toLocaleDateString(getLocale())) +
    ' ' +
    time
  )
}

export function ItemText({
  text,
  done,
  expandAffordance = false,
  onExpand
}: {
  text: string
  done?: boolean
  /**
   * #156: always offer the expand affordance (the caller holds a
   * list summary whose full text sits behind one fetch), even when
   * the summary itself is short enough to fit the fold.
   */
  expandAffordance?: boolean
  /** Fired when the reader expands (the detail-fetch trigger). */
  onExpand?: () => void
}) {
  const body = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useLayoutEffect(() => {
    const el = body.current!
    const measure = () => setLong(el.scrollHeight > 120)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text])
  return (
    <div className="min-w-0 text-[13px] leading-5 [overflow-wrap:anywhere]">
      <div
        ref={body}
        className={cn('whitespace-pre-wrap select-text', !expanded && 'max-h-[120px] overflow-hidden')}
      >
        {text.split(/(https?:\/\/[^\s<>"）]+)/g).map((part, index) =>
          index % 2 ? (
            <a
              key={index}
              className="text-theme-accent hover:underline"
              target="_blank"
              rel="noreferrer"
              href={part}
            >
              {part}
            </a>
          ) : (
            part
          )
        )}
        {done && <CircleCheck aria-hidden className="ml-1 inline size-3 text-status-success" />}
      </div>
      {(long || expandAffordance) && (
        <button
          className="flex items-center gap-1 underline underline-offset-2"
          aria-expanded={expanded}
          onClick={() => {
            if (!expanded) onExpand?.()
            setExpanded(!expanded)
          }}
        >
          {expanded ? t('折りたたむ') : t('さらに表示')}
          <ChevronRight className={cn('size-3', expanded && 'rotate-90')} />
        </button>
      )}
    </div>
  )
}

type Source = { botName: string; uid: string }

function ImageTile({
  source,
  image,
  count
}: {
  source: Source
  image: BotItemCommentImage
  count: number
}) {
  const [src, setSrc] = useState<string | null>(null)
  const tile = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void window.manta
          .itemAttachmentDataUrl(source.botName, source.uid, image.path)
          .then((url) => {
            if (live) setSrc(url)
          })
          .catch(() => {})
      },
      { rootMargin: '300px' }
    )
    observer.observe(tile.current!)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [source.botName, source.uid, image.path])
  return (
    <div
      ref={tile}
      className="flex min-w-0 max-w-full flex-col gap-0.5 text-2xs text-muted-foreground"
    >
      {src ? (
        <Dialog>
          <DialogTrigger
            className={cn(
              'cursor-zoom-in overflow-hidden rounded-md border border-border',
              count === 2 ? 'aspect-[4/3]' : count > 2 && 'aspect-square'
            )}
          >
            <img
              alt={image.name}
              src={src}
              className={
                count === 1 ? 'max-h-[218px] max-w-full' : 'size-full object-cover object-left-top'
              }
            />
          </DialogTrigger>
          <ImageViewer src={src} label={image.name} />
        </Dialog>
      ) : (
        <Paperclip className="size-4" />
      )}
      {(count <= 2 || !src) && (
        <span className="truncate" title={image.name}>
          {image.name}
        </span>
      )}
    </div>
  )
}

function Images({ source, images }: { source: Source; images: BotItemCommentImage[] }) {
  const [all, setAll] = useState(false)
  const count = images.length
  const folded = count > 6 && !all
  return (
    <div
      data-item-images=""
      className={cn(
        'mt-1.5 grid gap-1.5',
        count === 1 ? 'grid-cols-1 justify-items-start' : count === 2 ? 'grid-cols-2' : 'grid-cols-3'
      )}
    >
      {images.slice(0, folded ? 5 : count).map((image) => (
        <ImageTile key={image.path} source={source} image={image} count={count} />
      ))}
      {count > 6 && (
        <button
          className="aspect-square rounded-md border border-border text-xs"
          onClick={() => setAll(!all)}
        >
          {folded ? '+' + (count - 5) : t('折りたたむ')}
        </button>
      )}
    </div>
  )
}

/**
 * One finished dispatch's timeline text (#156 round 3). The list
 * payload carries only a summary of the result, so expanding this
 * row — not a prior trip through the chat card — fetches this
 * dispatch's detail (shared hook; keyed to bot+dispatch, one read,
 * retryable) and swaps it in. Failed dispatches keep their
 * headline reason inline and never fetch; the started row of the
 * same dispatch renders separately in the parent and never reads
 * the result, so there is no double fetch. Links in the text keep
 * ItemText's rendering; the detail is the single-read display
 * text (the same cap the worker views show).
 */
function FinishedTaskText({ task }: { task: DispatchSummary }) {
  const [wantDetail, setWantDetail] = useState(false)
  const { detail, failed, needsDetail, retry } = useDispatchResultDetail(task, wantDetail)
  const result =
    detail?.resultText || task.resultText || task.result || task.errorMessage || ''
  const label =
    task.status === 'failed' ? t('ワーカーが失敗しました') : t('ワーカーが完了しました')
  const text = label + ' · ' + task.task + (result ? '\n' + result : '')
  return (
    <div>
      <ItemText
        text={text}
        expandAffordance={needsDetail}
        onExpand={() => setWantDetail(true)}
      />
      {wantDetail && failed && (
        <button
          className="mt-1 flex items-center gap-1 text-xs underline underline-offset-2"
          onClick={retry}
        >
          {t('結果の詳細を読み込む')}
        </button>
      )}
    </div>
  )
}

export const ItemActivity = memo(function ItemActivity({
  rows,
  bot,
  bots,
  uid,
  eventLine,
  avatarSrc
}: {
  rows: ReturnType<typeof itemActivity>
  bot: BotSummary
  bots: BotSummary[]
  uid: string
  eventLine: (event: BotItemDetail['events'][number], nameFor: (id: string) => string) => string
  avatarSrc?: string | null
}) {
  useLocale()
  const nameFor = (id: string) => bots.find(b => b.id === id)?.name ?? 'Bot'
  return (
    <div className="relative flex shrink-0 flex-col gap-3 before:absolute before:inset-y-3 before:left-6 before:w-px before:bg-border">
      {rows.map((row) => {
        const event = row.kind === 'event' ? row.event : undefined
        const comment = event?.kind === 'commented'
        const images = comment
          ? [...new Map(botItemCommentImages(event.data).map((image) => [image.path, image])).values()]
          : []
        const owner = row.kind === 'chat' ? row.owner : event?.actor.kind === 'owner'
        const actor = event?.actor
        const author = actor?.kind === 'bot' ? bots.find((b) => b.id === actor.botId) : bot
        const name = owner ? t('あなた') : actor?.kind === 'manta' ? 'Manta' : (author?.name ?? 'Bot')
        const quiet = !comment && row.kind !== 'chat'
        const start = row.kind === 'started'
        const result =
          'task' in row ? row.task.resultText || row.task.result || row.task.errorMessage : ''
        const text =
          row.kind === 'chat'
            ? row.text
            : row.kind === 'event'
              ? comment
                ? typeof row.event.data.text === 'string'
                  ? row.event.data.text
                  : ''
                : eventLine(row.event, nameFor)
              : (start
                  ? t('ワーカーが起動しました')
                  : row.task.status === 'failed'
                    ? t('ワーカーが失敗しました')
                    : t('ワーカーが完了しました')) +
                ' · ' +
                row.task.task +
                (!start && result ? '\n' + result : '')
        return (
          <article
            key={row.id}
            data-item-activity={event?.kind ?? row.kind}
            className={cn('relative min-w-0 rounded-xl bg-sidebar', !start && 'border border-border/60')}
          >
            <div
              className={cn(
                'rounded-xl px-3 py-2.5 @[340px]:px-4',
                quiet ? 'text-muted-foreground' : 'bg-foreground/[0.055] text-foreground',
                quiet && !start && 'bg-foreground/[0.025]',
                start && 'py-0'
              )}
            >
              <div className="flex min-w-0 items-start gap-1.5 text-[13px] leading-5">
                {owner ? (
                  <UserRound className="size-5 shrink-0" />
                ) : start || !author || actor?.kind === 'manta' ? (
                  <Bot className="size-5 shrink-0" />
                ) : (
                  <BotAvatar
                    name={name}
                    avatar={author.avatar}
                    color={author.avatarColor}
                    uploadSrc={author.id === bot.id ? avatarSrc : null}
                    className="size-5 shrink-0 rounded"
                  />
                )}
                {quiet && event ? (
                  <div className="min-w-0 flex-1">
                    <ItemText text={text} done={event.kind === 'status' && event.data.to === 'done'} />
                  </div>
                ) : start ? (
                  <ItemText text={name + ' · ' + text} />
                ) : (
                  <span className="min-w-0 truncate font-medium">
                    {name}
                    {row.kind === 'chat' && ' · ' + t('チャット')}
                  </span>
                )}
                <time
                  className="ml-auto max-w-[40%] shrink-0 text-right text-2xs text-muted-foreground"
                  title={new Date(row.at).toLocaleString()}
                >
                  {itemTime(row.at)}
                </time>
              </div>
              {!start && (!quiet || !event) && text && (
                row.kind === 'finished' ? <FinishedTaskText task={row.task} /> : <ItemText text={text} />
              )}
              {images.length > 0 && <Images source={{ botName: bot.name, uid }} images={images} />}
            </div>
          </article>
        )
      })}
    </div>
  )
})
