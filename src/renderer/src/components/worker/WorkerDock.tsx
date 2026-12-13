import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { ChevronUp, ChevronRight, GripVertical, Loader2, Square } from 'lucide-react'
import { toast } from 'sonner'
import {
  workerDockChipLabel,
  workerDockGlyphOf,
  workerDockRowState,
  workerDockRowTitle,
  workerDockSummaryOf,
  workerDockWorstGlyph,
  type WorkerDockGlyph,
  type WorkerDockWorkerView
} from '@shared/worker-dock'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type { DispatchSummary, WorkerSummary } from '@renderer/types'
import { shortAge } from '@renderer/lib/format-datetime'
import { ApprovalModeStatus } from '@renderer/components/ApprovalModeStatus'

export const WorkerResumeContext = createContext<ReadonlyMap<string, WorkerSummary>>(new Map())

export function ResumeWorkerButton(props:
  | { worker: Pick<WorkerSummary, 'id'> }
  | { task: Pick<DispatchSummary, 'id' | 'workerId'> }
): React.JSX.Element | null {
  const workerId = 'worker' in props ? props.worker.id : props.task.workerId
  const taskId = 'task' in props ? props.task.id : undefined
  const workers = useContext(WorkerResumeContext)
  const [pending, setPending] = useState(false)
  const worker = workerId && workers.get(workerId)
  if (!worker || !worker.resumableTaskId || (taskId && taskId !== worker.resumableTaskId)) return null
  const sourceId = worker.resumableTaskId
  return (
    <Button
      size="xs"
      variant="outline"
      className="shrink-0"
      data-resume-task={sourceId}
      title={translate('途中の成果を確認し、残りの作業を続けます')}
      disabled={pending}
      onClick={async event => {
        if (event.detail > 1) return
        setPending(true)
        try {
          const next = await window.manta.resumeFailedWorker(worker.botName, worker.id, sourceId)
          if (next.status === 'failed') throw new Error(next.errorMessage || translate('ワーカーが失敗しました。'))
          toast.success(translate('ワーカーを再開しました'), { description: next.task.split('\n')[0].slice(0, 100) })
        } catch (error) {
          toast.error(translate('ワーカーを再開できませんでした'), {
            description: error instanceof Error ? error.message : String(error)
          })
        } finally {
          setPending(false)
        }
      }}
    >
      {pending && <Loader2 className="size-3 animate-spin" />}
      {translate('再開')}
    </Button>
  )
}

/** The worker dock's state mark: Orca's worst-state dot, or the running spinner. */
function WorkerDockGlyphMark(props: {
  glyph: WorkerDockGlyph
}): React.JSX.Element {
  if (props.glyph === 'running') {
    return (
      <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
    )
  }
  return (
    <span
      className={cn(
        'size-2 shrink-0 rounded-full',
        props.glyph === 'ask' || props.glyph === 'failed'
          ? 'bg-destructive'
          : props.glyph === 'queued'
            ? 'bg-yellow-500'
            : 'bg-emerald-500'
      )}
    />
  )
}

/**
 * Batch BB (AZ-F2): the worker dock, Orca's WorkerDockRoster shape —
 * a collapsed chip floating at the transcript's end (worst-state dot,
 * count label, chevron) that opens upward into the roster: the open
 * conversation's workers in card order, then the other-chats group of
 * conversations with workers running under them. A row opens its
 * worker conversation (batch AF plumbing); a running row's hover
 * action is Stop. Clear acknowledges only captured failures in this chat.
 */
export function WorkerDock(props: {
  onClear: (keys: string[]) => void
  own: WorkerDockWorkerView[]
  elsewhere: { key: string; running: number; title: string; openable: boolean }[]
  open: boolean
  onToggle: () => void
  onClose: () => void
  onOpenWorker: (workerId: string) => void
  onStopWorker: (worker: WorkerDockWorkerView) => void
  onOpenElsewhere: (key: string) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!props.open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (
        rootRef.current &&
        event.target instanceof Node &&
        !rootRef.current.contains(event.target)
      ) {
        props.onClose()
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') props.onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [props.open, props.onClose])
  const elsewhereRunning = props.elsewhere.reduce(
    (sum, group) => sum + group.running,
    0
  )
  const label = workerDockChipLabel(
    workerDockSummaryOf(props.own),
    elsewhereRunning,
    translate
  )
  const clearable = props.own.flatMap(view =>
    view.failure && workerDockGlyphOf(view) === 'failed' ? [view.failure.key] : [])
  const worst = workerDockWorstGlyph(props.own, elsewhereRunning)
  return (
    <div ref={rootRef} className="worker-dock relative flex flex-col items-center">
      {props.open && (
        <div className="worker-dock-roster absolute bottom-full left-1/2 z-20 mb-2 max-h-80 w-full max-w-[36.25rem] -translate-x-1/2 overflow-y-auto rounded-xl border border-border bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] p-1.5 shadow-lg">
          {clearable.length >= 2 && (
            <div className="flex justify-end px-1">
              <Button size="xs" variant="ghost" data-clear-failures=""
                onClick={event => { if (event.detail <= 1) props.onClear(clearable) }}>
                {translate('失敗をまとめてクリア（{count} 件）', { count: clearable.length })}
              </Button>
            </div>
          )}
          <div role="list" aria-label={translate('ワーカー')}>
            {props.own.map((view) => {
              const glyph = workerDockGlyphOf(view)
              const title = workerDockRowTitle(view)
              const state = workerDockRowState(view, translate)
              return (
                <div key={view.failure?.key ?? view.id} className="group relative flex items-center gap-1">
                  <button
                    type="button"
                    className="worker-dock-row flex min-w-0 flex-1 items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => props.onOpenWorker(view.id)}
                  >
                    <span className="mt-px flex size-3.5 shrink-0 items-center justify-center">
                      <WorkerDockGlyphMark glyph={glyph} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-xs text-foreground">
                        {title}
                      </span>
                      <ApprovalModeStatus mode={view.approvalMode} />
                      {state && (
                        <span className="truncate text-[11px] text-muted-foreground">
                          {state}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      {shortAge(Date.parse(view.updatedAt))}
                    </span>
                  </button>
                  {glyph === 'failed' && view.failure && (
                    <>
                      <ResumeWorkerButton task={{ workerId: view.id, id: view.failure.taskId }} />
                      <Button size="xs" variant="ghost" className="shrink-0"
                        data-clear-failure={view.failure.taskId}
                        title={translate('履歴と作業を残して確認済みにします')}
                        aria-label={translate('失敗をクリア：{title}', { title })}
                        onClick={event => {
                          if (event.detail <= 1 && view.failure) props.onClear([view.failure.key])
                        }}>
                        {translate('クリア')}
                      </Button>
                    </>
                  )}
                  {glyph === 'running' && (
                    <button
                      type="button"
                      aria-label={translate('{name} · {title} を停止', {
                        name: view.workerName,
                        title
                      })}
                      onClick={() => props.onStopWorker(view)}
                      className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-md bg-chat-canvas text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
                    >
                      <Square className="size-3" />
                    </button>
                  )}
                </div>
              )
            })}
            {props.elsewhere.length > 0 && (
              <>
                <div className="mt-1.5 border-t border-border px-2 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">
                  {translate('他のチャット')}
                </div>
                {props.elsewhere.map((group) => (
                  <button
                    key={group.key}
                    type="button"
                    disabled={!group.openable}
                    aria-label={translate('{chat}、ワーカー {count} 件が実行中、チャットを開く', {
                      chat: group.title,
                      count: group.running
                    })}
                    onClick={() => props.onOpenElsewhere(group.key)}
                    className="worker-dock-elsewhere-row flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left enabled:hover:bg-foreground/5 disabled:cursor-default focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-xs text-foreground">
                        {group.title}
                      </span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {translate('ワーカー {count} 件が実行中', {
                          count: group.running
                        })}
                      </span>
                    </span>
                    {group.openable && (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                ))}
              </>
            )}
          </div>
        </div>
      )}
      <button
        type="button"
        data-worker-dock-pill=""
        aria-expanded={props.open}
        aria-label={label}
        onClick={props.onToggle}
        className="worker-dock-chip flex h-6 items-center gap-1.5 rounded-full border border-border bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] px-2.5 text-[11px] text-foreground shadow-xs hover:bg-foreground/5"
      >
        <WorkerDockGlyphMark glyph={worst} />
        <span>{label}</span>
        <ChevronUp
          className={cn(
            'size-3 text-muted-foreground transition-transform',
            props.open && 'rotate-180'
          )}
        />
      </button>
    </div>
  )
}

/**
 * The registered-worker row's reorder grip (Orca's
 * sortable-account-rows shape): one focusable handle that starts
 * the drag and, on click or keyboard, opens a small menu with the
 * same move-up/move-down operations; ArrowUp/ArrowDown on the
 * handle (or inside the menu) steps the row directly. The drag
 * itself is HTML5 DnD on the button, so the row's dragover/drop
 * handlers own the insertion line and the save-on-drop.
 */
export function WorkerReorderHandle(props: {
  name: string
  disabled: boolean
  moveUp: boolean
  moveDown: boolean
  onMove: (delta: -1 | 1) => void
  onDragStart: (event: React.DragEvent<HTMLButtonElement>) => void
  onDragEnd: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const move = (delta: -1 | 1): void => {
    setOpen(false)
    props.onMove(delta)
  }
  const step = (key: string): boolean => {
    if (props.disabled) return false
    if (key === 'ArrowUp' && props.moveUp) {
      move(-1)
      return true
    }
    if (key === 'ArrowDown' && props.moveDown) {
      move(1)
      return true
    }
    return false
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          draggable={!props.disabled}
          disabled={props.disabled}
          data-worker-drag-handle={props.name}
          aria-label={translate('{name}を並べ替え', { name: props.name })}
          aria-keyshortcuts="ArrowUp ArrowDown"
          title={translate('ドラッグして並べ替え')}
          onDragStart={(event) => {
            setOpen(false)
            props.onDragStart(event)
          }}
          onDragEnd={props.onDragEnd}
          onKeyDown={(event) => {
            if (step(event.key)) event.preventDefault()
          }}
          className={cn(
            'flex size-6 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground opacity-60 transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none group-hover/worker-row:opacity-100 active:cursor-grabbing',
            open && 'opacity-100'
          )}
        >
          <GripVertical className="size-3.5" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-44 p-1"
        onKeyDown={(event) => {
          if (step(event.key)) event.preventDefault()
        }}
      >
        <button
          type="button"
          disabled={props.disabled || !props.moveUp}
          aria-label={translate('{name}を上へ移動', { name: props.name })}
          onClick={() => move(-1)}
          className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
        >
          {translate('上へ移動')}
        </button>
        <button
          type="button"
          disabled={props.disabled || !props.moveDown}
          aria-label={translate('{name}を下へ移動', { name: props.name })}
          onClick={() => move(1)}
          className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
        >
          {translate('下へ移動')}
        </button>
      </PopoverContent>
    </Popover>
  )
}
