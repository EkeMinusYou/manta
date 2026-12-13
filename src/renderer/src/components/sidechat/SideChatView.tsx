import { Fragment, useContext, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, Paperclip, Square, Trash2 } from 'lucide-react'
import {
  appendSelectionQuote,
  formatSelectionQuote,
  replyExcerpt,
  withReplyContext,
  type ReplyTarget
} from '@shared/reply-quote'
import { turnForkOffered, turnRewindOffered } from '@shared/turns'
import { type ContextUsageSummary } from '@shared/context-usage'
import { type WorkerDockWorkerView } from '@shared/worker-dock'
import { truncateGraphemes } from '@shared/text-truncate'
import { Button } from '@renderer/components/ui/button'
import { useScreenScroll } from '@renderer/use-screen-scroll'
import { AttachmentChips } from '@renderer/components/AttachmentChips'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/class-names'
import { isDefaultSideChatTitle, t as translate } from '@renderer/lib/i18n'
import {
  recoveredAttachmentsAfterFailedSend,
  recoveredDraftAfterFailedSend,
  type ComposerDraftStore
} from '@renderer/lib/composer-drafts'
import { useComposerDraft } from '@renderer/lib/use-composer-draft'
import { isComposerComposing } from '@renderer/lib/composer-keydown'
import {
  toolRunEffectiveOpen,
  toolRunSpans,
  withToolRunOpen,
  type ToolActivityDisplay
} from '@renderer/lib/tool-run-fold'
import type {
  ApprovalDecision,
  BotSummary,
  BotChatSummary,
  ComposerCatalog,
  QuestionAnswers,
  SessionAttachment
} from '@renderer/types'
import type { ChatItem, ToolItem, TurnGroup, PendingApproval, PendingQuestion } from '@renderer/lib/chat-item'
import { isToolChatItem, isEmptyAssistantChatItem, groupTurnRows } from '@renderer/lib/chat-item'
import { WorkerDock } from '@renderer/components/worker/WorkerDock'
import {
  TurnHeader,
  MarkdownMessage,
  ReplyQuoteChip,
  UserMessageText,
  MessageActions,
  hostTurnNoticeText,
  DeliveryNoticeRow,
  SystemRow,
  MemoryUpdatedRow,
  TidyUpLine
} from '@renderer/components/chat/ChatRows'
import { ChatBehaviorContext } from '@renderer/lib/app-contexts'
import { useFindInChat, findRowClass } from '@renderer/lib/find-in-chat'
import { FindBar } from '@renderer/components/chat/FindBar'
import {
  applyComposerMarkdownKey,
  ComposerBackdrop,
  SelectionQuotePopover,
  PromptSuggestionGhost,
  DropAttachOverlay
} from '@renderer/components/composer/ComposerParts'
import { QuestionPanel, ApprovalCard } from '@renderer/components/chat/Gates'
import { ToolRow, ToolRun } from '@renderer/components/chat/ToolRows'
import { ModelEffortChips, ContextUsageRing } from '@renderer/components/composer/ComposerPickers'
import { handleComposerPaste, useFileDrop, droppedFilePaths } from '@renderer/lib/use-file-drop'
import { useComposerComposition } from '@renderer/lib/use-composer-composition'

/** A transcript for a side chat: the main chat's row shapes, compact. */
function SideChatTranscript(props: {
  items: ChatItem[]
  onToggleTool: (id: string) => void
  /**
   * Tool-run folds (#124): the App-owned toggle state (scoped by this
   * conversation at the call site) or, absent, a local one. Runs
   * start closed exactly like the home transcript's; the callback
   * receives the run's next effective state (find-forced opens
   * included); find opens the current hit's run over the recorded
   * fold without rewriting it (the turns' unfoldedForFind rule).
   */
  toolRunScope?: string
  toolRunOpen?: Readonly<Record<string, boolean>>
  onToggleToolRun?: (items: ToolItem[], open: boolean) => void
  /** Set a message as this chat's reply target (batch AM). */
  onReply?: (item: ChatItem) => void
  /** The memory receipt's open-memory action (batch AS). */
  onOpenMemory?: () => void
  /** The tidy-up line's review action (batch AS). */
  onOpenTidyReview?: () => void
  /** The find-in-chat current row (batch R), or null when no match is current. */
  findCurrentRow?: number | null
  /**
   * The bot whose chat this is (batch BJ): the completion header's
   * face and the fork/rewind support gate (the agent kind).
   */
  turnBot?: {
    name: string
    avatar: string | null
    avatarSrc?: string | null
    color?: string | null
    agent: string
  }
  /** Settled turns the owner opened (batch BJ), shared with the home view. */
  expandedTurns?: Set<string>
  onToggleTurn?: (turnId: string) => void
  /** Find is open: every turn group unfolds (batch BJ, unfoldedForFind). */
  findOpen?: boolean
  onForkTurn?: (turnId: string) => void
  onRewindTurn?: (turnId: string) => void
}): React.JSX.Element {
  const lastAssistantIndex = props.items.reduce(
    (acc, item, index) =>
      item.kind === 'message' && item.role === 'assistant' && item.text ? index : acc,
    -1
  )
  // Batch BJ: this chat's turn grouping (see the home transcript).
  const turnGrouping = groupTurnRows(props.items)
  const turnExpanded = (group: TurnGroup): boolean =>
    props.findOpen === true || (props.expandedTurns?.has(group.turnId) ?? false)
  // #124: consecutive tool calls fold into one closed run, as in the
  // home transcript. The spans keep raw row indices, so the find
  // bar's current row and the turn grouping above stay aligned; a
  // find hit inside a run highlights the run's header instead.
  const behavior = useContext(ChatBehaviorContext)
  const spans = toolRunSpans(
    props.items,
    behavior.turnActivityDisplay as ToolActivityDisplay,
    isToolChatItem,
    isEmptyAssistantChatItem
  )
  const [localToolRunOpen, setLocalToolRunOpen] = useState<Record<string, boolean>>({})
  const runScope = props.toolRunScope ?? `side:${props.turnBot?.name ?? ''}`
  const runOpenState = props.toolRunOpen ?? localToolRunOpen
  const toggleRun = (runItems: ToolItem[], defaultOpen: boolean): void => {
    const next = !toolRunEffectiveOpen(runOpenState, runScope, runItems, defaultOpen)
    if (props.onToggleToolRun) {
      props.onToggleToolRun(runItems, next)
    } else {
      setLocalToolRunOpen((prev) => withToolRunOpen(prev, runScope, runItems, next))
    }
  }
  return (
    <>
      {props.items.map((item, index) => {
        if (item.kind === 'message' && item.role === 'assistant' && !item.text.trim() && !item.scheduleResult) return null
        const findCurrent = props.findCurrentRow === index
        // Batch BJ: record rows never render; a collapsed settled
        // turn's detail rows hide behind its header.
        if (turnGrouping.recordRows.has(index)) return null
        const turnGroup = turnGrouping.groupByRow.get(index)
        if (
          turnGroup?.record &&
          !turnGroup.hostOpened &&
          turnGrouping.detailRows.has(index) &&
          !turnExpanded(turnGroup)
        ) {
          return null
        }
        if (item.kind === 'tool') {
          // #124: rows a run's header already represents render
          // nothing themselves (and 'hidden' renders no tool rows).
          if (spans.covered.has(index)) return null
          const span = spans.runsByStart.get(index)
          if (span) {
            const runFindCurrent =
              props.findCurrentRow != null &&
              span.indices.includes(props.findCurrentRow)
            return (
              <div
                key={`run-${span.items[0]?.id ?? index}`}
                data-find-current={runFindCurrent || undefined}
                className={findRowClass(runFindCurrent)}
              >
                <ToolRun
                  items={span.items}
                  open={toolRunEffectiveOpen(
                    runOpenState,
                    runScope,
                    span.items,
                    // #124 follow-up: open for the find bar's current
                    // hit (its raw index lies inside this span);
                    // over the recorded fold, without rewriting it.
                    props.findOpen === true && runFindCurrent === true
                  )}
                  onToggleRun={() =>
                    toggleRun(span.items, props.findOpen === true && runFindCurrent === true)
                  }
                  onToggleItem={(id) => props.onToggleTool(id)}
                />
              </div>
            )
          }
          return (
            <div
              key={item.id}
              data-find-current={findCurrent || undefined}
              className={findRowClass(findCurrent)}
            >
              <ToolRow item={item} onToggle={() => props.onToggleTool(item.id)} />
            </div>
          )
        }
        if (item.kind === 'worker') {
          // A dispatch started from a side chat: its card lives in
          // the home transcript (the dispatch state is shared); here
          // a plain marker keeps the thread readable.
          return (
            <div
              key={index}
              data-find-current={findCurrent || undefined}
              className={cn(
                'mx-auto max-w-[90%] text-center text-xs text-chat-foreground-faint',
                findRowClass(findCurrent)
              )}
            >
              {translate('ワーカーを派遣しました（カードはホーム会話とパネルに表示されます）')}</div>
          )
        }
        if (item.memoryUpdated) {
          return (
            <div
              key={index}
              data-find-current={findCurrent || undefined}
              className={findRowClass(findCurrent)}
            >
              <MemoryUpdatedRow
                note={item.memoryUpdated}
                onOpenMemory={() => props.onOpenMemory?.()}
              />
            </div>
          )
        }
        if (item.tidyUp) {
          return (
            <div
              key={index}
              data-find-current={findCurrent || undefined}
              className={findRowClass(findCurrent)}
            >
              <TidyUpLine
                note={item.tidyUp}
                onOpenReview={() => props.onOpenTidyReview?.()}
              />
            </div>
          )
        }
        if (item.notice) {
          return (
            <div key={index} data-find-current={findCurrent || undefined} className={findRowClass(findCurrent)}>
              <DeliveryNoticeRow notice={item.notice} text={item.text} at={item.at} findCurrent={findCurrent} />
            </div>
          )
        }
        if (item.hostTurn) {
          return (
            <div
              key={index}
              data-find-current={findCurrent || undefined}
              data-host-turn={item.hostTurn}
              className={findRowClass(findCurrent)}
            >
              <SystemRow
                item={{
                  kind: 'message',
                  role: 'system',
                  text: hostTurnNoticeText(item),
                  ...(item.at ? { at: item.at } : {})
                }}
                failureGuidance={null}
              />
            </div>
          )
        }
        if (item.role === 'user') {
          return (
            <Fragment key={index}>
              <div
                data-find-current={findCurrent || undefined}
                className={cn(
                  'group relative flex w-full flex-col items-end',
                  findRowClass(findCurrent)
                )}
              >
                <div className="min-w-0 max-w-[80%] rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground-strong">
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
                  onRewind={
                    props.turnBot &&
                    props.onRewindTurn &&
                    turnGroup?.record &&
                    turnGroup.openerIndex === index &&
                    props.turnBot.agent !== 'antigravity' && props.turnBot.agent !== 'opencode-go' &&
                    turnRewindOffered(
                      {
                        role: item.role,
                        turnId: item.turnId,
                        steered: item.steered,
                        hostTurn: item.hostTurn,
                        scheduleId: item.scheduleName
                      },
                      true
                    )
                      ? () => props.onRewindTurn?.(turnGroup.turnId)
                      : undefined
                  }
                />
              </div>
              {props.turnBot &&
                turnGroup &&
                turnGroup.openerIndex === index &&
                turnGroup.record &&
                !turnGroup.hostOpened && (
                  <TurnHeader
                    botName={props.turnBot.name}
                    avatar={props.turnBot.avatar}
                    avatarSrc={props.turnBot.avatarSrc}
                    color={props.turnBot.color}
                    record={turnGroup.record}
                    expanded={turnExpanded(turnGroup)}
                    onToggle={() => props.onToggleTurn?.(turnGroup.turnId)}
                  />
                )}
            </Fragment>
          )
        }
        if (item.role === 'assistant') {
          return (
            <div
              key={index}
              data-find-current={findCurrent || undefined}
              data-quote-source
              className={cn(
                'group relative max-w-full text-sm leading-relaxed text-chat-foreground select-text',
                findRowClass(findCurrent)
              )}
            >
              {item.text ? (
                <>
                  <MarkdownMessage text={item.text} />
                  <MessageActions
                    text={item.text}
                    at={item.at}
                    onReply={props.onReply ? () => props.onReply?.(item) : undefined}
                    alwaysVisible={index === lastAssistantIndex}
                    scrollToTop
                    onFork={
                      props.turnBot &&
                      props.onForkTurn &&
                      turnGroup?.record &&
                      turnGroup.finalAssistantIndex === index &&
                      props.turnBot.agent !== 'antigravity' && props.turnBot.agent !== 'opencode-go' &&
                      turnForkOffered(true, item.scheduleResult === true)
                        ? () => props.onForkTurn?.(turnGroup.turnId)
                        : undefined
                    }
                  />
                </>
              ) : null}
            </div>
          )
        }
        return (
          <div
            key={index}
            data-find-current={findCurrent || undefined}
            className={findRowClass(findCurrent)}
          >
            <SystemRow item={item} failureGuidance={null} />
          </div>
        )
      })}
    </>
  )
}

/**
 * The side chat's composer (#127): subscribes to this chat's own
 * draft key alone, so typing re-renders this box — never the
 * transcript above it or the app shell. Send reads the store's
 * latest value through the owning view's send path.
 */
function SideChatComposer(props: {
  bot: BotSummary
  chatTitle: string
  busy: boolean
  catalog: ComposerCatalog | null
  contextUsage?: ContextUsageSummary | null
  promptSuggestion?: string | null
  draftStore: ComposerDraftStore
  draftKey: string
  pendingAttachments: SessionAttachment[]
  setPendingAttachments: React.Dispatch<React.SetStateAction<SessionAttachment[]>>
  replyTarget: ReplyTarget | null
  onClearReply: () => void
  onSend: () => void
  onStop: () => void
  onModel: (model: string) => void
  onEffort: (effort: string) => void
  onMode: (choice: string | null) => void
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
}): React.JSX.Element {
  const draft = useComposerDraft(props.draftStore, props.draftKey)
  const setDraft = (value: string): void => props.draftStore.set(props.draftKey, value)
  // The prompt suggestion (batch BP): ghosted while empty and settled.
  const suggestion =
    draft === '' && !props.busy ? (props.promptSuggestion ?? null) : null
  const { pendingAttachments, setPendingAttachments, replyTarget } = props
  const [composing, setComposing] = useState(false)
  const { liveComposition, compositionHandlers } = useComposerComposition(setComposing, setDraft)
  const backdropInnerRef = useRef<HTMLDivElement | null>(null)
  const behavior = useContext(ChatBehaviorContext)
  return (
    <div className="shrink-0 px-3 pb-3">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1 rounded-xl border border-border bg-card p-1.5">
        <AttachmentChips
          attachments={pendingAttachments}
          onRemove={(path) =>
            setPendingAttachments((prev) => prev.filter((entry) => entry.path !== path))
          }
        />
        {replyTarget && (
          <ReplyQuoteChip
            author={replyTarget.author}
            label={replyTarget.label}
            excerpt={replyTarget.excerpt}
            onClear={() => props.onClearReply()}
          />
        )}
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            className="attach-button flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={translate('ファイルを添付')}
            title={translate('ファイルを添付')}
            onClick={() => {
              void window.manta
                .pickAttachments(props.bot.name)
                .then((staged) =>
                  setPendingAttachments((prev) => [...prev, ...staged])
                )
                .catch(() => {})
            }}
          >
            <Paperclip className="size-4" />
          </button>
          <div className="relative min-w-0 flex-1">
            {behavior.composerMarkdown && (
              <ComposerBackdrop
                text={liveComposition?.text ?? draft}
                metricsClassName="px-3 py-2 text-base md:text-sm"
                barLeft={-8}
                innerRef={backdropInnerRef}
                composing={liveComposition}
              />
            )}
            <Textarea
              ref={props.textareaRef}
              value={draft}
              spellCheck={behavior.composerSpellcheck}
              onChange={(e) => setDraft(e.target.value)}
              onScroll={(e) => {
                const inner = backdropInnerRef.current
                if (inner) {
                  inner.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`
                }
              }}
              {...compositionHandlers}
              onPaste={(e) => {
                void handleComposerPaste(e, {
                  botName: props.bot.name,
                  onAttachments: (staged) =>
                    setPendingAttachments((prev) => [...prev, ...staged])
                })
              }}
              style={
                behavior.composerMarkdown
                  ? {
                      color: 'transparent',
                      caretColor: 'var(--chat-foreground-strong)'
                    }
                  : undefined
              }
              onKeyDown={(e) => {
                if (isComposerComposing(e, composing)) return
                // The suggestion's accept keys (batch AG): Tab or
                // ArrowRight on an empty composer fills the draft
                // with the ghost text; it never sends.
                if (
                  suggestion &&
                  (e.key === 'Tab' || e.key === 'ArrowRight')
                ) {
                  e.preventDefault()
                  setDraft(suggestion)
                  return
                }
                if (
                  behavior.composerMarkdown &&
                  applyComposerMarkdownKey(e, draft, setDraft)
                ) {
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  props.onSend()
                }
              }}
              placeholder={
                suggestion
                  ? ''
                  : translate('{title} に送信', { title: props.chatTitle })
              }
              aria-label={translate('サイド会話へのメッセージ')}
              className="max-h-40 min-h-9 w-full field-sizing-content resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
              rows={1}
            />
            {suggestion && (
              <PromptSuggestionGhost
                suggestion={suggestion}
                metricsClassName="px-3 py-2 text-base md:text-sm"
                onAccept={() => setDraft(suggestion)}
              />
            )}
          </div>
          {props.busy ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={translate('停止')}
              title={translate('停止')}
              onClick={props.onStop}
            >
              <Square />
            </Button>
          ) : null}
          <Button
            size="icon-sm"
            aria-label={translate('送信')}
            title={translate('送信')}
            disabled={!draft.trim()}
            onClick={() => props.onSend()}
          >
            <ArrowUp />
          </Button>
        </div>
        {props.catalog && (
          <div className="flex items-center gap-1.5 px-0.5">
            <ModelEffortChips
              catalog={props.catalog}
              botModel={props.bot.model}
              botEffort={props.bot.effort}
              subject={translate('この会話')}
              agent={props.bot.agent}
              onModel={props.onModel}
              onEffort={props.onEffort}
              onMode={props.onMode}
            />
            <span className="flex-1" />
            {props.contextUsage && (
              <ContextUsageRing usage={props.contextUsage} />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Draft keys with a side-chat send in flight (#127 side-send
 * follow-up): module-level, like the draft store itself, so the
 * guard survives the view unmounting on a conversation switch —
 * a remounted view must not deliver a second send while the
 * first is still settling.
 */
const sideChatSendsInFlight = new Set<string>()

export function SideChatView(props: {
  bot: BotSummary
  chat: BotChatSummary
  items: ChatItem[]
  busy: boolean
  approvals: PendingApproval[]
  questions: PendingQuestion[]
  catalog: ComposerCatalog | null
  /** This chat's latest context usage (batch BN-6); absent hides the ring. */
  contextUsage?: ContextUsageSummary | null
  /**
   * The agent's generated prompt suggestion for this chat (batch
   * BP), or null when none stands (or the host setting is off).
   */
  promptSuggestion?: string | null
  /**
   * This chat's scoped draft store + key (batch AG per-conversation
   * keys in the #127 store): the composer below subscribes, this
   * view never re-renders for a keystroke.
   */
  draftStore: ComposerDraftStore
  draftKey: string
  pendingAttachments: SessionAttachment[]
  setPendingAttachments: React.Dispatch<React.SetStateAction<SessionAttachment[]>>
  onModel: (model: string) => void
  onEffort: (effort: string) => void
  onMode: (choice: string | null) => void
  onBack: () => void
  /** Deliver one message; resolves true only when the send landed. */
  onSend: (text: string, attachments: SessionAttachment[]) => Promise<boolean>
  onStop: () => void
  onRename: (title: string) => void
  onDelete: () => void
  onApproval: (requestId: string, decision: ApprovalDecision) => void
  onAnswerQuestion: (requestId: string, answers: QuestionAnswers) => void
  onDismissQuestion: (requestId: string) => void
  onToggleTool: (id: string) => void
  /** Tool-run folds (#124): App-owned toggle state, scoped by the caller. */
  toolRunScope?: string
  toolRunOpen?: Readonly<Record<string, boolean>>
  onToggleToolRun?: (items: ToolItem[], open: boolean) => void
  /** The memory receipt's open-memory action (batch AS). */
  onOpenMemory: () => void
  /** The tidy-up line's review action (batch AS). */
  onOpenTidyReview: () => void
  /**
   * Batch BB: the worker dock for this chat (the same roster the
   * home column floats), or null when neither this chat nor any
   * other has workers to show.
   */
  dock: {
    onClear: (keys: string[]) => void
    own: WorkerDockWorkerView[]
    elsewhere: { key: string; running: number; title: string; openable: boolean }[]
    open: boolean
    onToggle: () => void
    onClose: () => void
    onOpenWorker: (workerId: string) => void
    onStopWorker: (worker: WorkerDockWorkerView) => void
    onOpenElsewhere: (key: string) => void
  } | null
  /** The bot face's upload data URL (batch BJ: the turn header's tile). */
  botAvatarSrc?: string | null
  /** Settled turns the owner opened (batch BJ), shared with the home view. */
  expandedTurns?: Set<string>
  onToggleTurn?: (turnId: string) => void
  onForkTurn?: (turnId: string) => void
  onRewindTurn?: (turnId: string) => void
}): React.JSX.Element {
  const { pendingAttachments, setPendingAttachments } = props
  // The reply target (batch AM): this chat's own, like its draft.
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(props.chat.title)
  const { scrollRef, attach } = useScreenScroll(`side:${props.bot.id}:${props.chat.id}`, true)
  const behavior = useContext(ChatBehaviorContext)
  // Find in this side chat (batch R): this surface is frontmost
  // while it is mounted, so its bar answers Cmd+F.
  const find = useFindInChat(
    props.items.map((item) =>
      item.kind === 'tool' ? `${item.tool} ${item.summary}` : item.kind === 'worker' ? '' : item.text
    ),
    true
  )
  // One send in flight at a time per chat (#127 side-send
  // follow-up): Enter/button during the await must not deliver
  // twice, and the failure restore below must not race a
  // second send.
  const send = async (): Promise<void> => {
    if (sideChatSendsInFlight.has(props.draftKey)) return
    const trimmed = props.draftStore.get(props.draftKey).trim()
    if (!trimmed) return
    // A reply target quotes itself into the sent text (batch AM).
    const text = withReplyContext(trimmed, replyTarget)
    setReplyTarget(null)
    const attachments = pendingAttachments
    // Clear up front (as the home send does): success then has
    // nothing left to clear, so text typed during the send can
    // never be erased by a late completion, and a failure
    // restores below ahead of that newer typing.
    props.draftStore.set(props.draftKey, '')
    setPendingAttachments([])
    const restoreFailedSend = (): void => {
      props.draftStore.set(
        props.draftKey,
        recoveredDraftAfterFailedSend(
          text,
          props.draftStore.get(props.draftKey)
        )
      )
      if (attachments.length > 0) {
        setPendingAttachments((prev) =>
          recoveredAttachmentsAfterFailedSend(attachments, prev)
        )
      }
    }
    sideChatSendsInFlight.add(props.draftKey)
    try {
      // Auto-name (batch R): a still-default-titled chat with no
      // owner message of its own yet takes its name from the first
      // message. Legacy chats may have inherited the home transcript.
      // Ignore the lines before their original branch divider.
      let dividerIndex = -1
      props.items.forEach((item, index) => {
        if (
          item.kind === 'message' &&
          item.role === 'system' &&
          item.text === translate('ホーム会話から分岐した会話です。')
        ) {
          dividerIndex = index
        }
      })
      const ownItems =
        dividerIndex >= 0 ? props.items.slice(dividerIndex + 1) : props.items
      if (
        behavior.autoNameChats &&
        isDefaultSideChatTitle(props.chat.title) &&
        !ownItems.some((item) => item.kind === 'message' && item.role === 'user')
      ) {
        props.onRename(truncateGraphemes(trimmed, 40))
      }
      const delivered = await props.onSend(text, attachments)
      if (!delivered) restoreFailedSend()
    } catch {
      restoreFailedSend()
    } finally {
      sideChatSendsInFlight.delete(props.draftKey)
    }
  }
  // File drop (batch Y): the side surface is a drop target like
  // the main one; files stage through the picker's intake into
  // this chat's own pending attachments.
  const drop = useFileDrop((files) => {
    const paths = droppedFilePaths(files)
    if (paths.length === 0) return
    void window.manta
      .stageAttachments(props.bot.name, paths)
      .then((staged) =>
        setPendingAttachments((prev) => [...prev, ...staged])
      )
      .catch(() => {})
  })
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...drop.dropProps}>
      {drop.dragActive && <DropAttachOverlay />}
      {/* The header is Orca's overlaid title bar (batch AG, AE
          #16): a transparent strip over the transcript, the chat's
          title a centered pill; the controls at the edges stay
          clickable through pointer-events. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-12 items-center gap-1.5 px-3">
        <Button
          variant="ghost"
          size="sm"
          className="pointer-events-auto shrink-0 text-muted-foreground"
          onClick={props.onBack}
        >
          <ArrowLeft className="size-4" />
          {translate('ホーム')}</Button>
        {editingTitle ? (
          <Input
            autoFocus
            className="pointer-events-auto absolute top-1/2 left-1/2 h-7 max-w-64 -translate-x-1/2 -translate-y-1/2 text-[13px]"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              setEditingTitle(false)
              if (titleDraft.trim() && titleDraft.trim() !== props.chat.title) {
                props.onRename(titleDraft.trim())
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') {
                setTitleDraft(props.chat.title)
                setEditingTitle(false)
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="pointer-events-auto absolute top-1/2 left-1/2 block h-8 max-w-[55%] -translate-x-1/2 -translate-y-1/2 truncate rounded-full bg-(--notice-surface) px-3 text-[13px] font-medium text-popover-foreground shadow-(--bot-home-banner-shadow)"
            title={translate('タイトルを編集')}
            onClick={() => {
              setTitleDraft(props.chat.title)
              setEditingTitle(true)
            }}
          >
            {props.chat.title}
          </button>
        )}
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={translate('サイド会話を削除')}
          title={translate('サイド会話を削除')}
          className="pointer-events-auto text-muted-foreground"
          onClick={props.onDelete}
        >
          <Trash2 />
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        {find.open && <FindBar find={find} />}
        <SelectionQuotePopover
          containerRef={scrollRef}
          onAdd={(text) => {
            props.draftStore.set(
              props.draftKey,
              appendSelectionQuote(props.draftStore.get(props.draftKey), formatSelectionQuote(text))
            )
            textareaRef.current?.focus()
          }}
        />
        <div ref={attach} className="scrollbar-sleek h-full overflow-y-auto">
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-4 px-4 pt-12 pb-6">
            {props.items.length === 0 && (
              <div className="chat-empty flex flex-col items-center gap-1 py-16 text-center">
                <p className="text-sm text-chat-foreground">
                  {translate('サイド会話です。本題から離れた質問を、ホームの流れを汚さずに聞けます。')}</p>
              </div>
            )}
            <SideChatTranscript
              items={props.items}
              onToggleTool={props.onToggleTool}
              toolRunScope={props.toolRunScope}
              toolRunOpen={props.toolRunOpen}
              onToggleToolRun={props.onToggleToolRun}
              onOpenMemory={props.onOpenMemory}
              onOpenTidyReview={props.onOpenTidyReview}
              turnBot={{
                name: props.bot.name,
                avatar: props.bot.avatar,
                avatarSrc: props.botAvatarSrc,
                color: props.bot.avatarColor,
                agent: props.bot.agent
              }}
              expandedTurns={props.expandedTurns}
              onToggleTurn={props.onToggleTurn}
              findOpen={find.open}
              onForkTurn={props.onForkTurn}
              onRewindTurn={props.onRewindTurn}
              onReply={(item) => {
                if (item.kind !== 'message') return
                setReplyTarget({
                  author: item.role === 'user' ? 'user' : 'agent',
                  excerpt: replyExcerpt(item.text),
                  label: props.bot.name
                })
                textareaRef.current?.focus()
              }}
              findCurrentRow={find.currentRow}
            />
            {props.approvals.map((approval) => (
              <ApprovalCard
                key={approval.requestId}
                approval={approval}
                onRespond={props.onApproval}
              />
            ))}
          </div>
        </div>
      </div>
      {props.dock && (
        <div className="shrink-0 px-3 pb-2">
          <div className="mx-auto w-full max-w-(--chat-content-max-width)">
            <WorkerDock
              onClear={props.dock.onClear}
              own={props.dock.own}
              elsewhere={props.dock.elsewhere}
              open={props.dock.open}
              onToggle={props.dock.onToggle}
              onClose={props.dock.onClose}
              onOpenWorker={props.dock.onOpenWorker}
              onStopWorker={props.dock.onStopWorker}
              onOpenElsewhere={props.dock.onOpenElsewhere}
            />
          </div>
        </div>
      )}
      {props.questions[0] && (
        <div className="shrink-0 px-3 pb-2">
          <QuestionPanel
            pending={props.questions[0]}
            onAnswer={props.onAnswerQuestion}
            onDismiss={props.onDismissQuestion}
          />
        </div>
      )}
      <SideChatComposer
        bot={props.bot}
        chatTitle={props.chat.title}
        busy={props.busy}
        catalog={props.catalog}
        contextUsage={props.contextUsage}
        promptSuggestion={props.promptSuggestion}
        draftStore={props.draftStore}
        draftKey={props.draftKey}
        pendingAttachments={pendingAttachments}
        setPendingAttachments={setPendingAttachments}
        replyTarget={replyTarget}
        onClearReply={() => setReplyTarget(null)}
        onSend={send}
        onStop={props.onStop}
        onModel={props.onModel}
        onEffort={props.onEffort}
        onMode={props.onMode}
        textareaRef={textareaRef}
      />
    </div>
  )
}
