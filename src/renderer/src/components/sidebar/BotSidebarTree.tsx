import { Fragment, useEffect, useRef } from 'react'
import {
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  CircleX,
  Gauge,
  House,
  Lightbulb,
  MessageSquare,
  Moon,
  MoreHorizontal,
  ShieldQuestion,
  Trash2,
  Users
} from 'lucide-react'
import { BotAvatar } from '@renderer/components/bot-avatar'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { botTreeWorkerWindow } from '@shared/bot-sidebar-view'
import { dispatchChatKey, workerParentKey, type DispatchChatKnown } from '@shared/dispatch-chat'
import { formatElapsedDuration } from '@shared/short-time-ago'
import { chatFoldCounts, chatFoldKey, chatFoldSummary } from '@shared/chat-fold'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import { tabUnreadKey, type ConversationTabId } from '@renderer/lib/conversation-tabs'
import type {
  BotSummary,
  BotChatSummary,
  BotGroupSummary,
  ScheduleSummary,
  WorkerSummary
} from '@renderer/types'
import { shortAge } from '@renderer/lib/format-datetime'
import { ResumeWorkerButton } from '@renderer/components/worker/WorkerDock'

export type BotAttention =
  | 'approval'
  | 'question'
  | 'failed'
  | 'limit'
  | 'auth'
  | 'sleeping'
  | null

/**
 * One bot in the sidebar, on Orca's worktree-card surface (map
 * adaptation A1: the card tokens carry a bot row — avatar tile,
 * typography-carried state, a corner needs-attention badge on the
 * avatar, and a relative age). Batch AK aligned the row's anatomy
 * with Orca's BotRow: the subtitle is the bot's latest line (the
 * agent's own text, raw), the age sits on the name line in Orca's
 * short form and belongs to that line, the working spinner rides
 * the row's trailing edge, and the selected bot carries Orca's
 * fold strip at its right edge — the control that folds its chat
 * tree, with the tree's live-status summary while folded.
 */
export function BotRow(props: {
  bot: BotSummary
  selected: boolean
  unread: boolean
  busy: boolean
  attention: BotAttention
  /** The row's subtitle line (botRowLine's text). */
  activity: string
  /** The subtitle line's own age, short form; '' when the line has none. */
  age: string
  /**
   * Unseen Up-next suggestions (batch BR; Orca's BotUpNextCount):
   * the lamp badge at the activity line's trailing edge, present
   * only while the count is positive. Clicking reveals the bot's
   * panel suggestions instead of selecting the row.
   */
  upNextCount?: number
  onRevealUpNext?: () => void
  /** The bot's uploaded picture as a data URL, when it has one. */
  avatarSrc?: string | null
  onSelect: () => void
  onHover?: (bot: BotSummary, rect: DOMRect) => void
  onHoverEnd?: () => void
  /** Sidebar drag reorder (batch G, F6): the row is the drag source. */
  dragProps?: React.HTMLAttributes<HTMLElement>
  /**
   * The chat-tree fold strip (batch AK, Orca's BotRowFoldToggle),
   * present on the selected bot only — Manta's tree hangs off the
   * selected row (batch AG), so the strip does too. The strip
   * carries one mark: the tree's most urgent live state, or the
   * bot's own working mark (Orca parks the working mark here, not
   * beside the name).
   */
  fold?: {
    closed: boolean
    onToggle: () => void
    /** The strip's one live mark, most urgent first. */
    mark: 'attention' | 'failed' | 'working' | null
  } | null
}): React.JSX.Element {
  const { bot } = props
  /**
   * When the row is wrapped in a Radix menu trigger (asChild), the
   * trigger's handlers arrive as extra props on this component; a
   * function component drops what it does not forward, so the ones
   * the context menu needs are picked up and spread onto the button
   * explicitly (Orca's rows forward their trigger props the same
   * way — without this the row menu can never open).
   */
  const injected = props as React.HTMLAttributes<HTMLElement> &
    Record<string, unknown>
  const triggerProps: React.HTMLAttributes<HTMLElement> = {
    onContextMenu: injected.onContextMenu,
    onPointerDown: injected.onPointerDown,
    onPointerMove: injected.onPointerMove,
    onPointerUp: injected.onPointerUp,
    onPointerCancel: injected.onPointerCancel
  }
  return (
    <button
      type="button"
      onClick={props.onSelect}
      onMouseEnter={(e) => props.onHover?.(bot, e.currentTarget.getBoundingClientRect())}
      onMouseLeave={() => props.onHoverEnd?.()}
      {...triggerProps}
      {...props.dragProps}
      data-worktree-card-surface=""
      {...(props.selected ? { 'data-worktree-card-active': 'primary' as const } : {})}
      className={cn(
        'bot-item group relative ml-1 flex w-[calc(100%-4px)] cursor-pointer items-start overflow-hidden rounded-lg border border-transparent pr-1.5 text-left outline-none select-none',
        !props.selected && 'worktree-sidebar-card-hover',
        bot.paused && 'opacity-60'
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 pt-1.25 pb-1.25 pl-1.25">
        <span className="relative shrink-0">
          <BotAvatar name={bot.name} avatar={bot.avatar} uploadSrc={props.avatarSrc} color={bot.avatarColor} />
          {props.attention && (
            <span className="absolute -right-[3px] -bottom-[3px] flex size-3.5 items-center justify-center rounded-full bg-worktree-sidebar">
              {props.attention === 'approval' && (
                <ShieldQuestion className="size-3 text-agent-question" />
              )}
              {props.attention === 'question' && (
                <CircleHelp className="size-3 text-agent-question" />
              )}
              {props.attention === 'auth' && (
                <CircleAlert className="size-3 text-muted-foreground" />
              )}
              {props.attention === 'failed' && (
                <span className="block size-1.5 rounded-full bg-red-500" />
              )}
              {props.attention === 'limit' && (
                <span className="flex size-3 items-center justify-center rounded-full bg-status-warning text-black">
                  <Gauge className="size-2" strokeWidth={3} />
                </span>
              )}
              {props.attention === 'sleeping' && (
                <Moon className="size-3 text-muted-foreground" />
              )}
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                'min-w-0 truncate text-[13px] leading-5',
                props.unread
                  ? 'font-semibold text-foreground'
                  : 'font-normal text-foreground/80'
              )}
            >
              {bot.name}
            </span>
            {props.age && (
              <span className="ml-auto shrink-0 text-3xs leading-none text-muted-foreground tabular-nums">
                {props.age}
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-xs leading-4 text-muted-foreground">
              {props.activity}
            </span>
            {props.upNextCount !== undefined && props.upNextCount > 0 && (
              <span
                role="button"
                tabIndex={0}
                aria-label={translate('新規提案 {count} 件 · クリックして表示', {
                  count: props.upNextCount
                })}
                title={translate('新規提案 {count} 件 · クリックして表示', {
                  count: props.upNextCount
                })}
                onClick={(e) => {
                  e.stopPropagation()
                  props.onRevealUpNext?.()
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    props.onRevealUpNext?.()
                  }
                }}
                className="-mx-1 -my-1 flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-1 py-1 text-xs text-muted-foreground tabular-nums hover:text-foreground"
              >
                <Lightbulb className="size-3" />
                {props.upNextCount}
              </span>
            )}
          </span>
        </span>
      </span>
      {props.busy && !props.fold && (
        <span
          className="mt-2.5 mr-0.5 size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-agent-working/35 border-t-agent-working"
          role="img"
          aria-label={translate('作業中')}
        />
      )}
      {props.fold && (
        <span
          role="button"
          tabIndex={0}
          aria-label={
            props.fold.closed
              ? translate('{name} を展開', { name: bot.name })
              : translate('{name} を折りたたむ', { name: bot.name })
          }
          aria-expanded={!props.fold.closed}
          title={
            props.fold.closed
              ? translate('{name} を展開', { name: bot.name })
              : translate('{name} を折りたたむ', { name: bot.name })
          }
          onClick={(e) => {
            e.stopPropagation()
            props.fold?.onToggle()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              props.fold?.onToggle()
            }
          }}
          className="-mt-1.25 -mr-1.5 -mb-1.25 flex min-w-6 shrink-0 cursor-pointer flex-col items-center justify-start gap-0.5 self-stretch px-1 pt-2 text-muted-foreground hover:text-foreground"
        >
          {props.fold.mark === 'attention' && (
            <CircleHelp className="size-3 shrink-0 text-agent-question" />
          )}
          {props.fold.mark === 'failed' && (
            <span className="block size-1.5 shrink-0 rounded-full bg-red-500" />
          )}
          {props.fold.mark === 'working' && (
            <span
              className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-agent-working/35 border-t-agent-working"
              role="img"
              aria-label={translate('作業中')}
            />
          )}
          <span className="flex size-4 items-center justify-center">
            <ChevronDown
              className={cn(
                'size-3.5 shrink-0 transition-transform',
                props.fold.closed
                  ? '-rotate-90'
                  : 'opacity-0 group-hover:opacity-100'
              )}
            />
          </span>
        </span>
      )}
    </button>
  )
}

/**
 * The conversation tab bar (batch T): the selected bot's open
 * conversations above the chat area — the main conversation as the
 * pinned first tab (Orca's bot Home slot: always there, never
 * closable), then the opened side chats and group chats in open
 * order. The anatomy follows Manta's own Bot panel tab strip (h-7
 * rounded tabs, the panel's busy pulse dot, the sidebar's
 * font-weight unread semantics) rather than Orca's workspace pill
 * metrics (BENCHMARK §20). Closing a tab never deletes the
 * conversation; the + button opens a fresh side chat.
 */
/**
 * The sidebar chats tree (batch AG, AE #2): Orca's BotSidebarChats
 * under a bot's sidebar entry — the bot's conversations (home,
 * side chats, its workers, its group rooms) navigable from the
 * sidebar, with settled side chats a day old folded under one
 * "show older" row (Orca's BotSidebarOlderChats) and the worker
 * list capped the way Orca's chat tree caps it (all running shown
 * up to 5, then the newest 2 finished, paging by 8).
 *
 * Manta's mapping: conversation lists load per SELECTED bot (the
 * panel's data shape since batch K), so the tree renders under the
 * selected bot's row only, and its fold control is the tree's own
 * header row rather than a chevron on the bot row. The ADE
 * workspace tree stays out — that part of the recorded reason
 * stands; this is the chats-tree use the AE audit found
 * unclassified inside it.
 */
/**
 * The selected bot's conversation tree (batch AG, AE #2; anatomy
 * aligned in batch AK): Orca's BotSidebarChats rows — h-6, text-xs,
 * a small origin icon, the title, and the row's own short time at
 * the trailing edge. The tree starts directly with the Home Chat
 * row: Orca has no section label here (the fold control is the bot
 * row's strip, batch AK), and neither does Manta now. Workers nest
 * under their dispatching conversation (batch AO), and each
 * conversation-like parent folds its workers — folded by default,
 * its trailing text becoming the waiting/running summary (batch
 * BR; shared/chat-fold).
 */
/**
 * One tree conversation row's menu items, the same from its "…"
 * and its right-click (batch AW, SW-07; Orca's BotChatRowMenu):
 * Open, then — when the row's conversation can go — a separator
 * and its Delete. The live Home offers no Delete (Orca's
 * botChatOffersDelete: the home a bot lives in cannot be deleted),
 * so its menu is Open only.
 */
function TreeChatMenuItems(props: {
  kind: 'dropdown' | 'context'
  onOpen: () => void
  onDelete?: () => void
  deleteLabel?: string
}): React.JSX.Element {
  const Item = props.kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator =
    props.kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  return (
    <>
      <Item onSelect={props.onOpen}>
        <ArrowUpRight className="size-3.5" />
        {translate('開く')}
      </Item>
      {props.onDelete ? (
        <>
          <Separator />
          <Item variant="destructive" onSelect={props.onDelete}>
            <Trash2 className="size-3.5" />
            {props.deleteLabel}
          </Item>
        </>
      ) : null}
    </>
  )
}

/**
 * A tree row's "…", shown on hover, focus or while its menu is
 * open (Orca's BotChatMoreButton). The trigger is a span inside
 * the row's button — the BotRow fold strip's precedent — and every
 * press is stopped so the row itself never activates underneath.
 * Rows using it carry `group/bot-chat`; the end text it replaces
 * hides under the same signals (TREE_MENU_TAKES_PLACE).
 */
function TreeChatMoreButton(props: {
  onOpen: () => void
  onDelete?: () => void
  deleteLabel?: string
}): React.JSX.Element {
  return (
    <DropdownMenu modal={false}>
      <span
        data-chat-menu=""
        className="opacity-0 group-hover/bot-chat:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100"
      >
        <DropdownMenuTrigger asChild>
          <span
            role="button"
            tabIndex={0}
            aria-label={translate('チャットの操作')}
            className="relative flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <MoreHorizontal className="size-3.5" />
          </span>
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent
        align="end"
        className="w-44"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <TreeChatMenuItems
          kind="dropdown"
          onOpen={props.onOpen}
          onDelete={props.onDelete}
          deleteLabel={props.deleteLabel}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Hides a row's end text on exactly the hover, focus and open
 * that show its "…" (Orca's MENU_TAKES_PLACE). */
const TREE_MENU_TAKES_PLACE =
  'group-hover/bot-chat:invisible group-has-[[data-chat-menu]:focus-within]/chat-end:invisible group-has-[[data-state=open]]/chat-end:invisible'

export function BotSidebarTree(props: {
  bot: BotSummary
  chats: BotChatSummary[]
  workers: WorkerSummary[]
  groups: BotGroupSummary[]
  schedules: ScheduleSummary[]
  activeTab: ConversationTabId
  activeGroupId: string | null
  mainBusy: boolean
  chatBusy: Record<string, boolean>
  unread: Record<string, boolean>
  /** The home conversation's last activity (epoch ms), for its row's time. */
  homeAt: number | null
  /** Worker ids with a prompt parked on the owner (approval/question). */
  workerAsking: Record<string, boolean>
  /** The Bots view's hide-sleeping-workers filter (batch AK). */
  hideSleepingWorkers: boolean
  olderShown: boolean
  onToggleOlder: () => void
  /** Extra worker pages past the caps, per tree parent (batch AO). */
  workerExtras: Record<string, number>
  onShowMoreWorkers: (parentKey: string) => void
  onShowFewerWorkers: (parentKey: string) => void
  /**
   * Per-chat worker folds (batch BR; Orca's bot chat folds):
   * explicit open choices keyed by chatFoldKey(bot, parentKey) —
   * an absent key means FOLDED, Orca's default. Only
   * conversation-like parents fold (home, chats, groups,
   * schedules); workers nested under a worker never do.
   */
  chatFolds: Record<string, boolean>
  onToggleChatFold: (parentKey: string) => void
  onActivate: (tab: ConversationTabId) => void
  onOpenGroup: (groupId: string) => void
  /** Batch AW (SW-07): the row menus' actions, bound to the same
   * root paths the panel and the room header use. */
  onDeleteChat: (chat: BotChatSummary) => void
  onDeleteGroup: (groupId: string) => void
  onStopWorker: (workerId: string) => void
}): React.JSX.Element {
  const { bot } = props
  const now = Date.now()
  const dayMs = 24 * 60 * 60 * 1000
  const sortedChats = [...props.chats].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  )
  const isActiveChat = (chat: BotChatSummary): boolean =>
    props.activeTab !== 'main' &&
    props.activeTab.kind === 'chat' &&
    props.activeTab.id === chat.id
  // The older fold: a chat folds when it is settled (not busy, not
  // the open one) AND its last activity is a day old.
  const recentChats = sortedChats.filter(
    (chat) =>
      isActiveChat(chat) ||
      props.chatBusy[`${bot.name}\n${chat.id}`] ||
      chat.busy ||
      now - Date.parse(chat.updatedAt) < dayMs
  )
  const olderChats = sortedChats.filter(
    (chat) => !recentChats.includes(chat)
  )
  const memberGroups = props.groups.filter((group) =>
    group.memberBotIds.includes(bot.id)
  )
  // Batch AO: workers nest under the conversation that dispatched
  // them (their instance's `chat`, recorded at start), Orca's chats
  // tree shape. A worker whose conversation is gone — a deleted
  // chat, group or schedule, a parent worker no longer listed —
  // renders under Home, Orca's placement for a worker without a
  // chat. AK's worker window (running always show, the newest 2
  // finished join them, +8 a step, never exactly one hidden) now
  // applies per parent instead of once per bot, as Orca's caps are
  // per chat (CHAT_TREE_CAPS).
  const known: DispatchChatKnown = {
    chatIds: new Set(props.chats.map((chat) => chat.id)),
    groupIds: new Set(memberGroups.map((group) => group.id)),
    scheduleIds: new Set(props.schedules.map((schedule) => schedule.id)),
    workerIds: new Set(props.workers.map((worker) => worker.id))
  }
  const childrenOf = new Map<string, WorkerSummary[]>()
  for (const worker of props.workers) {
    const key = workerParentKey(worker.chat, known)
    const siblings = childrenOf.get(key) ?? []
    siblings.push(worker)
    childrenOf.set(key, siblings)
  }
  // Batch BR: the per-chat folds. A parent with no workers has
  // nothing to fold; a folded parent's row trades its time for
  // the work summary (Orca's chatFoldSummary) when any of its
  // workers waits or runs.
  const foldOpen = (parentKey: string): boolean =>
    props.chatFolds[chatFoldKey(bot.name, parentKey)] ?? false
  const foldable = (parentKey: string): boolean =>
    (childrenOf.get(parentKey) ?? []).length > 0
  const foldSummaryText = (parentKey: string): string | null => {
    const counts = chatFoldCounts(childrenOf.get(parentKey) ?? [], props.workerAsking)
    return chatFoldSummary(counts, {
      waiting: translate('対応待ち {count} 件', { count: counts.waiting }),
      running: translate('実行中 {count} 件', { count: counts.running })
    })
  }
  const foldChevron = (parentKey: string): React.JSX.Element | null => {
    if (!foldable(parentKey)) return null
    const open = foldOpen(parentKey)
    return (
      <span
        role="button"
        tabIndex={0}
        aria-label={open ? translate('折りたたむ') : translate('展開')}
        aria-expanded={open}
        title={open ? translate('折りたたむ') : translate('展開')}
        onClick={(event) => {
          event.stopPropagation()
          props.onToggleChatFold(parentKey)
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            props.onToggleChatFold(parentKey)
          }
        }}
        className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronDown
          className={cn('size-3.5 transition-transform', !open && '-rotate-90')}
        />
      </span>
    )
  }
  // Opening a worker conversation unfolds its parent (Orca's
  // reveal): the row the owner just navigated to is never left
  // hidden under a fold. Keyed by the tab so a manual re-fold
  // while viewing is left alone.
  const revealedWorkerTabRef = useRef<string>('')
  useEffect(() => {
    const tab = props.activeTab
    if (tab === 'main' || tab.kind !== 'worker') return
    if (revealedWorkerTabRef.current === tab.id) return
    revealedWorkerTabRef.current = tab.id
    const worker = props.workers.find((candidate) => candidate.id === tab.id)
    if (!worker) return
    const parentKey = workerParentKey(worker.chat, known)
    if (parentKey.startsWith('worker:')) return
    if (!foldOpen(parentKey)) props.onToggleChatFold(parentKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.activeTab, props.workers])
  const byRecency = (a: WorkerSummary, b: WorkerSummary): number =>
    b.updatedAt.localeCompare(a.updatedAt)
  const orderedChildren = (parentKey: string): WorkerSummary[] =>
    [
      ...(childrenOf.get(parentKey) ?? [])
        .filter((worker) => worker.status === 'running')
        .sort(byRecency),
      ...(childrenOf.get(parentKey) ?? [])
        .filter((worker) => worker.status !== 'running')
        .sort(byRecency)
    ].filter(
      (worker) => !props.hideSleepingWorkers || worker.status === 'running'
    )
  const rowClass = (active: boolean): string =>
    cn(
      'relative flex h-6 w-full items-center gap-1.5 rounded-md pr-2 pl-7 text-left text-xs',
      active
        ? 'bg-sidebar-accent font-medium text-foreground'
        : 'text-muted-foreground hover:text-foreground'
    )
  const dot = (tab: ConversationTabId, running: boolean): React.JSX.Element | null => {
    const unseen = props.unread[tabUnreadKey(bot.name, tab)] ?? false
    if (running) {
      return (
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working" />
      )
    }
    if (unseen) return <span className="size-1.5 shrink-0 rounded-full bg-primary" />
    return null
  }
  const time = (at: number): React.JSX.Element => (
    <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
      {shortAge(at)}
    </span>
  )
  const workerStateIcon = (worker: WorkerSummary): React.JSX.Element => {
    if (props.workerAsking[worker.id]) {
      return <CircleHelp className="size-3.5 shrink-0 text-agent-question" />
    }
    if (worker.status === 'running') {
      return (
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working" />
      )
    }
    if (worker.lastTask?.status === 'failed') {
      return <CircleX className="size-3.5 shrink-0 text-destructive" />
    }
    if (worker.lastTask) {
      return <span className="size-2 shrink-0 rounded-full bg-emerald-500" />
    }
    return <span className="size-2 shrink-0 rounded-full bg-muted-foreground/40" />
  }
  const workerMeta = (worker: WorkerSummary): React.JSX.Element | null => {
    if (props.workerAsking[worker.id]) {
      return (
        <span className="shrink-0 text-2xs text-agent-question">
          {translate('対応が必要')}
        </span>
      )
    }
    if (worker.status === 'running' && worker.lastTask) {
      return (
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          {formatElapsedDuration(Date.parse(worker.lastTask.createdAt), now)}
        </span>
      )
    }
    return time(Date.parse(worker.updatedAt))
  }
  // One parent's worker rows, its own show-more window, and — under
  // each shown worker — the workers that worker dispatched, one
  // indent deeper. Children of a worker the window hides stay
  // hidden with it.
  const renderWorkers = (parentKey: string, depth: number): React.JSX.Element[] => {
    const siblings = orderedChildren(parentKey)
    if (siblings.length === 0) return []
    const extra = props.workerExtras[parentKey] ?? 0
    const workerWindow = botTreeWorkerWindow(
      siblings,
      (worker) => worker.status === 'running',
      extra
    )
    const pad = { paddingLeft: `${28 + (depth + 1) * 12}px` }
    const out: React.JSX.Element[] = []
    for (const worker of workerWindow.shown) {
      const workerLabel =
        worker.lastTask?.task.split('\n')[0] || worker.workerName
      out.push(
        <div key={worker.id} className="flex items-center gap-1">
          <button
            type="button"
            style={pad}
            className={cn(
              rowClass(
                props.activeTab !== 'main' &&
                  props.activeTab.kind === 'worker' &&
                  props.activeTab.id === worker.id
              ),
              'group/worker min-w-0 flex-1'
            )}
            onClick={() => props.onActivate({ kind: 'worker', id: worker.id })}
          >
            {workerStateIcon(worker)}
            <span className="min-w-0 flex-1 truncate">{workerLabel}</span>
            <span
              className={cn(worker.status === 'running' && 'group-hover/worker:invisible')}
            >
              {workerMeta(worker)}
            </span>
            {worker.status === 'running' && (
              // Batch AW (SW-07): Orca's worker rows carry no menu;
              // their one control is a hover Stop over the meta
              // (WorkerActivityRow), wired to the same stopWorker
              // path the worker panel uses.
              <span className="absolute top-1/2 right-2 flex h-4 -translate-y-1/2 items-center opacity-0 transition-opacity group-hover/worker:opacity-100 focus-within:opacity-100">
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={translate('{name} を停止', { name: workerLabel })}
                  className="cursor-pointer rounded-sm px-1 text-2xs whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={(event) => {
                    event.stopPropagation()
                    props.onStopWorker(worker.id)
                  }}
                  onKeyDown={(event) => {
                    event.stopPropagation()
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      props.onStopWorker(worker.id)
                    }
                  }}
                >
                  {translate('停止')}
                </span>
              </span>
            )}
          </button>
          <ResumeWorkerButton worker={worker} />
        </div>
      )
      out.push(...renderWorkers(dispatchChatKey({ kind: 'worker', workerId: worker.id }), depth + 1))
    }
    if (workerWindow.hiddenCount > 0) {
      out.push(
        <button
          key={`${parentKey}:more`}
          type="button"
          style={pad}
          onClick={() => props.onShowMoreWorkers(parentKey)}
          className="flex h-6 w-full items-center gap-1.5 rounded-md pr-2 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {translate('さらに {count} 件のワーカーを表示', {
            count: String(workerWindow.nextStepCount)
          })}
        </button>
      )
    }
    if (extra > 0) {
      out.push(
        <button
          key={`${parentKey}:fewer`}
          type="button"
          style={pad}
          onClick={() => props.onShowFewerWorkers(parentKey)}
          className="flex h-6 w-full items-center gap-1.5 rounded-md pr-2 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {translate('表示数を減らす')}
        </button>
      )
    }
    return out
  }
  const chatRow = (chat: BotChatSummary, withStatus = true): React.JSX.Element => {
    const open = (): void => props.onActivate({ kind: 'chat', id: chat.id })
    const remove = (): void => props.onDeleteChat(chat)
    const parentKey = dispatchChatKey({ kind: 'chat', chatId: chat.id })
    const summary = !foldOpen(parentKey) ? foldSummaryText(parentKey) : null
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            className={cn(rowClass(isActiveChat(chat)), 'group/bot-chat')}
            onClick={open}
          >
            <MessageSquare className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{chat.title}</span>
            <span className="group/chat-end relative flex shrink-0 items-center justify-end">
              <span className={cn('flex items-center gap-1.5', TREE_MENU_TAKES_PLACE)}>
                {summary !== null ? (
                  <span className="shrink-0 text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {summary}
                  </span>
                ) : (
                  <>
                    {withStatus &&
                      dot(
                        { kind: 'chat', id: chat.id },
                        props.chatBusy[`${bot.name}\n${chat.id}`] ?? chat.busy
                      )}
                    {time(Date.parse(chat.updatedAt))}
                  </>
                )}
              </span>
              {foldChevron(parentKey)}
              <span
                className={cn(
                  'absolute top-1/2 -translate-y-1/2',
                  foldable(parentKey) ? 'right-6' : 'right-0'
                )}
              >
                <TreeChatMoreButton
                  onOpen={open}
                  onDelete={remove}
                  deleteLabel={translate('チャットを削除')}
                />
              </span>
            </span>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          <TreeChatMenuItems
            kind="context"
            onOpen={open}
            onDelete={remove}
            deleteLabel={translate('チャットを削除')}
          />
        </ContextMenuContent>
      </ContextMenu>
    )
  }
  // Schedules with workers get a header row to hold them: a
  // schedule is not a sidebar conversation the owner opens, so the
  // row names it and its workers carry the navigation (each opens
  // its worker conversation, as everywhere in this tree). The
  // parent key is the schedule's (dispatchChatKey's schedule form:
  // the run's thread id is not part of it).
  const schedulesWithWorkers = props.schedules.filter((schedule) =>
    childrenOf.has(`schedule:${schedule.id}`)
  )
  const openHome = (): void => props.onActivate('main')
  return (
    <div className="bot-chat-tree pb-1">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              rowClass(props.activeTab === 'main' && !props.activeGroupId),
              'group/bot-chat'
            )}
            onClick={openHome}
          >
            <House className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{translate('Home Chat')}</span>
            <span className="group/chat-end relative flex shrink-0 items-center justify-end">
              <span className={cn('flex items-center gap-1.5', TREE_MENU_TAKES_PLACE)}>
                {!foldOpen('home') && foldSummaryText('home') !== null ? (
                  <span className="shrink-0 text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {foldSummaryText('home')}
                  </span>
                ) : (
                  <>
                    {dot('main', props.mainBusy)}
                    {props.homeAt !== null && time(props.homeAt)}
                  </>
                )}
              </span>
              {foldChevron('home')}
              <span
                className={cn(
                  'absolute top-1/2 -translate-y-1/2',
                  foldable('home') ? 'right-6' : 'right-0'
                )}
              >
                <TreeChatMoreButton onOpen={openHome} />
              </span>
            </span>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          <TreeChatMenuItems kind="context" onOpen={openHome} />
        </ContextMenuContent>
      </ContextMenu>
      {foldOpen('home') && renderWorkers('home', 0)}
      {recentChats.map((chat) => (
        <Fragment key={chat.id}>
          {chatRow(chat)}
          {foldOpen(dispatchChatKey({ kind: 'chat', chatId: chat.id })) &&
            renderWorkers(dispatchChatKey({ kind: 'chat', chatId: chat.id }), 0)}
        </Fragment>
      ))}
      {olderChats.length > 0 && (
        <button
          type="button"
          aria-expanded={props.olderShown}
          onClick={props.onToggleOlder}
          className="flex h-6 w-full items-center gap-1.5 rounded-md pr-2 pl-7 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {props.olderShown
            ? translate('古い項目を隠す')
            : translate('古い{count}件を表示', {
                count: String(olderChats.length)
              })}
        </button>
      )}
      {props.olderShown &&
        olderChats.map((chat) => (
          <Fragment key={chat.id}>
            {chatRow(chat, false)}
            {foldOpen(dispatchChatKey({ kind: 'chat', chatId: chat.id })) &&
              renderWorkers(dispatchChatKey({ kind: 'chat', chatId: chat.id }), 0)}
          </Fragment>
        ))}
      {schedulesWithWorkers.map((schedule) => (
        <Fragment key={schedule.id}>
          <div className="flex h-6 w-full items-center gap-1.5 pr-2 pl-7 text-xs text-muted-foreground">
            <CalendarClock className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{schedule.name}</span>
            {!foldOpen(`schedule:${schedule.id}`) &&
              foldSummaryText(`schedule:${schedule.id}`) !== null && (
                <span className="shrink-0 text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {foldSummaryText(`schedule:${schedule.id}`)}
                </span>
              )}
            {foldChevron(`schedule:${schedule.id}`)}
          </div>
          {foldOpen(`schedule:${schedule.id}`) &&
            renderWorkers(`schedule:${schedule.id}`, 0)}
        </Fragment>
      ))}
      {memberGroups.map((group) => {
        const open = (): void => props.onOpenGroup(group.id)
        const remove = (): void => props.onDeleteGroup(group.id)
        const parentKey = dispatchChatKey({ kind: 'group', groupId: group.id })
        const summary = !foldOpen(parentKey) ? foldSummaryText(parentKey) : null
        return (
          <Fragment key={group.id}>
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    rowClass(props.activeGroupId === group.id),
                    'group/bot-chat'
                  )}
                  onClick={open}
                >
                  <Users className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{group.name}</span>
                  <span className="group/chat-end relative flex shrink-0 items-center justify-end">
                    <span className={cn('flex items-center', TREE_MENU_TAKES_PLACE)}>
                      {summary !== null ? (
                        <span className="shrink-0 text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
                          {summary}
                        </span>
                      ) : (
                        group.busy && (
                          <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working" />
                        )
                      )}
                    </span>
                    {foldChevron(parentKey)}
                    <span
                      className={cn(
                        'absolute top-1/2 -translate-y-1/2',
                        foldable(parentKey) ? 'right-6' : 'right-0'
                      )}
                    >
                      <TreeChatMoreButton
                        onOpen={open}
                        onDelete={remove}
                        deleteLabel={translate('グループを削除')}
                      />
                    </span>
                  </span>
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-44">
                <TreeChatMenuItems
                  kind="context"
                  onOpen={open}
                  onDelete={remove}
                  deleteLabel={translate('グループを削除')}
                />
              </ContextMenuContent>
            </ContextMenu>
            {foldOpen(dispatchChatKey({ kind: 'group', groupId: group.id })) &&
              renderWorkers(dispatchChatKey({ kind: 'group', groupId: group.id }), 0)}
          </Fragment>
        )
      })}
    </div>
  )
}
