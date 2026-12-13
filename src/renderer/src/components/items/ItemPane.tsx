import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleHelp,
  CirclePlay,
  CircleX,
  Clock,
  Link2,
  Loader2,
  Plus,
  Mic,
  CircleCheck,
  Star,
  UserRound
} from 'lucide-react'
import {
  isImeCompositionKeyDown,
  isImeOwnedKeyboardEvent
} from '@renderer/lib/text-input/ime/ime-composition-keyboard-event'
import {
  itemAskAnsweredCount,
  itemAskDigitAction,
  itemAskEntryAnswered,
  itemAskFirstOpenIndex,
  itemAskOptionOrder,
  itemAskTogglePick,
  type ItemAskAnswerEntry
} from '@shared/item-ask'
import { itemWalkCanStep, itemWalkPlace } from '@shared/item-walk'
import { itemActivity, itemWorkerApprovals, relatedTasks } from '@renderer/lib/item-activity'
import { ItemActivity, ItemText, itemTime } from '@renderer/components/ItemActivity'
import { Button } from '@renderer/components/ui/button'
import { isEditableTarget } from '@renderer/lib/keyboard/editable-target'
import { AttachmentChips } from '@renderer/components/AttachmentChips'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type {
  BotItemDetail,
  BotItemView,
  BotItemsSurface,
  BotSummary,
  DispatchSummary,
  SessionAttachment
} from '@renderer/types'
import type { ChatItem } from '@renderer/lib/chat-item'
import { DropAttachOverlay } from '@renderer/components/composer/ComposerParts'
import { ApprovalCard } from '@renderer/components/chat/Gates'
import type { PanelAsk, PanelAskActions } from '@renderer/components/panel/PanelPrimitives'
import {
  itemStatusLabels,
  itemGlyph,
  itemCommentDraftKey,
  readItemCommentDraft,
  writeItemCommentDraft,
  itemAssigneeLabel,
  itemEventLine,
  ItemSnoozeMenuItems,
  ItemSnoozeDialog,
  readItemDraftFiles
} from '@renderer/components/items/ItemHelpers'
import { handleComposerPaste, useFileDrop, droppedFilePaths } from '@renderer/lib/use-file-drop'

/**
 * A Needs you ask's decisions (batch AH, AE #4; the grammar
 * completed in batch BN-5, cluster C §3 — Orca's BotItemQuickReplyRows
 * + BotItemQuestionStep, shared/item-ask): the recommended option
 * leads its list with a star; digit keys pick in display order and
 * n+1 focuses the Other… row; a lone single-select question still
 * posts in one tap. Everything else runs the step model — only the
 * first open line is expanded, answered lines fold to a summary
 * with a Change reopening, each line may be skipped, and Send posts
 * the PARTIAL set (held + skipped) as one comment. A typed Other…
 * answer is held by Enter in its field (an empty Enter picks the
 * recommended option); Shift/Alt+Enter — or Alt/Shift-click on an
 * option — routes the words to the pane's comment box instead.
 * Answering goes through main (items:answer), which records the
 * entries on the answer comment and wakes the bot.
 */
function ItemAskDecisions(props: {
  bot: BotSummary
  item: BotItemView
  onSurface: (surface: BotItemsSurface) => void
  onError: (message: string) => void
  /** Words routed out of the ask into the pane's comment box. */
  onRouteToComment?: (text: string) => void
}): React.JSX.Element {
  const ask = props.item.question?.ask
  const total = ask?.questions.length ?? 0
  const [entries, setEntries] = useState<ItemAskAnswerEntry[]>([])
  const [skipped, setSkipped] = useState<boolean[]>([])
  const [otherDrafts, setOtherDrafts] = useState<string[]>([])
  const [openOverride, setOpenOverride] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const otherRefs = useRef<(HTMLTextAreaElement | null)[]>([])
  if (!ask) return <></>
  const entryOf = (i: number): ItemAskAnswerEntry => entries[i] ?? { picks: [] }
  const answeredCount = itemAskAnsweredCount(
    ask.questions.map((_, i) => entryOf(i))
  )
  const skippedCount = skipped.filter(Boolean).length
  const firstOpen = itemAskFirstOpenIndex(total, entries, skipped)
  const openIndex = openOverride ?? firstOpen
  const immediate =
    total === 1 && ask.questions[0]?.multi !== true && (otherDrafts[0] ?? '') === ''

  const post = async (answers: ItemAskAnswerEntry[]): Promise<void> => {
    setSending(true)
    try {
      props.onSurface(await window.manta.answerItem(props.bot.name, props.item.uid, answers))
    } catch (cause) {
      props.onError(cause instanceof Error ? cause.message : String(cause))
      setSending(false)
    }
  }

  /** The positional answer set Send posts: held entries, with the
   * open line's un-held Other… words folded in (the owner's intent
   * is on the screen; Orca holds them by Enter, Manta's previous
   * grammar counted typed text the same way). */
  const buildAnswers = (): ItemAskAnswerEntry[] =>
    ask.questions.map((_, i) => {
      const entry = entryOf(i)
      const draft = i === openIndex ? (otherDrafts[i] ?? '').trim() : ''
      const other = entry.other ?? (draft !== '' ? draft : undefined)
      return { picks: entry.picks, ...(other ? { other } : {}) }
    })

  const choose = (qIndex: number, optionIndex: number): void => {
    if (sending) return
    const question = ask.questions[qIndex]
    if (!question) return
    const next = itemAskTogglePick(question, entryOf(qIndex), optionIndex)
    const nextEntries = ask.questions.map((_, i) => (i === qIndex ? next : entryOf(i)))
    setEntries(nextEntries)
    setSkipped((prev) => prev.map((value, i) => (i === qIndex ? false : value)))
    if (immediate) {
      void post(nextEntries.map((entry) => ({ picks: entry.picks })))
      return
    }
    // A multi keeps collecting on the same line; a single-select
    // pick folds the line (the step model moves to the next open).
    if (question.multi !== true && itemAskEntryAnswered(next)) setOpenOverride(null)
  }

  const holdOther = (qIndex: number): void => {
    const draft = (otherDrafts[qIndex] ?? '').trim()
    const question = ask.questions[qIndex]
    if (!question) return
    if (draft === '') {
      // An empty Enter picks the recommended reply (Orca's rule).
      if (question.recommended !== undefined) choose(qIndex, question.recommended)
      return
    }
    setEntries(
      ask.questions.map((_, i) =>
        i === qIndex ? { picks: entryOf(i).picks, other: draft } : entryOf(i)
      )
    )
    setSkipped((prev) => prev.map((value, i) => (i === qIndex ? false : value)))
    setOpenOverride(null)
  }

  const skip = (qIndex: number): void => {
    setSkipped((prev) => ask.questions.map((_, i) => (i === qIndex ? true : (prev[i] ?? false))))
    setOpenOverride(null)
  }

  const onDigitKey = (event: React.KeyboardEvent): void => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.nativeEvent.isComposing) return
    if (isEditableTarget(event.target)) return
    if (!/^[1-9]$/.test(event.key)) return
    const qIndex = openIndex >= 0 ? openIndex : 0
    const question = ask.questions[qIndex]
    if (!question) return
    const action = itemAskDigitAction(question, Number(event.key))
    if (!action) return
    event.preventDefault()
    if (action.kind === 'option') choose(qIndex, action.index)
    else otherRefs.current[qIndex]?.focus()
  }

  const summaryOf = (i: number): string => {
    const question = ask.questions[i]
    const entry = entryOf(i)
    if (!question) return ''
    const parts = entry.picks
      .map((at) => question.options[at]?.label)
      .filter((label): label is string => typeof label === 'string')
    if (entry.other) parts.push(entry.other)
    return parts.join(', ')
  }

  return (
    <div
      className="flex flex-col gap-2"
      data-item-ask={props.item.number}
      onKeyDown={onDigitKey}
    >
      {ask.context && (
        <p className="text-[13px] leading-5 whitespace-pre-wrap text-foreground">
          {ask.context}
        </p>
      )}
      {ask.questions.map((question, qIndex) => {
        const answered = itemAskEntryAnswered(entryOf(qIndex))
        const isSkipped = skipped[qIndex] === true && !answered
        const expanded = !immediate && !answered && !isSkipped && qIndex === openIndex
        const head = (
          <div className="text-[13px] leading-5 text-foreground">
            {total > 1 ? `${qIndex + 1}. ` : ''}
            {question.prompt}
            {question.multi && (
              <span className="ml-1 text-xs text-muted-foreground">
                {translate('（複数選択可）')}
              </span>
            )}
          </div>
        )
        if (!immediate && (answered || isSkipped)) {
          // A settled line folds to its summary; Change reopens it.
          return (
            <div key={qIndex} className="flex flex-col gap-1">
              {head}
              <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  {answered
                    ? `✓ ${summaryOf(qIndex)}`
                    : translate('スキップ済み')}
                </span>
                <button
                  type="button"
                  className="shrink-0 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => {
                    setSkipped((prev) =>
                      prev.map((value, i) => (i === qIndex ? false : value))
                    )
                    setOpenOverride(qIndex)
                  }}
                >
                  {translate('変更')}
                </button>
              </div>
            </div>
          )
        }
        if (!immediate && !expanded) return <div key={qIndex}>{head}</div>
        return (
          <div key={qIndex} className="flex flex-col gap-1">
            {head}
            <div className="flex flex-col gap-1">
              {itemAskOptionOrder(question).map((optionIndex) => {
                const option = question.options[optionIndex]
                if (!option) return null
                const chosen = entryOf(qIndex).picks.includes(optionIndex)
                return (
                  <button
                    key={optionIndex}
                    type="button"
                    disabled={sending}
                    data-ask-option={`${qIndex}:${optionIndex}`}
                    aria-pressed={chosen}
                    onClick={(event) => {
                      if ((event.altKey || event.shiftKey) && props.onRouteToComment) {
                        props.onRouteToComment(option.label)
                        return
                      }
                      choose(qIndex, optionIndex)
                    }}
                    className={
                      chosen
                        ? 'rounded-md bg-primary/15 px-2 py-1.5 text-left ring-1 ring-primary/50 ring-inset'
                        : 'rounded-md bg-background/60 px-2 py-1.5 text-left ring-1 ring-border ring-inset hover:bg-accent'
                    }
                  >
                    <span className="flex items-center gap-1.5 text-[13px] text-foreground">
                      {option.label}
                      {question.recommended === optionIndex && (
                        <Star className="size-3.5 shrink-0 fill-primary text-primary" />
                      )}
                    </span>
                    {option.detail && (
                      <span className="block text-xs text-muted-foreground">{option.detail}</span>
                    )}
                  </button>
                )
              })}
              <Textarea
                ref={(el) => {
                  otherRefs.current[qIndex] = el
                }}
                value={otherDrafts[qIndex] ?? ''}
                rows={1}
                disabled={sending}
                data-ask-other={qIndex}
                placeholder={
                  question.options.length === 0
                    ? translate('あなたの回答…')
                    : translate('その他…')
                }
                aria-label={translate('その他の回答')}
                className="resize-none text-[13px]"
                onChange={(event) => {
                  const value = event.target.value
                  setOtherDrafts((prev) =>
                    ask.questions.map((_, i) => (i === qIndex ? value : (prev[i] ?? '')))
                  )
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                  if (event.shiftKey || event.altKey) {
                    // The words go to the comment box instead.
                    event.preventDefault()
                    const words = (otherDrafts[qIndex] ?? '').replace(/\n/g, ' ').trim()
                    if (words) props.onRouteToComment?.(words)
                    return
                  }
                  event.preventDefault()
                  holdOther(qIndex)
                }}
              />
            </div>
            {!immediate && total > 1 && (
              <div>
                <button
                  type="button"
                  className="rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => skip(qIndex)}
                >
                  {translate('この質問をスキップ')}
                </button>
              </div>
            )}
          </div>
        )
      })}
      {!immediate && (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            disabled={answeredCount === 0 || sending}
            onClick={() => void post(buildAnswers())}
          >
            {translate('送信')}
          </Button>
          <span className="text-xs text-muted-foreground">
            {skippedCount > 0
              ? translate('{answered} 件回答、{skipped} 件スキップ', {
                  answered: answeredCount,
                  skipped: skippedCount
                })
              : translate('{answered} / {total} 件回答', {
                  answered: answeredCount,
                  total: total
                })}
          </span>
        </div>
      )}
    </div>
  )
}

export function ItemPane(props: {
  messages: ChatItem[]
  dispatches: DispatchSummary[]
  avatarSrc?: string | null
  onOpenWorker: (id: string) => void
  bot: BotSummary
  item: BotItemView
  allBots: BotSummary[]
  onSurface: (surface: BotItemsSurface) => void
  /** #61: the panel's pending asks; worker approvals parked on this
   * item's linked tasks render as answerable cards in the timeline. */
  asks?: PanelAsk[]
  askActions?: PanelAskActions
  /** The walk the item opened with (board order under the filter). */
  walk: string[]
  /** Uids the board currently holds; stepping skips the rest. */
  liveUids: ReadonlySet<string>
  onBack: () => void
  onStep: (direction: 1 | -1) => void
  /** The row Cancel's route in: the cancel form starts engaged. */
  initialAction?: 'cancel'
}): React.JSX.Element {
  const { bot, item } = props
  const [detail, setDetail] = useState<BotItemDetail | null>(null)
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const scrollAfterPost = useRef<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  const [commentAttachments, setCommentAttachments] = useState<SessionAttachment[]>([])
  const [linkDraft, setLinkDraft] = useState('')
  const [pendingAction, setPendingAction] = useState<'waiting' | 'needs_you' | 'cancel' | 'link' | null>(
    null
  )
  const [pendingText, setPendingText] = useState('')
  const [applying, setApplying] = useState(false)
  const [snoozeCustomOpen, setSnoozeCustomOpen] = useState(false)
  const commentRef = useRef<HTMLTextAreaElement>(null)
  const statusRef = useRef<HTMLButtonElement>(null)
  const dialogReturnFocus = useRef<HTMLButtonElement | null>(null)
  const activeItem = useRef(item.uid)
  const stepperFocused = useRef(false)
  const [grown, setGrown] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  const fileKey = itemCommentDraftKey(bot.name, item.uid) + '.files'
  const sending = useRef(false)
  const [posting, setPosting] = useState(false)
  const tasks = useMemo(() => relatedTasks(item, props.dispatches), [item, props.dispatches])
  // #61: worker approvals (ordinary tools and local integration alike)
  // parked on this item's linked tasks answer right here, through the
  // panel's shared handlers — never a panel-only resolution path.
  const workerApprovals = useMemo(
    () =>
      props.asks && props.askActions
        ? itemWorkerApprovals(
            item,
            tasks,
            props.asks.filter((ask) => ask.kind === 'approval' && ask.surface === 'worker'),
            bot.name
          )
        : [],
    [item, tasks, props.asks, props.askActions, bot.name]
  )
  const rows = useMemo(
    () => itemActivity(item, detail?.item.uid === item.uid ? detail.events : [], tasks, props.messages),
    [item, detail, tasks, props.messages]
  )
  const filesRef = useRef<SessionAttachment[]>([])
  const saveFiles = (files: SessionAttachment[]): void => {
    filesRef.current = files
    setCommentAttachments(files)
    try {
      if (files.length) localStorage.setItem(fileKey, JSON.stringify(files))
      else localStorage.removeItem(fileKey)
    } catch {
      // Storage unavailable. Keep this pane's in-memory draft.
    }
  }

  useLayoutEffect(() => {
    activeItem.current = item.uid
    scrollAfterPost.current = null
    // At a walk boundary the focused arrow becomes disabled. Keep Tab
    // and the pane shortcuts in this pane rather than dropping to body.
    if (
      stepperFocused.current &&
      (document.activeElement === document.body ||
        rootRef.current?.querySelector('[data-item-step]:disabled:focus'))
    ) {
      rootRef.current?.focus({ preventScroll: true })
      stepperFocused.current = false
    }
    dialogReturnFocus.current = null
    setCommentDraft(readItemCommentDraft(bot.name, item.uid))
    filesRef.current = readItemDraftFiles(fileKey)
    setCommentAttachments(filesRef.current)
    setLinkDraft('')
    setGrown(false)
    setSnoozeCustomOpen(false)
    setPendingAction(props.initialAction ?? null)
    setPendingText('')
    setError(null)
  }, [bot.name, item.uid])

  // Orca keeps a wrapped draft above the controls until cleared. In a
  // narrow pane the container query stacks the field from the start.
  const stacked = grown || commentDraft.includes('\n')
  const open = item.status !== 'done' && item.status !== 'canceled'
  useEffect(() => {
    const field = commentRef.current
    if (!field || grown) return
    const observer = new ResizeObserver(() => {
      if (field.offsetHeight > 40 && field.value) setGrown(true)
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [open, grown, item.uid])

  const updateCommentDraft = (text: string): void => {
    if (!text) setGrown(false)
    setCommentDraft(text)
    writeItemCommentDraft(bot.name, item.uid, text)
  }

  /** Engaging a status form pre-fills it: the waiting note starts
   * from the item's current note (batch BN-5, cluster C §4). */
  const openPendingAction = (action: 'waiting' | 'needs_you' | 'cancel'): void => {
    setError(null)
    dialogReturnFocus.current = statusRef.current
    setPendingAction(action)
    setPendingText(action === 'waiting' ? (item.wait?.text ?? '') : '')
  }

  useEffect(() => {
    let live = true
    setFailed(false)
    window.manta
      .showItem(bot.name, item.uid)
      .then((next) => {
        if (live) setDetail(next)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [bot.name, item.uid, item.version, retry])

  useLayoutEffect(() => {
    if (!detail || scrollAfterPost.current !== detail.item.uid || detail.item.version < item.version)
      return
    scrollAfterPost.current = null
    const list = rootRef.current?.querySelector('[data-item-detail]')
    if (list) list.scrollTop = list.scrollHeight
  }, [detail, item.version])

  // Open: focus the pane root, so its chords work before any
  // control is touched (Orca focuses its pane the same way).
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (sending.current || event.defaultPrevented || isImeOwnedKeyboardEvent(event)) return
      const root = rootRef.current
      const target = event.target as Node | null
      if (!root || !target) return
      // The pane's keys: anything inside it — and the bare body,
      // where focus lands when a control disables itself mid-walk
      // (the step button at the walk's end). Any other surface
      // keeps its own keys.
      const inPane = root.contains(target)
      const onBody = target === document.body
      if (!inPane && !onBody) return
      // A menu or dialog open over the pane owns its keys: Esc
      // there closes it and goes no further.
      if (
        (target instanceof Element &&
          target.closest('[role="menu"], [role="dialog"], [data-radix-popper-content-wrapper]')) ||
        (onBody &&
          document.querySelector('[role="menu"], [role="dialog"], [data-radix-popper-content-wrapper]'))
      ) {
        return
      }
      if (
        event.key === 'Escape' ||
        (event.metaKey && event.key === '[') ||
        (event.altKey && event.key === 'ArrowLeft')
      ) {
        event.preventDefault()
        props.onBack()
        return
      }
      if (event.metaKey && event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault()
        props.onStep(event.key === 'ArrowDown' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const appendAttachments = (staged: SessionAttachment[]): void => {
    // A picker or paste can resolve after stepping into another item.
    if (rootRef.current && item.uid === activeItem.current) {
      const next = [...new Map([...filesRef.current, ...staged].map((row) => [row.path, row])).values()]
      saveFiles(next)
    }
  }

  const drop = useFileDrop((files) => {
    const paths = droppedFilePaths(files)
    if (paths.length === 0) return
    void window.manta
      .stageAttachments(bot.name, paths)
      .then(appendAttachments)
      .catch(() => {})
  })

  const run = async (action: () => Promise<BotItemsSurface>): Promise<boolean> => {
    try {
      setError(null)
      props.onSurface(await action())
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }

  const linking = pendingAction === 'link'
  const canApply =
    !applying && (linking ? !!linkDraft.trim() : pendingAction === 'needs_you' || !!pendingText.trim())

  const applyPendingAction = async (): Promise<void> => {
    if (!pendingAction || !canApply) return
    const text = pendingText.trim()
    setApplying(true)
    let applied: boolean
    if (pendingAction === 'link') {
      const ref = linkDraft.trim()
      applied = await run(() => window.manta.linkItem(bot.name, item.uid, ref))
      if (applied) setLinkDraft('')
    } else if (pendingAction === 'waiting') {
      applied = await run(() =>
        window.manta.setItem(bot.name, item.uid, { status: 'waiting', note: text })
      )
    } else if (pendingAction === 'needs_you') {
      applied = await run(() =>
        window.manta.setItem(bot.name, item.uid, {
          status: 'needs_you',
          ...(text ? { ask: text } : {})
        })
      )
    } else {
      applied = await run(() => window.manta.cancelItem(bot.name, item.uid, text))
    }
    setApplying(false)
    if (applied) setPendingAction(null)
  }

  const sendComment = (): void => {
    const text = commentDraft.trim()
    const attachments = filesRef.current
    if (sending.current || (!text && attachments.length === 0)) return
    commentRef.current?.focus()
    sending.current = true
    setPosting(true)
    scrollAfterPost.current = item.uid
    void run(() =>
      window.manta.commentItem(
        bot.name,
        item.uid,
        text,
        attachments.length > 0 ? attachments : undefined
      )
    ).then((ok) => {
      sending.current = false
      setPosting(false)
      if (!ok) {
        scrollAfterPost.current = null
        return
      }
      if (activeItem.current !== item.uid) {
        writeItemCommentDraft(bot.name, item.uid, '')
        try { localStorage.removeItem(fileKey) } catch { /* storage unavailable */ }
        return
      }
      updateCommentDraft('')
      saveFiles(filesRef.current.filter((row) => !attachments.includes(row)))
    })
  }

  const place = itemWalkPlace(props.walk, item.uid)
  const canPrev = itemWalkCanStep(props.walk, props.liveUids, item.uid, -1)
  const canNext = itemWalkCanStep(props.walk, props.liveUids, item.uid, 1)
  const actionTitle = linking
    ? translate('リンク（URL や PR）')
    : pendingAction === 'waiting'
      ? translate('何を待っているか')
      : pendingAction === 'needs_you'
        ? translate('質問（空でも可）')
        : translate('キャンセルの理由')

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-item-pane=""
      className="relative flex min-h-0 min-w-0 flex-1 flex-col outline-none [container-type:size]"
      {...drop.dropProps}
    >
      {drop.dragActive && <DropAttachOverlay />}
      <div className="flex items-center gap-1 pb-1 text-xs text-muted-foreground">
        <Button variant="ghost" size="xs" disabled={posting} onClick={props.onBack}>
          <ArrowLeft />
          {translate('ホーム')}
        </Button>
      </div>
      {error && !pendingAction && (
        <div
          className="max-h-[14cqh] overflow-y-auto px-2 pb-1 text-xs leading-4 text-destructive [overflow-wrap:anywhere]"
          role="alert"
        >
          {error}
        </div>
      )}
      <div className="mx-2 mb-2 flex shrink-0 flex-col gap-1.5 border-b border-border/60 pb-2">
        <h2
          className="line-clamp-2 text-settings-heading font-semibold text-foreground [overflow-wrap:anywhere] [@container(height<540px)]:line-clamp-1"
          title={item.title}
        >
          <span className="font-normal text-muted-foreground tabular-nums">#{item.number}</span>{' '}
          {item.title}
        </h2>
        <div className="flex min-w-0 items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={statusRef}
                size="xs"
                variant="ghost"
                className="-ml-1.5 min-w-0 shrink gap-1"
                aria-label={translate('状態:') + itemStatusLabels()[item.status]}
              >
                {itemGlyph(item)}
                <span className="truncate">{itemStatusLabels()[item.status]}</span>
                <ChevronDown className="size-3 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                onSelect={() =>
                  void run(() => window.manta.setItem(bot.name, item.uid, { status: 'working' }))
                }
              >
                <CirclePlay /> {translate('進行中にする')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  void run(() => window.manta.setItem(bot.name, item.uid, { status: 'planned' }))
                }
              >
                <Circle /> {translate('予定にする')}
              </DropdownMenuItem>
              {open && (
                <>
                  <DropdownMenuItem onSelect={() => openPendingAction('waiting')}>
                    <Clock /> {translate('待ちにする（理由つき）')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => openPendingAction('needs_you')}>
                    <CircleHelp /> {translate('対応待ちにする（質問つき）')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => void run(() => window.manta.doneItem(bot.name, item.uid))}
                  >
                    <Check /> {translate('完了')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => openPendingAction('cancel')}>
                    <CircleX /> {translate('キャンセル')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{translate('スヌーズ')}</DropdownMenuLabel>
                  <ItemSnoozeMenuItems
                    item={item}
                    onSnooze={(until) =>
                      void run(() => window.manta.snoozeItem(bot.name, item.uid, until))
                    }
                    onUnsnooze={() => void run(() => window.manta.unsnoozeItem(bot.name, item.uid))}
                    onCustom={() => setSnoozeCustomOpen(true)}
                  />
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <ItemSnoozeDialog
            open={snoozeCustomOpen}
            onOpenChange={setSnoozeCustomOpen}
            onSnooze={(until) => void run(() => window.manta.snoozeItem(bot.name, item.uid, until))}
          />
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {translate('項目')} {item.number} · {translate('ホームチャット')} ·{' '}
            {itemTime(item.createdAt)}
          </span>
          {open && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={translate('担当を変更')}
                    title={translate('担当を変更') + ' · ' + itemAssigneeLabel(item, bot, props.allBots)}
                  >
                    <UserRound className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{translate('担当を変更')}</DropdownMenuLabel>
                  <DropdownMenuItem
                    onSelect={() =>
                      void run(() =>
                        window.manta.reassignItem(bot.name, item.uid, {
                          kind: 'owner'
                        })
                      )
                    }
                  >
                    {translate('あなた')}
                  </DropdownMenuItem>
                  {props.allBots
                    .filter((candidate) => candidate.id !== bot.id)
                    .map((candidate) => (
                      <DropdownMenuItem
                        key={candidate.id}
                        onSelect={() =>
                          void run(() =>
                            window.manta.reassignItem(bot.name, item.uid, {
                              kind: 'bot',
                              botId: candidate.id
                            })
                          )
                        }
                      >
                        {candidate.name}
                        {translate('（起こします）')}
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                size="xs"
                variant="ghost-muted"
                className="gap-1"
                title={translate('リンク（URL や PR）')}
                aria-label={translate('リンク（URL や PR）')}
                onClick={(event) => {
                  setError(null)
                  dialogReturnFocus.current = event.currentTarget
                  setPendingAction('link')
                }}
              >
                <Link2 className="size-3.5" />
                <span className="@max-[260px]:hidden">{translate('リンク')}</span>
              </Button>
            </>
          )}
        </div>
        {item.links.length > 0 && (
          <div className="scrollbar-sleek flex max-h-[min(5rem,12cqh)] [@container(height<480px)]:max-h-5 flex-wrap gap-1 overflow-y-auto">
            {item.links.map((link) => {
              const task =
                tasks.find((task) => task.id === link.ref) ??
                tasks.find((task) => task.workerId === link.ref)
              if (link.kind !== 'dispatch')
                return (
                  <span
                    key={link.kind + link.ref}
                    title={link.ref}
                    className="max-w-full truncate rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs"
                  >
                    {link.ref}
                  </span>
                )
              const title = link.title ?? task?.task ?? link.ref
              const state = task?.status ?? link.state
              return (
                <button
                  key={link.ref}
                  title={title}
                  disabled={!task?.workerId}
                  onClick={() => task?.workerId && props.onOpenWorker(task.workerId)}
                  className="flex max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-black/25 px-2 py-1 text-xs enabled:hover:bg-foreground/10"
                >
                  {state === 'completed' || state === 'done' ? (
                    <CircleCheck className="size-3 shrink-0 text-status-success" />
                  ) : state === 'working' || state === 'running' ? (
                    <Loader2 className="size-3 shrink-0 animate-spin" />
                  ) : state === 'failed' ? (
                    <CircleX className="size-3 shrink-0 text-destructive" />
                  ) : (
                    <Bot className="size-3 shrink-0" />
                  )}
                  <span className="truncate">{title}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      <div
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 [overflow-wrap:anywhere] [&>*]:shrink-0"
        key={item.uid}
        data-item-detail={item.number}
      >
        {item.description && <ItemText text={item.description} />}
        {item.doneMeans && (
          <p className="text-xs leading-4 text-muted-foreground">
            {translate('完了条件:')}
            {item.doneMeans}
          </p>
        )}
        {item.status === 'needs_you' && item.question && (
          <div className="rounded-md bg-foreground/5 px-2 py-1.5">
            {item.question.ask ? (
              <ItemAskDecisions
                bot={bot}
                item={item}
                onSurface={props.onSurface}
                onError={setError}
                onRouteToComment={(words) =>
                  updateCommentDraft(commentDraft.trim() ? `${commentDraft.trim()} ${words}` : words)
                }
              />
            ) : (
              <>
                <div className="text-[13px] leading-5 text-foreground">
                  {translate('質問:')}
                  {item.question.text}
                </div>
                <span className="block text-xs text-muted-foreground">
                  {translate('下のコメントで答えると、この Bot に伝わって進行中に戻ります')}
                </span>
              </>
            )}
          </div>
        )}
        {workerApprovals.map(
          (ask) =>
            ask.approvalPrompt && (
              <div key={ask.key} data-item-worker-approval={ask.requestId ?? ''}>
                <ApprovalCard
                  approval={ask.approvalPrompt}
                  workerName={ask.workerName}
                  botName={ask.botName}
                  defaultDetailExpanded
                  onRespond={(id, decision) =>
                    props.askActions?.onApproval({ ...ask, requestId: id }, decision)
                  }
                />
              </div>
            )
        )}
        {failed && (
          <Button variant="ghost" onClick={() => setRetry((n) => n + 1)}>
            {translate('再試行')}
          </Button>
        )}
        <ItemActivity
          rows={rows}
          bot={bot}
          bots={props.allBots}
          avatarSrc={props.avatarSrc}
          uid={item.uid}
          eventLine={itemEventLine}
        />
        {item.closeNote &&
          !detail?.events.some(
            (event) => event.kind === 'status' && event.data.note === item.closeNote
          ) && <ItemText text={item.closeNote} />}
      </div>
      {open && (
        <Dialog
          open={pendingAction !== null}
          onOpenChange={(show) => {
            if (!show) {
              setPendingAction(null)
              setError(null)
            }
          }}
        >
          <DialogContent
            scrollable
            busy={applying}
            aria-describedby={undefined}
            className="sm:max-w-sm"
            onCloseAutoFocus={(event) => {
              const target = dialogReturnFocus.current ?? statusRef.current
              if (target) {
                event.preventDefault()
                target.focus()
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{actionTitle}</DialogTitle>
            </DialogHeader>
            {linking || pendingAction === 'waiting' ? (
              <Input
                autoFocus
                readOnly={applying}
                aria-label={actionTitle}
                value={linking ? linkDraft : pendingText}
                maxLength={linking ? undefined : 200}
                onChange={(event) =>
                  linking ? setLinkDraft(event.target.value) : setPendingText(event.target.value)
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !isImeCompositionKeyDown(event)) {
                    event.preventDefault()
                    void applyPendingAction()
                  }
                }}
              />
            ) : (
              <Textarea
                autoFocus
                readOnly={applying}
                aria-label={actionTitle}
                value={pendingText}
                rows={3}
                className="max-h-40 field-sizing-content resize-none"
                onChange={(event) => setPendingText(event.target.value)}
              />
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="ghost" disabled={applying}>
                  {translate('閉じる')}
                </Button>
              </DialogClose>
              <Button disabled={!canApply} onClick={() => void applyPendingAction()}>
                {linking ? translate('追加') : translate('適用')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      <div
        className={cn(
          'mx-2 mt-2 shrink-0 rounded-xl p-2 @[288px]:p-3',
          'border border-chat-composer-border bg-chat-composer-surface shadow-xs focus-within:border-ring/60'
        )}
      >
        {commentAttachments.length > 0 && (
          <div className="scrollbar-sleek mb-1.5 max-h-[min(128px,14cqh)] [@container(height<480px)]:max-h-7 overflow-y-auto pt-1 [&_.attachment-chips>span]:max-w-full">
            <AttachmentChips
              attachments={commentAttachments}
              onRemove={(path) => saveFiles(commentAttachments.filter((entry) => entry.path !== path))}
            />
          </div>
        )}
        <div className="flex flex-wrap items-end gap-0.5">
          <Textarea
            ref={commentRef}
            readOnly={posting}
            value={commentDraft}
            onChange={(event) => updateCommentDraft(event.target.value)}
            onPaste={(event) => {
              void handleComposerPaste(event, {
                botName: bot.name,
                onAttachments: appendAttachments
              })
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !isImeCompositionKeyDown(event)) {
                event.preventDefault()
                sendComment()
              }
            }}
            placeholder={translate('コメントを追加…')}
            aria-label={translate('コメント')}
            rows={1}
            className={cn(
              'max-h-[min(132px,25cqh)] [@container(height<480px)]:max-h-[52px] min-h-8 flex-1 field-sizing-content resize-none overflow-y-auto rounded-none border-0 bg-transparent px-0 py-1.5 text-[13px] leading-5 shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent',
              stacked ? 'basis-full' : '@max-[520px]:basis-full'
            )}
          />
          <Button
            size="icon-round"
            variant="muted-field-icon"
            className={cn(!stacked && '@[520px]:order-first')}
            aria-label={translate('ファイルを添付')}
            title={translate('ファイルを添付')}
            onClick={() => {
              void window.manta
                .pickAttachments(bot.name)
                .then(appendAttachments)
                .catch(() => {})
            }}
          >
            <Plus />
          </Button>

          {place && (
            <div
              role="group"
              aria-label={translate('項目 {index} / {total}', place)}
              data-item-stepper=""
              onFocus={() => {
                stepperFocused.current = true
              }}
              onBlur={(event) => {
                if (event.relatedTarget) stepperFocused.current = false
              }}
              className={cn(
                'flex h-8 min-w-0 items-center gap-0.5',
                stacked ? 'flex-1' : '@max-[520px]:flex-1'
              )}
            >
              <span
                className="flex h-4 min-w-0 flex-1 flex-wrap justify-end overflow-hidden"
                aria-hidden
              >
                <span className="h-4 w-0" />
                <span className="h-4 px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {translate('{index} / {total}', place)}
                </span>
              </span>
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={translate('前の項目')}
                aria-keyshortcuts="Meta+Alt+ArrowUp"
                title={translate('前の項目') + ' (⌥⌘↑)'}
                data-item-step="previous"
                disabled={posting || !canPrev}
                onClick={() => props.onStep(-1)}
              >
                <ChevronUp className="size-3.5" />
              </Button>
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={translate('次の項目')}
                aria-keyshortcuts="Meta+Alt+ArrowDown"
                title={translate('次の項目') + ' (⌥⌘↓)'}
                data-item-step="next"
                disabled={posting || !canNext}
                onClick={() => props.onStep(1)}
              >
                <ChevronDown className="size-3.5" />
              </Button>
              <span aria-hidden className="mx-2 h-4 w-px shrink-0 bg-border @max-[230px]:hidden" />
            </div>
          )}
          <Button
            className="ml-auto"
            size="icon-round"
            variant="muted-field-icon"
            aria-label={translate('音声入力')}
            title={translate('音声入力')}
            disabled={posting}
            onClick={() => {
              commentRef.current?.focus()
              void window.manta
                .dictateItemComment()
                .then((ok) => {
                  if (!ok) setError(translate('音声入力を開始できませんでした'))
                })
                .catch(() => setError(translate('音声入力を開始できませんでした')))
            }}
          >
            <Mic />
          </Button>
          <Button
            size="icon-round"
            aria-label={translate('送信')}
            title={translate('送信') + ' (Enter)'}
            disabled={posting || (!commentDraft.trim() && commentAttachments.length === 0)}
            onClick={sendComment}
          >
            <ArrowUp />
          </Button>
        </div>
      </div>
    </div>
  )
}
