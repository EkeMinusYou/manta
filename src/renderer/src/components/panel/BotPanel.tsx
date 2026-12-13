import { useContext, useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  CirclePlay,
  Copy,
  Eye,
  Github,
  History,
  Hourglass,
  House,
  ListFilter,
  Loader2,
  MessagesSquare,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  Users,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@renderer/components/bot-avatar'
import { itemWalkOf, itemWalkStep } from '@shared/item-walk'
import {
  panelAutomationRows,
  upcomingShort,
  visiblePanelAutomationRows
} from '@shared/panel-automations'
import { lookedDay } from '@shared/look-around'
import {
  panelChatWorkerHits,
  panelWorkerConversationName,
  panelWorkerLabel
} from '@shared/panel-chat-search'
import { Button } from '@renderer/components/ui/button'
import { BotProjectContextChip } from '@renderer/components/BotProjectPicker'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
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
import { getLocale, t as translate } from '@renderer/lib/i18n'
import type {
  BotItemView,
  BotItemsSurface,
  BotSummary,
  BotChatSummary,
  BotGroupSummary,
  DecisionGate,
  DispatchSummary,
  MemoryUpkeepView,
  LookAroundView,
  ScheduleSummary,
  WorkerSummary
} from '@renderer/types'
import { recoveredDispatches } from '@renderer/lib/worker-progress'
import { dispatchLineageStates } from '@renderer/lib/worker-lineage'
import type { ChatItem } from '@renderer/lib/chat-item'
import { formatTime, relativeAge } from '@renderer/lib/format-datetime'
import { ResumeWorkerButton } from '@renderer/components/worker/WorkerDock'
import { PanelResizeHandle } from '@renderer/components/layout/ResizeHandles'
import { ChatBehaviorContext, ChatBehaviorChangeContext } from '@renderer/lib/app-contexts'
import { GateCard } from '@renderer/components/chat/Gates'
import type { BotAttention } from '@renderer/components/sidebar/BotSidebarTree'
import type { NeedEntry, PanelAsk, PanelAskActions, PanelTab } from '@renderer/components/panel/PanelPrimitives'
import {
  NeedGlyph,
  PanelSection,
  PanelRow,
  dispatchGlyph,
  scheduleGlyph,
  PanelSurfaceStrip
} from '@renderer/components/panel/PanelPrimitives'
import { itemGroups } from '@renderer/components/items/ItemHelpers'
import { ItemPane } from '@renderer/components/items/ItemPane'
import { ItemsBoard } from '@renderer/components/items/ItemsBoard'
import type { BotSettingsPageId } from '@renderer/lib/bot-settings-page'
import { GroupFaces, GroupMembersMenu } from '@renderer/components/groups/GroupView'

/**
 * The panel's Automations section (batch AR; sweep SW-02): Orca's
 * BotUpcomingSection rows — the tidy-up built-in, the bot's
 * automations as actionable rows (Pause/Resume, Run now, Delete),
 * and waits (a `once` automation still ahead of its moment, whose
 * Cancel deletes it). Rows rank trouble → running → next fire → off
 * and fold past five automations behind the section footer.
 *
 * Delete follows Orca's hide model (bot-automation-delete-hides):
 * the delete commits at once and the row hides until the schedule
 * store's next read stops listing it; a commit that fails — or a
 * read that still lists the row — brings it back with an error
 * toast. There is no undo button in Orca's current source; the
 * hide/reappear cycle is the whole mechanism.
 *
 * Look around, Orca's other built-in row, joins the tidy-up row
 * since batch BG (the BE audit reclassified its connector-premise
 * exclusion as a leak; BENCHMARK §59).
 */
function PanelAutomations(props: {
  bot: BotSummary
  schedules: ScheduleSummary[]
  upkeep: MemoryUpkeepView | undefined
  lookAround: LookAroundView | undefined
  onToggleSchedule: (schedule: ScheduleSummary, enabled: boolean) => void
  onRunSchedule: (schedule: ScheduleSummary) => void
  onDeleteSchedule: (schedule: ScheduleSummary) => Promise<void>
  onToggleUpkeep: (on: boolean) => void
  onToggleLookAround: (on: boolean) => void
  onLookNow: () => void
  onOpenSettingsPage: (page: BotSettingsPageId) => void
  onOpenAllAutomations: () => void
  onNewAutomation: () => void
}): React.JSX.Element {
  const behavior = useContext(ChatBehaviorContext)
  const changeBehavior = useContext(ChatBehaviorChangeContext)
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const [folded, setFolded] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<ScheduleSummary | null>(null)
  /** The delete-confirm's don't-ask-again (batch BN-5, cluster C §4). */
  const [dontAskAgain, setDontAskAgain] = useState(false)

  // A hide lives only while the store still lists the row (Orca's
  // prune-on-read): once a read drops the id, the hide is done.
  useEffect(() => {
    setHiddenIds((prev) => {
      if (prev.size === 0) return prev
      const listed = new Set(props.schedules.map((schedule) => schedule.id))
      const next = new Set([...prev].filter((id) => listed.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [props.schedules])

  const commitDelete = async (schedule: ScheduleSummary): Promise<void> => {
    setHiddenIds((prev) => new Set(prev).add(schedule.id))
    try {
      await props.onDeleteSchedule(schedule)
    } catch {
      setHiddenIds((prev) => {
        const next = new Set(prev)
        next.delete(schedule.id)
        return next
      })
      toast.error(
        translate('「{name}」を削除できませんでした', { name: schedule.name })
      )
    }
  }

  const requestDelete = (schedule: ScheduleSummary): void => {
    if (behavior.confirmDeleteAutomation) {
      setConfirmDelete(schedule)
      return
    }
    void commitDelete(schedule)
  }

  const rows = panelAutomationRows(
    props.schedules.filter((schedule) => !hiddenIds.has(schedule.id)),
    props.upkeep ? props.upkeep.setting.on : null,
    Date.now(),
    props.lookAround?.supported ? props.lookAround.setting.on : null
  )
  const { visible, automationTotal, pausedCount, folds } = visiblePanelAutomationRows(rows)
  const upcomingLocale = getLocale() === 'ja' ? 'ja-JP' : 'en-US'
  const hoverActions =
    'flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100'

  const pauseResumeButton = (onClick: () => void, paused: boolean, label: string) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
    </button>
  )

  return (
    <PanelSection
      title={translate('オートメーション')}
      summary={automationTotal}
      folded={folded}
      onToggleFold={() => setFolded((value) => !value)}
      actions={
        <button
          type="button"
          aria-label={translate('新規オートメーション')}
          title={translate('新規オートメーション')}
          onClick={props.onNewAutomation}
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Plus className="size-3.5" />
        </button>
      }
    >
      <div data-panel-automations="">
        {visible.map((row) => {
          if (row.kind === 'tidy-up') {
            return (
              <div
                key={row.key}
                data-automation-row="tidy-up"
                className="group flex min-w-0 items-start gap-2 rounded-md px-2 py-1 hover:bg-accent"
              >
                <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                  {row.on ? (
                    <Moon className="size-3.5 text-muted-foreground" />
                  ) : (
                    <Pause className="size-3.5 text-muted-foreground" />
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => props.onOpenSettingsPage('tidy-up')}
                  className="min-w-0 flex-1 cursor-pointer text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="block truncate text-[13px] leading-5 text-foreground">
                    {translate('メモリーを整理')}
                  </span>
                </button>
                <span className={hoverActions}>
                  {pauseResumeButton(
                    () => props.onToggleUpkeep(!row.on),
                    !row.on,
                    row.on ? translate('一時停止する') : translate('再開する')
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={translate('その他')}
                        title={translate('その他')}
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => props.onToggleUpkeep(!row.on)}>
                        {row.on ? <Pause /> : <Play />}
                        {row.on ? translate('一時停止する') : translate('再開する')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => props.onOpenSettingsPage('tidy-up')}
                      >
                        <Settings />
                        {translate('メモリーのメンテナンス')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              </div>
            )
          }
          if (row.kind === 'look-around') {
            const look = props.lookAround
            const lookState = look?.state
            const lookRunning = lookState?.running ?? false
            const lookTrailing =
              row.on && !props.bot.paused && lookState?.nextAt
                ? upcomingShort(lookState.nextAt, Date.now(), upcomingLocale)
                : undefined
            return (
              <div
                key={row.key}
                data-automation-row="look-around"
                className="group flex min-w-0 items-start gap-2 rounded-md px-2 py-1 hover:bg-accent"
              >
                <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                  {lookRunning ? (
                    <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                  ) : row.on ? (
                    <Eye className="size-3.5 text-muted-foreground" />
                  ) : (
                    <Pause className="size-3.5 text-muted-foreground" />
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => props.onOpenSettingsPage('look-around')}
                  className="min-w-0 flex-1 cursor-pointer text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="block truncate text-[13px] leading-5 text-foreground">
                    {translate('見回り')}
                  </span>
                </button>
                {lookTrailing && (
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {lookTrailing}
                  </span>
                )}
                <span className={hoverActions}>
                  <button
                    type="button"
                    aria-label={translate('今すぐ見回り')}
                    title={translate('今すぐ見回り')}
                    disabled={lookRunning || props.bot.paused || !row.on}
                    onClick={(event) => {
                      event.stopPropagation()
                      props.onLookNow()
                    }}
                    className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                  >
                    <RefreshCw className="size-3.5" />
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={translate('その他')}
                        title={translate('その他')}
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        disabled={lookRunning || props.bot.paused || !row.on}
                        onSelect={() => props.onLookNow()}
                      >
                        <RefreshCw />
                        {translate('今すぐ見回り')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => props.onToggleLookAround(!row.on)}>
                        {row.on ? <Pause /> : <Play />}
                        {row.on ? translate('一時停止する') : translate('再開する')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => props.onOpenSettingsPage('look-around')}
                      >
                        <Settings />
                        {translate('見回りの設定')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              </div>
            )
          }
          const schedule = row.schedule
          const running = schedule.lastRunStatus === 'running'
          return (
            <div
              key={row.key}
              data-automation-row={row.kind}
              data-schedule-id={schedule.id}
              className="group flex min-w-0 items-start gap-2 rounded-md px-2 py-1 hover:bg-accent"
            >
              <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                {row.kind === 'wait' ? (
                  <Hourglass className="size-3.5 text-muted-foreground" />
                ) : (
                  scheduleGlyph(schedule)
                )}
              </span>
              <button
                type="button"
                onClick={() => props.onOpenSettingsPage('schedules')}
                className="min-w-0 flex-1 cursor-pointer text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="block truncate text-[13px] leading-5 text-foreground">
                  {schedule.name}
                </span>
              </button>
              {schedule.enabled && row.nextAt !== null && (
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {upcomingShort(row.nextAt, Date.now(), upcomingLocale)}
                </span>
              )}
              {row.kind === 'wait' ? (
                <span className={hoverActions}>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-muted-foreground"
                    onClick={() => requestDelete(schedule)}
                  >
                    {translate('キャンセル')}
                  </Button>
                </span>
              ) : (
                <span className={hoverActions}>
                  {pauseResumeButton(
                    () => props.onToggleSchedule(schedule, !schedule.enabled),
                    !schedule.enabled,
                    schedule.enabled ? translate('一時停止する') : translate('再開する')
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={translate('その他')}
                        title={translate('その他')}
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        disabled={running}
                        onSelect={() => props.onRunSchedule(schedule)}
                      >
                        <CirclePlay />
                        {translate('今すぐ実行')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          props.onToggleSchedule(schedule, !schedule.enabled)
                        }
                      >
                        {schedule.enabled ? <Pause /> : <Play />}
                        {schedule.enabled
                          ? translate('一時停止する')
                          : translate('再開する')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => props.onOpenSettingsPage('schedules')}
                      >
                        <Settings />
                        {translate('設定を開く')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => requestDelete(schedule)}
                      >
                        <Trash2 />
                        {translate('削除')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              )}
            </div>
          )
        })}
        {visible.length === 0 && (
          <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
            {translate('自動化はまだありません')}
          </div>
        )}
        {folds && (
          <button
            type="button"
            onClick={props.onOpenAllAutomations}
            data-automations-all=""
            className="flex min-h-7 w-full items-center justify-between gap-2 rounded-sm pr-2 pl-8 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span>
              {translate('全 {count} 件のオートメーション', { count: automationTotal })}
              {pausedCount > 0 &&
                translate(' · {count} 件が一時停止中', { count: pausedCount })}
            </span>
            <ChevronRight className="size-3.5 shrink-0" />
          </button>
        )}
      </div>
      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null)
        }}
      >
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>
              {translate('「')}
              {confirmDelete?.name}
              {translate('」を削除しますか？')}
            </DialogTitle>
            <DialogDescription>
              {props.bot.name}{' '}
              {translate('の自動実行を削除します。実行履歴は残ります。')}
            </DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2 text-[13px] text-foreground">
            <input
              type="checkbox"
              checked={dontAskAgain}
              onChange={(event) => setDontAskAgain(event.target.checked)}
              className="size-4 accent-primary"
            />
            {translate('今後表示しない')}
          </label>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (!confirmDelete) return
                const schedule = confirmDelete
                if (dontAskAgain) {
                  changeBehavior({ confirmDeleteAutomation: false })
                  setDontAskAgain(false)
                }
                setConfirmDelete(null)
                void commitDelete(schedule)
              }}
            >
              {translate('削除する')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PanelSection>
  )
}

/**
 * The right Bot panel (batch AD; Orca's right-sidebar bot view): two
 * tabs — Activity and Chats — and, inside Activity, a settings
 * place.
 *
 * Activity follows Orca's BotActivityTab order: the panel header
 * (BotPanelHeader anatomy), the bot's pending decision gates, the
 * item board in Orca's state sections (Needs you / In progress /
 * Waiting / Planned / Snoozed / Stale / Closed), the Automations
 * section (the bot's schedules as Upcoming rows), the Suggestions
 * section (the bot's pending proposals and, since batch BG, its
 * look-around suggestions, in Orca's Up next place),
 * and the worker dispatches. The cross-bot Needs you section the
 * first panel port hosted here (adaptation A4(b)) is gone: Orca
 * hosts that detail in the sidebar bot-row hover card, which Manta
 * has had since batch W, and the bot's own asks lead the board's
 * Needs you section.
 *
 * The settings place is Orca's openBotSettingsPanel shape: the
 * Activity tab swaps wholesale to the bot's settings — the same
 * renderBotSettings content the settings shell hosts — with an
 * exit that returns focus to the gear. Memory and the bot's facts
 * live there, in the settings groups, as Orca hosts them.
 */
export function BotPanel(props: {
  requestedItem: string | null
  onItemOpened: () => void
  messages: ChatItem[]
  bot: BotSummary
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
  /** The Activity tab's place: its home, or the bot's settings hosted in-panel. */
  place: 'home' | 'settings'
  onOpenSettings: () => void
  onExitSettings: () => void
  settingsNode: React.ReactNode
  activity: string
  attention: BotAttention
  busy: boolean
  failed: boolean
  avatarSrc?: string | null
  /** This bot's own pending needs (approval/question/failure/auth), for the Activity badge. */
  needCount: number
  /** This bot's pending proposals, for the Suggestions section. */
  proposalEntries: NeedEntry[]
  onCreateProposal: (entry: NeedEntry) => void
  onDismissProposal: (entry: NeedEntry) => void
  dispatches: DispatchSummary[]
  onOpenDispatch: (dispatchId: string) => void
  schedules: ScheduleSummary[]
  /** Batch AR: the bot's pending asks for the board's Needs you, the
   * upkeep view for the Automations section's built-in row, and the
   * section's actions (all bound to the shared stores in the root). */
  asks: PanelAsk[]
  askActions: PanelAskActions
  upkeep: MemoryUpkeepView | undefined
  /** Batch BG: the bot's look-around view (setting, pulse, open
   * suggestions) for the Automations row and the 提案 section. */
  lookAround: LookAroundView | undefined
  onToggleLookAround: (on: boolean) => void
  onLookNow: () => void
  /** Batch BR: a sidebar lamp-badge reveal request for this bot
   * (a nonce; 0 = none). The panel unfolds its 提案 section and
   * scrolls it into view when the nonce changes. */
  upNextRevealNonce?: number
  onStartSuggestion: (suggestionId: string) => void
  onDismissSuggestion: (suggestionId: string) => void
  onMarkUpNextSeen: () => void
  onToggleSchedule: (schedule: ScheduleSummary, enabled: boolean) => void
  onRunSchedule: (schedule: ScheduleSummary) => void
  onDeleteSchedule: (schedule: ScheduleSummary) => Promise<void>
  onToggleUpkeep: (on: boolean) => void
  onOpenSettingsPage: (page?: BotSettingsPageId) => void
  /** Batch BX: the project chip's route to the host Projects page. */
  onOpenProjectSettings?: () => void
  onOpenAllAutomations: () => void
  onNewAutomation: () => void
  itemsSurface: BotItemsSurface | undefined
  allBots: BotSummary[]
  onItemsSurface: (botName: string, surface: BotItemsSurface) => void
  /** Batch K: the conversation tree and decision gates. */
  chats: BotChatSummary[]
  /** Batch AW (L-2 residual): the Chats tab's search also covers
   * this bot's workers — the list, the groups for naming a hit's
   * dispatching conversation, and the open action. */
  workers: WorkerSummary[]
  groups: BotGroupSummary[]
  onOpenWorker: (workerId: string) => void
  activeChatId: string | null
  onOpenChat: (chatId: string | null) => void
  onCreateChat: () => void
  onRenameChat: (chatId: string, title: string) => void
  onDeleteChat: (chatId: string) => void
  gates: DecisionGate[]
  onResolveGate: (gateId: string, resolution: string) => void
  onTogglePaused: () => void
  /** Batch AW (SW-09): the panel header menu's Copy Path — Orca's
   * BotPanelHeader menu carries it under a separator; the sharing
   * entries above it are relay/bot-package flows with no Manta
   * counterpart (BENCHMARK §48). */
  onCopyPath: () => void
  /** Batch Q: the panel's persisted width and its drag plumbing. */
  width: number
  onResizePanel: (width: number) => void
  onCommitPanelWidth: (width: number) => void
  /** Batch AP: the panel's own close button, at the right end of
   * its top strip (Orca's activity bar carries the close; the
   * titlebar's panel toggle shows only while the panel is closed). */
  onClosePanel: () => void
  /** #141: the capped rendered width while shown as the narrow
   * sheet (undefined = inline at the saved width). */
  overlayWidth?: number
  /** #141: mounted but hidden+inert while narrow with no sheet shown. */
  hidden?: boolean
}): React.JSX.Element {
  const { bot } = props
  const needsYouItems = (props.itemsSurface?.items ?? []).filter(
    (item) => item.group === 'needs_you'
  ).length
  const tabs: { id: PanelTab; label: string; Icon: typeof House; badge?: number }[] = [
    {
      // Batch AK extension: Orca's bot-page strip names this tab
      // Home (House icon) — it IS the bot's home (items, gates,
      // automations, workers), not an activity feed.
      id: 'activity',
      label: translate('ホーム'),
      Icon: House,
      badge: props.needCount + needsYouItems
    },
    {
      id: 'chats',
      label: translate('チャット'),
      Icon: MessagesSquare,
      badge: props.chats.filter((chat) => chat.busy).length
    }
  ]
  const recovered = recoveredDispatches(props.dispatches)
  const lineage = dispatchLineageStates(props.dispatches)
  const dispatches = [...props.dispatches].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  )
  const inSettings = props.place === 'settings'
  // The Chats tab's search field (batch AK extension; Orca's
  // BotChatsPanel opens with one). Batch AW (the L-2 residual):
  // Orca's field searches chats AND workers — a worker matches on
  // its name and its latest task's brief (Orca matches worker
  // titles; Manta's worker row label is the brief's first line, so
  // both are searched), and hits list flat under a ワーカー
  // heading, each naming its dispatching conversation on a second
  // line (Orca's showChat worker rows). Orca's per-chat cap of 8
  // matching workers applies per dispatching conversation.
  const [chatsQuery, setChatsQuery] = useState('')
  const chatsNeedle = chatsQuery.trim().toLowerCase()
  const shownPanelChats = chatsNeedle
    ? props.chats.filter((chat) => chat.title.toLowerCase().includes(chatsNeedle))
    : props.chats
  const workerLabelOf = panelWorkerLabel
  const workerConversationName = (worker: WorkerSummary): string =>
    panelWorkerConversationName(worker, {
      chats: new Map(props.chats.map((chat) => [chat.id, chat.title])),
      groups: new Map(props.groups.map((group) => [group.id, group.name])),
      schedules: new Map(
        props.schedules.map((schedule) => [schedule.id, schedule.name])
      ),
      workers: new Map(
        props.workers.map((row) => [row.id, panelWorkerLabel(row)])
      ),
      homeLabel: translate('Home Chat')
    })
  const shownWorkerHits = panelChatWorkerHits(props.workers, chatsNeedle)
  const homeMatchesSearch =
    !chatsNeedle || translate('Home Chat').toLowerCase().includes(chatsNeedle)
  // Batch AT (SW-04): the open item's pane — the item, the walk it
  // opened with (the board's order under its filter at that
  // moment), and the route in (the row Cancel opens the pane with
  // its cancel form engaged). The pane overlays the panel body;
  // the board stays mounted under it, so Back lands on the board
  // exactly as it was left.
  const [openItem, setOpenItem] = useState<{
    uid: string
    walk: string[]
    action?: 'cancel'
  } | null>(null)
  useEffect(() => {
    setOpenItem(null)
  }, [bot.name])
  useEffect(() => {
    if (!props.requestedItem || !props.itemsSurface) return
    const items = props.itemsSurface.items
    const walk = itemWalkOf(itemGroups().map(group =>
      items.filter(item => item.group === group.id).map(item => item.uid)))
    setOpenItem({ uid: props.requestedItem, walk })
    props.onItemOpened()
  }, [props.requestedItem, props.itemsSurface, props.onItemOpened])
  // Batch BG: the 提案 section's suggestion fold, and the seen mark —
  // while the section shows unseen suggestions, the owner has seen
  // them (Orca's useNewSuggestions rule), so the dots and the badge
  // clear. The mark is keyed by the newest unseen suggestion, so a
  // fresh look's finds mark again.
  const [suggestionsFolded, setSuggestionsFolded] = useState(false)
  useEffect(() => {
    setSuggestionsFolded(false)
  }, [bot.name])
  // Batch BR: the sidebar lamp badge's reveal — unfold the 提案
  // section and scroll it into view when the root passes a fresh
  // nonce for this bot.
  const suggestionsAnchorRef = useRef<HTMLDivElement | null>(null)
  const lastRevealNonceRef = useRef(0)
  useEffect(() => {
    const nonce = props.upNextRevealNonce ?? 0
    if (nonce === 0 || nonce === lastRevealNonceRef.current) return
    lastRevealNonceRef.current = nonce
    setSuggestionsFolded(false)
    requestAnimationFrame(() => {
      suggestionsAnchorRef.current?.scrollIntoView({ block: 'start' })
    })
  }, [props.upNextRevealNonce])
  const [panelNeedsYouOnly, setPanelNeedsYouOnly] = useState(false)
  useEffect(() => {
    setPanelNeedsYouOnly(false)
  }, [bot.name])
  const lookItems = props.lookAround?.items ?? []
  const lastLookedAt = props.lookAround?.state.lastLookedAt ?? null
  const lookedText = lastLookedAt
    ? lookedDay(lastLookedAt, Date.now()) === 'today'
      ? translate('{time} に見回り済み', {
          time: formatTime(new Date(lastLookedAt).toISOString())
        })
      : lookedDay(lastLookedAt, Date.now()) === 'yesterday'
        ? translate('昨日 {time} に見回り済み', {
            time: formatTime(new Date(lastLookedAt).toISOString())
          })
        : translate('{time} に見回り済み', {
            time: new Intl.DateTimeFormat(getLocale() === 'ja' ? 'ja-JP' : 'en-US', {
              month: 'short',
              day: 'numeric'
            }).format(lastLookedAt)
          })
    : null
  const unseenLook = lookItems.filter(
    (item) => item.createdAt > (props.lookAround?.state.seenAt ?? 0)
  )
  const newestUnseen = unseenLook.length > 0 ? unseenLook[unseenLook.length - 1]!.createdAt : 0
  const seenMarkRef = useRef<string>('')
  useEffect(() => {
    if (props.place !== 'home' || newestUnseen === 0) return
    const key = `${bot.name}:${newestUnseen}`
    if (seenMarkRef.current === key) return
    seenMarkRef.current = key
    props.onMarkUpNextSeen()
  }, [props.place, bot.name, newestUnseen, props])
  // The pane closes itself when its item leaves the surface.
  useEffect(() => {
    if (!openItem || !props.itemsSurface) return
    if (!props.itemsSurface.items.some((item) => item.uid === openItem.uid)) {
      setOpenItem(null)
    }
  }, [openItem, props.itemsSurface])
  const openItemView = openItem
    ? (props.itemsSurface?.items ?? []).find((item) => item.uid === openItem.uid)
    : undefined
  const liveItemUids = new Set(
    (props.itemsSurface?.items ?? []).map((item) => item.uid)
  )
  return (
    <aside
      className={`bot-panel relative flex shrink-0 flex-col border-l border-border bg-sidebar${props.hidden ? ' hidden' : ''}`}
      inert={props.hidden}
      data-narrow-overlay={props.overlayWidth !== undefined ? 'panel' : undefined}
      style={{ width: props.overlayWidth ?? props.width }}
      aria-label={translate('{name} のパネル', { name: bot.name })}
    >
      <PanelResizeHandle
        width={props.width}
        onResize={props.onResizePanel}
        onCommit={props.onCommitPanelWidth}
      />
      <div
        // Batch AP: Orca's right-sidebar top activity bar — a 36px
        // row continuous with the titlebar band (the panel is a
        // full-height sibling now), labeled pills at h-7 text-xs
        // font-medium on the pill tokens, the count in Orca's
        // neutral ActivityCount anatomy, and the panel's close at
        // the row's right end.
        className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-sidebar-border pr-1 pl-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="tablist"
        aria-label={translate('ボットパネル')}
      >
        {tabs.map(({ id, label, Icon, badge }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={!inSettings && props.tab === id}
            data-panel-tab={id}
            onClick={() => props.onTabChange(id)}
            className={cn(
              'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
              !inSettings && props.tab === id
                ? 'bg-pill-active-bg text-tab-active-foreground'
                : 'bg-pill-bg text-tab-inactive-foreground hover:bg-pill-hover-bg hover:text-tab-active-foreground'
            )}
          >
            <Icon className="size-3.5" />
            {label}
            {badge !== undefined && badge > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-3xs font-semibold text-background tabular-nums">
                {badge}
              </span>
            )}
          </button>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          aria-label={translate('パネルを閉じる')}
          title={translate('パネルを閉じる')}
          onClick={props.onClosePanel}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-4" />
        </button>
      </div>
      {inSettings ? (
        <div className="flex min-h-0 flex-1 flex-col" data-panel-settings="">
          {props.settingsNode}
        </div>
      ) : (
        <div
          inert={props.tab === 'activity' && !!openItemView}
          className="scrollbar-sleek isolate flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-2 py-3"
        >
        {props.tab === 'activity' && (
          <>
            <div className="sticky -top-3 z-10 bg-sidebar">
            <div className="flex items-center gap-2.5 px-2 pt-1 pb-1">
              <span className="relative shrink-0">
                <BotAvatar
                  name={bot.name}
                  avatar={bot.avatar}
                  uploadSrc={props.avatarSrc}
                  color={bot.avatarColor}
                  className="size-9 rounded-[9px] text-base"
                />
                {props.attention === 'approval' || props.attention === 'question' ? (
                  <span className="absolute -right-1 -bottom-1 size-2.5 rounded-full bg-agent-question ring-2 ring-sidebar" />
                ) : props.failed || props.attention === 'auth' ? (
                  <span className="absolute -right-1 -bottom-1 size-2.5 rounded-full bg-destructive ring-2 ring-sidebar" />
                ) : props.busy ? null : (
                  // Orca's panel header leaves the picture's corner
                  // empty while the bot works — the line under the
                  // name already says it (batch AK extension).
                  <span className="absolute -right-1 -bottom-1 size-2.5 rounded-full border-2 border-muted-foreground/50 bg-sidebar" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm leading-5 font-semibold text-foreground">
                  {bot.name}
                </span>
                <span className="block truncate text-xs leading-4 text-muted-foreground">
                  {props.activity}
                </span>
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={translate('絞り込み')}
                    title={translate('絞り込み')}
                    data-items-filter-button=""
                    className="relative text-foreground"
                  >
                    <ListFilter />
                    {panelNeedsYouOnly && (
                      <span className="absolute top-1 right-1 size-1.5 rounded-full bg-foreground" />
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuCheckboxItem
                    checked={panelNeedsYouOnly}
                    onCheckedChange={(checked) => setPanelNeedsYouOnly(checked === true)}
                  >
                    {translate('対応が必要なもののみ')}
                    <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
                      {needsYouItems + props.asks.length}
                    </span>
                  </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={translate('ボットの設定…')}
                title={translate('ボットの設定…')}
                data-bot-panel-gear=""
                onClick={props.onOpenSettings}
              >
                <Settings />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={translate('その他')} title={translate('その他')}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={props.onTogglePaused}>
                    {bot.paused ? <Play /> : <Pause />}
                    {bot.paused ? translate('再開する') : translate('一時停止する')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={props.onOpenSettings}>
                    <Settings />
                    {translate('設定を開く')}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={props.onCopyPath}>
                    <Copy />
                    {translate('パスをコピー')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {panelNeedsYouOnly && (
              <div className="flex items-center gap-1.5 px-2 pb-1" data-items-filter="">
                <span className="flex h-6 items-center gap-1 rounded-md border border-input bg-background pr-1 pl-2 text-xs text-foreground">
                  {translate('対応が必要なもののみ')}
                  <button
                    type="button"
                    aria-label={translate('対応が必要なもののみ')}
                    onClick={() => setPanelNeedsYouOnly(false)}
                    className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              </div>
            )}
            </div>
            {props.gates.some((gate) => gate.status === 'pending') && (
              <div className="flex flex-col gap-1.5">
                <span className="px-2 text-xs font-medium text-muted-foreground">
                  {translate('判断ゲート')}</span>
                {props.gates
                  .filter((gate) => gate.status === 'pending')
                  .map((gate) => (
                    <GateCard
                      key={gate.id}
                      gate={gate}
                      onResolve={props.onResolveGate}
                    />
                  ))}
              </div>
            )}
            <ItemsBoard
              bot={bot}
              surface={props.itemsSurface}
              allBots={props.allBots}
              onSurface={(surface) => props.onItemsSurface(bot.name, surface)}
              asks={props.asks}
              askActions={props.askActions}
              dispatches={props.dispatches}
              onOpenItem={(uid, walk, action) => setOpenItem({ uid, walk, action })}
              suspended={openItem !== null}
              needsYouOnly={panelNeedsYouOnly}
              onNeedsYouOnlyChange={setPanelNeedsYouOnly}
            />
            {bot.boundProject && (
              <PanelSection title={translate('Project')}>
                <BotProjectContextChip
                  botName={bot.name}
                  project={bot.boundProject}
                  grants={bot.boundProjectSecretGrants}
                  onOpenBotSettings={() => props.onOpenSettingsPage()}
                  onOpenProjectSettings={() => props.onOpenProjectSettings?.()}
                />
              </PanelSection>
            )}
            <PanelAutomations
              bot={bot}
              schedules={props.schedules}
              upkeep={props.upkeep}
              lookAround={props.lookAround}
              onToggleSchedule={props.onToggleSchedule}
              onRunSchedule={props.onRunSchedule}
              onDeleteSchedule={props.onDeleteSchedule}
              onToggleUpkeep={props.onToggleUpkeep}
              onToggleLookAround={props.onToggleLookAround}
              onLookNow={props.onLookNow}
              onOpenSettingsPage={props.onOpenSettingsPage}
              onOpenAllAutomations={props.onOpenAllAutomations}
              onNewAutomation={props.onNewAutomation}
            />
            {(lookItems.length > 0 || props.proposalEntries.length > 0) && (
              <div ref={suggestionsAnchorRef}>
              <PanelSection
                title={translate('提案')}
                summary={lookItems.length + props.proposalEntries.length}
                folded={suggestionsFolded}
                onToggleFold={() => setSuggestionsFolded((value) => !value)}
                actions={
                  props.lookAround?.supported ? (
                    <span className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={translate('今すぐ見回り')}
                        title={
                          lookedText
                            ? `${translate('今すぐ見回り')} — ${lookedText}`
                            : translate('今すぐ見回り')
                        }
                        disabled={
                          props.lookAround.state.running || bot.paused || !props.lookAround.setting.on
                        }
                        onClick={props.onLookNow}
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                      >
                        <RefreshCw className="size-3.5" />
                      </button>
                    </span>
                  ) : undefined
                }
              >
                {lookItems.map((suggestion) => (
                  <div
                    key={suggestion.id}
                    data-suggestion-row=""
                    className="group flex min-w-0 items-start gap-2 rounded-md px-2 py-1 hover:bg-accent"
                  >
                    <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                      {suggestion.source === 'github' ? (
                        <Github className="size-3.5 text-muted-foreground" />
                      ) : (
                        <Eye className="size-3.5 text-muted-foreground" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[13px] leading-5 text-foreground">
                          {suggestion.title}
                        </span>
                        {suggestion.createdAt >
                          (props.lookAround?.state.seenAt ?? 0) && (
                          <span className="size-1.5 shrink-0 rounded-full bg-foreground" />
                        )}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 pt-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                      <Button
                        size="xs"
                        variant="ghost-on-accent"
                        onClick={() => props.onStartSuggestion(suggestion.id)}
                      >
                        {translate('開始')}
                      </Button>
                      <button
                        type="button"
                        aria-label={translate('提案を非表示')}
                        title={translate('提案を非表示')}
                        onClick={() => props.onDismissSuggestion(suggestion.id)}
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <X className="size-3.5" />
                      </button>
                    </span>
                  </div>
                ))}
                {props.proposalEntries.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1 hover:bg-accent"
                  >
                    <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                      <NeedGlyph kind={entry.kind} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] leading-5 text-foreground">
                        {entry.detail}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 pt-0.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => props.onCreateProposal(entry)}
                      >
                        {translate('作成')}</Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() => props.onDismissProposal(entry)}
                      >
                        {translate('却下')}</Button>
                    </span>
                  </div>
                ))}
              </PanelSection>
              </div>
            )}
            <PanelSection title={translate('ワーカー')} summary={dispatches.length}>
              {dispatches.map((dispatch) => (
                <div key={dispatch.id} className="flex items-center gap-1 [&>button:first-child]:min-w-0 [&>button:first-child]:flex-1">
                  <PanelRow
                    glyph={recovered.has(dispatch.id) || lineage.resuming.has(dispatch.id) ||
                      lineage.superseded.has(dispatch.id)
                      ? <History className="size-3.5 text-muted-foreground" />
                      : dispatchGlyph(dispatch.status)}
                    title={dispatch.task}
                    detail={recovered.has(dispatch.id)
                      ? `${translate('失敗（後続の依頼は成功）')} · ${dispatch.workerName} · ${dispatch.projectName}`
                      : lineage.resuming.has(dispatch.id)
                        ? `${translate('失敗（再開中）')} · ${dispatch.workerName} · ${dispatch.projectName}`
                        : lineage.superseded.has(dispatch.id)
                          ? `${translate('失敗（後続も失敗）')} · ${dispatch.workerName} · ${dispatch.projectName}`
                          : lineage.indeterminate.has(dispatch.id)
                            ? `${translate('要確認')} · ${dispatch.workerName} · ${dispatch.projectName}`
                            : `${dispatch.workerName} · ${dispatch.projectName}`}
                    trailing={relativeAge(
                      Date.parse(dispatch.finishedAt ?? dispatch.createdAt)
                    )}
                    onClick={() => props.onOpenDispatch(dispatch.id)}
                  />
                  {dispatch.status === 'failed' && <ResumeWorkerButton task={dispatch} />}
                </div>
              ))}
              {dispatches.length === 0 && (
                <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
                  {translate('まだ依頼はありません')}</div>
              )}
            </PanelSection>

          </>
        )}
        {props.tab === 'chats' && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5 px-2 pb-1">
              <Input
                className="h-7 flex-1 text-[13px]"
                value={chatsQuery}
                onChange={(event) => setChatsQuery(event.target.value)}
                placeholder={translate('チャットとワーカーを検索')}
                aria-label={translate('チャットとワーカーを検索')}
              />
              <Button size="xs" variant="outline" onClick={props.onCreateChat}>
                <Plus className="size-3.5" />
                {translate('サイド会話')}</Button>
            </div>
            {homeMatchesSearch && (
            <button
              type="button"
              onClick={() => props.onOpenChat(null)}
              className={cn(
                'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]',
                props.activeChatId === null
                  ? 'bg-sidebar-accent font-medium text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <House className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{translate('Home Chat')}</span>
              {props.busy && (
                <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working" />
              )}
            </button>
            )}
            {shownPanelChats.map((chat) => (
              <div
                key={chat.id}
                className={cn(
                  'group flex items-center gap-1 rounded-md px-2 py-1.5',
                  props.activeChatId === chat.id
                    ? 'bg-sidebar-accent'
                    : 'hover:bg-sidebar-accent/50'
                )}
              >
                <button
                  type="button"
                  onClick={() => props.onOpenChat(chat.id)}
                  className={cn(
                    'flex min-w-0 flex-1 items-center gap-2 text-left text-[13px]',
                    props.activeChatId === chat.id
                      ? 'font-medium text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <MessagesSquare className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                  {chat.busy && (
                    <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working" />
                  )}
                </button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={translate('{title} を削除', { title: chat.title })}
                  title={translate('削除')}
                  className="shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100"
                  onClick={() => props.onDeleteChat(chat.id)}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            {chatsNeedle && shownWorkerHits.length > 0 && (
              <>
                <p className="px-2 pt-2 text-xs font-medium text-muted-foreground">
                  {translate('ワーカー')}
                </p>
                {shownWorkerHits.map((worker) => (
                  <button
                    key={worker.id}
                    type="button"
                    data-panel-worker-hit={worker.id}
                    onClick={() => props.onOpenWorker(worker.id)}
                    className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-sidebar-accent/50"
                  >
                    {workerInstanceGlyph(worker.status)}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-foreground">
                        {workerLabelOf(worker)}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {workerConversationName(worker)}
                      </span>
                    </span>
                  </button>
                ))}
              </>
            )}
            {chatsNeedle &&
              !homeMatchesSearch &&
              shownPanelChats.length === 0 &&
              shownWorkerHits.length === 0 && (
                <p className="px-2 pt-1 text-xs leading-relaxed text-muted-foreground">
                  {translate('一致するチャットやワーカーはありません')}</p>
              )}
            {props.chats.length === 0 && (
              <p className="px-2 pt-1 text-xs leading-relaxed text-muted-foreground">
                {translate('サイド会話はまだありません。本題から離れた質問は /side でも開けます。')}</p>
            )}
          </div>
        )}
        </div>
      )}
      {!inSettings && props.tab === 'activity' && openItem && openItemView && (
        <div
          className="absolute inset-x-0 top-9 bottom-0 flex flex-col bg-sidebar px-2 py-3"
          data-item-pane-wrap=""
        >
          <ItemPane
            messages={props.messages}
            avatarSrc={props.avatarSrc}
            dispatches={props.dispatches}
            asks={props.asks}
            askActions={props.askActions}
            onOpenWorker={props.onOpenWorker}
            bot={bot}
            item={openItemView}
            allBots={props.allBots}
            onSurface={(surface) => props.onItemsSurface(bot.name, surface)}
            walk={openItem.walk}
            liveUids={liveItemUids}
            initialAction={openItem.action}
            onBack={() => setOpenItem(null)}
            onStep={(direction) => {
              const next = itemWalkStep(
                openItem.walk,
                liveItemUids,
                openItem.uid,
                direction
              )
              if (next) setOpenItem({ uid: next, walk: openItem.walk })
            }}
          />
        </div>
      )}
    </aside>
  )
}

/** A worker instance's state glyph (the activity panel's row set). */
function workerInstanceGlyph(
  status: WorkerSummary['status']
): React.JSX.Element {
  switch (status) {
    case 'running':
      return <Loader2 className="size-3.5 animate-spin text-agent-working" />
    case 'idle':
      return <Check className="size-3.5 text-status-success" />
    default:
      return <X className="size-3.5 text-muted-foreground" />
  }
}

/**
 * The panel while a group room is the focused surface (batch AU,
 * SW-06; Orca's BotGroupItemsPanel): the room's header — the
 * members' faces opening the members menu, the room's name, and
 * the counts line — over the members' items merged into ONE board.
 * Each item still belongs to its bot: the board routes every
 * action and surface by the item's owner, and the item pane opens
 * with the owner's bot. The gear and the "…" menu both reach the
 * members dialog (SW-12); the menu also carries the delete.
 */
export function GroupPanel(props: {
  messages: Record<string, ChatItem[]>
  dispatches: Record<string, DispatchSummary[]>
  onOpenWorker: (name: string, id: string) => void
  group: BotGroupSummary
  members: BotSummary[]
  allBots: BotSummary[]
  surfaces: Record<string, BotItemsSurface>
  onItemsSurface: (botName: string, surface: BotItemsSurface) => void
  asks: PanelAsk[]
  askActions: PanelAskActions
  /** Members with a turn running (the header's counts line). */
  workingCount: number
  onOpenMemberHome: (botId: string) => void
  onManageMembers: () => void
  onDeleteGroup: () => void
  avatarSrcFor?: (bot: BotSummary) => string | null
  width: number
  onResizePanel: (width: number) => void
  onCommitPanelWidth: (width: number) => void
  onClosePanel: () => void
  /** #141: capped rendered width while shown as the narrow sheet. */
  overlayWidth?: number
  /** #141: mounted but hidden+inert while narrow with no sheet shown. */
  hidden?: boolean
}): React.JSX.Element {
  const host = props.members[0]
  const mergedItems = props.members
    .flatMap((bot) => props.surfaces[bot.name]?.items ?? [])
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
  const mergedSurface: BotItemsSurface = {
    items: mergedItems,
    corruptCount: props.members.reduce(
      (sum, bot) => sum + (props.surfaces[bot.name]?.corruptCount ?? 0),
      0
    )
  }
  const [openItem, setOpenItem] = useState<{
    uid: string
    walk: string[]
    action?: 'cancel'
  } | null>(null)
  useEffect(() => {
    setOpenItem(null)
  }, [props.group.id])
  const openItemView = openItem
    ? mergedItems.find((item) => item.uid === openItem.uid)
    : undefined
  useEffect(() => {
    if (openItem && !openItemView) setOpenItem(null)
  }, [openItem, openItemView])
  const liveUids = new Set(mergedItems.map((item) => item.uid))
  const ownerOf = (item: BotItemView): BotSummary =>
    props.allBots.find((bot) => bot.name === item.ownerBotName) ??
    props.members.find((bot) => bot.name === item.ownerBotName) ??
    host
  const needsYouItems = mergedItems.filter(
    (item) => item.group === 'needs_you'
  ).length
  const countsLine = [
    props.asks.length + needsYouItems > 0
      ? translate('{count} 件の対応待ち', {
          count: props.asks.length + needsYouItems
        })
      : null,
    props.workingCount > 0
      ? translate('{count} 件が作業中', { count: props.workingCount })
      : null
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <aside
      className={`bot-panel relative flex shrink-0 flex-col overflow-hidden border-l border-sidebar-border bg-sidebar text-sidebar-foreground [--group-face-ring:var(--sidebar)]${props.hidden ? ' hidden' : ''}`}
      inert={props.hidden}
      data-narrow-overlay={props.overlayWidth !== undefined ? 'panel' : undefined}
      style={{ width: props.overlayWidth ?? props.width }}
    >
      <PanelResizeHandle
        width={props.width}
        onResize={props.onResizePanel}
        onCommit={props.onCommitPanelWidth}
      />
      <PanelSurfaceStrip onClosePanel={props.onClosePanel} />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div
          inert={!!openItemView}
          className="scrollbar-sleek isolate flex h-full flex-col gap-2 overflow-y-auto px-2 pt-1 pb-3"
        >
          <div className="flex items-center gap-2.5 px-2 pt-1 pb-1">
            <GroupMembersMenu
              group={props.group}
              members={props.members}
              avatarSrcFor={props.avatarSrcFor}
              onOpenMemberHome={props.onOpenMemberHome}
              onManageMembers={props.onManageMembers}
            >
              <button
                type="button"
                aria-label={translate('メンバー')}
                title={translate('メンバー')}
                className="shrink-0 rounded-[9px] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                <GroupFaces
                  members={props.members}
                  size={36}
                  avatarSrcFor={props.avatarSrcFor}
                />
              </button>
            </GroupMembersMenu>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm leading-5 font-semibold text-foreground">
                {props.group.name}
              </span>
              {countsLine && (
                <span className="block truncate text-xs leading-4 text-muted-foreground">
                  {countsLine}
                </span>
              )}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={props.onManageMembers}
              aria-label={translate('グループ設定')}
              title={translate('グループ設定')}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <Settings className="size-4" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={translate('その他の操作')}
                  title={translate('その他の操作')}
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onSelect={props.onManageMembers}>
                  <Users />
                  {translate('メンバーを管理…')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={props.onDeleteGroup}
                >
                  <Trash2 />
                  {translate('グループを削除')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {host && (
            <ItemsBoard
              bot={host}
              allBots={props.allBots}
              surface={mergedSurface}
              onSurface={(next) => props.onItemsSurface(host.name, next)}
              asks={props.asks}
              askActions={props.askActions}
              dispatches={Object.values(props.dispatches).flat()}
              onSurfaceFor={props.onItemsSurface}
              seenNames={props.members.map((bot) => bot.name)}
              boardKey={props.group.id}
              emptyText={translate('まだ何もありません。グループで何か始まると、ここに並びます。')}
              showOwnerName
              onOpenItem={(uid, walk, action) =>
                setOpenItem({ uid, walk, action })
              }
            />
          )}
        </div>
        {openItem && openItemView && (
          <div
            className="absolute inset-0 flex flex-col bg-sidebar px-2 py-3"
            data-item-pane-wrap=""
          >
            <ItemPane
              messages={props.messages[ownerOf(openItemView).name] ?? []}
              dispatches={props.dispatches[ownerOf(openItemView).name] ?? []}
              asks={props.asks}
              askActions={props.askActions}
              avatarSrc={props.avatarSrcFor?.(ownerOf(openItemView))}
              onOpenWorker={id => props.onOpenWorker(ownerOf(openItemView).name, id)}
              bot={ownerOf(openItemView)}
              item={openItemView}
              allBots={props.allBots}
              onSurface={(next) =>
                props.onItemsSurface(ownerOf(openItemView).name, next)
              }
              walk={openItem.walk}
              liveUids={liveUids}
              initialAction={openItem.action}
              onBack={() => setOpenItem(null)}
              onStep={(direction) => {
                const next = itemWalkStep(
                  openItem.walk,
                  liveUids,
                  openItem.uid,
                  direction
                )
                if (next) setOpenItem({ uid: next, walk: openItem.walk })
              }}
            />
          </div>
        )}
      </div>
    </aside>
  )
}

/**
 * The panel while a worker conversation is the focused surface
 * (batch AU, SW-06; Orca's ChatWorkersActivity): the workers THAT
 * conversation dispatched — AO's chat origin makes the set
 * knowable — running first, then the finished ones. Each row names
 * its origin ("Started in <the open conversation>"), opens the
 * worker's own conversation, and a running row can be stopped.
 * Home and side chats keep the bot panel; only a worker surface
 * swaps to this one.
 */
export function WorkerActivityPanel(props: {
  originName: string
  nested: WorkerSummary[]
  sidebarWidth: number
  onOpenWorker: (workerId: string) => void
  onStopWorker: (workerId: string) => void
  width: number
  onResizePanel: (width: number) => void
  onCommitPanelWidth: (width: number) => void
  onClosePanel: () => void
  /** #141: capped rendered width while shown as the narrow sheet. */
  overlayWidth?: number
  /** #141: mounted but hidden+inert while narrow with no sheet shown. */
  hidden?: boolean
}): React.JSX.Element {
  const { nested, originName } = props
  const running = nested.filter((worker) => worker.status === 'running')
  const finished = nested.filter((worker) => worker.status !== 'running')
  const row = (worker: WorkerSummary): React.JSX.Element => (
    <PanelRow
      key={worker.id}
      glyph={workerInstanceGlyph(worker.status)}
      title={worker.lastTask?.task ?? worker.workerName}
      detail={translate('{name} で開始', { name: originName })}
      trailing={relativeAge(Date.parse(worker.updatedAt))}
      onClick={() => props.onOpenWorker(worker.id)}
      hoverActions={
        worker.status === 'running' ? (
          <Button
            variant="outline"
            size="xs"
            onClick={(event) => {
              event.stopPropagation()
              props.onStopWorker(worker.id)
            }}
          >
            {translate('停止')}
          </Button>
        ) : undefined
      }
    />
  )
  return (
    <aside
      className={`bot-panel relative flex shrink-0 flex-col overflow-hidden border-l border-sidebar-border bg-sidebar text-sidebar-foreground${props.hidden ? ' hidden' : ''}`}
      inert={props.hidden}
      data-narrow-overlay={props.overlayWidth !== undefined ? 'panel' : undefined}
      aria-label={translate('子ワーカー')}
      style={{
        width: props.overlayWidth ?? props.width,
        // #141: as a sheet the overlay width already caps the
        // panel; the inline clamp below stays for wide windows.
        maxWidth:
          props.overlayWidth !== undefined
            ? undefined
            : `max(200px, calc(100vw - ${props.sidebarWidth}px - 320px))`
      }}
    >
      <PanelResizeHandle
        width={props.width}
        onResize={props.onResizePanel}
        onCommit={props.onCommitPanelWidth}
      />
      <PanelSurfaceStrip heading={translate('子ワーカー')} onClosePanel={props.onClosePanel} />
      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pt-1 pb-3">
        {nested.length === 0 && (
          <p className="px-2 py-1 text-[13px] text-muted-foreground">
            {translate('このワーカーから他のワーカーへの依頼はまだありません。')}
          </p>
        )}
        {running.length > 0 && (
          <PanelSection title={translate('ワーカー')} summary={running.length}>
            {running.map(row)}
          </PanelSection>
        )}
        {finished.length > 0 && (
          <PanelSection title={translate('完了')}>{finished.map(row)}</PanelSection>
        )}
      </div>
    </aside>
  )
}
