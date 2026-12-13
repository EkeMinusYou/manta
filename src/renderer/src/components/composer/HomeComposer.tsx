import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  FileText,
  GitMerge,
  ListTodo,
  Plus,
  Reply,
  Settings,
  Square,
  Workflow
} from 'lucide-react'
import { toast } from 'sonner'
import {
  useImeEnterGestureOwnership
} from '@renderer/lib/text-input/ime/ime-composition-keyboard-event'
import { type ReplyTarget } from '@shared/reply-quote'
import {
  applyMentionSuggestion,
  applySlashSuggestion,
  formatFileReference,
  LEADING_SLASH_TRIGGER,
  matchMentionTrigger,
  MID_PROMPT_SLASH_TRIGGER,
  pickerMatchRank,
  preferredPickerIndex,
  rankPickerItems
} from '@shared/composer-autocomplete'
import { createSteerChordPreviewHook } from '@shared/steer-chord-preview'
import { type ContextUsageSummary } from '@shared/context-usage'
import { Button } from '@renderer/components/ui/button'
import { AttachmentChips } from '@renderer/components/AttachmentChips'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { Switch } from '@renderer/components/ui/switch'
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
import { t as translate } from '@renderer/lib/i18n'
import { type ComposerDraftStore } from '@renderer/lib/composer-drafts'
import { useComposerDraft } from '@renderer/lib/use-composer-draft'
import { isComposerComposing } from '@renderer/lib/composer-keydown'
import {
  captureComposerFocusSnapshot,
  clampComposerSelection,
  isComposerInertWhileQuestion,
  noteQuestionKeyUp,
  shouldRestoreComposerFocus,
  shouldSwallowHeldRepeat,
  type ComposerFocusOwner,
  type ComposerFocusSnapshot
} from '@renderer/lib/composer-question-focus'
import type {
  BotSummary,
  ComposerCatalog,
  PermissionChoice,
  PermissionMode,
  SessionAttachment,
  ChatBehaviorSettings
} from '@renderer/types'
import type { SlashPickerItem } from '@renderer/lib/host-slash-commands'
import { hostSlashCommands, AGENT_SLASH_COMMANDS } from '@renderer/lib/host-slash-commands'
import { ReplyQuoteChip } from '@renderer/components/chat/ChatRows'
import {
  supportedPermissionModes,
  PERMISSION_MODE_LABELS,
  goFullWarning,
  permissionModeDescriptions,
  PERMISSION_MODE_ICONS,
  permissionChoiceLabel
} from '@renderer/lib/agent-permissions'
import { ApprovalModeStatus } from '@renderer/components/ApprovalModeStatus'
import {
  applyComposerMarkdownKey,
  ComposerBackdrop,
  PromptSuggestionGhost
} from '@renderer/components/composer/ComposerParts'
import { ModelEffortChips, ContextUsageRing } from '@renderer/components/composer/ComposerPickers'
import { useComposerComposition } from '@renderer/lib/use-composer-composition'
import { handleComposerPaste } from '@renderer/lib/use-file-drop'

function IntegrationVerification({ name }: { name: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Awaited<ReturnType<typeof window.manta.homeAuto>>>()
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const toggle = async () => {
    if (!status || saving) return
    setSaving(true)
    try {
      await window.manta.setHomeAuto(name, status.context, status.enabled ? null : key.trim())
      setStatus(undefined)
      setOpen(false)
    } catch (error) {
      toast.error(String(error))
    } finally {
      setSaving(false)
    }
  }
  const title = translate('統合の検証設定')
  useEffect(() => {
    if (!open) return
    let live = true
    window.manta.homeAuto(name).then(value => {
      if (!live) return
      setStatus(value)
      setKey(value.publicKey)
    }).catch(error => {
      if (live) {
        toast.error(String(error))
        setOpen(false)
      }
    })
    return () => { live = false }
  }, [open, name])
  return (
    <>
      <button type="button" aria-label={title} title={title}
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        onClick={() => { setStatus(undefined); setOpen(true) }}>
        <GitMerge className="size-4" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{title} · {name}</DialogTitle>
            <DialogDescription>{translate('main を 1 コミットだけ fast-forward します。push は行いません。')}</DialogDescription>
          </DialogHeader>
          {status?.root ? (
            <div className="space-y-2 rounded-md bg-muted/50 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{translate('署名検証（再起動まで）')}</span>
                <Switch aria-label={translate('署名検証（再起動まで）')}
                  checked={status.enabled} disabled={saving}
                  onClick={event => { if (event.isTrusted) void toggle() }} />
              </div>
              <p className="break-all">{status.account} · {status.root}</p>
              <p className="text-muted-foreground">
                {translate('空欄では対応する TypeScript の回帰テストや翻訳カタログの検査をローカルで実行します。鍵を指定すると署名を検証します。')}
              </p>
              <Input value={key} disabled={saving || status.enabled} placeholder={translate('Ed25519 SPKI · Base64')}
                aria-label={translate('テスト署名の公開鍵（任意）')} onChange={event => setKey(event.target.value)} />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{translate('統合対象を確認中…')}</p>
          )}
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">{translate('キャンセル')}</Button></DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * The home (main) conversation's composer (#127): extracted from
 * the App body so typing re-renders only this box. It subscribes
 * to the main conversation's scoped draft key; caret, IME
 * composition, slash/@ picker and steer-chord state are local
 * here (selection- and conversion-only state never re-renders
 * the shell or the history). Send/stop/recall stay App-level
 * callbacks that read the store's latest value synchronously.
 * Issue #128 ported (was the App-body textarea): a question card
 * above this composer no longer unmounts it. This box stays
 * mounted — same DOM node, draft and selection — held inert
 * while the question is answerable (never mid-IME-composition),
 * the card claims focus once when it lands mid-draft, and the
 * captured selection is restored after it clears, only when
 * nothing else took focus. Keys held from the card have their
 * auto-repeats swallowed here until release.
 */
export function HomeComposer(props: {
  bot: BotSummary
  draftStore: ComposerDraftStore
  draftKey: string
  behavior: ChatBehaviorSettings
  promptSuggestion: string | null
  busy: boolean
  nativeFollowUp: boolean
  catalog: ComposerCatalog | undefined
  attachments: SessionAttachment[]
  replyTarget: ReplyTarget | null
  permissionChoice: PermissionChoice
  conversationMode: PermissionChoice | undefined
  contextUsage: ContextUsageSummary | null
  showDispatch: boolean
  joinedTop: boolean
  activeModes: Record<string, PermissionMode | undefined>
  nextHomeMode: PermissionChoice
  steerHeadItem: { id: string } | undefined
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  recallRef: React.RefObject<{
    prompts: string[]
    index: number
    stash: string
    recalled: string
  } | null>
  onSend: (alternate?: boolean) => Promise<void>
  onStop: () => Promise<void>
  onSteerQueued: (id?: string) => Promise<void>
  onHostCommand: (name: string) => void
  onStepRecall: (direction: 'back' | 'forward') => boolean
  onClearReply: () => void
  onRemoveAttachment: (path: string) => void
  onPickAttachments: () => void
  onPasteAttachments: (staged: SessionAttachment[]) => void
  onToggleDispatch: () => void
  onModel: (model: string) => void
  onEffort: (effort: string) => void
  onMode: (choice: string | null) => void
  onPermission: (choice: PermissionChoice) => Promise<void>
  onResetPermission: () => Promise<void>
  /**
   * Issue #128: whether the Home question card stands above this
   * composer, and which request it is (the card claims focus once
   * per request). The card's root and held-key set are shared with
   * the panel App renders; the snapshot/restore state is local.
   */
  questionPending: boolean
  questionRequestId: string | null
  questionCardRef: React.RefObject<HTMLDivElement | null>
  heldKeysRef: React.RefObject<Set<string>>
  /** The conversation surface this composer belongs to (`<bot>\n<tab>`). */
  scopeKey: string
}): React.JSX.Element {
  const current = props.bot
  const currentCatalog = props.catalog
  const currentAttachments = props.attachments
  const currentReplyTarget = props.replyTarget
  const currentBusy = props.busy
  const chatBehavior = props.behavior
  const currentPermissionChoice = props.permissionChoice
  const conversationMode = props.conversationMode
  const nativeFollowUp = props.nativeFollowUp
  const activeCodexModes = props.activeModes
  const nextHomeMode = props.nextHomeMode
  const contextUsage = props.contextUsage
  const steerHeadItem = props.steerHeadItem
  const showDispatch = props.showDispatch
  const mainTextareaRef = props.textareaRef
  const recallRef = props.recallRef
  const draft = useComposerDraft(props.draftStore, props.draftKey)
  const setDraft = (value: string): void => props.draftStore.set(props.draftKey, value)
  const hasDraft = Boolean(draft.trim() || currentAttachments.length)
  // The prompt suggestion (batch BP): ghosted only while empty.
  const promptSuggestion = draft === '' ? props.promptSuggestion : null
  const [slashIndex, setSlashIndex] = useState(0)
  const composerBackdropInnerRef = useRef<HTMLDivElement | null>(null)
  /** The main textarea's caret: both pickers key off the token ending at it. */
  const [mainCaret, setMainCaret] = useState(0)
  const beforeMainCaret = draft.slice(0, mainCaret)
  const leadingSlash =
    mainCaret >= draft.length ? LEADING_SLASH_TRIGGER.exec(draft) : null
  const midSlash = leadingSlash ? null : MID_PROMPT_SLASH_TRIGGER.exec(beforeMainCaret)
  const slashTrigger = leadingSlash
    ? { kind: 'leading' as const, query: leadingSlash[1] ?? '', key: `leading:${mainCaret}` }
    : midSlash
      ? {
          kind: 'mid' as const,
          query: (midSlash[1] ?? '').replace(/^skill:/, ''),
          key: `mid:${mainCaret - (midSlash[0] ?? '').length}`
        }
      : null
  const slashCandidates: SlashPickerItem[] = (() => {
    if (!current || !slashTrigger) return []
    const items: SlashPickerItem[] = []
    let commandCount = 0
    for (const command of hostSlashCommands()) {
      if (commandCount >= 50) break
      commandCount++
      items.push({
        key: `host-${command.name}`,
        name: command.name,
        label: `/${command.name}`,
        description: command.description,
        section: translate('コマンド'),
        action: { kind: 'host', name: command.name }
      })
    }
    const agentCommands =
      currentCatalog && currentCatalog.commands.length > 0
        ? currentCatalog.commands
        : (AGENT_SLASH_COMMANDS[current.agent] ?? [])
    for (const command of agentCommands) {
      if (commandCount >= 50) break
      if (hostSlashCommands().some((c) => c.name === command.name)) continue
      commandCount++
      items.push({
        key: `agent-${command.name}`,
        name: command.name,
        label: `/${command.name}`,
        description: command.description,
        section: translate('エージェント'),
        action: { kind: 'insert', text: `/${command.name} ` }
      })
    }
    let skillCount = 0
    for (const skill of currentCatalog?.skills ?? []) {
      if (skillCount >= 500) break
      skillCount++
      items.push({
        key: `skill-${skill.name}`,
        name: skill.name,
        label: skill.invoke,
        description: skill.description,
        section: translate('スキル'),
        action: { kind: 'insert', text: `${skill.invoke} ` }
      })
    }
    return items
  })()
  const slashItems = rankPickerItems(
    slashCandidates.map((item, stableOrder) => ({ item, stableOrder })),
    slashTrigger?.query ?? ''
  )
  /** The trigger the owner dismissed with Escape, by position — typing on reopens the picker. */
  const [slashDismissedKey, setSlashDismissedKey] = useState<string | null>(null)
  const slashOpen =
    slashItems.length > 0 &&
    !current?.paused &&
    slashTrigger !== null &&
    slashDismissedKey !== slashTrigger.key

  // -----------------------------------------------------------------
  // The @ file picker (batch BN-6): a bot holds no project
  // workspace, so the main composer's @ menu honestly offers the
  // bot folder's own files — the references a prompt here can
  // actually mean. A pick inserts Orca's file-reference token
  // (@path, quoted when the path needs it) at the caret.
  // -----------------------------------------------------------------
  const mentionTrigger =
    !slashTrigger && current ? matchMentionTrigger(beforeMainCaret) : null
  const [botFiles, setBotFiles] = useState<Record<string, string[]>>({})
  useEffect(() => {
    if (!mentionTrigger || !current) return
    const botName = current.name
    if (botFiles[botName]) return
    void window.manta
      .listBotFiles(botName)
      .then((files) => setBotFiles((prev) => ({ ...prev, [botName]: files })))
      .catch(() => {})
  }, [mentionTrigger, current, botFiles])
  const mentionItems: string[] = (() => {
    if (!mentionTrigger || !current) return []
    const query = mentionTrigger.query
    const ranked: { path: string; rank: number; order: number }[] = []
    ;(botFiles[current.name] ?? []).forEach((path, order) => {
      const rank = pickerMatchRank({ name: path }, query)
      if (rank !== null) ranked.push({ path, rank, order })
    })
    return ranked
      .sort((a, b) => a.rank - b.rank || a.order - b.order)
      .slice(0, 50)
      .map((entry) => entry.path)
  })()
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionDismissedKey, setMentionDismissedKey] = useState<string | null>(null)
  const mentionKey = mentionTrigger ? `@:${mentionTrigger.start}` : null
  const mentionOpen =
    mentionItems.length > 0 && !current?.paused && mentionDismissedKey !== mentionKey
  useEffect(() => {
    setMentionIndex(0)
  }, [mentionTrigger?.query])

  /** IME composition ownership for the composer (ported helper). */
  const ime = useImeEnterGestureOwnership()
  /**
   * Reactive mirror of the IME hook's composing flag (#128): the
   * inert hold below must wait out a live composition, which the
   * hook's own flag cannot trigger a render for. Start/end only —
   * never per keystroke (#127).
   */
  const [mainComposing, setMainComposing] = useState(false)
  const { liveComposition: mainLiveComposition, compositionHandlers: mainCompositionHandlers } =
    useComposerComposition(
      (active) => {
        ime.setComposing(active)
        setMainComposing(active)
      },
      setDraft
    )

  useEffect(() => {
    if (slashTrigger) {
      setSlashIndex(preferredPickerIndex(slashItems, slashTrigger.query))
    }
    // The items are recomputed with the query; only the query keys the reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slashTrigger?.query])

  /** Restore the textarea's caret after a pick rewrote the draft around it. */
  const restoreMainCaret = (caret: number): void => {
    requestAnimationFrame(() => {
      const el = mainTextareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(caret, caret)
      }
    })
  }

  const pickSlashItem = (item: SlashPickerItem): void => {
    if (slashTrigger?.kind === 'mid') {
      // A mid-prompt pick only inserts (Orca's rule): the token at
      // the caret is replaced, the rest of the draft is untouched,
      // and nothing dispatches from here — a host command inserts
      // its token instead of running.
      const token =
        item.action.kind === 'insert'
          ? item.action.text.trimEnd()
          : `/${item.action.name}`
      const applied = applySlashSuggestion(draft, mainCaret, token)
      setDraft(applied.draft)
      setMainCaret(applied.caret)
      restoreMainCaret(applied.caret)
      return
    }
    if (item.action.kind === 'host') {
      setDraft('')
      recallRef.current = null
      props.onHostCommand(item.action.name)
    } else {
      setDraft(item.action.text)
      setMainCaret(item.action.text.length)
    }
  }

  const pickMentionItem = (path: string): void => {
    const applied = applyMentionSuggestion(
      draft,
      mainCaret,
      formatFileReference(path)
    )
    setDraft(applied.draft)
    setMainCaret(applied.caret)
    restoreMainCaret(applied.caret)
  }

  // The steer chord (moved from App with the composer, #127).
  const composerRootRef = useRef<HTMLDivElement | null>(null)
  const chordKeyIsMac = /mac/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ??
      navigator.platform ??
      ''
  )
  const steerChord = useSteerChordPreview(
    composerRootRef,
    {
      alternateSend: nativeFollowUp ? 'steer' : undefined,
      hasDraft,
      chordSteersHead: nativeFollowUp
    },
    steerHeadItem
      ? () => {
          void props.onSteerQueued(steerHeadItem.id)
          return true
        }
      : undefined,
    () => {
      void props.onSend(true)
    },
    slashOpen || mentionOpen,
    chordKeyIsMac ? 'Meta' : 'Control'
  )

  /**
   * Issue #128: the question↔composer focus hand-off, ported from
   * the App-body textarea. The snapshot is refreshed from the live
   * textarea on focus/select/input/composition-end (handlers
   * below). A question landing mid-draft claims the card itself
   * once — the key sink, never a button, and never mid-composition
   * or from another field/surface; when it clears, the composer
   * is restored with its captured selection on rAF, re-checked
   * then, only if the snapshot still names this surface, no
   * follow-up question stands, and focus has not moved elsewhere.
   * A scope change drops the snapshot: nothing restores into a
   * surface the owner left.
   */
  const homeComposerFocusRef = useRef<ComposerFocusSnapshot | null>(null)
  const homeComposerRestoreRafRef = useRef<number | null>(null)
  const homeQuestionCardFocusedForRef = useRef<string | null>(null)
  /** Mirrors of the render-time pending/scope for the rAF callback. */
  const homeQuestionPendingRef = useRef(false)
  const homeComposerScopeRef = useRef('')
  homeQuestionPendingRef.current = props.questionPending
  homeComposerScopeRef.current = props.scopeKey
  const homeComposerInert = isComposerInertWhileQuestion({
    questionPending: props.questionPending,
    composing: mainComposing
  })
  /** Refresh the focus snapshot from the live textarea (focus/select/input/composition-end). */
  const captureHomeComposerFocus = (el: HTMLTextAreaElement): void => {
    homeComposerFocusRef.current = captureComposerFocusSnapshot(
      el,
      props.scopeKey,
      document.activeElement === el,
      ime.isComposing()
    )
  }
  /** Where focus rests now, in the pure module's terms. */
  const homeComposerFocusOwner = (): ComposerFocusOwner => {
    const active = document.activeElement
    if (!active || active === document.body) return 'none'
    if (active === mainTextareaRef.current) return 'composer'
    const card = props.questionCardRef.current
    if (card && card.contains(active)) return 'question'
    return 'other'
  }
  useLayoutEffect(() => {
    const snapshot = homeComposerFocusRef.current
    if (props.questionRequestId) {
      if (homeComposerRestoreRafRef.current !== null) {
        cancelAnimationFrame(homeComposerRestoreRafRef.current)
        homeComposerRestoreRafRef.current = null
      }
      if (snapshot && snapshot.scopeKey !== props.scopeKey) {
        homeComposerFocusRef.current = null
      }
      if (
        !mainComposing &&
        snapshot?.focused &&
        snapshot.scopeKey === props.scopeKey &&
        homeQuestionCardFocusedForRef.current !== props.questionRequestId
      ) {
        const owner = homeComposerFocusOwner()
        if (owner === 'none' || owner === 'composer') {
          props.questionCardRef.current?.focus()
          homeQuestionCardFocusedForRef.current = props.questionRequestId
        }
      }
      return
    }
    homeQuestionCardFocusedForRef.current = null
    if (!snapshot) return
    // Mid-composition the snapshot is not final yet (the end handler
    // re-captures); the settle re-runs this effect with it current.
    if (mainComposing) return
    if (
      !shouldRestoreComposerFocus({
        snapshot,
        scopeKey: props.scopeKey,
        questionPending: false,
        focusOwner: homeComposerFocusOwner()
      })
    ) {
      homeComposerFocusRef.current = null
      return
    }
    if (homeComposerRestoreRafRef.current !== null) return
    homeComposerRestoreRafRef.current = requestAnimationFrame(() => {
      homeComposerRestoreRafRef.current = null
      if (homeQuestionPendingRef.current || ime.isComposing()) return
      const latest = homeComposerFocusRef.current
      const el = mainTextareaRef.current
      if (!latest || !el) return
      if (
        !shouldRestoreComposerFocus({
          snapshot: latest,
          scopeKey: homeComposerScopeRef.current,
          questionPending: false,
          focusOwner: homeComposerFocusOwner()
        })
      ) {
        homeComposerFocusRef.current = null
        return
      }
      const selection = clampComposerSelection(latest, el.value.length)
      el.focus()
      try {
        el.setSelectionRange(selection.start, selection.end)
      } catch {
        // A selection the platform refuses is not worth losing the focus for.
      }
      // Keep the snapshot: a follow-up question arriving right after
      // this restore re-claims the card from the same claim instead
      // of arriving to a forgotten focus. It drops naturally — the
      // blur handler marks it unfocused, a scope change clears it.
    })
  }, [props.questionRequestId, props.scopeKey, mainComposing])
  useEffect(
    () => () => {
      if (homeComposerRestoreRafRef.current !== null) {
        cancelAnimationFrame(homeComposerRestoreRafRef.current)
        homeComposerRestoreRafRef.current = null
      }
    },
    []
  )

  const showStop = currentBusy && !hasDraft && !steerChord.preview
  const primaryLabel = showStop
    ? translate('停止')
    : steerChord.preview ? translate('今すぐ送信') : translate('送信')

  return (
    <div
      ref={composerRootRef}
      inert={homeComposerInert}
      data-composer-question-pending={
        props.questionPending ? '' : undefined
      }
      className={cn(
        'composer relative rounded-xl border border-chat-composer-border bg-chat-composer-surface p-1.5 shadow-xs',
        props.joinedTop && !props.questionPending && 'rounded-t-none',
        props.questionPending && 'opacity-60'
      )}
    >
      {currentBusy && activeCodexModes[current.name] && nextHomeMode !== 'own' &&
        activeCodexModes[current.name] !== nextHomeMode && (
          <div className="px-2 py-1">
            <ApprovalModeStatus mode={{ active: activeCodexModes[current.name], next: nextHomeMode }} />
          </div>
        )}
      {!props.questionPending && slashOpen && (
        <div className="slash-picker scrollbar-sleek absolute inset-x-0 bottom-full z-10 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-md">
          {slashItems.map((item, itemIndex) => {
            // Group headings (batch BN-6): a heading
            // opens each section's run, and only when
            // more than one section has rows — a single
            // section's rows keep the flat list.
            const multiSection =
              new Set(slashItems.map((entry) => entry.section)).size > 1
            const opensSection =
              multiSection &&
              (itemIndex === 0 ||
                slashItems[itemIndex - 1]?.section !== item.section)
            return (
              <div key={item.key}>
                {opensSection && (
                  <div className="px-2 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
                    {item.section}
                  </div>
                )}
                <button
                  type="button"
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]',
                    itemIndex === slashIndex && 'bg-accent'
                  )}
                  onMouseEnter={() => setSlashIndex(itemIndex)}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    pickSlashItem(item)
                  }}
                >
                  <span className="shrink-0 font-medium text-popover-foreground">
                    {item.label}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {item.description}
                  </span>
                  {!multiSection && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {item.section}
                    </span>
                  )}
                </button>
              </div>
            )
          })}
        </div>
      )}
      {!props.questionPending && mentionOpen && (
        <div className="mention-picker scrollbar-sleek absolute inset-x-0 bottom-full z-10 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-md">
          <div className="px-2 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
            {translate('ファイル')}
          </div>
          {mentionItems.map((path, itemIndex) => (
            <button
              key={path}
              type="button"
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]',
                itemIndex === mentionIndex && 'bg-accent'
              )}
              onMouseEnter={() => setMentionIndex(itemIndex)}
              onMouseDown={(e) => {
                e.preventDefault()
                pickMentionItem(path)
              }}
            >
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-popover-foreground">
                {path}
              </span>
            </button>
          ))}
        </div>
      )}
      <AttachmentChips
        attachments={currentAttachments}
        onRemove={props.onRemoveAttachment}
      />
      {currentReplyTarget && (
        <ReplyQuoteChip
          author={currentReplyTarget.author}
          label={currentReplyTarget.label}
          excerpt={currentReplyTarget.excerpt}
          onClear={() => props.onClearReply()}
        />
      )}
      <div className="relative">
        {chatBehavior.composerMarkdown && (
          <ComposerBackdrop
            text={mainLiveComposition?.text ?? draft}
            metricsClassName="px-2 py-1.5 text-sm leading-5"
            barLeft={-5}
            innerRef={composerBackdropInnerRef}
            composing={mainLiveComposition}
          />
        )}
        <textarea
          ref={mainTextareaRef}
          value={draft}
          spellCheck={chatBehavior.composerSpellcheck}
          onScroll={(e) => {
            const inner = composerBackdropInnerRef.current
            if (inner) {
              inner.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`
            }
          }}
          onPaste={(e) => {
            void handleComposerPaste(e, {
              botName: current.name,
              onAttachments: (staged) => props.onPasteAttachments(staged)
            })
          }}
        onChange={(e) => {
          const value = e.target.value
          // Editing a recalled prompt ends the recall
          // (Orca's rule): Up/Down go back to moving
          // the caret until the next recall starts.
          if (
            recallRef.current &&
            value !== recallRef.current.recalled
          ) {
            recallRef.current = null
          }
          setDraft(value)
          setMainCaret(e.target.selectionStart ?? value.length)
          captureHomeComposerFocus(e.target)
        }}
        onSelect={(e) => {
          setMainCaret(e.currentTarget.selectionStart ?? 0)
          captureHomeComposerFocus(e.currentTarget)
        }}
        onFocus={(e) => captureHomeComposerFocus(e.currentTarget)}
        onBlur={() => {
          // Leaving the composer for another surface drops its
          // restore claim; leaving for the question card (inert
          // landing) keeps it.
          const snapshot = homeComposerFocusRef.current
          if (
            snapshot &&
            snapshot.scopeKey === props.scopeKey &&
            !homeQuestionPendingRef.current
          ) {
            homeComposerFocusRef.current = { ...snapshot, focused: false }
          }
        }}
        {...mainCompositionHandlers}
        onCompositionEnd={(e) => {
          mainCompositionHandlers.onCompositionEnd(e)
          captureHomeComposerFocus(e.currentTarget)
        }}
        onKeyUp={(e) =>
          noteQuestionKeyUp(props.heldKeysRef.current, e.key)
        }
        onKeyDown={(e) => {
          // IME: an Enter that belongs to a composition
          // (confirming a conversion) must never send,
          // and no composer shortcut fires mid-composition.
          if (isComposerComposing(e, ime.isComposing())) return
          // Issue #128 held-key boundary: an auto-repeat of a press
          // that began on the question card (and may have answered
          // it) is swallowed here until release — no character
          // insertion, picker pick or send from a still-held key
          // after focus returns. A fresh press supersedes any stale
          // entry; repeats of presses begun in this composer are
          // untouched.
          if (shouldSwallowHeldRepeat(props.heldKeysRef.current, e)) {
            e.preventDefault()
            return
          }
          if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
            props.heldKeysRef.current.delete(e.key)
          }
          // Issue #128: while a question stands, Enter here is
          // never a normal send (or steer) — the draft can only go
          // out after the question clears. The composer is inert
          // then, so this guards the composition tail and
          // synthetic paths alike.
          if (props.questionPending && e.key === 'Enter') {
            e.preventDefault()
            return
          }
          // The suggestion's accept keys (batch AG):
          // Tab or ArrowRight on an empty composer
          // fills the draft with the ghost text; it
          // never sends.
          if (
            promptSuggestion &&
            (e.key === 'Tab' || e.key === 'ArrowRight')
          ) {
            e.preventDefault()
            setDraft(promptSuggestion)
            return
          }
          if (mentionOpen) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setMentionIndex((index) =>
                mentionItems.length === 0
                  ? 0
                  : (index + 1) % mentionItems.length
              )
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setMentionIndex((index) =>
                mentionItems.length === 0
                  ? 0
                  : (index - 1 + mentionItems.length) %
                    mentionItems.length
              )
              return
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              const path =
                mentionItems[mentionIndex] ?? mentionItems[0]
              if (path) pickMentionItem(path)
              return
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              setMentionDismissedKey(mentionKey)
              return
            }
          }
          if (slashOpen) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSlashIndex((index) =>
                slashItems.length === 0
                  ? 0
                  : (index + 1) % slashItems.length
              )
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSlashIndex((index) =>
                slashItems.length === 0
                  ? 0
                  : (index - 1 + slashItems.length) %
                    slashItems.length
              )
              return
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              const item = slashItems[slashIndex] ?? slashItems[0]
              if (item) pickSlashItem(item)
              return
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              setSlashDismissedKey(slashTrigger?.key ?? null)
              return
            }
          }
          // The Escape chain (batch BN-6, Orca's order):
          // an open picker first (handled above), then
          // the reply target clears, then the running
          // turn stops.
          if (e.key === 'Escape') {
            if (current && currentReplyTarget) {
              e.preventDefault()
              props.onClearReply()
              return
            }
            if (currentBusy) {
              e.preventDefault()
              void props.onStop()
              return
            }
          }
          if (
            chatBehavior.composerMarkdown &&
            applyComposerMarkdownKey(e, draft, setDraft)
          ) {
            return
          }
          // ⌘/Ctrl+Shift+Enter steers the head queued
          // card into the running turn, whatever is
          // typed (batch BN-6).
          if (
            e.key === 'Enter' &&
            e.shiftKey &&
            (chordKeyIsMac ? e.metaKey : e.ctrlKey)
          ) {
            e.preventDefault()
            if (!e.repeat && steerHeadItem) {
              void props.onSteerQueued(steerHeadItem.id)
            }
            return
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            if (e.repeat) return
            const alternate = chordKeyIsMac ? e.metaKey : e.ctrlKey
            if (hasDraft) void props.onSend(alternate)
            else if (alternate && steerHeadItem) void props.onSteerQueued(steerHeadItem.id)
            return
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            // Prompt recall only takes the key when the
            // caret sits on the edge line, so multi-line
            // drafts keep their caret movement.
            const el = e.currentTarget
            const start = el.selectionStart ?? 0
            const end = el.selectionEnd ?? start
            const onFirstLine = !el.value.slice(0, start).includes('\n')
            const onLastLine = !el.value.slice(end).includes('\n')
            if (
              e.key === 'ArrowUp' &&
              onFirstLine &&
              props.onStepRecall('back')
            ) {
              e.preventDefault()
            }
            if (
              e.key === 'ArrowDown' &&
              onLastLine &&
              props.onStepRecall('forward')
            ) {
              e.preventDefault()
            }
          }
        }}
        placeholder={
          promptSuggestion
            ? ''
            : current.paused
              ? translate('一時停止中です')
              : currentBusy
                ? nativeFollowUp
                  ? translate('応答中… Enter でキュー、⌘Enter で追送')
                  : translate('応答中… Enter でキュー')
                : translate('何でも聞いてください、@ または /')
        }
        rows={1}
        disabled={current.paused}
        readOnly={homeComposerInert}
        aria-disabled={props.questionPending ? true : undefined}
        style={
          chatBehavior.composerMarkdown
            ? {
                color: 'transparent',
                caretColor: 'var(--chat-foreground-strong)'
              }
            : undefined
        }
        className="scrollbar-sleek max-h-[8lh] min-h-8 w-full field-sizing-content resize-none bg-transparent px-2 py-1.5 text-sm leading-5 text-chat-foreground-strong outline-none placeholder:text-chat-foreground-faint disabled:opacity-60"
        />
        {promptSuggestion && (
          <PromptSuggestionGhost
            suggestion={promptSuggestion}
            metricsClassName="px-2 py-1.5 text-sm leading-5"
            onAccept={() => setDraft(promptSuggestion)}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1 px-0.5 pt-1">
        <button
          type="button"
          className={cn(
            'dispatch-toggle flex size-7 shrink-0 items-center justify-center rounded-full focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
            showDispatch
              ? 'bg-foreground/5 text-foreground'
              : 'text-muted-foreground hover:bg-foreground/5'
          )}
          aria-label={translate('ワーカーに依頼')}
          aria-pressed={showDispatch}
          title={translate('ワーカーに依頼')}
          onClick={() => props.onToggleDispatch()}
        >
          <Workflow className="size-4" />
        </button>
        <button
          type="button"
          className="attach-button flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
          aria-label={translate('ファイルを添付')}
          title={translate('ファイルを添付')}
          disabled={current.paused}
          onClick={() => props.onPickAttachments()}
        >
          <Plus className="size-4" />
        </button>
        {!current.paused && !currentReplyTarget && !hasDraft && (
          <IntegrationVerification key={current.id} name={current.name} />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={translate('この会話の権限モード')}
              title={translate('この会話の権限モード')}
              className={cn(
                'permission-chip flex h-7 shrink-0 items-center gap-1 rounded-full bg-foreground/5 px-2 text-2xs font-medium hover:bg-foreground/10 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
                currentPermissionChoice === 'full-access'
                  ? 'text-destructive'
                  : 'text-muted-foreground'
              )}
            >
              {(() => {
                const Icon =
                  currentPermissionChoice === 'own'
                    ? Settings
                    : PERMISSION_MODE_ICONS[
                        currentPermissionChoice as PermissionMode
                      ]
                return <Icon className="size-3.5 shrink-0" />
              })()}
              <span className="min-w-0 truncate">
                {permissionChoiceLabel(currentPermissionChoice, current.agent)}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuLabel>{translate('この会話の権限')}</DropdownMenuLabel>
            {conversationMode !== undefined && (
              <>
                <DropdownMenuItem onSelect={() => void props.onResetPermission()}>
                  <span className="flex flex-col">
                    <span>{translate('ボットの設定に戻す')}</span>
                    <span className="text-xs text-muted-foreground">
                      {translate('現在：')}{permissionChoiceLabel(current.permissionMode, current.agent)}
                    </span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuRadioGroup
              value={currentPermissionChoice}
              onValueChange={(value) =>
                void props.onPermission(value as PermissionChoice)
              }
            >
              {supportedPermissionModes(current.agent).map((mode) => {
                const Icon = PERMISSION_MODE_ICONS[mode]
                return (
                  <DropdownMenuRadioItem key={mode} value={mode}>
                    <span className="flex items-start gap-1.5">
                      <Icon
                        className={cn(
                          'mt-0.5 size-3.5 shrink-0',
                          mode === 'full-access' && 'text-destructive'
                        )}
                      />
                      <span className="flex flex-col">
                        <span
                          className={cn(
                            mode === 'full-access' && 'text-destructive'
                          )}
                        >
                          {PERMISSION_MODE_LABELS[mode]}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {current.agent === 'opencode-go' && mode === 'full-access' ? goFullWarning() : permissionModeDescriptions()[mode]}
                        </span>
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                )
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {currentCatalog?.planAvailable && (
          <button
            type="button"
            className={cn(
              'plan-chip flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-2xs font-medium focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
              currentCatalog.planOn
                ? 'bg-foreground/10 text-foreground'
                : 'bg-foreground/5 text-muted-foreground hover:bg-foreground/10'
            )}
            aria-pressed={currentCatalog.planOn}
            aria-label={translate('プランモードのオン / オフ')}
            title={translate('プランモードのオン / オフ')}
            onClick={() => props.onHostCommand('plan')}
          >
            <ListTodo className="size-3.5 shrink-0" />
            {translate('プラン')}
          </button>
        )}
        <ModelEffortChips
          catalog={currentCatalog ?? null}
          botModel={current.model}
          botEffort={current.effort}
          subject={translate('この会話')}
          agent={current.agent}
          onModel={props.onModel}
          onEffort={props.onEffort}
          onMode={props.onMode}
        />
        <div className="ml-auto flex items-center gap-1">
          {contextUsage && (
            <ContextUsageRing usage={contextUsage} />
          )}
          <Button
            size="icon-round"
            className="size-7"
            variant={showStop ? 'secondary' : 'default'}
            aria-label={primaryLabel}
            title={primaryLabel}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              // Send can become Stop between the two presses of a double click.
              if (event.detail > 1) return
              if (steerChord.preview) steerChord.runPreview()
              else if (showStop) void props.onStop()
              else void props.onSend()
            }}
            disabled={!showStop && (props.questionPending || current.paused || (!hasDraft && !steerChord.preview))}
          >
            {showStop ? (
              <Square className="size-3.5 fill-current" />
            ) : steerChord.preview ? (
              <Reply className="size-4" />
            ) : (
              <ArrowUp className="size-4" />
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** The steer-chord preview hook, built with this bundle's React (batch BN-6). */
const useSteerChordPreview = createSteerChordPreviewHook({ useEffect, useState })
