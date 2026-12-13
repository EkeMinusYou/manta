import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FileText, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog'
import { t, useLocale } from '@renderer/lib/i18n'

type Attachment = { name: string; path: string }

// Keep clipboard bytes local to the lifetime of the staged row (including
// tab switches and failed sends). Never add a File or URL to drafts or IPC.
const previews = new WeakMap<Attachment, File>()

export function rememberPastedImage<T extends Attachment>(row: T, file: File): T {
  if (
    /^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(file.type) ||
    (!file.type && /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(row.name))
  ) {
    previews.set(row, file)
  }
  return row
}

export function ImageViewer({ src, label }: { src: string; label: string }): React.JSX.Element {
  const [zoom, setZoom] = useState(1)
  const viewport = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
  }, [zoom])

  const control =
    'flex h-8 min-w-8 items-center justify-center rounded-md hover:bg-white/15 disabled:opacity-40 focus-visible:ring-2'
  return (
    <DialogContent
      surface="media"
      showCloseButton={false}
      aria-describedby={undefined}
      className="grid-rows-[auto_minmax(0,1fr)] text-white"
    >
      <div className="flex items-center gap-1 p-3">
        <DialogTitle className="min-w-0 flex-1 truncate text-sm">{label}</DialogTitle>
        <button
          type="button"
          className={control}
          aria-label={t('縮小')}
          disabled={zoom === 1}
          onClick={() => setZoom(zoom / 2)}
        >
          <ZoomOut className="size-4" />
        </button>
        <button
          type="button"
          className={control + ' w-14 text-xs tabular-nums'}
          aria-label={t('リセット')}
          onClick={() => setZoom(1)}
        >
          {zoom * 100}%
        </button>
        <button
          type="button"
          className={control}
          aria-label={t('拡大')}
          disabled={zoom === 8}
          onClick={() => setZoom(zoom * 2)}
        >
          <ZoomIn className="size-4" />
        </button>
        <DialogClose aria-label={t('閉じる')} className={control}>
          <X className="size-5" />
        </DialogClose>
      </div>
      <div
        ref={viewport}
        className="min-h-0 overflow-auto overscroll-contain"
        tabIndex={0}
        onPointerDown={(event) => {
          if (zoom > 1 && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.scrollBy(-event.movementX, -event.movementY)
          }
        }}
      >
        <img
          src={src}
          alt={label}
          draggable={false}
          className="max-w-none object-contain select-none"
          style={{
            width: zoom * 100 + '%',
            height: zoom * 100 + '%',
            cursor: zoom > 1 ? 'grab' : 'zoom-in'
          }}
          onDoubleClick={() => setZoom(zoom === 1 ? 2 : 1)}
        />
      </div>
    </DialogContent>
  )
}

const AttachmentChip = memo(function AttachmentChip({
  row,
  number,
  onRemove
}: {
  row: Attachment
  number: number
  onRemove: (path: string) => void
}) {
  useLocale()
  const file = previews.get(row)
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const label = src ? `${number} · ${row.name}` : row.name
  const remove = (
    <button
      type="button"
      aria-label={t('{name} を外す', { name: label })}
      className={
        src
          ? 'absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-chat-canvas text-muted-foreground shadow-xs hover:text-foreground focus-visible:ring-2'
          : 'flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
      }
      onClick={() => onRemove(row.path)}
    >
      <X className="size-3" />
    </button>
  )
  if (!src) {
    return (
      <span className="flex min-w-0 max-w-full items-center gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs text-foreground">
        <FileText className="size-3 shrink-0" />
        <span className="max-w-48 truncate">{row.name}</span>
        {remove}
      </span>
    )
  }
  return (
    <span className="relative size-14 shrink-0">
      <Dialog>
        <DialogTrigger
          type="button"
          title={label}
          aria-label={t('添付画像') + ' ' + label}
          className="size-full cursor-zoom-in overflow-hidden rounded-md border border-border bg-chat-canvas hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
        >
          <img
            src={src}
            alt={row.name}
            decoding="async"
            className="size-full object-cover"
            onError={() => setSrc('')}
          />
          <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-xs text-white">
            {number}
          </span>
        </DialogTrigger>
        <ImageViewer src={src} label={label} />
      </Dialog>
      {remove}
    </span>
  )
})

export function AttachmentChips({
  attachments,
  onRemove
}: {
  attachments: Attachment[]
  onRemove: (path: string) => void
}): React.JSX.Element | null {
  // Composers supply inline handlers. Keep dialogs and thumbnails out of
  // the keystroke render path without closing over an old conversation.
  const removeRef = useRef(onRemove)
  useLayoutEffect(() => {
    removeRef.current = onRemove
  }, [onRemove])
  const remove = useCallback((path: string) => removeRef.current(path), [])
  if (!attachments.length) return null
  const hasImages = attachments.some((row) => previews.has(row))
  let number = 0
  return (
    <div
      className={
        'attachment-chips scrollbar-sleek flex max-h-[min(24vh,160px)] flex-wrap items-center overflow-y-auto overscroll-contain ' +
        (hasImages ? 'gap-2 p-2' : 'gap-1 px-1 pb-1')
      }
    >
      {attachments.map((row) => (
        <AttachmentChip
          key={row.path}
          row={row}
          number={previews.has(row) ? ++number : 0}
          onRemove={remove}
        />
      ))}
    </div>
  )
}
