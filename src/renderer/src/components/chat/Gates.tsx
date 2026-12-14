import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Hand,
  MessageCircleQuestionMark,
  ShieldQuestion,
  Workflow,
  X
} from 'lucide-react'
import {
  TYPED_ANSWER,
  askConfirmAction,
  askConfirmLabel,
  askQuestionShowsPreviews,
  askSelectionAnswered,
  askTypedText,
  toggleAskOption
} from '@shared/ask-card-rules'
import { Button } from '@renderer/components/ui/button'
import { isEditableTarget } from '@renderer/lib/keyboard/editable-target'
import { SecuritySurface } from '@renderer/components/ui/security-surface'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import { noteQuestionKeyDown, noteQuestionKeyUp } from '@renderer/lib/composer-question-focus'
import type { ApprovalDecision, DecisionGate, QuestionAnswers } from '@renderer/types'
import type { PendingApproval, PendingQuestion } from '@renderer/lib/chat-item'

/**
 * An AskUserQuestion prompt in the composer slot, in Orca's question
 * card anatomy and grammar (batch BN-5, cluster C §3;
 * shared/ask-card-rules): one question at a time — a single-select
 * pick briefly shows, then advances (on the last question, with
 * everything answered, it submits); a typed answer is a selection
 * of its own that an option pick replaces; the one confirm button
 * reads Skip / Skip and submit / Next / Submit by the rules, and a
 * required question holds the card until answered. The answers
 * payload is unchanged (answers keyed by question text; a question
 * left untouched is absent, the protocol's own convention).
 */
export function QuestionPanel(props: {
  pending: PendingQuestion
  /** Batch BB: the usage-limit dock card sits directly above — square the top corners to join it. */
  joinedTop?: boolean
  /**
   * Issue #128: the card's root, so App can hand it focus (the key
   * sink, never a button) when it arrives mid-draft and take focus
   * back to the composer afterwards — the card is tabIndex -1 like
   * Orca's, outline-free because no option is pre-picked by it.
   */
  panelRef?: React.RefObject<HTMLDivElement | null>
  /**
   * Issue #128 held-key boundary: keys pressed fresh on this card
   * are remembered here so their auto-repeats can be swallowed by
   * the Home composer after focus returns (#127 keeps its own
   * surfaces; only Home passes this).
   */
  heldKeysRef?: React.RefObject<Set<string>>
  onAnswer: (requestId: string, answers: QuestionAnswers) => void
  onDismiss: (requestId: string) => void
}): React.JSX.Element {
  const { pending } = props
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState<Record<number, string[]>>({})
  const [texts, setTexts] = useState<Record<number, string>>({})
  const question = pending.questions[index]
  const isLast = index >= pending.questions.length - 1
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (advanceTimer.current) clearTimeout(advanceTimer.current)
    },
    []
  )

  // The card's grammar is Orca's ask-card rules (batch BN-5,
  // cluster C §3; shared/ask-card-rules): a typed answer is a
  // selection of its own, a single-select pick advances (or, on
  // the last question with everything answered, submits), and a
  // required question holds the card until it is answered.
  const isAnswered = (i: number): boolean => {
    const q = pending.questions[i]
    if (!q) return false
    return askSelectionAnswered(q, selected[i], texts[i], true)
  }

  const answeredCount = pending.questions.filter((_, i) => isAnswered(i)).length
  const currentAnswered = question ? isAnswered(index) : false
  const confirmAction = question
    ? askConfirmAction({
        currentAnswered,
        currentRequired: question.required === true,
        isLastStep: isLast,
        anyAnswered: answeredCount > 0
      })
    : 'stay'
  const confirmLabel = askConfirmLabel({
    isLastStep: isLast,
    currentAnswered
  })

  const toggle = (label: string): void => {
    if (!question) return
    // A new pick inside the auto-advance beat cancels the pending
    // step (the click may be a retraction).
    if (advanceTimer.current) {
      clearTimeout(advanceTimer.current)
      advanceTimer.current = null
    }
    const next = toggleAskOption(question, selected[index], label)
    setSelected((prev) => ({ ...prev, [index]: next }))
    // Preview questions never advance on a pick: the pick only
    // selects, and the card shows what it would mean (Orca's rule).
    if (question.multiSelect || askQuestionShowsPreviews(question)) return
    const nowAnswered = askSelectionAnswered(question, next, texts[index], true)
    if (!nowAnswered) return
    if (!isLast) {
      // The pick shows briefly, then the card steps on (Orca's
      // auto-advance); a further click inside the beat retracts
      // instead, through the same toggle.
      if (advanceTimer.current) clearTimeout(advanceTimer.current)
      const from = index
      advanceTimer.current = setTimeout(() => {
        setIndex((current) => (current === from ? from + 1 : current))
      }, 250)
      return
    }
    // The last question, with every question answered, submits.
    const allAnswered = pending.questions.every((_, i) =>
      i === index ? nowAnswered : isAnswered(i)
    )
    if (allAnswered) submitWith({ ...selected, [index]: next })
  }

  const submitWith = (held: Record<number, string[]>): void => {
    const answers: QuestionAnswers = {}
    pending.questions.forEach((q, i) => {
      const chosen = (held[i] ?? []).filter((label) =>
        q.options.some((option) => option.label === label)
      )
      const typed = askTypedText(held[i], texts[i], true)
      if (q.multiSelect) {
        const values = [...chosen, ...(typed ? [typed] : [])]
        if (values.length > 0) answers[q.question] = values
      } else if (typed !== null) {
        answers[q.question] = typed
      } else if (chosen[0]) {
        answers[q.question] = chosen[0]
      } else if (q.options.length === 0 && isAnswered(i)) {
        answers[q.question] = ''
      }
    })
    if (Object.keys(answers).length === 0) {
      props.onDismiss(pending.requestId)
      return
    }
    props.onAnswer(pending.requestId, answers)
  }

  const submit = (): void => submitWith(selected)

  const confirm = (): void => {
    if (confirmAction === 'stay') return
    if (confirmAction === 'cancel') {
      props.onDismiss(pending.requestId)
      return
    }
    if (!isLast) {
      setIndex((current) => Math.min(current + 1, pending.questions.length - 1))
      return
    }
    submit()
  }

  /** Typing in the free-text field holds the typed answer as the
   * question's selection (BN-5 §3); clearing it retracts it. The
   * text itself is kept either way, so re-focusing restores it. */
  const onTextChange = (value: string): void => {
    if (!question) return
    setTexts((prev) => ({ ...prev, [index]: value }))
    setSelected((prev) => {
      const held = prev[index] ?? []
      if (value.trim() !== '') {
        if (held.includes(TYPED_ANSWER)) return prev
        return {
          ...prev,
          [index]: question.multiSelect ? [...held, TYPED_ANSWER] : [TYPED_ANSWER]
        }
      }
      if (!held.includes(TYPED_ANSWER)) return prev
      return { ...prev, [index]: held.filter((entry) => entry !== TYPED_ANSWER) }
    })
  }

  // Digit keys pick the numbered options (Orca's
  // use-native-chat-question-keys; the badges already show the
  // numbers). Never while typing — the free-text field keeps its
  // digits, and an IME composition is left alone.
  /** Where a Space press began (#128): a release over another node must not activate it. */
  const spaceDownTargetRef = useRef<EventTarget | null>(null)

  const onPanelKeyDown = (e: React.KeyboardEvent): void => {
    if (props.heldKeysRef) noteQuestionKeyDown(props.heldKeysRef.current, e)
    if (e.key === ' ' && !e.repeat) spaceDownTargetRef.current = e.target
    // Held Enter/Space auto-repeat must not re-press card buttons
    // (Orca's ignoreHeldKeysOnButtons): the first press acts, the
    // repeats are swallowed here — no toggle retraction, no
    // double confirm, no accidental dismiss.
    if (
      e.repeat &&
      (e.key === 'Enter' || e.key === ' ') &&
      e.target instanceof HTMLElement &&
      e.target.closest('button')
    ) {
      e.preventDefault()
      return
    }
    if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.nativeEvent.isComposing) return
    if (isEditableTarget(e.target)) return
    if (!/^[1-9]$/.test(e.key)) return
    const option = question.options[Number(e.key) - 1]
    if (!option) return
    e.preventDefault()
    toggle(option.label)
  }

  if (!question) return <></>

  const showsPreviews = askQuestionShowsPreviews(question)
  const heldPreview = showsPreviews
    ? (selected[index] ?? [])
        .map((label) => question.options.find((option) => option.label === label)?.preview)
        .find((preview) => preview !== undefined && preview !== '')
    : undefined

  return (
    <div
      ref={props.panelRef}
      tabIndex={-1}
      className={cn(
        'question-panel rounded-xl border border-primary/28 bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] shadow-sm outline-none',
        props.joinedTop && 'rounded-t-none'
      )}
      onKeyDown={onPanelKeyDown}
      onKeyUp={(e) => {
        if (props.heldKeysRef) noteQuestionKeyUp(props.heldKeysRef.current, e.key)
        if (e.key === ' ') {
          if (spaceDownTargetRef.current && spaceDownTargetRef.current !== e.target) {
            e.preventDefault()
          }
          spaceDownTargetRef.current = null
        }
      }}
    >
      <div className="flex min-h-9 items-start gap-1.5 bg-primary/9 py-2 pr-1.5 pl-3.5">
        <MessageCircleQuestionMark className="mt-0.75 size-3.5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          {question.header && (
            <div className="text-xs text-muted-foreground">{question.header}</div>
          )}
          <div className="text-sm font-medium text-chat-foreground-strong">
            {question.question}
            {question.multiSelect && (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                {translate('（複数選択可）')}</span>
            )}
          </div>
        </div>
        <button
          type="button"
          aria-label={translate('質問を閉じる')}
          title={translate('質問を閉じる')}
          onClick={() => props.onDismiss(pending.requestId)}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="flex flex-col gap-1.5 px-3.5 pt-2.5 pb-1">
        {question.options.map((option, optionIndex) => {
          const active = (selected[index] ?? []).includes(option.label)
          return (
            <button
              key={option.label}
              type="button"
              className={cn(
                'question-option flex items-start gap-2.5 rounded-[10px] px-3 py-2.5 text-left',
                active
                  ? 'bg-accent ring-[1.5px] ring-foreground/45 ring-inset'
                  : 'bg-foreground/5 hover:bg-foreground/[0.08]'
              )}
              onClick={() => toggle(option.label)}
              title={option.description}
            >
              <span
                className={cn(
                  'flex size-5.5 shrink-0 items-center justify-center rounded-md text-xs font-semibold',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-chat-composer-surface text-foreground ring-1 ring-question-option-border ring-inset'
                )}
              >
                {active ? <Check className="size-3.5" /> : optionIndex + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground">
                  {option.label}
                </span>
                {option.description && (
                  <span className="question-option-desc block text-[13px] text-muted-foreground">
                    {option.description}
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>
      {heldPreview !== undefined && (
        <div className="px-3.5 pt-1.5">
          <div className="question-preview max-h-48 overflow-y-auto rounded-lg bg-foreground/5 px-3 py-2 text-[13px] whitespace-pre-wrap text-foreground">
            {heldPreview}
          </div>
        </div>
      )}
      {!showsPreviews && (
        <div className="px-3.5 pt-1.5">
          <Input
            className="question-other h-8 w-full rounded-lg"
            value={texts[index] ?? ''}
            onChange={(e) => onTextChange(e.target.value)}
            onFocus={() => {
              // Re-focusing the field with text in it re-holds the
              // typed answer (a pick may have replaced it since).
              if ((texts[index] ?? '').trim() !== '') onTextChange(texts[index] ?? '')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.repeat && isAnswered(index)) {
                e.preventDefault()
                confirm()
              }
            }}
            placeholder={translate('その他の回答（自由入力）')}
          />
        </div>
      )}
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-3.5">
        {index > 0 ? (
          <button
            type="button"
            onClick={() => setIndex((current) => Math.max(current - 1, 0))}
            className="inline-flex h-8 items-center gap-0.5 rounded-lg px-3 text-[13px] font-semibold text-muted-foreground hover:bg-foreground/5"
          >
            <ChevronLeft className="size-4" />
            {translate('戻る')}</button>
        ) : (
          <span />
        )}
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground">
          {index + 1} / {pending.questions.length}
        </span>
        <Button size="sm" onClick={confirm} disabled={confirmAction === 'stay'}>
          {confirmLabel === 'submit'
            ? translate('送信')
            : confirmLabel === 'next'
              ? translate('次へ')
              : answeredCount > 0
                ? translate('スキップして送信')
                : translate('スキップ')}
        </Button>
      </div>
    </div>
  )
}

/** Decisions use native button activation. Never intercept Enter on a
 * descendant or move focus when a new request arrives. */
export function ApprovalCard(props: {
  approval: PendingApproval
  botName?: string
  workerName?: string
  /** Start with the detail (tool input / file list) open: the sidebar
   * surfaces decide in place, so the impact scope shows at once (#61). */
  defaultDetailExpanded?: boolean
  onRespond: (requestId: string, decision: ApprovalDecision, feedback?: string) => void | Promise<void>
  onCancel?: () => void
  escapeDenies?: boolean
  feedback?: string
  onFeedback?: (value: string) => void
}): React.JSX.Element {
  const { approval, feedback, onFeedback } = props
  const [responding, setResponding] = useState<ApprovalDecision | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [expanded, setExpanded] = useState(props.defaultDetailExpanded ?? false)
  const canAllow = !responding && !feedback?.trim()
  const respond = async (decision: ApprovalDecision): Promise<void> => {
    if (responding || (decision !== 'deny' && !canAllow)) return
    setResponding(decision)
    try {
      await props.onRespond(approval.requestId, decision, decision === 'deny' ? feedback : undefined)
    } catch {
      setResponding(null)
    }
  }
  const Icon = props.workerName ? Workflow : ShieldQuestion
  return (
    <SecuritySurface>
      <div
        className="approval-panel flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-[13px] text-chat-foreground [overflow-wrap:anywhere] dark:bg-[color-mix(in_srgb,var(--foreground)_4.5%,var(--card))]"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' && event.key !== 'Enter' && event.key !== ' ') return
          event.stopPropagation()
          if (event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
              event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
            if (!isEditableTarget(event.target)) event.preventDefault()
            return
          }
          if (event.key !== 'Escape') return
          event.preventDefault()
          if (isEditableTarget(event.target)) onFeedback?.('')
          else if (props.escapeDenies) void respond('deny')
          else if (props.onCancel) props.onCancel()
          else setCollapsed((value) => !value)
        }}
      >
        <div className="flex items-start gap-2 font-medium leading-5">
          <Icon className="mt-0.5 size-4 shrink-0 text-chat-foreground-faint" />
          <span className="min-w-0 flex-1">
            {props.workerName
              ? translate('ワーカー「') + props.workerName + translate('」の承認待ち：')
              : translate('ツールの使用許可：')}
            {approval.toolName}
            {props.botName ? translate('（{botName}）', { botName: props.botName }) : ''}
          </span>
          {collapsed && (
            <Button variant="ghost" size="xs" onClick={() => setCollapsed(false)}>
              {translate('詳細')}<ChevronDown className="size-3.5" />
            </Button>
          )}
          {props.onCancel && (
            <Button variant="ghost" size="xs" aria-label={translate('キャンセル')} onClick={props.onCancel}>
              <X className="size-3.5" />
            </Button>
          )}
        </div>
        {!collapsed && (
          <>
            <pre className="scrollbar-sleek max-h-60 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface px-2.5 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap">{approval.summary}</pre>
            {approval.detail && approval.detail !== '{}' && (
              <div>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-expanded={expanded}
                  className="text-muted-foreground"
                  onClick={() => setExpanded(!expanded)}
                >
                  {translate('詳細')}
                  <ChevronDown className={cn('size-3.5', expanded && 'rotate-180')} />
                </Button>
                {expanded && (
                  <pre className="scrollbar-sleek mt-1 max-h-64 overflow-auto rounded-lg bg-chat-code-surface p-2 font-mono text-xs whitespace-pre-wrap">{approval.detail}</pre>
                )}
              </div>
            )}
            {approval.alwaysAllowLabel && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {translate('常に許可の範囲：')}<code>{approval.alwaysAllowLabel}</code>
              </p>
            )}
            {approval.reviewNote && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {approval.reviewNote}
              </p>
            )}
            {onFeedback && (
              <div className="space-y-1.5">
                <Input
                  className="h-8 text-[13px]"
                  value={feedback ?? ''}
                  onChange={(event) => onFeedback(event.target.value)}
                  aria-label={translate('拒否の理由（任意）')}
                  placeholder={translate('拒否の理由（任意）')}
                  title={translate('拒否の理由（任意）— Claude では Bot にそのまま伝わります')}
                />
                {feedback?.trim() && (
                  <p className="text-xs text-muted-foreground">
                    {translate('許可するには拒否の理由を消してください。')}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Button size="sm" variant="outline" disabled={!!responding}
                title={props.escapeDenies ? 'Esc' : undefined} onClick={() => void respond('deny')}>
                {responding === 'deny' ? translate('拒否中…') : translate('拒否')}
              </Button>
              <div className="ml-auto flex flex-wrap justify-end gap-2">
                {approval.alwaysAllowLabel && (
                  <Button size="sm" variant="secondary" disabled={!canAllow}
                    onClick={() => void respond('allow_always')}>
                    {responding === 'allow_always' ? translate('許可中…') : translate('常に許可')}
                  </Button>
                )}
                <Button size="sm" disabled={!canAllow} onClick={() => void respond('allow')}>
                  {responding === 'allow' ? translate('許可中…') : translate('許可')}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </SecuritySurface>
  )
}

/** One pending decision gate's card (panel Activity, batch K). */
export function GateCard(props: {
  gate: DecisionGate
  onResolve: (gateId: string, resolution: string) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const { gate } = props
  return (
    <div className="gate-card rounded-lg border border-border bg-card px-2.5 py-2">
      <div className="flex items-start gap-1.5">
        <Hand className="mt-[3px] size-3.5 shrink-0 text-chat-foreground-faint" />
        <span className="min-w-0 flex-1 text-[13px] leading-relaxed font-medium text-foreground">
          {translate('判断ゲート：')}{gate.question}
        </span>
      </div>
      <div className="pt-1 pl-5 text-xs text-muted-foreground">
        {translate('ワーカー')}{gate.workerId} {translate('が回答を待っています。最初の回答が採用されます。')}</div>
      {gate.options && gate.options.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-2 pl-5">
          {gate.options.map((option) => (
            <Button
              key={option}
              size="xs"
              variant="outline"
              onClick={() => props.onResolve(gate.id, option)}
            >
              {option}
            </Button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5 pt-2 pl-5">
        <Input
          className="h-7 flex-1 text-[13px]"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={translate('回答を書く')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) props.onResolve(gate.id, draft.trim())
          }}
        />
        <Button
          size="xs"
          disabled={!draft.trim()}
          onClick={() => props.onResolve(gate.id, draft.trim())}
        >
          {translate('回答')}</Button>
      </div>
    </div>
  )
}
