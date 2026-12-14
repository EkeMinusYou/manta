import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  Bot,
  ChevronDown,
  ChevronRight,
  Clock,
  Square,
  Trash2,
  Workflow,
  X
} from 'lucide-react'
import { panelWorkerLabel } from '@shared/panel-chat-search'
import { Button } from '@renderer/components/ui/button'
import { useScreenScroll } from '@renderer/use-screen-scroll'
import { Textarea } from '@renderer/components/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import { type ComposerDraftStore } from '@renderer/lib/composer-drafts'
import { useComposerDraft } from '@renderer/lib/use-composer-draft'
import { isComposerComposing } from '@renderer/lib/composer-keydown'
import type {
  ApprovalDecision,
  BotSummary,
  DispatchSummary,
  QuestionAnswers,
  WorkerPlacement,
  WorkerPrompt,
  WorkerReadResult,
  WorkerSummary
} from '@renderer/types'
import type { PendingQuestion } from '@renderer/lib/chat-item'
import { ResumeWorkerButton } from '@renderer/components/worker/WorkerDock'
import { MarkdownMessage, UserMessageText } from '@renderer/components/chat/ChatRows'
import { agentLabel } from '@renderer/lib/agent-permissions'
import { ApprovalModeStatus } from '@renderer/components/ApprovalModeStatus'
import { ChatBehaviorContext } from '@renderer/lib/app-contexts'
import {
  applyComposerMarkdownKey,
  ComposerBackdrop
} from '@renderer/components/composer/ComposerParts'
import { QuestionPanel, ApprovalCard } from '@renderer/components/chat/Gates'
import { FormSelect } from '@renderer/components/settings/SettingsPrimitives'
import { useComposerComposition } from '@renderer/lib/use-composer-composition'
import { useDispatchResultDetail } from '@renderer/lib/use-dispatch-result-detail'

export function placementLabel(placement: WorkerPlacement): string {
  switch (placement) {
    case 'current':
      return translate('そのフォルダで実行')
    case 'new-child':
      return translate('ボットホーム配下にワークツリー')
    case 'new-top-level':
      return translate('ワークツリー（ホスト管理）')
  }
}

/**
 * One worker dispatch as an Orca event row in the chat (map adaptation
 * A6): a one-line summary — who ran what where, with the run state as
 * the icon's corner badge — and the details (task, placement, result)
 * on demand under it: the row toggles them open, Orca's event-row
 * shape (batch AH, AE #13; the always-open panel was habit, not a
 * reason). A worktree dispatch keeps its worktree until the owner
 * discards it here (inside the details).
 */
export function WorkerCard(props: {
  recovered: boolean
  /** An explicit successor is still running (#94): history, not the latest state. */
  resuming?: boolean
  /** The latest explicit successor already failed (#94): its card carries the failure. */
  superseded?: boolean
  /** The lineage cannot be told apart (#94): ask the owner to confirm. */
  indeterminate?: boolean
  reports?: string[]
  dispatch: DispatchSummary
  /** The dispatch account as the owner names it (batch W): display label or slug. */
  accountLabel: string
  onDiscard: (dispatchId: string) => void
  /** Open the worker's own conversation (batch AF; Orca's card → chat tab). */
  onOpenWorker?: (workerId: string) => void
  /** #156: a full detail fetched for this card, to merge back into the owner's dispatch state. */
  onResultDetailLoaded?: (detail: DispatchSummary) => void
}): React.JSX.Element {
  const { dispatch } = props
  const [expanded, setExpanded] = useState(false)
  // #156: expanding the card is when the full body is needed; the
  // shared hook fetches this one dispatch's detail then (keyed to
  // bot+dispatch, retryable after a failure).
  const {
    detail: detailForDispatch,
    failed: detailFailed,
    needsDetail,
    retry: retryDetail
  } = useDispatchResultDetail(dispatch, expanded, props.onResultDetailLoaded)
  const statusLabel =
    dispatch.status === 'running'
      ? translate('実行中')
      : dispatch.status === 'failed'
        ? props.recovered ? translate('失敗（後続の依頼は成功）')
          : props.resuming ? translate('失敗（再開中）')
          : props.superseded ? translate('失敗（後続も失敗）')
          : props.indeterminate ? translate('要確認')
          : translate('失敗')
        : translate('完了')
  return (
    <div
      data-dispatch-id={dispatch.id}
      className={cn(
        'worker-card group/event-row relative flex min-h-6 items-start gap-1.5 font-sans text-sm leading-relaxed text-chat-foreground-faint',
        dispatch.status
      )}
    >
      <span className="relative mt-[3px] flex size-3.5 shrink-0 items-center justify-center">
        <Bot className="size-3.5" />
        {dispatch.status === 'failed' && !props.recovered && !props.resuming && !props.superseded && (
          <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
            <X className="size-1.5 text-white" strokeWidth={3.5} />
          </span>
        )}
        {dispatch.status === 'done' && (
          <span className="absolute -right-1 -bottom-1 size-2 rounded-full bg-status-success ring-1 ring-chat-canvas" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-h-6 items-center gap-1.5">
          {/* #138: name the subject so a settled home turn's header
              sitting directly above this card never reads as the
              same run — the pill below already carries the state. */}
          <span className="shrink-0 text-xs text-chat-foreground-faint">
            {translate('ワーカー')}
          </span>
          {dispatch.workerId && props.onOpenWorker ? (
            <button
              type="button"
              className="worker-open-conversation max-w-[45%] shrink-0 truncate rounded-sm font-medium text-chat-foreground hover:underline focus-visible:ring-1 focus-visible:ring-ring"
              title={translate('ワーカーとの会話を開く')}
              aria-label={dispatch.workerName + ' · ' + translate('ワーカーとの会話を開く')}
              onClick={() => props.onOpenWorker?.(dispatch.workerId as string)}
            >
              {dispatch.workerName}
            </button>
          ) : (
            <span className="max-w-[45%] shrink-0 truncate">{dispatch.workerName}</span>
          )}
          <button
            type="button"
            aria-expanded={expanded}
            data-dispatch-toggle=""
            onClick={() => setExpanded((value) => !value)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left focus-visible:ring-1 focus-visible:ring-ring"
          >
            <span className="min-w-0 truncate" title={dispatch.projectName}>{dispatch.projectName}</span>
            <span
              title={statusLabel}
              className={cn(
                'max-w-[70%] shrink-0 truncate rounded-full px-1.5 py-0.5 text-xs',
                dispatch.status === 'running' ? 'bg-primary/10 text-primary'
                  : dispatch.status === 'done' ? 'bg-status-success/10 text-status-success'
                    : props.recovered || props.resuming || props.superseded ? 'bg-muted text-muted-foreground'
                      : 'bg-destructive/10 text-destructive'
              )}
            >
              {statusLabel}
            </span>
            <ChevronRight className={cn('ml-auto size-3.5 shrink-0', expanded && 'rotate-90')} />
          </button>
          {dispatch.status === 'failed' && <ResumeWorkerButton task={dispatch} />}
        </div>
        {expanded && (
        <div className="mt-0.5 mb-1 rounded-[10px] bg-foreground/[0.035] px-2 pt-1.5 pb-2">
          <div className="break-words whitespace-pre-wrap text-chat-foreground">
            {dispatch.task}
          </div>
          <div className="mt-1 text-xs break-words text-chat-foreground-faint">
            {agentLabel(dispatch.agent)} {translate('· アカウント')}{props.accountLabel} {translate('· 作業場所')}{' '}
            {dispatch.workdir}
            {dispatch.branch ? translate(' · ブランチ {branch}', { branch: dispatch.branch }) : ''}
            {dispatch.effectivePlacement === 'worktree' && dispatch.placement === 'current'
              ? translate(' · リポジトリのためワークツリーで実行')
              : ''}
          </div>
          {props.reports?.map((report, index) => (
            <div key={index} data-delivery-notice="worker" className="mt-2 whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
              {report}
            </div>
          ))}
          {dispatch.status === 'done' && (detailForDispatch?.resultText ?? dispatch.resultText) && (
            <div className="mt-2 text-chat-foreground">
              <MarkdownMessage text={detailForDispatch?.resultText ?? dispatch.resultText} />
              {(detailForDispatch?.resultTruncated ?? dispatch.resultTruncated) &&
                (detailForDispatch?.resultFile ?? dispatch.resultFile) && (
                <div className="mt-1 text-xs text-chat-foreground-faint">
                  {translate('結果が長いため省略されました。全文：')}
                  {detailForDispatch?.resultFile ?? dispatch.resultFile}
                </div>
              )}
            </div>
          )}
          {dispatch.status === 'done' && !detailForDispatch?.resultText && !dispatch.resultText && (
            <div className="mt-1 text-xs text-chat-foreground-faint">
              {translate('（出力はありませんでした）')}</div>
          )}
          {expanded && needsDetail && detailFailed && (
            <div className="mt-1">
              <Button
                size="xs"
                variant="ghost"
                title={translate('結果の詳細を読み直します')}
                onClick={retryDetail}
              >
                {translate('結果の詳細を読み込む')}
              </Button>
            </div>
          )}
          {dispatch.status === 'failed' && (
            <div className="mt-1 text-destructive">
              {dispatch.errorMessage ?? translate('ワーカーが失敗しました。')}
              {dispatch.failure?.kind === 'not_authenticated' && (
                <div className="mt-1 text-xs text-chat-foreground-faint">
                  {translate('ワーカーのアカウント（')}{props.accountLabel}{translate("）が未ログインのようです。\n                  アカウント欄からログインしてください。")}</div>
              )}
            </div>
          )}
          {dispatch.effectivePlacement === 'worktree' && (
            <div className="mt-2 flex items-center gap-2">
              {dispatch.discarded ? (
                <span className="text-xs text-chat-foreground-faint">
                  {translate('ワークツリーは破棄済みです')}</span>
              ) : dispatch.worktreeCleaned ? (
                <span className="text-xs text-chat-foreground-faint">
                  {translate('ワークツリーは片付けられました（ブランチは残っています）')}</span>
              ) : dispatch.status !== 'running' && dispatch.worktreeKeptReason ? (
                <>
                  <span className="text-xs text-chat-foreground-faint">
                    {dispatch.worktreeKeptReason}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-muted-foreground"
                    title={translate('ワークツリーとブランチを削除します（変更は失われます）')}
                    onClick={() => props.onDiscard(dispatch.id)}
                  >
                    <Trash2 className="size-3" />
                    {translate('ワークツリーを破棄')}</Button>
                </>
              ) : (
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-muted-foreground"
                  disabled={dispatch.status === 'running'}
                  title={translate('ワークツリーとブランチを削除します（変更は失われます）')}
                  onClick={() => props.onDiscard(dispatch.id)}
                >
                  <Trash2 className="size-3" />
                  {translate('ワークツリーを破棄')}</Button>
              )}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  )
}

/** Who asked for a worker task, for the transcript's attribution. */
function workerTaskSender(task: DispatchSummary): 'owner' | 'bot' | 'worker' {
  if (task.sentBy) return task.sentBy
  if (task.origin === 'ui') return 'owner'
  if (task.parentTaskId) return 'worker'
  return 'bot'
}

/**
 * A worker's own conversation (batch AF; Orca's worker chat tab,
 * opened by openOrchestrationWorker): the worker's task record as a
 * transcript — briefs attributed to who sent them (the owner, the
 * bot, a parent worker), results in the bot chats' rendering family
 * — with a composer that talks to the worker directly. The owner's
 * words are plain owner turns in the worker's record (batch AC's
 * origin discipline in reverse: never host-injected). A discarded
 * worker is read-only with the reason stated; a released worker's
 * send starts a fresh session in the same workdir, and the composer
 * says so before the owner types.
 */
/**
 * The worker conversation's composer (#127): subscribes to this
 * worker's own draft key alone, so typing re-renders this box —
 * never the task transcript above it or the app shell. Send
 * reads the store's latest value; a failure keeps the draft and
 * shows the error here, as before.
 */
function WorkerComposer(props: {
  released: boolean
  running: boolean
  hasQueuedBriefs: boolean
  workerName?: string
  draftStore: ComposerDraftStore
  draftKey: string
  /** Send an owner message; resolves 'queued'/'sent' or an error string. */
  onSend: (text: string) => Promise<'sent' | 'queued' | string>
}): React.JSX.Element {
  const draft = useComposerDraft(props.draftStore, props.draftKey)
  const setDraft = (value: string): void => props.draftStore.set(props.draftKey, value)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const { liveComposition, compositionHandlers } = useComposerComposition(setComposing, setDraft)
  const backdropInnerRef = useRef<HTMLDivElement | null>(null)
  const behavior = useContext(ChatBehaviorContext)
  const send = async (): Promise<void> => {
    const text = props.draftStore.get(props.draftKey).trim()
    if (!text || sending) return
    setSending(true)
    setSendError(null)
    try {
      const result = await props.onSend(text)
      if (result !== 'sent' && result !== 'queued') setSendError(result)
    } finally {
      setSending(false)
    }
  }
  const { released, running } = props
  return (
        <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1 rounded-xl border border-border bg-card p-1.5">
      {released && (
        <div className="px-2 pt-1 text-xs text-chat-foreground-faint">
          {translate('このワーカーは解放されています。送信すると、同じ作業フォルダで新しいセッションが始まります。')}</div>
      )}
      {running && (
        <div className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
          <Clock className="size-3 shrink-0" />
          {translate('現在のタスク終了後に送信')}
        </div>
      )}
      {props.hasQueuedBriefs && !running && (
        <div className="px-2 pt-1 text-xs text-chat-foreground-faint">
          {translate('メッセージは送信待ちに並んでいます。')}</div>
      )}
      <div className="flex items-end gap-1">
        <div className="relative min-w-0 flex-1">
          {behavior.composerMarkdown && (
            <ComposerBackdrop
              text={liveComposition?.text ?? draft}
              metricsClassName="px-2 pt-1.5 text-sm"
              barLeft={-5}
              innerRef={backdropInnerRef}
              composing={liveComposition}
            />
          )}
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onScroll={(event) => {
              const inner = backdropInnerRef.current
              if (inner) {
                inner.style.transform = `translateY(${-event.currentTarget.scrollTop}px)`
              }
            }}
            {...compositionHandlers}
            onKeyDown={(event) => {
              if (isComposerComposing(event, composing)) return
              if (behavior.composerMarkdown && applyComposerMarkdownKey(event, draft, setDraft)) return
              if (event.key !== 'Enter' || event.shiftKey) return
              event.preventDefault()
              if (!event.repeat) void send()
            }}
            placeholder={translate('{name} へのメッセージ', {
              name: props.workerName ?? translate('ワーカー')
            })}
            rows={1}
            style={
              behavior.composerMarkdown
                ? {
                    color: 'transparent',
                    caretColor: 'var(--chat-foreground-strong)'
                  }
                : undefined
            }
            className="scrollbar-sleek block max-h-[min(8lh,24dvh)] min-h-8 w-full field-sizing-content resize-none bg-transparent px-2 pt-1.5 text-sm text-chat-foreground-strong outline-none placeholder:text-chat-foreground-faint disabled:opacity-60"
          />
        </div>
        <Button
          size="icon-sm"
          aria-label={translate('送信')}
          title={translate('送信')}
          disabled={!draft.trim() || sending}
          onClick={() => void send()}
        >
          <ArrowUp />
        </Button>
      </div>
      {sendError && (
        <div className="worker-send-error max-h-[12dvh] overflow-y-auto px-2 text-xs text-destructive [overflow-wrap:anywhere]">
          {sendError}
        </div>
      )}
    </div>
  )
}

export function WorkerView(props: {
  scrollKey: string
  /**
   * Bumped by every (re)selection of this worker (openWorker). A
   * switch remounts this view and attach follows the tail via the
   * pinned screen position; re-selecting the worker already open
   * does not remount, so the bump is what jumps it to the tail.
   */
  revealNonce: number
  bot: BotSummary
  /** The worker summary from the bot's list (null until it lands). */
  worker: WorkerSummary | null
  /** The conversation read (worker + its tasks); null while loading. */
  read: WorkerReadResult | null
  /** The read failed: the worker's record is unavailable. */
  readError: boolean
  /** The worker's account as the owner names it (batch W). */
  accountLabel: string
  /** This worker's parked prompts (approvals and questions). */
  prompts: WorkerPrompt[]
  /** A worker id's display name, for parent-worker attribution. */
  workerNameOf: (workerId: string) => string | undefined
  /**
   * This worker conversation's scoped draft store + key (batch AG
   * keys in the #127 store): the composer subscribes, this view
   * never re-renders for a keystroke.
   */
  draftStore: ComposerDraftStore
  draftKey: string
  onBack: () => void
  /** Send an owner message; resolves 'queued' when it waits for the
   * running task, 'sent' when a task started, or an error string. */
  onSend: (text: string) => Promise<'sent' | 'queued' | string>
  onStop: () => void
  onApproval: (requestId: string, decision: ApprovalDecision) => void
  onAnswerQuestion: (requestId: string, answers: QuestionAnswers) => void
  onDismissQuestion: (requestId: string) => void
}): React.JSX.Element {
  const { attach, scrollToBottom } = useScreenScroll(`worker:${props.scrollKey}`, true)
  const seenRevealNonceRef = useRef(props.revealNonce)
  useLayoutEffect(() => {
    if (seenRevealNonceRef.current === props.revealNonce) return
    seenRevealNonceRef.current = props.revealNonce
    scrollToBottom()
  }, [props.revealNonce, scrollToBottom])
  const read = props.read
  const worker = read?.worker ?? props.worker
  const discarded = worker?.status === 'discarded'
  const released = !!worker?.releasedAt
  const running = worker?.status === 'running'
  const question = props.prompts.find((prompt) => prompt.kind === 'question')
  const questionPending: PendingQuestion | null =
    question && question.kind === 'question'
      ? { requestId: question.requestId, questions: question.questions }
      : null

  const statusChip = worker
    ? worker.status === 'running'
      ? { label: translate('実行中'), dot: 'bg-agent-working animate-pulse' }
      : worker.status === 'idle'
        ? { label: translate('待機中'), dot: 'bg-status-success' }
        : worker.status === 'discarded'
          ? { label: translate('破棄済み'), dot: 'bg-chat-foreground-faint' }
          : { label: translate('終了'), dot: 'bg-chat-foreground-faint' }
    : null

  return (
    <div className="worker-view relative flex min-h-0 min-w-0 flex-1 flex-col">
      {/* The header is Orca's overlaid title bar (batch AG, AE
          #16): a transparent strip over the transcript, the
          worker's identity a centered pill. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-12 items-center gap-2 px-3">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={translate('ホームに戻る')}
          title={translate('ホームに戻る')}
          className="pointer-events-auto text-muted-foreground"
          onClick={props.onBack}
        >
          <ArrowLeft />
        </Button>
        <Popover key={props.scrollKey}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={!worker}
              aria-label={translate('ワーカーの詳細')}
              title={translate('ワーカーの詳細')}
              className="pointer-events-auto absolute left-1/2 flex h-8 max-w-[calc(100%-6rem)] -translate-x-1/2 items-center gap-1.5 rounded-full bg-(--notice-surface) px-3 shadow-(--bot-home-banner-shadow) hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
            >
              <Workflow className="size-4 shrink-0 text-chat-foreground-faint" />
              <span className="min-w-0 max-w-80 truncate text-[13px] font-medium text-popover-foreground">
                {worker ? panelWorkerLabel(worker) : translate('ワーカー')}
              </span>
              {statusChip && (
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <span className={cn('size-1.5 rounded-full', statusChip.dot)} />
                  {statusChip.label}
                </span>
              )}
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          {worker && (
            <PopoverContent
              aria-label={translate('ワーカーの詳細')}
              collisionPadding={12}
              wheelScroll
              className="max-h-(--radix-popover-content-available-height) w-96 max-w-[calc(100vw-24px)] overflow-y-auto p-3"
            >
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs select-text [overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
                <dt>{translate('ワーカー名')}</dt>
                <dd>{translate('{name}（ID：{id}）', { name: worker.workerName, id: worker.id })}</dd>
                <dt>{translate('プロジェクト')}</dt><dd>{worker.projectName}</dd>
                <dt>{translate('エージェント')}</dt><dd>{agentLabel(worker.agent)}</dd>
                <dt>{translate('アカウント')}</dt><dd>{props.accountLabel}</dd>
                <dt>{translate('作業場所')}</dt><dd className="font-mono">{worker.workdir}</dd>
                {worker.branch && (
                  <>
                    <dt>{translate('ブランチ')}</dt><dd className="font-mono">{worker.branch}</dd>
                  </>
                )}
              </dl>
            </PopoverContent>
          )}
        </Popover>
        <span className="flex-1" />
        {running && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={translate('停止')}
            title={translate('停止')}
            className="pointer-events-auto"
            onClick={props.onStop}
          >
            <Square />
          </Button>
        )}
      </div>
      <div className="mt-12 flex shrink-0 flex-wrap items-center justify-center gap-x-3 px-3 text-center text-xs text-chat-foreground-faint">
        {worker && (
          <span className="min-w-0 truncate">
            {worker.workerName} · {worker.projectName} · {agentLabel(worker.agent)}
          </span>
        )}
        <ApprovalModeStatus mode={props.worker?.approvalMode ?? worker?.approvalMode} />
      </div>
      {/* Only the transcript takes the remaining height. Keep the composer
          in flow above the shell's usage strip, even with a long history. */}
      <div className="relative min-h-0 flex-1">
        <div
          data-worker-transcript=""
          ref={attach}
          className="scrollbar-sleek h-full overflow-y-auto [overflow-wrap:anywhere]"
        >
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-4 px-4 py-3">
            {props.readError ? (
              <div className="worker-unavailable flex flex-col items-center gap-1 py-16 text-center">
                <p className="text-sm text-chat-foreground">
                  {translate('このワーカーの記録は読み込めませんでした。')}</p>
                <p className="text-[13px] text-chat-foreground-faint">
                  {translate('ワーカーの記録ファイルが見つからないか、壊れています。')}</p>
              </div>
            ) : !read ? (
              <div className="py-16 text-center text-sm text-chat-foreground-faint">
                {translate('ワーカーの記録を読み込んでいます…')}</div>
            ) : (
              <>
                {read.tasks.length === 0 && (
                  <div className="chat-empty flex flex-col items-center gap-1 py-16 text-center">
                    <p className="text-sm text-chat-foreground">
                      {translate('このワーカーにはまだタスクがありません。')}</p>
                  </div>
                )}
                {read.tasks.map((task) => {
                  const sender = workerTaskSender(task)
                  return (
                    <div key={task.id} className="flex flex-col gap-2">
                      {sender === 'owner' ? (
                        <div className="flex justify-end">
                          <div className="max-w-[85%] rounded-2xl bg-secondary px-3.5 py-2 font-sans text-sm whitespace-pre-wrap text-secondary-foreground">
                            <UserMessageText text={task.task} />
                          </div>
                        </div>
                      ) : (
                        <div className="font-sans text-sm leading-relaxed">
                          <div className="mb-1 flex items-center gap-1.5 text-xs text-chat-foreground-faint">
                            {sender === 'bot' ? (
                              <>
                                <Bot className="size-3.5" />
                                {props.bot.name}
                              </>
                            ) : (
                              <>
                                <Workflow className="size-3.5" />
                                {(task.parentWorkerId &&
                                  props.workerNameOf(task.parentWorkerId)) ||
                                  translate('ワーカー')}
                              </>
                            )}
                          </div>
                          <div className="break-words whitespace-pre-wrap text-chat-foreground">
                            {task.task}
                          </div>
                        </div>
                      )}
                      {task.status === 'done' && task.resultText && (
                        <div className="font-sans text-sm leading-relaxed text-chat-foreground">
                          <MarkdownMessage text={task.resultText} />
                          {task.resultTruncated && task.resultFile && (
                            <div className="mt-1 text-xs text-chat-foreground-faint">
                              {translate('結果が長いため省略されました。全文：')}{task.resultFile}
                            </div>
                          )}
                        </div>
                      )}
                      {task.status === 'done' && !task.resultText && (
                        <div className="text-xs text-chat-foreground-faint">
                          {translate('（出力はありませんでした）')}</div>
                      )}
                      {task.status === 'failed' && (
                        <div className="flex flex-wrap items-center gap-2 font-sans text-sm">
                          <span className="text-destructive [overflow-wrap:anywhere]">
                            {task.errorMessage ?? translate('ワーカーが失敗しました。')}
                          </span>
                          <ResumeWorkerButton task={task} />
                        </div>
                      )}
                    </div>
                  )
                })}
                {(read.worker.queuedBriefs ?? []).map((brief, index) => (
                  <div key={`queued-${index}`} className="flex flex-col items-end gap-1">
                    <div className="max-w-[85%] rounded-2xl bg-secondary px-3.5 py-2 font-sans text-sm whitespace-pre-wrap text-secondary-foreground opacity-70">
                      {brief.text}
                    </div>
                    <span className="flex items-center gap-1 text-xs text-chat-foreground-faint">
                      <Clock className="size-3" />
                      {translate('送信待ち')}</span>
                  </div>
                ))}
                {props.prompts
                  .filter((prompt) => prompt.kind === 'approval')
                  .map((prompt) =>
                    prompt.kind === 'approval' ? (
                      <ApprovalCard
                        key={prompt.requestId}
                        approval={prompt}
                        workerName={prompt.workerName}
                        onRespond={props.onApproval}
                      />
                    ) : null
                  )}
              </>
            )}
          </div>
        </div>
      </div>
      {questionPending && (
        <div className="scrollbar-sleek max-h-[25%] shrink-0 overflow-y-auto px-3 pb-2">
          <QuestionPanel
            pending={questionPending}
            onAnswer={(requestId, answers) =>
              props.onAnswerQuestion(requestId, answers)
            }
            onDismiss={() => props.onDismissQuestion(questionPending.requestId)}
          />
        </div>
      )}
      <div className="shrink-0 px-3 pb-2">
        {discarded ? (
          <div className="worker-readonly-note mx-auto w-full max-w-(--chat-content-max-width) rounded-xl border border-border bg-card px-3 py-2.5 text-[13px] text-chat-foreground-faint">
            {read?.worker.worktreeCleanedAt
              ? translate('このワーカーは破棄され、ワークツリーも削除されました。記録は残りますが、新しいメッセージは送れません。')
              : translate('このワーカーは破棄されました。記録は残りますが、新しいメッセージは送れません。')}
          </div>
        ) : (
          <WorkerComposer
            released={released}
            running={running}
            hasQueuedBriefs={!!worker?.queuedBriefs?.length}
            workerName={worker?.workerName}
            draftStore={props.draftStore}
            draftKey={props.draftKey}
            onSend={props.onSend}
          />
        )}
      </div>
    </div>
  )
}

/**
 * The prompt-cache countdown (batch R; Orca's §7
 * `claudePromptCacheTimer`): while the timer is on, a Claude bot's
 * header shows how long the prompt cache from its last turn stays
 * warm — the window in which the next message is cheap, and the
 * horizon the idle compaction judges against. Reads the session
 * manager's activity stamp through the bridge; renders nothing when
 * there is no live stamp or the cache has already expired.
 */
export function PromptCacheCountdown(props: {
  botName: string
  ttlMs: number
}): React.JSX.Element | null {
  const [lastActivityAt, setLastActivityAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let live = true
    let ticks = 0
    const read = (): void => {
      void window.manta
        .getSessionActivity(props.botName)
        .then((value) => {
          if (live) setLastActivityAt(value.lastActivityAt)
        })
        .catch(() => undefined)
    }
    read()
    const timer = setInterval(() => {
      setNow(Date.now())
      ticks += 1
      if (ticks % 15 === 0) read()
    }, 1000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [props.botName])
  if (lastActivityAt === null) return null
  const remaining = props.ttlMs - (now - lastActivityAt)
  if (remaining <= 0) return null
  const seconds = Math.ceil(remaining / 1000)
  const label =
    seconds >= 60
      ? translate('{value}分{value2}秒', { value: Math.floor(seconds / 60), value2: String(seconds % 60).padStart(2, '0') })
      : translate('{seconds}秒', { seconds: seconds })
  return (
    <span
      className="prompt-cache-countdown hidden shrink-0 items-center gap-1 text-xs text-muted-foreground md:flex"
      title={translate('プロンプトキャッシュが有効な残り時間')}
    >
      <Clock className="size-3" />
      {translate('キャッシュ 残り')}{label}
    </span>
  )
}

/**
 * The queued-item edit field (#127): the text is local to this
 * form, so typing in it never re-renders the app shell (only the
 * edited row's id lives in App state). Keyed by item id at the
 * call site, so a different row starts from its own text.
 */
export function QueuedEditForm(props: {
  initialText: string
  onSave: (text: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const [text, setText] = useState(props.initialText)
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <textarea
        className="queued-edit w-full resize-none rounded-md border border-border bg-background px-2 py-1 text-[13px] text-foreground outline-none"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoFocus
      />
      <span className="flex gap-1">
        <Button
          size="xs"
          onClick={() => props.onSave(text)}
          disabled={!text.trim()}
        >
          {translate('保存')}</Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => props.onCancel()}
        >
          {translate('キャンセル')}</Button>
      </span>
    </span>
  )
}

/**
 * The worker-dispatch panel above the home composer (#127): the
 * task text is local to this panel, so typing in it never
 * re-renders the app shell. The owner text across a close is
 * kept by the caller's stash ref (close stashes, reopen seeds).
 */
export function DispatchPanel(props: {
  boundProjectName: string | null
  workerOptions: { value: string; label: string }[]
  worker: string
  onWorkerChange: (value: string) => void
  initialTask: string
  error: string | null
  onClose: (task: string) => void
  onSubmit: (task: string) => void
}): React.JSX.Element {
  const [task, setTask] = useState(props.initialTask)
  return (
    <div className="dispatch-panel rounded-xl border border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium text-card-foreground">
          {translate('ワーカーに作業を依頼')}</span>
        <Button
          size="xs"
          variant="secondary"
          onClick={() => props.onClose(task)}
        >
          {translate('閉じる')}</Button>
      </div>
      {props.boundProjectName === null ? (
        <div className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {translate('依頼にはプロジェクトの紐付けが必要です。「設定」からプロジェクトを紐付けてください。')}</div>
      ) : (
        <>
          <div className="mt-2.5 flex gap-2">
            <FormSelect
              className="flex-1"
              value={props.worker}
              onValueChange={props.onWorkerChange}
              options={props.workerOptions}
            />
          </div>
          <div className="mt-2 text-xs text-muted-foreground">
            {translate('プロジェクト：{name}', { name: props.boundProjectName })}</div>
          <Textarea
            className="mt-2 w-full resize-none"
            value={task}
            onChange={(e) => setTask(e.target.value)}
            placeholder={translate('ワーカーへの作業内容（例： README の誤字を直して）')}
            rows={3}
            autoFocus
          />
          {props.error && (
            <div className="form-error mt-2 text-xs text-destructive">
              {props.error}
            </div>
          )}
          <div className="mt-2 flex items-center gap-2">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">
              {translate("Git リポジトリでは新しいワークツリーで作業します。結果は\n                            このチャットに戻ります。")}</span>
            <Button
              size="sm"
              onClick={() => props.onSubmit(task)}
              disabled={!task.trim()}
            >
              {translate('依頼する')}</Button>
          </div>
        </>
      )}
    </div>
  )
}
