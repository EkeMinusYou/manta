import {
  Bot,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Loader2,
  Pause,
  Shield,
  X
} from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type {
  ApprovalDecision,
  DispatchSummary,
  QuestionAnswers,
  ScheduleSummary
} from '@renderer/types'
import type { PendingApproval, PendingQuestion } from '@renderer/lib/chat-item'
import { QuestionPanel, ApprovalCard } from '@renderer/components/chat/Gates'

type NeedKind = 'approval' | 'question' | 'failure' | 'auth' | 'proposal'

export interface NeedEntry {
  key: string
  botName: string
  kind: NeedKind
  detail: string
  /** Approvals sort first and never fold (Orca's needsYouFold). */
  approval: boolean
  /** A pending bot proposal's id, when this row carries its Create/Dismiss actions. */
  proposalId?: string
}

/** A need's glyph, Orca's BotNeedRow set: stroke 2.25 at size-3. */
export function NeedGlyph(props: { kind: NeedKind }): React.JSX.Element {
  const glyph = 'size-3 stroke-[2.25]'
  switch (props.kind) {
    case 'approval':
      return <Shield className={cn(glyph, 'text-agent-question')} />
    case 'question':
      return <CircleHelp className={cn(glyph, 'text-agent-question')} />
    case 'failure':
      return <CircleAlert className={cn(glyph, 'text-destructive')} />
    case 'auth':
      return <CircleAlert className={cn(glyph, 'text-muted-foreground')} />
    case 'proposal':
      return <Bot className={cn(glyph, 'text-agent-question')} />
  }
}

/**
 * One pending ask of the panel's bot (batch AR; sweep SW-01): a parked
 * approval or question from any of the bot's conversations, a failed
 * turn, or a sign-in stop. Orca's BotNeedsYouSection leads its Needs
 * you group with these; batch AD's panel restructure had dropped the
 * prompt rows batch E once had, leaving only a badge count. The panel
 * resolves an ask through the very handlers the asking surface uses
 * (home / scoped / worker) — there is no panel-only resolution path.
 */
type PanelAskSurface = 'home' | 'chat' | 'group' | 'worker'

export interface PanelAsk {
  key: string
  kind: 'approval' | 'question' | 'failure' | 'auth'
  /** Approvals sort first and never fold (needsYouFold). */
  approval: boolean
  title: string
  detail?: string
  /** Where the prompt was parked; absent for failure/auth rows. */
  surface?: PanelAskSurface
  requestId?: string
  approvalPrompt?: PendingApproval
  questionPrompt?: PendingQuestion
  /**
   * The bot the prompt belongs to (batch AU): a group panel's asks
   * span the room's members, so the ask carries its owner and the
   * panel's actions route by it. Absent = the panel's own bot.
   */
  botName?: string
  /** A worker approval's worker and task (#61): the item views match
   * pending approvals to items by these, never by rendered text. */
  workerId?: string
  taskId?: string
  workerName?: string
}

/** The panel ask callbacks, all bound in the App root to the shared handlers. */
export interface PanelAskActions {
  /** Returns the respond's promise so the card's submitting state
   * can re-enable on a failure (batch BN-5 §3). */
  onApproval: (ask: PanelAsk, decision: ApprovalDecision) => void | Promise<void>
  onAnswer: (ask: PanelAsk, answers: QuestionAnswers) => void
  onDismiss: (ask: PanelAsk) => void
  onLogin: () => void
}

/**
 * One ask row in the panel's Needs you group: the panel row anatomy,
 * expanding in place to the same answer UI the transcript carries
 * (ApprovalCard / QuestionPanel). A failure row is informational —
 * it clears with the bot's next turn, as the transcript's does. The
 * auth row carries the sign-in action itself.
 */
export function PanelAskRow(props: {
  ask: PanelAsk
  expanded: boolean
  onToggle: () => void
  actions: PanelAskActions
}): React.JSX.Element {
  const { ask, actions } = props
  const expandable = ask.kind === 'approval' || ask.kind === 'question'
  return (
    <div className="flex flex-col" data-panel-ask={ask.key}>
      <div className="group/item flex min-w-0 items-start gap-2 rounded-sm px-2 py-1 hover:bg-accent">
        <span className="flex h-5 w-4 shrink-0 items-center justify-center">
          <NeedGlyph kind={ask.kind} />
        </span>
        <button
          type="button"
          disabled={!expandable}
          onClick={props.onToggle}
          className={cn(
            'min-w-0 flex-1 text-left',
            expandable &&
              'cursor-pointer focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
          )}
        >
          <span className="block truncate text-[13px] leading-5 text-foreground">
            {ask.title}
          </span>
          {ask.detail && (
            <span className="block truncate text-xs leading-4 text-muted-foreground">
              {ask.detail}
            </span>
          )}
        </button>
        {ask.kind === 'auth' && (
          <Button size="xs" className="mt-0.5 shrink-0" onClick={actions.onLogin}>
            {translate('ログイン')}
          </Button>
        )}
        {expandable &&
          (props.expanded ? (
            <ChevronDown className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          ))}
      </div>
      {props.expanded && ask.kind === 'approval' && ask.approvalPrompt && (
        <div className="px-2 pt-1 pb-2 pl-8" data-panel-ask-answer="">
          <ApprovalCard
            approval={ask.approvalPrompt}
            workerName={ask.workerName}
            botName={ask.botName}
            defaultDetailExpanded
            onRespond={(requestId, decision) =>
              actions.onApproval({ ...ask, requestId }, decision)
            }
          />
        </div>
      )}
      {props.expanded && ask.kind === 'question' && ask.questionPrompt && (
        <div className="px-2 pt-1 pb-2 pl-8" data-panel-ask-answer="">
          <QuestionPanel
            pending={ask.questionPrompt}
            onAnswer={(requestId, answers) =>
              actions.onAnswer({ ...ask, requestId }, answers)
            }
            onDismiss={(requestId) => actions.onDismiss({ ...ask, requestId })}
          />
        </div>
      )}
    </div>
  )
}

/**
 * The right Bot panel's tabs (batch AD): Orca's right-sidebar bot
 * view has exactly two — bot-activity and bot-chats. Manta's earlier
 * five-tab invention (activity/items/chats/memory/details) is gone:
 * the item board lives in Activity under the state sections, and
 * Memory/Details live in the panel's settings place, as Orca hosts
 * them in BotSettingsView.
 */
export type PanelTab = 'activity' | 'chats'

/**
 * One section of the right Bot panel: Orca's BotPanelSection anatomy —
 * the sidebar's section header (h-7, text-xs semibold muted) over flush
 * rows. Manta's sections do not fold (Orca folds per bot; the panel is
 * short enough without it — recorded in BENCHMARK).
 */
export function PanelSection(props: {
  title: string
  summary?: React.ReactNode
  folded?: boolean
  onToggleFold?: () => void
  actions?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const heading = (
    <>
      <h3 className="min-w-0 truncate text-xs font-semibold text-muted-foreground/80 select-none">
        {props.title}
      </h3>
      {props.summary !== undefined && (!props.onToggleFold || props.folded) && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {props.summary}
        </span>
      )}
      {props.onToggleFold &&
        (props.folded ? (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        ))}
    </>
  )
  return (
    <section className="flex flex-col gap-0.5" aria-label={props.title}>
      <div className="flex h-7 min-w-0 items-center gap-1 pr-2 pl-2">
        {props.onToggleFold ? (
          <button
            type="button"
            aria-expanded={!props.folded}
            onClick={props.onToggleFold}
            className="flex min-w-0 items-center gap-1 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          >
            {heading}
          </button>
        ) : (
          heading
        )}
        {props.actions && <span className="ml-auto flex shrink-0 items-center gap-1">{props.actions}</span>}
      </div>
      {!props.folded && <div className="flex flex-col">{props.children}</div>}
    </section>
  )
}

/**
 * One row of the right Bot panel: Orca's BotPanelRow anatomy — icon slot
 * h-5 w-4, title text-[13px] leading-5, muted detail under it, trailing
 * tabular time. A row with onClick is a button; otherwise a plain row.
 */
export function PanelRow(props: {
  glyph: React.ReactNode
  number?: string
  title: string
  titleMuted?: boolean
  detail?: string
  trailing?: string
  unseen?: boolean
  onClick?: () => void
  /**
   * Quick actions overlaid at the row's top right on hover or
   * keyboard focus (batch AT, SW-05; Orca's item-row hover
   * actions): the row becomes a relative frame — the open button
   * keeps the body, the overlay floats beside it, and the trailing
   * age gives its place up while the actions show.
   */
  hoverActions?: React.ReactNode
}): React.JSX.Element {
  const body = (
    <>
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
        {props.glyph}
      </span>
      {props.number && (
        <span
          className="shrink-0 pr-1.5 text-[13px] leading-5 text-muted-foreground tabular-nums"
          style={{
            minWidth: `calc(${Math.max(1, props.number.replace(/^#/, '').length)}ch + 0.375rem)`
          }}
        >
          {props.number}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block truncate text-[13px] leading-5',
            props.titleMuted ? 'text-muted-foreground' : 'text-foreground'
          )}
        >
          {props.title}
        </span>
        {props.detail && (
          <span className="block truncate text-xs leading-4 text-muted-foreground">
            {props.detail}
          </span>
        )}
      </span>
      {(props.unseen || props.trailing) && (
        <span
          className={cn(
            'flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums',
            props.hoverActions &&
              'group-hover/item:invisible group-has-[:focus-visible]/item:invisible'
          )}
        >
          {props.unseen && <span data-unseen="" className="size-1.5 rounded-full bg-foreground" />}
          {props.trailing}
        </span>
      )}
    </>
  )
  const className =
    'group/item flex min-w-0 items-start gap-2 rounded-md px-2 py-1 hover:bg-accent'
  if (!props.onClick) {
    return <div className={className}>{body}</div>
  }
  if (props.hoverActions) {
    return (
      <div className={cn(className, 'relative')}>
        <button
          type="button"
          onClick={props.onClick}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          {body}
        </button>
        <span
          data-row-hover-actions=""
          className="pointer-events-none absolute top-0.5 right-1 flex items-center gap-0.5 bg-[linear-gradient(to_right,transparent,var(--accent)_16px)] pl-[18px] opacity-0 group-hover/item:[&_button]:pointer-events-auto group-hover/item:opacity-100 group-has-[:focus-visible]/item:[&_button]:pointer-events-auto group-has-[:focus-visible]/item:opacity-100 has-[[aria-expanded=true]]:[&_button]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100"
        >
          {props.hoverActions}
        </span>
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={cn(
        className,
        'w-full cursor-pointer text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
      )}
    >
      {body}
    </button>
  )
}

/** A dispatch's state glyph, Orca's event-row status set. */
export function dispatchGlyph(status: DispatchSummary['status']): React.JSX.Element {
  switch (status) {
    case 'running':
      return <Loader2 className="size-3.5 animate-spin text-agent-working" />
    case 'done':
      return <Check className="size-3.5 text-status-success" />
    case 'failed':
      return <CircleAlert className="size-3.5 text-destructive" />
    default:
      return <X className="size-3.5 text-muted-foreground" />
  }
}

/** A schedule's state glyph (BotUpcomingSection's row set). */
export function scheduleGlyph(schedule: ScheduleSummary): React.JSX.Element {
  if (!schedule.enabled)
    return <Pause className="size-3.5 text-muted-foreground" />
  if (schedule.lastRunStatus === 'running')
    return <Loader2 className="size-3.5 animate-spin text-agent-working" />
  if (schedule.lastRunStatus === 'failed')
    return <CircleAlert className="size-3.5 text-destructive" />
  return <CalendarClock className="size-3.5 text-muted-foreground" />
}

/**
 * The strip the surface-following panels wear (batch AU, SW-06):
 * the bot panel's segment set belongs to a bot; a group room and a
 * worker conversation each have just the one place — their items /
 * activity. Name the worker list by its scope so it isn't mistaken
 * for the bot's Home chat.
 */
export function PanelSurfaceStrip(props: {
  heading?: string
  onClosePanel: () => void
}): React.JSX.Element {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-sidebar-border bg-sidebar px-2">
      <span className="rounded-full bg-background px-2.5 py-1 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.12)]">
        {props.heading ?? translate('ホーム')}
      </span>
      <span className="flex-1" />
      <button
        type="button"
        onClick={props.onClosePanel}
        aria-label={translate('パネルを閉じる')}
        title={translate('パネルを閉じる')}
        className="flex size-6.5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  )
}
