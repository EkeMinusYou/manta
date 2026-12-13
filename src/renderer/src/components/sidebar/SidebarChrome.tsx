import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  MessageSquare,
  MessagesSquare,
  PanelRight,
  Plus,
  Settings,
  Users,
  Workflow,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@renderer/components/bot-avatar'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { panelWorkerLabel } from '@shared/panel-chat-search'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import {
  sameTabRef,
  tabIdKey,
  tabUnreadKey,
  type ConversationTabId,
  type ConversationTabRef
} from '@renderer/lib/conversation-tabs'
import type {
  AgentKind,
  BotSummary,
  BotChatSummary,
  BotGroupSummary,
  WorkerSummary
} from '@renderer/types'
import { agentLabel, AGENT_KINDS } from '@renderer/lib/agent-permissions'
import { ProviderIcon } from '@renderer/components/usage/UsageStrip'

/**
 * Orca's sidebar toggle glyph (Titlebar.tsx SidebarToggleIcon,
 * ported verbatim under MIT): a rounded window outline whose left
 * pane is filled — the sidebar itself, not a generic panel icon.
 */
function SidebarToggleIcon(): React.JSX.Element {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="1"
        y="2.5"
        width="14"
        height="11"
        rx="3"
        stroke="currentColor"
        strokeOpacity="0.7"
      />
      <path
        d="M6 2.5v11H4.75a2.25 2.25 0 0 1-2.25-2.25V4.75A2.25 2.25 0 0 1 4.75 2.5H6Z"
        fill="currentColor"
        fillOpacity="0.7"
        stroke="currentColor"
        strokeOpacity="0.7"
      />
    </svg>
  )
}

/**
 * The window's own titlebar (batch AP; Orca's .titlebar anatomy).
 * One 36px band across the content column: a left segment over the
 * sidebar (traffic-light pad, the app name, the sidebar toggle),
 * the conversation tab strip in the middle, and — only while the
 * Bot panel is closed — the panel toggle at the right end; when the
 * panel is open its own strip carries the close button, as Orca's
 * does. The band is the window's drag region; every control opts
 * out. Back/forward worktree-history arrows are NOT here: Orca
 * shows them only on its ADE views (terminal/tasks/automations/
 * artifacts/skills), never on the bot view, and Manta has no
 * worktree history for them to walk (BENCHMARK §41).
 */
export function AppTitlebar(props: {
  sidebarVisible: boolean
  sidebarWidth: number
  /** #141: while narrow, the sidebar is a sheet rather than an
   * inline column, so the titlebar segment shrinks to its controls
   * and the toggle stays reachable (and switchable) from either sheet. */
  sidebarOverlay?: boolean
  /** The sidebar surface treatment (tint/translucency) for the left segment. */
  surfaceStyle: React.CSSProperties
  showAppName: boolean
  onHideAppName: () => void
  onToggleSidebar: () => void
  fullScreen: boolean
  /** The panel toggle shows only while the panel is closed. */
  showPanelToggle: boolean
  panelLabel: string
  panelOpen: boolean
  onTogglePanel: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className="app-titlebar flex h-9 shrink-0 items-stretch border-b border-border bg-tab-bar [-webkit-app-region:drag]"
      style={
        {
          // Batch AZ: in Orca the titlebar tab strip's active-pill base
          // is the frame color — the background lightened by a 5%
          // foreground mix (its document-theme paints --tab-active over
          // color-mix(fg 5%, bg) in this strip's scope; measured on the
          // rig: pill srgb 0.2557 vs the panel strip's 0.2196 over the
          // plain --background base). The token is re-declared here,
          // not just its base: a custom property's var() resolves where
          // the property is declared, so the root --tab-active would
          // keep the root base no matter what this scope sets.
          // Batch BA (light rig): that 5%-mixed base is exactly
          // --chat-pane (chat-canvas mixes fg by --chat-canvas-mix:
          // 5% dark, 0% light) — Orca's strip scope sets
          // --tab-active-base: var(--tab-bar, var(--chat-pane)).
          // Naming the token matches both modes (light pill srgb
          // 0.8655 over the white pane; the fg5%+bg spelling measured
          // 0.8242 in light).
          '--tab-active':
            'color-mix(in srgb, var(--foreground) var(--tab-contrast-mix), var(--chat-pane))'
        } as React.CSSProperties
      }
    >
      <div
        className="flex shrink-0 items-center bg-worktree-sidebar"
        style={{
          ...(props.sidebarVisible && !props.sidebarOverlay
            ? { width: props.sidebarWidth }
            : {}),
          ...props.surfaceStyle
        }}
      >
        {!props.fullScreen && <span aria-hidden className="w-20 shrink-0" />}
        {props.showAppName && (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <span className="mr-1 ml-0.5 flex h-6 shrink-0 cursor-default items-center rounded px-1.5 text-xs font-semibold whitespace-nowrap text-muted-foreground [-webkit-app-region:no-drag]">
                Manta
              </span>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onSelect={props.onHideAppName}>
                {translate('アプリ名を隠す')}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        )}
        <button
          type="button"
          aria-label={translate('サイドバーを切り替え')}
          aria-expanded={props.sidebarVisible}
          title={translate('サイドバーを切り替え')}
          onClick={props.onToggleSidebar}
          className="flex shrink-0 items-center justify-center rounded px-2 py-1 text-muted-foreground [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <SidebarToggleIcon />
        </button>
      </div>
      <div className="flex min-w-0 flex-1 items-center">{props.children}</div>
      {props.showPanelToggle && (
        <div className="flex shrink-0 items-center pr-2">
          <button
            type="button"
            aria-label={props.panelLabel}
            title={props.panelLabel}
            aria-pressed={props.panelOpen}
            onClick={props.onTogglePanel}
            className={cn(
              'flex size-7 items-center justify-center rounded-md text-muted-foreground [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
              props.panelOpen && 'bg-accent text-foreground'
            )}
          >
            <PanelRight className="size-4" />
          </button>
        </div>
      )}
    </div>
  )
}

export function ConversationTabs(props: {
  bot: BotSummary
  /** The bot's uploaded-face source, for the Home tab's face icon. */
  botAvatarSrc?: string | null
  tabs: ConversationTabRef[]
  chats: BotChatSummary[]
  groups: BotGroupSummary[]
  workers: WorkerSummary[]
  activeTab: ConversationTabId
  mainBusy: boolean
  chatBusy: Record<string, boolean>
  unread: Record<string, boolean>
  /** Batch AK extension: tabs whose conversation is parked on the
   * owner (a pending approval/question), keyed like `unread` — Orca
   * marks such a tab with its yellow AttentionDot. */
  attention: Record<string, boolean>
  onActivate: (tab: ConversationTabId) => void
  onClose: (ref: ConversationTabRef) => void
  /** Drag reorder (batch AG, AE #10): move a tab to an open-set index. */
  onReorder: (ref: ConversationTabRef, toIndex: number) => void
  onNew: () => void
  onNewHome: () => Promise<boolean>
  onSettings: () => void
}): React.JSX.Element {
  const { bot } = props
  const [menuOpen, setMenuOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [confirmHome, setConfirmHome] = useState(false)
  const [starting, setStarting] = useState(false)
  const needle = query.trim().toLowerCase()
  const matches = (label: string): boolean => label.toLowerCase().includes(needle)
  const homeLabel = translate('新規ホームチャット')
  const settingsLabel = translate('Agent 設定…')
  const choices = [bot.agent, ...AGENT_KINDS.filter((kind) => kind !== bot.agent)]
    .map((kind) => ({ kind, label: translate('新規 {agent} チャット', { agent: agentLabel(kind) }) }))
    .filter(({ label }) => matches(label))
  const choose = (action: () => void): void => {
    setMenuOpen(false)
    action()
  }
  const face = (kind: AgentKind): React.JSX.Element => (
    <span className="relative shrink-0">
      <BotAvatar name={bot.name} avatar={bot.avatar} uploadSrc={props.botAvatarSrc}
        color={bot.avatarColor} className="size-4 rounded text-3xs" />
      <span className="absolute -right-[3px] -bottom-[3px] flex size-[11px] items-center justify-center rounded-full border border-foreground/20 bg-popover">
        <ProviderIcon provider={kind} size={9} />
      </span>
    </span>
  )
  const row = 'flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent disabled:opacity-50'
  // Titles come from the brief, like sidebar rows. When the visible
  // beginnings coincide, keep a short identifier ahead of the ellipsis.
  const workerTabs = useMemo(() => {
    const workers = new Map(props.workers.map(worker => [worker.id, worker]))
    const rows = new Map<string, { worker: WorkerSummary; label: string; prefix: string }>()
    const counts = new Map<string, number>()
    for (const tab of props.tabs) {
      if (tab.kind !== 'worker') continue
      const worker = workers.get(tab.id)
      if (!worker) continue
      const label = panelWorkerLabel(worker).trim() || worker.workerName
      const prefix = label.slice(0, 10)
      rows.set(tab.id, { worker, label, prefix })
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
    }
    return { rows, counts }
  }, [props.workers, props.tabs])
  const activeKey = tabIdKey(props.activeTab)
  const stripRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const reveal = (): void => {
      strip.querySelector('[aria-selected="true"]')?.scrollIntoView({
        block: 'nearest', inline: 'nearest'
      })
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(strip)
    reveal()
    return () => observer.disconnect()
  }, [activeKey, props.chats])
  // The tab being dragged, and the tab currently targeted as its
  // drop slot (batch AG) — the sidebar bot rows' HTML5 drag shape.
  const [dragRef, setDragRef] = useState<ConversationTabRef | null>(null)
  const [dropKey, setDropKey] = useState<string | null>(null)
  const renderTab = (
    tab: ConversationTabId,
    label: string,
    Icon: typeof MessageSquare,
    running: boolean,
    iconNode?: React.ReactNode,
    tooltip?: string
  ): React.JSX.Element => {
    const key = tabIdKey(tab)
    const isActive = key === activeKey
    const unread = (props.unread[tabUnreadKey(bot.name, tab)] ?? false) && !isActive
    const attention = props.attention[tabUnreadKey(bot.name, tab)] ?? false
    const closable = tab !== 'main'
    // The open-set index a drop on this tab means (batch AG): main
    // is the pinned slot before the set, so dropping on it is
    // index 0; dropping on a tab is that tab's own index.
    const dropIndex =
      tab === 'main'
        ? 0
        : props.tabs.findIndex((row) => tabIdKey(row) === key)
    return (
      <div
        key={key}
        role="tab"
        title={tooltip}
        aria-selected={isActive}
        tabIndex={0}
        draggable={closable}
        onDragStart={(event) => {
          if (tab === 'main') return
          setDragRef(tab)
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', key)
        }}
        onDragEnd={() => {
          setDragRef(null)
          setDropKey(null)
        }}
        onDragOver={(event) => {
          if (!dragRef || tabIdKey(dragRef) === key) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          setDropKey(key)
        }}
        onDragLeave={() => {
          setDropKey((current) => (current === key ? null : current))
        }}
        onDrop={(event) => {
          event.preventDefault()
          if (dragRef) props.onReorder(dragRef, dropIndex)
          setDragRef(null)
          setDropKey(null)
        }}
        onAuxClick={(event) => {
          // Middle-click closes (batch AG), as in Orca's strip.
          if (event.button === 1 && tab !== 'main') {
            event.preventDefault()
            props.onClose(tab)
          }
        }}
        onClick={() => props.onActivate(tab)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            props.onActivate(tab)
          }
        }}
        className={cn(
          // Batch AP: Orca's tab root (getTabRootStateClasses) — a
          // 26px pill (--pill-height) at text-xs on the pill tokens,
          // with a transparent border holding the geometry.
          'group flex h-pill shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-transparent pr-1.5 pl-2 text-xs whitespace-nowrap select-none [-webkit-app-region:no-drag] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
          isActive
            ? 'bg-pill-active-bg text-tab-active-foreground'
            : 'bg-pill-bg text-tab-inactive-foreground hover:bg-pill-hover-bg hover:text-tab-active-foreground',
          dropKey === key && dragRef && '[box-shadow:inset_2px_0_0_var(--color-ring)]',
          dragRef && tab !== 'main' && sameTabRef(dragRef, tab) && 'opacity-50'
        )}
      >
        {iconNode ?? <Icon className="size-3.5 shrink-0" />}
        <span
          className={cn(
            'max-w-40 truncate',
            unread && 'font-semibold text-foreground'
          )}
        >
          {label}
        </span>
        {attention ? (
          <span className="size-1.5 shrink-0 rounded-full bg-status-warning" />
        ) : running ? (
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working" />
        ) : unread ? (
          <span className="size-1.5 shrink-0 rounded-full bg-primary" />
        ) : null}
        {closable && (
          <button
            type="button"
            aria-label={translate('タブを閉じる')}
            title={translate('タブを閉じる')}
            onClick={(event) => {
              event.stopPropagation()
              props.onClose(tab as ConversationTabRef)
            }}
            className={cn(
              // Orca's inactive-tab close keeps its layout slot and
              // lets presses fall through to the tab until hover or
              // keyboard focus (INACTIVE_TAB_CLOSE_BUTTON_CLASSES).
              'flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:pointer-events-auto focus-visible:bg-muted focus-visible:text-foreground focus-visible:opacity-100',
              isActive
                ? 'opacity-100'
                : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100'
            )}
          >
            <X className="size-3" />
          </button>
        )}
      </div>
    )
  }
  return (
    <div
      // Batch AP: the strip lives inside the AppTitlebar band now
      // (Orca's tabs portal into the titlebar); the band carries the
      // height, background and bottom border. Batch AK's sidebar
      // toggle at the strip's left edge is superseded — the toggle
      // sits in the titlebar's left segment, after the app name,
      // where Orca puts it (BENCHMARK §41).
      className="flex h-full min-w-0 flex-1 items-center gap-0.5 px-2"
    >
      <div
        ref={stripRef}
        className="conversation-tabs flex h-full min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="tablist"
        aria-label={translate('会話タブ')}
      >
        {(() => {
          // Batch AK extension: Orca's strip separates its tabs with
          // thin dividers that step aside around the selected pill.
          const entries: { key: string; active: boolean; node: React.JSX.Element }[] = [
            {
              key: 'main',
              active: activeKey === 'main',
              // Batch AP: Orca's bot-home tab carries the bot's face,
              // not a generic message glyph (visible in the owner's
              // side-by-side and the rig's top-region crop).
              node: renderTab(
                'main',
                translate('Home Chat'),
                MessageSquare,
                props.mainBusy,
                <BotAvatar
                  name={bot.name}
                  avatar={bot.avatar}
                  uploadSrc={props.botAvatarSrc}
                  color={bot.avatarColor}
                  className="size-4 shrink-0 rounded-full text-3xs"
                />
              )
            }
          ]
          for (const tab of props.tabs) {
            let node: React.JSX.Element
            if (tab.kind === 'chat') {
              const chat = props.chats.find((row) => row.id === tab.id)
              node = renderTab(
                tab,
                chat?.title ?? translate('サイド会話'),
                MessagesSquare,
                props.chatBusy[`${bot.name}\n${tab.id}`] ?? chat?.busy ?? false
              )
            } else if (tab.kind === 'worker') {
              const row = workerTabs.rows.get(tab.id)
              const label = row?.label ?? translate('ワーカー')
              const distinguish = !row || (workerTabs.counts.get(row.prefix) ?? 0) > 1
              node = renderTab(
                tab,
                distinguish ? `${tab.id.slice(-4)} · ${label}` : label,
                Workflow,
                row?.worker.status === 'running',
                undefined,
                [label, row?.worker.workerName, tab.id].filter(Boolean).join(' · ')
              )
            } else {
              const group = props.groups.find((row) => row.id === tab.id)
              node = renderTab(tab, group?.name ?? tab.id, Users, group?.busy ?? false)
            }
            entries.push({ key: tabIdKey(tab), active: tabIdKey(tab) === activeKey, node })
          }
          return entries.map((entry, index) => (
            <Fragment key={entry.key}>
              {index > 0 && (
                <span
                  aria-hidden
                  data-tab-divider=""
                  className={cn(
                    'h-4 w-px shrink-0 bg-border',
                    (entry.active || entries[index - 1].active) && 'opacity-0'
                  )}
                />
              )}
              {entry.node}
            </Fragment>
          ))
        })()}
      </div>
      <Popover open={menuOpen} onOpenChange={(open) => {
        setQuery('')
        setMenuOpen(open)
      }}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={translate('新しいタブ')} title={translate('新しいタブ')}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
            <Plus className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent tone="menu" align="start" sideOffset={6}
          className="w-[344px] max-w-[calc(100vw-1rem)] rounded-[10px] bg-popover p-0 [-webkit-app-region:no-drag]"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
            const i = rows.indexOf(event.target as HTMLButtonElement)
            if (event.key === 'Enter' && i < 0) {
              event.preventDefault()
              if (needle && !event.repeat) rows[0]?.click()
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const next = i + (event.key === 'ArrowDown' ? 1 : -1)
              if (next < 0 || next >= rows.length) event.currentTarget.querySelector('input')?.focus()
              else rows[next].focus()
            }
          }}>
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder={translate('開いているタブ、履歴、Agent…')}
            aria-label={translate('開いているタブ、履歴、Agent…')}
            className="h-10 w-full border-b bg-transparent px-3 text-[13px] outline-none" />
          <div className="max-h-[55vh] overflow-y-auto">
            {needle && <div className="p-1">
              {matches(translate('Home Chat')) && <button className={row} onClick={() => choose(() => props.onActivate('main'))}>
                {face(bot.agent)}{translate('Home Chat')}
              </button>}
              {props.chats.filter((chat) => matches(chat.title)).map((chat) => (
                <button key={chat.id} className={row} onClick={() => choose(() => props.onActivate({ kind: 'chat', id: chat.id }))}>
                  {face(bot.agent)}<span className="truncate">{chat.title}</span>
                </button>
              ))}
            </div>}
            {matches(homeLabel) && <div className="border-b p-1">
              <button className={row} disabled={props.mainBusy || starting}
                onClick={() => choose(() => setConfirmHome(true))}>
                {face(bot.agent)}{homeLabel}
                <span className="ml-auto text-xs text-muted-foreground">{translate('新しく始まります')}</span>
              </button>
            </div>}
            {choices.length > 0 && <div className="p-1">
              <div className="truncate px-2 py-1 text-xs text-muted-foreground">
                {translate('{name} とのサイドチャット', { name: bot.name })}
              </div>
              {choices.map(({ kind, label }) => (
                <button key={kind} className={row} disabled={kind !== bot.agent}
                  onClick={() => choose(props.onNew)}>
                  {face(kind)}{label}
                  {kind !== bot.agent && <span className="ml-auto text-xs">{translate('未割り当て')}</span>}
                </button>
              ))}
            </div>}
            {matches(settingsLabel) && <div className="border-t p-1">
              <button className={row} onClick={() => choose(props.onSettings)}>
                <Settings className="size-4" />{settingsLabel}
              </button>
            </div>}
          </div>
        </PopoverContent>
      </Popover>
      <Dialog open={confirmHome} onOpenChange={setConfirmHome}>
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>{translate('新規ホームチャットを開始しますか？')}</DialogTitle>
            <DialogDescription>{translate('{name} はソウルとメモリーを保持しますが、この会話は保持しません。', { name: bot.name })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmHome(false)}>{translate('キャンセル')}</Button>
            <Button disabled={props.mainBusy || starting} onClick={async () => {
              setStarting(true)
              try {
                if (!await props.onNewHome()) throw new Error('Home unavailable')
                setConfirmHome(false)
              } catch {
                toast.error(translate('ホームチャットを開始できません。実行中の処理と送信待ちを確認してください。'))
              } finally {
                setStarting(false)
              }
            }}>{homeLabel}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
