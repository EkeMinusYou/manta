import {
  Fragment,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Bell,
  BellOff,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  CircleAlert,
  CircleHelp,
  CirclePlay,
  CircleX,
  Clock,
  Coffee,
  Copy,
  Download,
  ExternalLink,
  FilePenLine,
  FileText,
  Folder,
  Gauge,
  Globe,
  GripVertical,
  Hand,
  Hourglass,
  House,
  Info,
  KeyRound,
  Laptop,
  ListFilter,
  ListTodo,
  Loader2,
  MessageCircleQuestionMark,
  MessageSquare,
  MessagesSquare,
  Moon,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Square,
  SquareTerminal,
  Trash2,
  UserRound,
  Users,
  Workflow,
  Wrench,
  X
} from 'lucide-react'
import { toast, Toaster } from 'sonner'
import { CodeBlock } from '@renderer/components/CodeBlock'
import { BotAvatar, parseBotAvatar } from '@renderer/components/bot-avatar'
import { BotFirstScreen } from '@renderer/components/BotFirstScreen'
import { BotPicturePicker } from '@renderer/components/BotPicturePicker'
import { LinkifiedText, LinkPeek } from '@renderer/components/LinkPeek'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { useImeEnterGestureOwnership } from '@renderer/lib/text-input/ime/ime-composition-keyboard-event'
import { applyDocumentTheme } from '@renderer/lib/document-theme'
import {
  botGroupDraftAudience,
  botGroupMentionSegments
} from '@shared/group-mentions'
import {
  appendSelectionQuote,
  formatSelectionQuote,
  replyExcerpt,
  replyQuoteOf,
  withReplyContext,
  type ReplyTarget
} from '@shared/reply-quote'
import { composerLines, type ComposerLine } from '@shared/composer-markdown'
import {
  botMemoryUpdatedRows,
  botMemoryUpdatedSummary,
  botTidyUpNoteText,
  type BotMemoryUpdatedNote,
  type BotTidyUpNote
} from '@shared/memory-notes'
import { isLongPaste, PASTED_TEXT_FILE_NAME } from '@shared/composer-paste'
import {
  arrangeBotSidebarEntries,
  botTreeWorkerWindow,
  countActiveBotSidebarFilters,
  normalizeBotSidebarView,
  BOT_SIDEBAR_SORT_CHOICES,
  type BotSidebarSignals,
  type BotSidebarView
} from '@shared/bot-sidebar-view'
import {
  dispatchChatKey,
  workerParentKey,
  type DispatchChatKnown
} from '@shared/dispatch-chat'
import { formatElapsedDuration, formatShortTimeAgo } from '@shared/short-time-ago'
import {
  usageLimitCopyText,
  usageLimitPhase,
  usageLimitWords,
  type UsageLimitAutoState
} from '@shared/usage-limit'
import {
  workerDockChipLabel,
  workerDockGlyphOf,
  workerDockGroups,
  workerDockRowState,
  workerDockRowTitle,
  workerDockSummaryOf,
  workerDockWorstGlyph,
  type WorkerDockGlyph,
  type WorkerDockWorkerView
} from '@shared/worker-dock'
import {
  formatCreditCount,
  getDisplayedUsagePercentage,
  getUsageHealthTone,
  usageBarClass,
  type UsageBarTone,
  type UsagePercentageDisplay
} from '@shared/usage-display'
import type { UpdateSnapshot } from '@shared/update-status'
import { truncateGraphemes } from '@shared/text-truncate'
import { needsYouFold } from '@shared/needs-you-fold'
import { botSetupFacts, botSetupProgress } from '@shared/bot-setup-progress'
import {
  botGroupFaces,
  BOT_GROUP_FACE_GAP,
  BOT_GROUP_FACE_SLOT
} from '@shared/group-faces'
import {
  itemWalkCanStep,
  itemWalkOf,
  itemWalkPlace,
  itemWalkStep
} from '@shared/item-walk'
import {
  botItemCommentImages,
  type BotItemCommentImage
} from '@shared/item-comment'
import {
  panelAutomationRows,
  visiblePanelAutomationRows
} from '@shared/panel-automations'
import {
  SIDEBAR_HEADER_FOLD_REVEAL_CLASS,
  SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS
} from '@shared/sidebar-header-reveal'
import {
  panelChatWorkerHits,
  panelWorkerConversationName,
  panelWorkerLabel
} from '@shared/panel-chat-search'
import {
  EMPTY_AUTOMATION_FILTER,
  automationFilterCount,
  filterAutomationRows,
  mergeScheduleRuns,
  type AutomationListFilterState
} from '@shared/automations-view'
import { Button } from '@renderer/components/ui/button'
import { ButtonKeyHint } from '@renderer/components/ui/button-key-hint'
import { isEditableTarget } from '@renderer/lib/keyboard/editable-target'
import { SecuritySurface } from '@renderer/components/ui/security-surface'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { Textarea } from '@renderer/components/ui/textarea'
import { Switch } from '@renderer/components/ui/switch'
import { Badge } from '@renderer/components/ui/badge'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@renderer/components/ui/popover'
import { BreadcrumbButton } from '@renderer/components/ui/breadcrumb-button'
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
import { isDefaultSideChatTitle, setLocale, t as translate, useLocale } from '@renderer/lib/i18n'
import {
  addOpenTab,
  cycleConversationTab,
  moveOpenTab,
  neighborAfterClose,
  parseOpenTabsRecord,
  pruneOpenTabs,
  removeOpenTab,
  sameTabRef,
  tabIdKey,
  tabUnreadKey,
  type ConversationTabId,
  type ConversationTabRef
} from '@renderer/lib/conversation-tabs'
import {
  botDraftKey,
  groupDraftKey,
  parseComposerDrafts
} from '@renderer/lib/composer-drafts'
import {
  latestPromptSuggestion,
  sentPromptsFromItems
} from '@renderer/lib/prompt-suggestion'
import type {
  AccountSummary,
  AccountUsage,
  UsageWindow,
  AgentAvailability,
  AgentKind,
  ApprovalDecision,
  BotImportCandidate,
  BotImportSource,
  BotItemDetail,
  BotItemStatus,
  BotItemView,
  BotItemsSurface,
  BotMemoryFactView,
  BotMemoryHistoryView,
  BotMemorySurface,
  BotNotifications,
  BotProposal,
  BotSummary,
  BotChatSummary,
  BotGroupSummary,
  ChatAppearance,
  ComposerCatalog,
  CreateGroupInput,
  DecisionGate,
  DispatchSummary,
  EffortOption,
  FailureInfo,
  GroupJournalLine,
  HostMcpServer,
  JournalMessage,
  LoginTarget,
  McpServerConfig,
  MemoryUpkeepView,
  ModelOption,
  OrchestrationSettings,
  PermissionChoice,
  PermissionMode,
  PermissionRule,
  PlanEntry,
  ProjectRef,
  ProjectSecretDeclaration,
  AgyAuthSummary,
  CliUpdateStatus,
  CliUpdateRunResult,
  HostIntegration,
  QuestionAnswers,
  QuestionPrompt,
  QueuedItemView,
  ScheduleInput,
  SchedulePrecheckResult,
  ScheduleRunRecord,
  ScheduleSummary,
  ScheduleTrigger,
  SessionAttachment,
  SkillSurfaceRow,
  TurnActivity,
  WorkerPlacement,
  WorkerPrompt,
  WorkerReadResult,
  WorkerSummary,
  AgentHostSettings,
  BotScheduleListing,
  BotScheduleRunListing,
  ChatBehaviorSettings,
  GlobalNotificationSettings,
  HostAppearanceSettings,
  PromptCacheSettings,
  ProxySettings,
  WorkerCleanupActivity,
  LanguageSetting
} from './types'

/**
 * A bot template the creation dialog can seed from (G14). Orca's
 * catalog (src/shared/bots/bot-template-catalog/) holds 49 templates
 * in five files; all but one declare connectors (GitHub, Linear,
 * Slack, Google) that Manta has no equivalent for by the
 * no-connector invariant, so only the connector-free one ships:
 * `unreviewed-work` (coding.ts), its schedule and mascot included.
 * Its prompt's "workspaces" wording is adapted to Manta's worker
 * dispatches/worktrees — the smallest change that keeps it true.
 */
interface BotTemplateSeed {
  id: string
  name: string
  line: string
  purpose: string
  mascot: string
  schedule: { name: string; expression: string; prompt: string }
}

/**
 * Batch S (i18n): lazy — the template's schedule name is UI copy that
 * lands as a stored automation name at apply time, so it is translated
 * in the locale active when the owner applies the template.
 */
function botTemplates(): BotTemplateSeed[] {
  return [
  {
    id: 'unreviewed-work',
    name: 'Unreviewed agent work',
    line: 'A daily list of finished agent work nobody has looked at yet.',
    purpose:
      'Lists worker dispatches whose agent finished with changes you haven’t reviewed yet. Manta already tells you when an agent is waiting on you; this covers what’s done.',
    mascot: 'mascot:K2',
    schedule: {
      name: translate('平日9時の未レビュー一覧'),
      expression: '0 9 * * 1-5',
      prompt:
        'List my owner’s worker dispatches and worktrees whose agent finished with changes that have no review yet, with the size of each diff and when it finished. Use `./manta worker list` to see the dispatches. Judge plain-folder work by activity only.'
    }
  }
  ]
}

/** One row of the chat: a message bubble, or a tool call's activity row. */
type ChatItem =
  | {
      kind: 'message'
      role: 'user' | 'assistant' | 'system'
      text: string
      /** System lines for a failed turn: the classified failure, when any. */
      failure?: FailureInfo
      /** System lines that report an error outside a classified turn failure. */
      tone?: 'error'
      /** User lines fired by a schedule: the schedule's display name. */
      scheduleName?: string
      /**
       * Lines that are a schedule run's delivered result (batch AH,
       * journal.ts's scheduleResult): an assistant line carrying the
       * run's final text, or a system line for a failed run. Always
       * its own row — history folding never merges it into a
       * neighbouring assistant bubble.
       */
      scheduleResult?: boolean
      /** User lines that are a worker-completion wake: the worker definition's name. */
      workerWakeName?: string
      /** User lines that are a bot-item wake: the item's number and title. */
      itemWakeNumber?: number
      itemWakeTitle?: string
      /** User lines that are the host's auto-continue after a usage limit reset. */
      autoContinue?: boolean
      /**
       * System lines that are a turn end's memory receipt (batch AS;
       * journal.ts's memoryUpdated): rendered as the collapsible
       * receipt row, never as a plain system line.
       */
      memoryUpdated?: BotMemoryUpdatedNote
      /**
       * System lines that are an upkeep run's tidy-up line (batch
       * AS; journal.ts's tidyUp): rendered as the quiet line whose
       * count opens the tidy-up review dialog.
       */
      tidyUp?: BotTidyUpNote
      /**
       * User lines the host itself injected (batch AC; journal.ts's
       * hostTurn): rendered as a system notice, never as an owner
       * bubble, in every transcript surface.
       */
      hostTurn?: string
      /** When the line was recorded (ISO), for the hover timestamp. */
      at?: string
      /** User lines: names of the files that rode along (batch F). */
      attachments?: string[]
      /** User lines steered into the turn already running (batch F). */
      steered?: boolean
    }
  | {
      kind: 'tool'
      id: string
      tool: string
      summary: string
      detail?: string
      state: 'running' | 'completed' | 'failed'
      open: boolean
    }
  | {
      /**
       * A worker dispatch card. The card's data lives in the dispatches
       * state (loaded from the main process's records and kept current
       * by worker events); the chat item only marks where in the
       * conversation the dispatch belongs.
       */
      kind: 'worker'
      dispatchId: string
    }

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

function systemItem(text: string, tone?: 'error'): ChatItem {
  return {
    kind: 'message',
    role: 'system',
    text,
    at: new Date().toISOString(),
    ...(tone ? { tone } : {})
  }
}

/**
 * Batch S (i18n): module-scope tables must stay lazy — `t()` at import
 * time would freeze the factory locale. Weekday labels, evaluated at
 * render time so a language switch re-renders them.
 */
function weekdayLabels(): string[] {
  return [
    translate('日'),
    translate('月'),
    translate('火'),
    translate('水'),
    translate('木'),
    translate('金'),
    translate('土')
  ]
}

/**
 * Host slash commands (batch F, D4): the commands Manta itself runs
 * for a bot chat — Orca's owned rows in its slash menu. `/side` is
 * listed so its absence is honest (it needs the conversation tree,
 * G10): invoking it says so instead of faking a side chat.
 */
/** Batch S (i18n): lazy like weekdayLabels — descriptions are UI copy. */
function hostSlashCommands(): { name: string; description: string }[] {
  return [
    { name: 'plan', description: translate('プランモードのオン / オフ') },
    { name: 'clear', description: translate('会話をクリアする（履歴はアーカイブされます）') },
    { name: 'compact', description: translate('会話を要約してコンパクトにする') },
    { name: 'fork', description: translate('会話を分岐する') },
    { name: 'side', description: translate('サイド会話を開く（続きに書いた文が最初のメッセージになります）') },
    { name: 'help', description: translate('使えるコマンドを表示する') }
  ]
}

/**
 * Agent commands the slash picker offers as pass-through inserts,
 * per provider (Orca's curated catalogs, trimmed to the commands a
 * bot chat can honestly forward): picking one inserts it into the
 * draft; the agent itself runs it when the message is sent.
 * Antigravity's come from the live session instead (its advertised
 * available_commands_update, in the composer catalog).
 */
const AGENT_SLASH_COMMANDS: Record<
  string,
  { name: string; description: string }[]
> = {
  'claude-code': [
    { name: 'init', description: 'Initialize a CLAUDE.md' },
    { name: 'review', description: 'Review the current changes' }
  ],
  codex: [
    { name: 'goal', description: 'Set or view the goal' },
    { name: 'review', description: 'Review the current changes' },
    { name: 'init', description: 'Create an AGENTS.md file' },
    { name: 'mcp', description: 'List configured MCP tools' },
    { name: 'diff', description: 'Show the working diff' },
    { name: 'status', description: 'Show session configuration and usage' }
  ],
  antigravity: []
}

/** One row of the composer's slash picker. */
interface SlashPickerItem {
  key: string
  label: string
  description?: string
  section: string
  action: { kind: 'host'; name: string } | { kind: 'insert'; text: string }
}

/** A schedule's trigger as one human line (e.g. 毎日 09:00). */
function scheduleTriggerLabel(trigger: ScheduleTrigger): string {
  switch (trigger.kind) {
    case 'interval':
      return trigger.everyMinutes % 60 === 0
        ? translate('{value}時間ごと', { value: trigger.everyMinutes / 60 })
        : translate('{everyMinutes}分ごと', { everyMinutes: trigger.everyMinutes })
    case 'daily':
      return translate('毎日 {time}', { time: trigger.time })
    case 'weekdays':
      return translate('平日 {time}', { time: trigger.time })
    case 'weekly':
      return translate('毎週{value}曜 {time}', { value: weekdayLabels()[trigger.dayOfWeek] ?? '?', time: trigger.time })
    case 'once':
      return translate('{value} に1回', { value: formatDateTime(trigger.at) })
    case 'custom':
      return translate('式： {expression}', { expression: trigger.expression })
  }
}

/** A run status as the settings list shows it. */
function scheduleStatusLabel(schedule: ScheduleSummary): string {
  switch (schedule.lastRunStatus) {
    case 'running':
      return translate('実行中')
    case 'done':
      return translate('完了')
    case 'failed':
      return translate('失敗')
    case 'cancelled':
      return translate('取り消し')
    case 'skipped-paused':
      return translate('一時停止のためスキップ')
    case 'skipped-missed':
      return translate('アプリ停止中に経過')
    default:
      return translate('未実行')
  }
}

/** A schedule's non-owner origin, marked wherever the schedule is listed. */
function scheduleOriginLabel(schedule: ScheduleSummary): string | null {
  if (schedule.origin === 'bot') return translate('Bot作成')
  if (schedule.origin === 'import') return translate('インポート')
  return null
}

/** A stored schedule back into the input shape the save path takes. */
function scheduleToInput(schedule: ScheduleSummary): ScheduleInput {
  return {
    id: schedule.id,
    name: schedule.name,
    prompt: schedule.prompt,
    trigger: schedule.trigger,
    enabled: schedule.enabled,
    ...(schedule.timezone !== undefined ? { timezone: schedule.timezone } : {}),
    ...(schedule.missedRunGraceMinutes !== undefined
      ? { missedRunGraceMinutes: schedule.missedRunGraceMinutes }
      : {}),
    ...(schedule.model !== undefined ? { model: schedule.model } : {}),
    ...(schedule.extraArgs !== undefined ? { extraArgs: schedule.extraArgs } : {}),
    ...(schedule.resultsTo !== undefined ? { resultsTo: schedule.resultsTo } : {})
  }
}

const BOT_IMPORT_APP_LABELS: Record<BotImportSource['app'], string> = {
  openclaw: 'OpenClaw',
  hermes: 'Hermes',
  openbot: 'OpenBot'
}

/**
 * A Manta bot-name suggestion from an imported bot's display name.
 * Display names are free-form (batch V), so the suggestion is the
 * name itself — trimmed and capped at the name length limit
 * (MAX_NAME_LENGTH in main/accounts.ts) — not a slugified shadow of
 * it. The folder slug is derived in main at creation.
 */
function botNameSuggestion(value: string): string {
  const name = truncateGraphemes(value.trim(), 64)
  return name || 'imported-bot'
}

/** An ISO timestamp in the reader's clock, with its date. */
function formatDateTime(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  return new Intl.DateTimeFormat('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(at)
}

/** A usage limit's reset in the reader's clock: the time alone today, else with its date. */
function formatResetAt(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const sameDay = at.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat('ja-JP', sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }
  ).format(at)
}

/**
 * The kind-specific next step inside a failed turn's notice row
 * (BENCHMARK §2, audit G8), rendered in Orca's notice anatomy: the
 * guidance copy is Manta's content; the in-row recovery action is
 * Orca's pattern. Guidance only: nothing here retries the turn or
 * switches the account — signing in again is the owner's click on the
 * button, and the account switch stays the header's manual select,
 * exactly as the copy says.
 */
function FailureGuidance(props: {
  failure: FailureInfo
  agent: AgentKind
  account: string
  /** The account as the owner names it (batch W): display label or slug. */
  accountLabel: string
  loginActive: boolean
  onLogin: () => void
}): React.JSX.Element | null {
  const { failure } = props
  switch (failure.kind) {
    case 'not_authenticated':
      return (
        <div className="failure-guidance flex flex-col items-start gap-2">
          <span>
            {translate('ログインが切れているようです。この Bot のアカウント（')}{props.accountLabel}{translate('）でログインし直してください。')}</span>
          <Button size="xs" onClick={props.onLogin} disabled={props.loginActive}>
            {props.loginActive ? translate('ログイン中…') : translate('ログインし直す')}
          </Button>
        </div>
      )
    case 'usage_limit':
      return (
        <div className="failure-guidance">
          <span>
            {translate('利用上限に達しました。')}{failure.resetsAt
              ? translate('{value} ごろリセットされます。リセット後にメッセージを送ると続けられます。', { value: formatResetAt(failure.resetsAt) })
              : translate('リセット後にメッセージを送ると続けられます。')}
            {translate('急ぐ場合は、上のアカウント切替で別のアカウントに切り替えることもできます（自動では切り替わりません）。')}</span>
        </div>
      )
    case 'rate_limit':
      return (
        <div className="failure-guidance">
          <span>
            {translate('短時間にリクエストが集中し、レート制限にかかりました。少し待ってから送り直してください。')}</span>
        </div>
      )
    case 'cli_missing':
      return (
        <div className="failure-guidance">
          <span>
            {agentLabel(props.agent)} {translate('の CLI がこのマシンに見つかりません。インストールしてから送り直してください。')}</span>
        </div>
      )
    case 'crashed':
      return (
        <div className="failure-guidance flex flex-col items-start gap-1.5">
          <span>{translate('エージェントのプロセスが異常終了しました。')}</span>
          {failure.detail && (
            <details>
              <summary className="cursor-pointer text-xs font-medium text-chat-foreground hover:underline">
                {translate('最後の出力（stderr）')}</summary>
              <pre className="scrollbar-sleek mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code text-chat-foreground">
                {failure.detail}
              </pre>
            </details>
          )}
        </div>
      )
    default:
      return null
  }
}

/** The notice-row icon + tone for a classified failure (Orca's tone mapping). */
function failureNotice(failure: FailureInfo): {
  Icon: typeof AlertCircle
  className: string
} {
  switch (failure.kind) {
    case 'usage_limit':
    case 'rate_limit':
      return { Icon: AlertTriangle, className: 'text-chat-warning' }
    case 'unknown':
      return { Icon: Info, className: 'text-chat-foreground-faint' }
    default:
      return { Icon: AlertCircle, className: 'text-destructive' }
  }
}

/**
 * Orca's gauge-max icon (its GaugeMaxIcon in the usage-limit card),
 * reused verbatim (Orca is MIT): the dial whose needle is pinned.
 */
function GaugeMaxIcon(props: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={props.className}
    >
      <path d="M3.34 19a10 10 0 1 1 17.32 0" />
      <path d="m12 14 5-5" />
      <path d="M19 6l1.5-1.5" />
    </svg>
  )
}

/**
 * Batch BB (AZ-F1): the usage-limit dock card, Orca's
 * NativeChatUsageLimitCard shape — a frame joined to the composer
 * box below it, shown while the home conversation's latest turn
 * stopped at the agent's usage limit (the failures record is the
 * trigger; the transcript's own notice for that stop is suppressed
 * while the card shows). The right slot swaps by phase: the
 * auto-continue clock tool while waiting, the Continue button once
 * the reset has passed. Orca's account-switch slot, hand-off and
 * auto-continue settings have no Manta counterpart (BENCHMARK §53)
 * and are not faked; the "…" menu carries details / copy-error /
 * cancel.
 */
function UsageLimitDockCard(props: {
  failure: FailureInfo
  agent: AgentKind
  message: string
  pendingContinue: { fireAt: string } | null
  continueCancelled: boolean
  onCancelAutoContinue: () => void
  onResumeAutoContinue: () => void
  onContinueNow: () => void
}): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  const [detailsOpen, setDetailsOpen] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const phase = usageLimitPhase(props.failure.resetsAt, now)
  const autoState: UsageLimitAutoState = props.pendingContinue
    ? 'scheduled'
    : props.continueCancelled
      ? 'cancelled'
      : 'none'
  const wordsInput = {
    phase,
    autoState,
    agentLabel: agentLabel(props.agent),
    resetsAt: props.failure.resetsAt,
    autoAt: props.pendingContinue?.fireAt,
    formatTime: formatResetAt,
    isToday: (iso: string) =>
      new Date(iso).toDateString() === new Date().toDateString(),
    t: translate
  }
  const words = usageLimitWords(wordsInput)
  const copyText = [usageLimitCopyText(wordsInput), props.message]
    .filter((part) => part.trim() !== '')
    .join('\n')
  const copyError = (): void => {
    try {
      void navigator.clipboard.writeText(copyText).then(undefined, () => {
        toast.error(translate('エラーをコピーできませんでした。'))
      })
    } catch {
      toast.error(translate('エラーをコピーできませんでした。'))
    }
  }
  return (
    <div className="usage-limit-dock -mb-2">
      <div className="rounded-t-xl border border-b-0 border-chat-composer-border bg-muted text-xs text-foreground">
        <div className="flex min-h-8 items-center gap-2 py-[5px] pr-2.5 pl-3.5">
          {phase === 'ready' ? (
            <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-500" />
          ) : (
            <GaugeMaxIcon className="size-3.5 shrink-0 text-chat-warning" />
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-semibold">{words.title}</span>
            {words.subline && (
              <span className="truncate text-muted-foreground tabular-nums">
                {words.subline}
              </span>
            )}
          </div>
          <span className="sr-only" role="status">
            {words.summary}
          </span>
          {phase === 'ready' ? (
            <button
              type="button"
              onClick={props.onContinueNow}
              title={translate('中断したところから続けるよう Agent に依頼します。上限がリセットされてから使ってください。')}
              className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              {translate('続行')}
            </button>
          ) : words.autoTool ? (
            <button
              type="button"
              aria-pressed={words.autoTool.pressed}
              aria-label={words.autoTool.label}
              title={words.autoTool.label}
              onClick={() =>
                words.autoTool?.action === 'cancel'
                  ? props.onCancelAutoContinue()
                  : props.onResumeAutoContinue()
              }
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
            >
              <Clock className="size-3.5" />
            </button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={translate('その他の操作')}
                title={translate('その他の操作')}
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
              >
                <MoreHorizontal className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {props.message && (
                <DropdownMenuItem onSelect={() => setDetailsOpen((v) => !v)}>
                  {detailsOpen
                    ? translate('詳細を非表示')
                    : translate('詳細を表示')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={copyError}>
                {translate('エラーをコピー')}
              </DropdownMenuItem>
              {words.menuCancelLabel && (
                <DropdownMenuItem onSelect={props.onCancelAutoContinue}>
                  {words.menuCancelLabel}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {detailsOpen && props.message && (
          <div className="border-t border-chat-composer-border px-3.5 py-2 break-words whitespace-pre-wrap text-muted-foreground">
            {props.message}
          </div>
        )}
      </div>
    </div>
  )
}

/** The worker dock's state mark: Orca's worst-state dot, or the running spinner. */
function WorkerDockGlyphMark(props: {
  glyph: WorkerDockGlyph
}): React.JSX.Element {
  if (props.glyph === 'running') {
    return (
      <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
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
 * action is Stop, where Orca puts it. Orca's Clear / Stop-all head
 * actions have no Manta counterpart (BENCHMARK §53) and are absent.
 */
function WorkerDock(props: {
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
  const worst = workerDockWorstGlyph(props.own, elsewhereRunning)
  return (
    <div ref={rootRef} className="worker-dock relative flex flex-col items-center">
      {props.open && (
        <div className="worker-dock-roster absolute bottom-full left-1/2 z-20 mb-2 max-h-80 w-full max-w-[36.25rem] -translate-x-1/2 overflow-y-auto rounded-xl border border-border bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] p-1.5 shadow-lg">
          <div role="list" aria-label={translate('ワーカー')}>
            {props.own.map((view) => {
              const glyph = workerDockGlyphOf(view)
              const title = workerDockRowTitle(view)
              const state = workerDockRowState(view, translate)
              return (
                <div key={view.id} className="group relative">
                  <button
                    type="button"
                    className="worker-dock-row flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => props.onOpenWorker(view.id)}
                  >
                    <span className="mt-px flex size-3.5 shrink-0 items-center justify-center">
                      <WorkerDockGlyphMark glyph={glyph} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-xs text-foreground">
                        {title}
                      </span>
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
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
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

function appendSystem(list: ChatItem[], text: string, tone?: 'error'): ChatItem[] {
  return [...list, systemItem(text, tone)]
}

/**
 * A turn that ends (or a process that exits) with a tool row still marked
 * running means the call's result never arrived; show it as failed rather
 * than spinning forever.
 */
function closeRunningTools(list: ChatItem[]): ChatItem[] {
  if (!list.some((item) => item.kind === 'tool' && item.state === 'running')) return list
  return list.map((item) =>
    item.kind === 'tool' && item.state === 'running' ? { ...item, state: 'failed' } : item
  )
}

/**
 * A journal stream as chat rows (the home history loader's mapping,
 * shared with side-chat threads in batch K): tool lines become tool
 * rows, a dispatch's lines fold into its card, the rest are messages
 * with their recorded tags.
 */
function journalToChatItems(history: JournalMessage[]): ChatItem[] {
  const items: ChatItem[] = []
  const seenDispatches = new Set<string>()
  history.forEach((entry, index) => {
    if (entry.role === 'tool') {
      items.push({
        kind: 'tool',
        id: `history-${index}`,
        tool: entry.toolName ?? 'tool',
        summary: entry.text,
        ...((entry.toolOutput ?? entry.toolInput)
          ? { detail: entry.toolOutput ?? entry.toolInput }
          : {}),
        state: entry.failed ? 'failed' : 'completed',
        open: false
      })
    } else if (entry.role === 'worker') {
      if (entry.dispatchId) {
        if (seenDispatches.has(entry.dispatchId)) return
        seenDispatches.add(entry.dispatchId)
        items.push({ kind: 'worker', dispatchId: entry.dispatchId })
      } else {
        items.push({ kind: 'message', role: 'system', text: entry.text })
      }
    } else if (
      entry.role === 'assistant' &&
      !entry.scheduleResult &&
      items.length > 0 &&
      items[items.length - 1].kind === 'message' &&
      (items[items.length - 1] as { role?: string }).role === 'assistant' &&
      !(items[items.length - 1] as { scheduleResult?: boolean }).scheduleResult
    ) {
      // Coalesce (batch R, BUG 2): consecutive assistant records of
      // one turn — segments split by a steering boundary or an
      // interleaved flush — rebuild as the ONE message the live
      // transcript showed, never one bubble per record. The live
      // view concatenates raw, so the rebuild does the same. A
      // delivered schedule result (batch AH) is never part of a
      // coalesce, in either direction: it is another conversation's
      // output landing here, not this turn's text.
      const last = items[items.length - 1]
      if (last.kind === 'message') {
        items[items.length - 1] = { ...last, text: last.text + entry.text }
      }
    } else {
      items.push({
        kind: 'message',
        role: entry.role,
        text: entry.text,
        ...(entry.at ? { at: entry.at } : {}),
        ...(entry.scheduleName ? { scheduleName: entry.scheduleName } : {}),
        ...(entry.scheduleResult ? { scheduleResult: true } : {}),
        ...(entry.workerWakeName ? { workerWakeName: entry.workerWakeName } : {}),
        ...(entry.itemWakeNumber !== undefined
          ? {
              itemWakeNumber: entry.itemWakeNumber,
              ...(entry.itemWakeTitle ? { itemWakeTitle: entry.itemWakeTitle } : {})
            }
          : {}),
        ...(entry.autoContinue ? { autoContinue: true } : {}),
        ...(entry.hostTurn ? { hostTurn: entry.hostTurn } : {}),
        ...(entry.memoryUpdated ? { memoryUpdated: entry.memoryUpdated } : {}),
        ...(entry.tidyUp ? { tidyUp: entry.tidyUp } : {}),
        ...(entry.steered ? { steered: true } : {}),
        ...(entry.attachments ? { attachments: entry.attachments } : {}),
        ...(entry.failureKind
          ? {
              failure: {
                kind: entry.failureKind,
                ...(entry.failureResetsAt ? { resetsAt: entry.failureResetsAt } : {})
              }
            }
          : {})
      })
    }
  })
  return items
}

interface PendingApproval {
  requestId: string
  toolName: string
  summary: string
  detail: string
  /** Scope label for the 常に許可 action, when the prompt offers one. */
  alwaysAllowLabel?: string
}

interface PendingQuestion {
  requestId: string
  questions: QuestionPrompt[]
}

/** One-line scope label for a stored always-allow rule. */
function permissionRuleLabel(rule: PermissionRule): string {
  return rule.ruleContent ? `${rule.toolName}: ${rule.ruleContent}` : translate('{toolName}（全体）', { toolName: rule.toolName })
}

interface LoginRun {
  target: LoginTarget
  active: boolean
  url: string | null
  /**
   * The finished run's outcome line (batch AA): the 'done' event's
   * message, kept on the run so the panel renders it persistently —
   * a gate failure (e.g. the Antigravity keychain refusal) used to
   * land only in bot chats, leaving the panel's bland "finished"
   * title as the click's only visible answer. Null while a run is
   * live or before any run finished.
   */
  message: string | null
  /** The finished run's success flag, for the outcome line's tone. */
  ok: boolean | null
}

const NEW_ACCOUNT = '__new__'

/**
 * The left sidebar's drag range and factory width (batch M). The
 * main process clamps the persisted value to the same range
 * (settings.ts SIDEBAR_WIDTH_*); the numbers are duplicated here
 * because the renderer cannot import main-process values.
 */
const SIDEBAR_WIDTH_DEFAULT = 280
const SIDEBAR_WIDTH_MIN = 200
const SIDEBAR_WIDTH_MAX = 480

function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT
  return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(width)))
}

/**
 * The drag handle on a sidebar's right edge (batch M): pointer drag
 * resizes live, the drop commits (and persists), arrow keys nudge,
 * a double-click returns to the factory width. Orca's chrome layout
 * offers the same drag on its sidebar (use-app-chrome-layout).
 */
function SidebarResizeHandle(props: {
  width: number
  onResize: (width: number) => void
  onCommit: (width: number) => void
}): React.JSX.Element {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={translate('サイドバーの幅を変える')}
      title={translate('ドラッグでサイドバーの幅を変えられます')}
      tabIndex={0}
      className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-col-resize touch-none outline-none hover:bg-primary/30 focus-visible:bg-primary/40"
      onPointerDown={(event) => {
        event.preventDefault()
        dragRef.current = { startX: event.clientX, startWidth: props.width }
        const move = (moveEvent: PointerEvent): void => {
          const drag = dragRef.current
          if (!drag) return
          props.onResize(
            clampSidebarWidth(drag.startWidth + (moveEvent.clientX - drag.startX))
          )
        }
        const up = (upEvent: PointerEvent): void => {
          const drag = dragRef.current
          dragRef.current = null
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          if (drag) {
            props.onCommit(
              clampSidebarWidth(drag.startWidth + (upEvent.clientX - drag.startX))
            )
          }
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          props.onCommit(props.width + (event.key === 'ArrowRight' ? 8 : -8))
        }
      }}
      onDoubleClick={() => props.onCommit(SIDEBAR_WIDTH_DEFAULT)}
    />
  )
}

/**
 * The right Bot panel's drag range and factory width (batch Q;
 * default aligned to Orca's 344 in batch AD — the 320 was the
 * port's w-80 inertia, AE #14). The panel was ported at a fixed
 * w-80; the QA surface loop flagged it (R6) — Orca's right sidebar
 * drags too (its layout constants hold RIGHT_SIDEBAR_MIN/MAX_WIDTH;
 * its range is 200–500, Manta keeps 240–560 for its label+value
 * rows, the recorded batch Q reason). The main process clamps the
 * persisted value to the same range (settings.ts PANEL_WIDTH_*);
 * the numbers are duplicated here, as the sidebar's are.
 */
const PANEL_WIDTH_DEFAULT = 350
const PANEL_WIDTH_MIN = 240
const PANEL_WIDTH_MAX = 560

function clampPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return PANEL_WIDTH_DEFAULT
  return Math.min(PANEL_WIDTH_MAX, Math.max(PANEL_WIDTH_MIN, Math.round(width)))
}

/**
 * The drag handle on the Bot panel's left edge (batch Q): the
 * SidebarResizeHandle's mirror — pointer drag resizes live (the
 * panel grows as the edge moves left), the drop commits (and
 * persists), arrow keys move the edge, a double-click returns to
 * the factory width.
 */
function PanelResizeHandle(props: {
  width: number
  onResize: (width: number) => void
  onCommit: (width: number) => void
}): React.JSX.Element {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={translate('パネルの幅を変える')}
      title={translate('ドラッグでパネルの幅を変えられます')}
      tabIndex={0}
      className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize touch-none outline-none hover:bg-primary/30 focus-visible:bg-primary/40"
      onPointerDown={(event) => {
        event.preventDefault()
        dragRef.current = { startX: event.clientX, startWidth: props.width }
        const move = (moveEvent: PointerEvent): void => {
          const drag = dragRef.current
          if (!drag) return
          props.onResize(
            clampPanelWidth(drag.startWidth + (drag.startX - moveEvent.clientX))
          )
        }
        const up = (upEvent: PointerEvent): void => {
          const drag = dragRef.current
          dragRef.current = null
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          if (drag) {
            props.onCommit(
              clampPanelWidth(drag.startWidth + (drag.startX - upEvent.clientX))
            )
          }
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          props.onCommit(props.width + (event.key === 'ArrowLeft' ? 8 : -8))
        }
      }}
      onDoubleClick={() => props.onCommit(PANEL_WIDTH_DEFAULT)}
    />
  )
}

function agentLabel(kind: AgentKind): string {
  switch (kind) {
    case 'claude-code':
      return 'Claude Code'
    case 'codex':
      return 'Codex'
    case 'antigravity':
      return 'Antigravity'
  }
}

/** The three agent CLIs, in picker order. */
const AGENT_KINDS: AgentKind[] = ['claude-code', 'codex', 'antigravity']

/**
 * The permission model (main's permission-modes.ts, Orca's four
 * modes): picker order runs from least to most access. Codex offers
 * no accept-edits — a saved accept-edits falls back to ask there.
 */
const PERMISSION_MODES: PermissionMode[] = ['ask', 'accept-edits', 'auto', 'full-access']

function supportedPermissionModes(agent: AgentKind): PermissionMode[] {
  return agent === 'codex'
    ? PERMISSION_MODES.filter((mode) => mode !== 'accept-edits')
    : PERMISSION_MODES
}

/** Orca's mode labels (native-chat-permission-mode-labels.ts). */
const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  ask: 'Ask for approval',
  'accept-edits': 'Accept edits',
  auto: 'Approve for me',
  'full-access': 'Full access'
}

/** One-line explanations under the labels, in the pickers and settings rows. */
function permissionModeDescriptions(): Record<PermissionMode, string> {
  return {
    ask: translate('編集やコマンドの前に確認します'),
    'accept-edits': translate('ファイル編集は自動で許可し、それ以外は確認します'),
    auto: translate('承認リクエストをエージェント側のレビューで自動判断します'),
    'full-access': translate('確認なしで全て許可します')
  }
}

const PERMISSION_MODE_ICONS: Record<
  PermissionMode,
  React.ComponentType<{ className?: string }>
> = {
  ask: Hand,
  'accept-edits': FilePenLine,
  auto: ShieldCheck,
  'full-access': ShieldAlert
}

/** The label of a stored permission choice (a bot record's, or a conversation's). */
function permissionChoiceLabel(choice: PermissionChoice, agent: AgentKind): string {
  void agent
  return choice === 'own' ? translate('チャットの既定と同じ') : PERMISSION_MODE_LABELS[choice]
}

/**
 * The name prefilled into the settings add-account form: the same
 * base + suffix rule main allocates by (accounts.ts
 * allocateAccountName — claude / codex / antigravity, then -2, -3,
 * ...), computed here from the loaded account list. It is only a
 * suggestion in an editable field; main's allocation is the authority
 * on the bot-creation path, which never shows a name field at all.
 */
function suggestedAccountName(provider: AgentKind, taken: string[]): string {
  const base = provider === 'claude-code' ? 'claude' : provider
  if (!taken.includes(base)) return base
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`
    if (!taken.includes(candidate)) return candidate
  }
}

function loginKeyOf(target: LoginTarget): string {
  return `${target.provider}/${target.name}`
}

/**
 * The sign-in panel, on Orca's anatomy (CodexLoginLinkNotice +
 * HostAccountSignInPrompt + the Antigravity paste-code panel): a
 * status line, the sign-in URL as a mono chip with copy/open actions,
 * and a paste-code form while the flow is live. All three providers
 * run the same pipe-based flow (the CLI prints its URL and reads the
 * pasted code from stdin), so one panel serves every provider — there
 * is no embedded terminal. The run's outcome lands in the chat as a
 * system line, as it always has, and — batch AA — also stays on the
 * run itself, rendered under the title until the panel is dismissed
 * or a new run starts: a refusal that only appears in another bot's
 * chat reads, from Settings, as a click that did nothing.
 */
/**
 * The Antigravity sign-in alternatives (batch L, F9): beside the
 * Google browser flow, an account can sign in with a Gemini API key
 * (sealed by the OS keyring in main — the key is typed here once and
 * never shown back) or through Google Agent Platform, which reads
 * this Mac's ADC file. The method is a property of the account.
 */
function AgyAuthEditor(props: {
  target: LoginTarget
  onChanged?: () => void
}): React.JSX.Element {
  const { target } = props
  const [summary, setSummary] = useState<AgyAuthSummary | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [project, setProject] = useState('')
  const [location, setLocation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const accounts = await window.manta.listAccounts()
    const account = accounts.find(
      (entry) => entry.provider === target.provider && entry.name === target.name
    )
    const found = account?.agyAuthSummary ?? null
    setSummary(
      found ?? { method: 'google', hasSavedKey: false, adcPresent: false }
    )
    setProject(found?.gcpProject ?? '')
    setLocation(found?.gcpLocation ?? '')
  }, [target.provider, target.name])

  useEffect(() => {
    void load().catch(() => undefined)
  }, [load])

  const apply = async (run: () => Promise<AgyAuthSummary | null>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const next = await run()
      if (next) setSummary(next)
      props.onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (!summary) return <></>
  const method = summary.method
  return (
    <div className="space-y-2 border-t border-border/50 pt-2">
      <p className="text-xs font-medium text-foreground">{translate('サインイン方法')}</p>
      <div className="space-y-1">
        {(
          [
            { value: 'google', label: translate('Google でサインイン（上のフロー）') },
            { value: 'gemini-api-key', label: translate('Gemini API キー') },
            { value: 'agent-platform', label: translate('Google Agent Platform（ADC）') }
          ] as const
        ).map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
          >
            <input
              type="radio"
              name={`agy-auth-${target.name}`}
              checked={method === option.value}
              disabled={busy}
              onChange={() =>
                void apply(() =>
                  window.manta.setAgyAuth(target, { method: option.value })
                )
              }
            />
            {option.label}
          </label>
        ))}
      </div>
      {method === 'gemini-api-key' && (
        <div className="space-y-1.5">
          {summary.hasSavedKey ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {translate('API キーは保存済みです（キーチェーンで保護されています）')}</span>
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                disabled={busy}
                onClick={() =>
                  void apply(() => window.manta.clearAgyApiKey(target))
                }
              >
                {translate('削除')}</Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Input
                className="h-8 flex-1"
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder={translate('Gemini API キーを貼り付け')}
                autoComplete="off"
                spellCheck={false}
              />
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                disabled={busy || !keyInput.trim()}
                onClick={() =>
                  void apply(async () => {
                    const next = await window.manta.setAgyApiKey(target, keyInput)
                    setKeyInput('')
                    return next
                  })
                }
              >
                {translate('保存')}</Button>
            </div>
          )}
          <p className="text-2xs leading-4 text-muted-foreground">
            {translate("キーはこの Mac のキーチェーンで暗号化して保存され、起動時に GEMINI_API_KEY\n            としてだけ渡されます。")}</p>
        </div>
      )}
      {method === 'agent-platform' && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Input
              className="h-8 flex-1"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              placeholder={translate('Google Cloud プロジェクト（任意）')}
              autoComplete="off"
              spellCheck={false}
            />
            <Input
              className="h-8 w-32"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder={translate('場所（global）')}
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              disabled={busy}
              onClick={() =>
                void apply(() =>
                  window.manta.setAgyAuth(target, {
                    method: 'agent-platform',
                    gcpProject: project.trim() || undefined,
                    gcpLocation: location.trim() || undefined
                  })
                )
              }
            >
              {translate('保存')}</Button>
          </div>
          <p className="text-2xs leading-4 text-muted-foreground">
            {summary.adcPresent
              ? translate('この Mac の ADC（application_default_credentials.json）を使います。')
              : translate('この Mac に ADC が見つかりません。gcloud auth application-default login で用意してください。')}
            {translate('プロジェクト・場所を空にすると ADC と gcloud の設定から解決します。')}</p>
        </div>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

/**
 * One registered project's environment editor (batch L, F8): literal
 * env values, and secret declarations whose values live in the macOS
 * Keychain (only the declaration is stored — a value is never typed
 * or shown here). Saved through the bot's project list.
 */
function ProjectEnvEditor(props: {
  project: ProjectRef
  onSave: (
    env: Record<string, string>,
    secrets: ProjectSecretDeclaration[]
  ) => Promise<void>
}): React.JSX.Element {
  const { project } = props
  const [open, setOpen] = useState(false)
  const [envRows, setEnvRows] = useState<Array<{ name: string; value: string }>>([])
  const [secretRows, setSecretRows] = useState<ProjectSecretDeclaration[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setEnvRows(
      Object.entries(project.env ?? {}).map(([name, value]) => ({ name, value }))
    )
    setSecretRows((project.secrets ?? []).map((secret) => ({ ...secret })))
  }, [project])

  const envCount =
    Object.keys(project.env ?? {}).length + (project.secrets?.length ?? 0)
  if (!open) {
    return (
      <div data-settings-row="" className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div data-slot="label" className="truncate font-medium">
            {project.name} {translate('の環境変数')}</div>
          <p className="truncate text-xs text-muted-foreground">
            {translate('ワーカーの実行時に渡す環境変数とシークレット')}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => setOpen(true)}
          >
            {translate('編集')}{envCount > 0 ? translate('（{envCount}）', { envCount: envCount }) : ''}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div data-settings-row="" className="space-y-2">
      <p className="text-xs leading-relaxed text-muted-foreground">
        {translate("ワーカーの実行時にだけ渡されます。シークレットの値は macOS\n        キーチェーンから実行時に読まれ、記録やログには残りません。")}</p>
      {envRows.map((row, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            className="h-8 w-44"
            value={row.name}
            placeholder="NAME"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setEnvRows((rows) =>
                rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r))
              )
            }
          />
          <Input
            className="h-8 flex-1"
            value={row.value}
            placeholder={translate('値')}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setEnvRows((rows) =>
                rows.map((r, i) => (i === index ? { ...r, value: e.target.value } : r))
              )
            }
          />
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() =>
              setEnvRows((rows) => rows.filter((_, i) => i !== index))
            }
          >
            {translate('削除')}</Button>
        </div>
      ))}
      <Button
        size="xs"
        variant="ghost"
        className="text-muted-foreground"
        onClick={() => setEnvRows((rows) => [...rows, { name: '', value: '' }])}
      >
        {translate('環境変数を追加')}</Button>
      {secretRows.map((row, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 w-44"
            value={row.name}
            placeholder="NAME"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setSecretRows((rows) =>
                rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r))
              )
            }
          />
          <Input
            className="h-8 flex-1"
            value={row.keychainService}
            placeholder={translate('キーチェーンのサービス名')}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setSecretRows((rows) =>
                rows.map((r, i) =>
                  i === index ? { ...r, keychainService: e.target.value } : r
                )
              )
            }
          />
          <Input
            className="h-8 w-36"
            value={row.keychainAccount ?? ''}
            placeholder={translate('アカウント（任意）')}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              setSecretRows((rows) =>
                rows.map((r, i) =>
                  i === index
                    ? { ...r, keychainAccount: e.target.value || undefined }
                    : r
                )
              )
            }
          />
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={row.required ?? false}
              onChange={(e) =>
                setSecretRows((rows) =>
                  rows.map((r, i) =>
                    i === index ? { ...r, required: e.target.checked } : r
                  )
                )
              }
            />
            {translate('必須')}</label>
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() =>
              setSecretRows((rows) => rows.filter((_, i) => i !== index))
            }
          >
            {translate('削除')}</Button>
        </div>
      ))}
      <Button
        size="xs"
        variant="ghost"
        className="text-muted-foreground"
        onClick={() =>
          setSecretRows((rows) => [...rows, { name: '', keychainService: '' }])
        }
      >
        {translate('シークレットを追加')}</Button>
      <div className="flex items-center gap-2 pt-1">
        <Button
          size="xs"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            const env: Record<string, string> = {}
            for (const row of envRows) {
              if (row.name.trim()) env[row.name.trim()] = row.value
            }
            void props
              .onSave(
                env,
                secretRows.filter((row) => row.name.trim() && row.keychainService.trim())
              )
              .finally(() => {
                setBusy(false)
                setOpen(false)
              })
          }}
        >
          {translate('保存')}</Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => setOpen(false)}
        >
          {translate('閉じる')}</Button>
      </div>
    </div>
  )
}

/**
 * The ホスト settings page (batch L, F4/F5): keep-awake mode, and the
 * agent CLIs' update state with their real update actions. Orca
 * surfaces both under its host settings; the update run goes through
 * each CLI's own update verb in main.
 */
const DISMISSED_UPDATE_KEY = 'manta.updates.dismissedVersion'

/**
 * The app-update surface (batch AI, D3 — Orca's UpdateCard shape at
 * Manta's scale): a dismissible card, bottom-left, that appears
 * when a new version is available or downloaded. Dismissal is per
 * version (Orca's dismissedUpdateVersion). Installing is the
 * owner's click only — the card never restarts the app by itself.
 */
function AppUpdateCard(): React.JSX.Element | null {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(DISMISSED_UPDATE_KEY)
    } catch {
      return null
    }
  })
  useEffect(() => {
    void window.manta
      .getUpdateStatus()
      .then(setSnapshot)
      .catch(() => undefined)
    return window.manta.onUpdateStatus(setSnapshot)
  }, [])
  const status = snapshot?.status
  if (!snapshot?.supported || !status) {
    return null
  }
  if (status.state !== 'available' && status.state !== 'downloading' && status.state !== 'downloaded') {
    return null
  }
  if (dismissed === status.version) {
    return null
  }
  const dismiss = (): void => {
    setDismissed(status.version)
    try {
      window.localStorage.setItem(DISMISSED_UPDATE_KEY, status.version)
    } catch {
      // Dismissal is a nicety; a storage failure just shows the card again.
    }
  }
  return (
    <div className="update-card fixed bottom-14 left-3 z-50 w-80 rounded-xl border border-floating-border bg-floating-surface p-3.5 shadow-[0_16px_36px_rgba(0,0,0,0.24)] backdrop-blur-2xl">
      <div className="flex items-start gap-2">
        <Download className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-foreground">
            {status.state === 'downloaded'
              ? translate('Manta {version} の準備ができました。再起動してインストールします。', {
                  version: status.version
                })
              : status.state === 'downloading'
                ? translate('Manta {version} をダウンロード中… {percent}%', {
                    version: status.version,
                    percent: status.percent
                  })
                : translate('Manta {version} が利用可能です', { version: status.version })}
          </p>
          <div className="mt-2 flex items-center gap-2">
            {status.state === 'downloaded' && (
              <Button
                size="xs"
                onClick={() => void window.manta.installAppUpdate()}
              >
                {translate('再起動してインストール')}</Button>
            )}
            <Button size="xs" variant="ghost" onClick={dismiss}>
              {translate('あとで')}</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * The Settings → Manta について updates group (batch AI, D3):
 * current version, live status, a manual check, and the install
 * action once a download is waiting. Mirrors the card's state —
 * both read the same main-owned snapshot.
 */
function AppUpdateSettingsGroup(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<UpdateSnapshot | null>(null)
  useEffect(() => {
    void window.manta
      .getUpdateStatus()
      .then(setSnapshot)
      .catch(() => undefined)
    return window.manta.onUpdateStatus(setSnapshot)
  }, [])
  const status = snapshot?.status
  const statusText = !snapshot?.supported
    ? translate('このビルドではアップデートは有効ではありません')
    : !status || status.state === 'idle'
      ? translate('最新の状態です')
      : status.state === 'checking'
        ? translate('確認中…')
        : status.state === 'available'
          ? translate('Manta {version} が利用可能です', { version: status.version })
          : status.state === 'downloading'
            ? translate('Manta {version} をダウンロード中… {percent}%', {
                version: status.version,
                percent: status.percent
              })
            : status.state === 'downloaded'
              ? translate('Manta {version} の準備ができました。再起動してインストールします。', {
                  version: status.version
                })
              : status.state === 'not-available'
                ? translate('最新の状態です')
                : translate('アップデートを確認できませんでした')
  return (
    <SettingsGroup
      title={translate('アップデート')}
      description={translate('新しいバージョンは自動で確認され、ダウンロードされます。インストールは再起動が必要で、あなたの操作でのみ行われます。')}
    >
      <SettingsRow label={translate('現在のバージョン')} description={statusText}>
        <span className="flex items-center gap-2">
          <span className="text-[13px] text-muted-foreground">{window.manta.version}</span>
          {status?.state === 'downloaded' ? (
            <Button size="xs" onClick={() => void window.manta.installAppUpdate()}>
              {translate('再起動してインストール')}</Button>
          ) : (
            <Button
              size="xs"
              variant="secondary"
              disabled={!snapshot?.supported || status?.state === 'checking'}
              onClick={() => void window.manta.checkForAppUpdate().then(setSnapshot)}
            >
              {translate('アップデートを確認')}</Button>
          )}
        </span>
      </SettingsRow>
    </SettingsGroup>
  )
}

function HostIntegrationPage(): React.JSX.Element {
  const [integration, setIntegration] = useState<HostIntegration | null>(null)
  const [updates, setUpdates] = useState<CliUpdateStatus[] | null>(null)
  const [running, setRunning] = useState<AgentKind | null>(null)
  const [results, setResults] = useState<Partial<Record<AgentKind, CliUpdateRunResult>>>(
    {}
  )

  const loadUpdates = useCallback(async (): Promise<void> => {
    const statuses = await window.manta.checkCliUpdates()
    setUpdates(statuses)
  }, [])

  useEffect(() => {
    void window.manta
      .getHostIntegration()
      .then(setIntegration)
      .catch(() => undefined)
    void loadUpdates().catch(() => undefined)
  }, [loadUpdates])

  const runUpdate = async (kind: AgentKind): Promise<void> => {
    setRunning(kind)
    try {
      const result = await window.manta.runCliUpdate(kind)
      setResults((prev) => ({ ...prev, [kind]: result }))
      await loadUpdates()
    } finally {
      setRunning(null)
    }
  }

  return (
    <SettingsSection
      title={translate('この Mac')}
      description={translate('この Mac で Manta がどう動くかの設定です。Bot の到達可能性はこの Mac が起きているかどうかにかかっています。')}
    >
      <SettingsGroup title={translate('スリープ')} description={translate('エージェントが作業している間、Mac を起こし続けます。')}>
        <SettingsRow
          label={translate('スリープ防止')}
          description={
            integration?.keepAwakeActive ? translate('現在スリープを防止しています') : translate('現在は防止していません')
          }
        >
          <FormSelect
            className="w-52"
            value={integration?.computerAwakeMode ?? 'off'}
            onValueChange={(value) => {
              void window.manta
                .setComputerAwakeMode(value as HostIntegration['computerAwakeMode'])
                .then(setIntegration)
                .catch(() => undefined)
            }}
            options={[
              { value: 'off', label: translate('しない') },
              { value: 'auto', label: translate('エージェントの作業中だけ') },
              { value: 'on', label: translate('常に（アプリ起動中）') }
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={translate('エージェント CLI の更新')}
        description={translate('各 CLI の最新リリースを確認し、更新はその CLI 自身の更新手順で実行します。')}
      >
        <SettingsRow label={translate('更新を確認する')}>
          <Switch
            checked={integration?.cliUpdateChecks ?? true}
            onCheckedChange={(checked) => {
              void window.manta
                .setCliUpdateChecks(checked)
                .then((next) => {
                  setIntegration(next)
                  if (checked) void loadUpdates().catch(() => undefined)
                  else setUpdates([])
                })
                .catch(() => undefined)
            }}
            aria-label={translate('更新を確認する')}
          />
        </SettingsRow>
        {(updates ?? []).map((status) => {
          const result = results[status.kind]
          return (
            <SettingsRow
              key={status.kind}
              label={agentLabel(status.kind)}
              description={
                status.installed
                  ? translate('インストール済み {installed}{value}{value2}', { installed: status.installed, value: status.latest ? translate(' · 最新 {latest}', { latest: status.latest }) : '', value2: result ? ` · ${result.ok ? translate('更新しました（{version}）', { version: result.version ?? '' }) : result.output}` : '' })
                  : translate('この Mac では見つかりません')
              }
            >
              {status.updateAvailable && status.plan?.runnable && (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={running !== null}
                  onClick={() => void runUpdate(status.kind)}
                >
                  {running === status.kind ? translate('更新中…') : translate('更新する')}
                </Button>
              )}
              {status.updateAvailable && status.plan && !status.plan.runnable && (
                <span className="font-mono text-xs text-muted-foreground">
                  {status.plan.command}
                </span>
              )}
            </SettingsRow>
          )
        })}
        {updates !== null && updates.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {translate('更新の確認がオフになっています。')}</p>
        )}
      </SettingsGroup>
      <SettingsGroup
        title={translate('エージェントの既定')}
        description={translate('プロバイダごとの CLI の上書き、既定の引数と環境変数、無効化です。セッション・ワーカー・モデル確認・ログインのすべての起動に適用されます。')}
      >
        <AgentHostSettingsBlock kind="claude-code" />
        <AgentHostSettingsBlock kind="codex" />
        <AgentHostSettingsBlock kind="antigravity" />
      </SettingsGroup>
      <BotsMasterGroup />
      <ProxySettingsGroup />
    </SettingsSection>
  )
}

/**
 * The Bots master rows on the host page (batch R): the whole-app
 * switch that stands every bot down, the default agent for new
 * bots, and the host default for the idle stop (each bot can
 * override it in its own settings).
 */
function BotsMasterGroup(): React.JSX.Element {
  const [botsEnabled, setBotsEnabledState] = useState<boolean | null>(null)
  const [defaultAgent, setDefaultAgentState] = useState<string>('claude-code')
  const [idleDefault, setIdleDefaultState] = useState<number | null>(null)
  useEffect(() => {
    void window.manta.getBotsEnabled().then(setBotsEnabledState).catch(() => undefined)
    void window.manta
      .getDefaultAgent()
      .then((value) => setDefaultAgentState(value ?? 'claude-code'))
      .catch(() => undefined)
    void window.manta.getIdleStopMinutes().then(setIdleDefaultState).catch(() => undefined)
  }, [])
  return (
    <SettingsGroup
      title={translate('ボット全体')}
      description={translate('すべての Bot に効く開閉と既定値です。')}
    >
      <SettingsRow
        label={translate('ボットを有効にする')}
        description={translate('オフにすると、すべての Bot の会話・ワーカー・スケジュールが止まります（データは残ります）')}
      >
        <Switch
          checked={botsEnabled ?? true}
          onCheckedChange={(checked) => {
            setBotsEnabledState(checked)
            void window.manta.setBotsEnabled(checked).then(setBotsEnabledState)
          }}
          aria-label={translate('ボットを有効にする')}
        />
      </SettingsRow>
      <SettingsRow
        label={translate('新規ボットの既定のエージェント')}
        description={translate('Bot の追加画面で最初に選ばれるエージェントです')}
      >
        <FormSelect
          className="w-44"
          value={defaultAgent}
          onValueChange={(value) => {
            setDefaultAgentState(value)
            void window.manta.setDefaultAgent(value as AgentKind)
          }}
          options={AGENT_KINDS.map((kind) => ({
            value: kind,
            label: agentLabel(kind)
          }))}
        />
      </SettingsRow>
      <SettingsRow
        label={translate('アイドル時の自動停止（既定）')}
        description={translate('操作のないセッションを自動で止めるまでの時間です。Bot ごとに上書きできます。実行中のターンは止めません')}
      >
        <FormSelect
          className="w-44"
          value={String(idleDefault ?? 30)}
          onValueChange={(value) => {
            const minutes = Number(value)
            setIdleDefaultState(minutes)
            void window.manta.setIdleStopMinutes(minutes)
          }}
          options={[
            { value: '0', label: translate('しない') },
            { value: '15', label: translate('15分') },
            { value: '30', label: translate('30分') },
            { value: '60', label: translate('1時間') },
            { value: '120', label: translate('2時間') },
            { value: '240', label: translate('4時間') }
          ]}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

/**
 * The connection rows on the host page (batch R; Orca's §21):
 * the HTTP proxy the agent processes inherit, and the HTTP/1.1
 * compatibility mode for networks whose HTTP/2 path misbehaves.
 */
function ProxySettingsGroup(): React.JSX.Element {
  const [proxy, setProxyState] = useState<ProxySettings | null>(null)
  const [url, setUrl] = useState('')
  const [bypass, setBypass] = useState('')
  const [http1, setHttp1] = useState(false)
  useEffect(() => {
    void window.manta
      .getProxySettings()
      .then((value) => {
        setProxyState(value)
        setUrl(value.url)
        setBypass(value.bypass)
      })
      .catch(() => undefined)
    void window.manta.getHttp1Compatibility().then(setHttp1).catch(() => undefined)
  }, [])
  return (
    <SettingsGroup
      title={translate('接続')}
      description={translate('エージェントのプロセスが使うネットワーク設定です。')}
    >
      <SettingsRow label={translate('HTTP プロキシ')} description={translate('http_proxy / https_proxy として渡されます（空欄 = なし）')}>
        <Input
          className="w-64"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="http://proxy.example:8080"
        />
        <Button
          size="xs"
          variant="secondary"
          disabled={proxy === null || url.trim() === proxy.url}
          onClick={() =>
            void window.manta.setProxySettings({ url: url.trim() }).then(setProxyState)
          }
        >
          {translate('保存')}</Button>
      </SettingsRow>
      <SettingsRow label={translate('プロキシを使わないホスト')} description={translate('no_proxy として渡されます（カンマ区切り）')}>
        <Input
          className="w-64"
          value={bypass}
          onChange={(e) => setBypass(e.target.value)}
          placeholder="localhost, 127.0.0.1"
        />
        <Button
          size="xs"
          variant="secondary"
          disabled={proxy === null || bypass.trim() === proxy.bypass}
          onClick={() =>
            void window.manta.setProxySettings({ bypass: bypass.trim() }).then(setProxyState)
          }
        >
          {translate('保存')}</Button>
      </SettingsRow>
      <SettingsRow
        label={translate('HTTP/1.1 互換モード')}
        description={translate('HTTP/2 を無効にします。変更はアプリの再起動後に効きます')}
      >
        <Switch
          checked={http1}
          onCheckedChange={(checked) => {
            setHttp1(checked)
            void window.manta.setHttp1Compatibility(checked)
          }}
          aria-label={translate('HTTP/1.1 互換モード')}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

function LoginPanel(props: {
  run: LoginRun
  code: string
  onCodeChange: (value: string) => void
  onSend: (target: LoginTarget) => void
  onCancel: (target: LoginTarget) => void
  onDismiss: (target: LoginTarget) => void
}): React.JSX.Element {
  const { run } = props
  const target = run.target
  const [copied, setCopied] = useState(false)

  const copyUrl = (): void => {
    if (!run.url) return
    void navigator.clipboard
      .writeText(run.url)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => {
        // Clipboard access can fail in a background window; the URL
        // stays visible in the chip for a manual copy.
      })
  }

  return (
    <div
      className="login-panel space-y-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2"
      data-login-panel={loginKeyOf(target)}
      tabIndex={-1}
    >
      <div className="flex items-start justify-between gap-2">
        <p
          role="status"
          className="login-panel-title flex min-w-0 items-center gap-1.5 pt-0.5 text-xs text-muted-foreground"
        >
          {run.active && <Loader2 className="size-3 shrink-0 animate-spin" />}
          <span className="min-w-0">
            {run.active
              ? translate('ログイン中（{value} / {name}）… ブラウザでサインインしてください', { value: agentLabel(target.provider), name: target.name })
              : translate('ログインは終了しました（{value} / {name}）', { value: agentLabel(target.provider), name: target.name })}
          </span>
        </p>
        {run.active ? (
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            onClick={() => props.onCancel(target)}
          >
            <X />
            {translate('キャンセル')}</Button>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            onClick={() => props.onDismiss(target)}
          >
            <X />
            {translate('閉じる')}</Button>
        )}
      </div>
      {!run.active && run.message && (
        <p
          role="alert"
          className={
            run.ok
              ? 'login-panel-outcome text-xs text-muted-foreground'
              : 'login-panel-outcome text-xs text-destructive'
          }
        >
          {run.message}
        </p>
      )}
      {run.url && (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 font-mono text-[11px] text-foreground/80">
            {run.url}
          </span>
          <Button size="xs" variant="outline" className="shrink-0" onClick={copyUrl}>
            {copied ? <Check /> : <Copy />}
            {copied ? translate('コピーしました') : translate('リンクをコピー')}
          </Button>
          <Button size="xs" variant="ghost" className="shrink-0" asChild>
            <a href={run.url} target="_blank" rel="noreferrer">
              <ExternalLink />
              {translate('開く')}</a>
          </Button>
        </div>
      )}
      {run.active && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            props.onSend(target)
          }}
        >
          <p className="pb-1.5 text-xs text-muted-foreground">
            {translate('サインイン後にページにコードが表示されたら、ここに貼り付けてください。')}</p>
          <div className="flex items-center gap-2">
            <Input
              className="h-8 flex-1"
              value={props.code}
              onChange={(e) => props.onCodeChange(e.target.value)}
              placeholder={translate('コードを貼り付け')}
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              className="min-w-20 shrink-0"
              disabled={!props.code.trim()}
            >
              {translate('続ける')}</Button>
          </div>
        </form>
      )}
      {target.provider === 'antigravity' && <AgyAuthEditor target={target} />}
    </div>
  )
}

/**
 * Assistant replies render as Markdown (react-markdown + remark-gfm, the
 * same stack Orca uses). Raw HTML in the reply is never rendered as HTML
 * and link URLs go through react-markdown's protocol sanitization, so an
 * agent's output cannot inject markup into the window; links open
 * externally like the login panel's.
 */
/**
 * The chat behaviour settings, shared with every transcript surface
 * through context (batch R): the fallback below mirrors main's
 * defaults for the moment before the stored settings load; App
 * provides the loaded value.
 */
const DEFAULT_CHAT_BEHAVIOR: ChatBehaviorSettings = {
  inheritShellEnvironment: true,
  shellEnvAllowlist: [],
  scrollToLatestOnSend: true,
  markNewMessages: true,
  autoNameChats: true,
  composerSpellcheck: false,
  composerMarkdown: true,
  inlineVisuals: true,
  linkPreviews: true,
  turnActivityDisplay: 'full',
  confirmCloseRunningConversation: true,
  confirmDeleteAutomation: true,
  confirmDeleteChat: true
}

const ChatBehaviorContext = createContext<ChatBehaviorSettings>(DEFAULT_CHAT_BEHAVIOR)

/**
 * The usage percentage display mode (batch AQ; Orca's
 * `usagePercentageDisplay`): every usage surface — the bottom
 * strip, its popover, the header account menu's line, Settings →
 * Accounts — renders a window's percent through this one choice,
 * 'used' or 'remaining'. The value is a host setting (settings.ts);
 * App owns it and provides it here. Reads always yield USED
 * percent; only the rendering turns (shared/usage-display), and
 * health tones always follow the used percent.
 */
const UsageDisplayContext = createContext<{
  display: UsagePercentageDisplay
  onChangeDisplay: (mode: UsagePercentageDisplay) => void
}>({ display: 'used', onChangeDisplay: () => {} })

/**
 * Find in chat (batch R; Orca's §24 page search): Cmd+F opens a bar
 * over the conversation; matches are counted over the rows' text,
 * Enter / Shift+Enter (or the bar's buttons) walk them with
 * wrap-around, and the current row is ringed and scrolled into view.
 * Matching is row-level — a transcript row is the unit the owner
 * reads — and the same hook serves the main, side and group
 * transcripts. `enabled` keeps one bar per frontmost surface: only
 * the surface the owner is looking at answers Cmd+F.
 */
interface FindInChat {
  open: boolean
  setOpen: (open: boolean) => void
  query: string
  setQuery: (query: string) => void
  matchCount: number
  /** 0-based position within the matches, -1 while there are none. */
  current: number
  /** The row index of the current match, or null. */
  currentRow: number | null
  next: () => void
  prev: () => void
}

function useFindInChat(texts: readonly string[], enabled: boolean): FindInChat {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const needle = query.trim().toLowerCase()
  const matches: number[] = []
  if (needle) {
    texts.forEach((text, row) => {
      if (text.toLowerCase().includes(needle)) matches.push(row)
    })
  }
  const current = matches.length === 0 ? -1 : Math.min(index, matches.length - 1)
  const currentRow = current === -1 ? null : matches[current]
  useEffect(() => {
    if (!enabled) return
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
  useEffect(() => {
    if (!open || currentRow === null) return
    const row = document.querySelector('[data-find-current="true"]')
    row?.scrollIntoView({ block: 'center' })
  }, [open, currentRow, query])
  const step = (delta: number): void => {
    if (matches.length === 0) return
    setIndex(((current + delta) % matches.length + matches.length) % matches.length)
  }
  return {
    open,
    setOpen,
    query,
    setQuery: (value) => {
      setQuery(value)
      setIndex(0)
    },
    matchCount: matches.length,
    current,
    currentRow,
    next: () => step(1),
    prev: () => step(-1)
  }
}

/** The find bar itself, pinned over a transcript's top-right. */
function FindBar(props: { find: FindInChat }): React.JSX.Element {
  const { find } = props
  return (
    <div className="find-bar absolute top-12 right-3 z-20 flex items-center gap-1.5 rounded-lg border border-border bg-popover px-2 py-1.5 shadow-md">
      <Search className="size-3.5 text-muted-foreground" />
      <input
        autoFocus
        value={find.query}
        onChange={(event) => find.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            if (event.shiftKey) find.prev()
            else find.next()
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            find.setOpen(false)
          }
        }}
        placeholder={translate('会話内を検索')}
        aria-label={translate('会話内を検索')}
        className="w-44 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
      />
      <span className="min-w-10 text-center text-xs text-muted-foreground">
        {find.query.trim()
          ? find.matchCount === 0
            ? translate('0 件')
            : `${find.current + 1} / ${find.matchCount}`
          : ''}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={find.prev}
        disabled={find.matchCount === 0}
        aria-label={translate('前の一致')}
      >
        <ArrowUp />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={find.next}
        disabled={find.matchCount === 0}
        aria-label={translate('次の一致')}
      >
        <ArrowDown />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={() => find.setOpen(false)}
        aria-label={translate('検索を閉じる')}
      >
        <X />
      </Button>
    </div>
  )
}

/** The ring a find-current row carries (shared by the three transcripts). */
function findRowClass(current: boolean): string | undefined {
  return current ? 'rounded-lg ring-2 ring-primary/60' : undefined
}

/**
 * The composer's Markdown input rules (batch R; Orca's §4
 * `composerMarkdown`): Cmd+B / Cmd+I wrap the selection in ** / *,
 * and Enter inside a list line continues the list (an empty list
 * line ends it). Returns true when the key was consumed — the
 * caller then skips its own Enter handling (the send). Callers gate
 * on the setting and on IME composition, as their handlers do.
 */
function applyComposerMarkdownKey(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  setValue: (next: string) => void
): boolean {
  const el = event.currentTarget
  const start = el.selectionStart ?? value.length
  const end = el.selectionEnd ?? start
  if ((event.metaKey || event.ctrlKey) && (event.key === 'b' || event.key === 'i')) {
    event.preventDefault()
    const marker = event.key === 'b' ? '**' : '*'
    setValue(
      value.slice(0, start) + marker + value.slice(start, end) + marker + value.slice(end)
    )
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + marker.length, end + marker.length)
    })
    return true
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1
    const line = value.slice(lineStart, start)
    const listMatch = /^(\s*)([-*]|\d+\.)(\s+)(.*)$/.exec(line)
    if (listMatch) {
      event.preventDefault()
      const [, indent, bullet, , rest] = listMatch
      if (!rest.trim()) {
        // An empty list line ends the list: the marker goes away.
        setValue(value.slice(0, lineStart) + value.slice(start))
        requestAnimationFrame(() => {
          el.focus()
          el.setSelectionRange(lineStart, lineStart)
        })
        return true
      }
      const nextBullet = /^\d+\.$/.test(bullet)
        ? `${Number.parseInt(bullet, 10) + 1}.`
        : bullet
      const insert = `\n${indent}${nextBullet} `
      setValue(value.slice(0, start) + insert + value.slice(end))
      requestAnimationFrame(() => {
        el.focus()
        const caret = start + insert.length
        el.setSelectionRange(caret, caret)
      })
      return true
    }
  }
  return false
}

/**
 * remark plugin (batch AM): single newlines become line breaks.
 * Orca renders chat Markdown with remark-breaks so a message keeps
 * the line shape its author typed; Manta's dependency set has no
 * remark-breaks, so the transform is hand-rolled here — split `text`
 * nodes on newlines and interleave `break` nodes. Code nodes carry
 * their text in `value` with no children, so fenced and inline code
 * are never touched. Used for the owner's messages (see
 * UserMessageText); assistant rendering is unchanged.
 */
function remarkLineBreaks() {
  interface LooseNode {
    type?: string
    value?: string
    children?: LooseNode[]
  }
  const visit = (node: LooseNode): void => {
    if (!Array.isArray(node.children)) return
    const next: LooseNode[] = []
    for (const child of node.children) {
      if (
        child.type === 'text' &&
        typeof child.value === 'string' &&
        child.value.includes('\n')
      ) {
        child.value.split('\n').forEach((part, index) => {
          if (index > 0) next.push({ type: 'break' })
          if (part !== '') next.push({ type: 'text', value: part })
        })
      } else {
        visit(child)
        next.push(child)
      }
    }
    node.children = next
  }
  return (tree: LooseNode): void => visit(tree)
}

function MarkdownMessage(props: { text: string; userText?: boolean }): React.JSX.Element {
  // Inline visuals (batch R; Orca's §4 row): while off, an image in
  // a message renders as its alt text with the destination named,
  // instead of loading inline.
  const behavior = useContext(ChatBehaviorContext)
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={props.userText ? [remarkGfm, remarkLineBreaks] : [remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <LinkPeek href={href} enabled={behavior.linkPreviews}>
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            </LinkPeek>
          ),
          img: ({ src, alt }) =>
            behavior.inlineVisuals ? (
              <img src={src} alt={alt ?? ''} />
            ) : (
              <a href={src} target="_blank" rel="noreferrer">
                {alt ? translate('画像: {alt}', { alt: alt }) : translate('画像')}
              </a>
            ),
          // Fenced blocks render as CodeBlock (highlighting + copy,
          // batch F): the <pre> carries a single <code> child whose
          // class names the language.
          pre: ({ children }) => {
            const codeEl = Array.isArray(children) ? children[0] : children
            if (isValidElement(codeEl)) {
              const codeProps = codeEl.props as {
                className?: string
                children?: React.ReactNode
              }
              const language = /language-(\S+)/.exec(codeProps.className ?? '')?.[1]
              return (
                <CodeBlock
                  code={String(codeProps.children ?? '').replace(/\n$/, '')}
                  language={language}
                />
              )
            }
            return <pre>{children}</pre>
          }
        }}
      >
        {props.text}
      </ReactMarkdown>
    </div>
  )
}

/**
 * The compact reply chip (batch AM, Orca's NativeChatReplyQuote):
 * a Reply glyph, who the message answers, and the quoted words —
 * one excerpt line in the bubble (the full excerpt rides the title),
 * the whole excerpt in the composer's target chip. With `onClear`
 * it is the composer's chip and the × cancels the reply.
 */
function ReplyQuoteChip(props: {
  author: 'agent' | 'user'
  label: string | null
  excerpt: string
  onClear?: () => void
}): React.JSX.Element {
  const firstLine = props.excerpt.split('\n')[0] ?? ''
  return (
    <div
      className="reply-quote-chip mb-1.5 flex items-start gap-1.5 rounded-md bg-foreground/5 px-2 py-1"
      title={props.excerpt}
    >
      <Reply className="mt-0.5 size-3 shrink-0 text-chat-foreground-faint" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs font-medium text-chat-foreground">
          {props.author === 'agent' && props.label
            ? translate('{name} への返信', { name: props.label })
            : translate('自分のメッセージへの返信')}
        </span>
        {firstLine && (
          <span className="truncate text-xs text-chat-foreground-faint">{firstLine}</span>
        )}
      </span>
      {props.onClear && (
        <button
          type="button"
          aria-label={translate('返信を取り消す')}
          title={translate('返信を取り消す')}
          onClick={props.onClear}
          className="flex size-4 shrink-0 items-center justify-center rounded text-chat-foreground-faint hover:bg-foreground/10 hover:text-chat-foreground"
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  )
}

/**
 * The owner's own message text (batch AM; batch AI's linkified plain
 * text before it): Orca renders user messages as full Markdown, so a
 * quote the owner writes shows as a quote — with remark-breaks
 * keeping single newlines, and MarkdownMessage's `a` renderer still
 * carrying the link peek bare URLs get through GFM autolinking. A
 * reply prefix (shared/reply-quote) reads back into the compact
 * chip over the rest of the message.
 */
function UserMessageText(props: { text: string }): React.JSX.Element {
  const quote = replyQuoteOf(props.text)
  if (!quote) return <MarkdownMessage text={props.text} userText />
  return (
    <>
      <ReplyQuoteChip author={quote.author} label={quote.label} excerpt={quote.excerpt} />
      {quote.rest !== '' && <MarkdownMessage text={quote.rest} userText />}
    </>
  )
}

/** A clock time (HH:mm) for a message's hover timestamp. */
function formatTime(iso: string | undefined): string {
  if (!iso) return ''
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return new Intl.DateTimeFormat('ja-JP', { hour: 'numeric', minute: '2-digit' }).format(
    at
  )
}

/**
 * The hover affordances of a message row (batch F, Orca's response
 * actions): a copy button and the time, hung under the row and shown
 * while the row is hovered (the row carries the `group` class).
 */
function MessageActions(props: {
  text: string
  at?: string
  /** Set this message as the composer's reply target (batch AM). */
  onReply?: () => void
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const copy = (): void => {
    void navigator.clipboard
      .writeText(props.text)
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => undefined)
  }
  return (
    <div className="flex items-center gap-1 pt-0.5 opacity-0 transition-opacity group-hover:opacity-100">
      <button
        type="button"
        aria-label={translate('メッセージをコピー')}
        title={translate('コピー')}
        onClick={copy}
        className="flex size-5 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </button>
      {props.onReply && (
        <button
          type="button"
          aria-label={translate('返信')}
          title={translate('返信')}
          onClick={props.onReply}
          className="flex size-5 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-foreground/5 hover:text-chat-foreground"
        >
          <Reply className="size-3" />
        </button>
      )}
      {props.at && (
        <span className="text-xs text-chat-foreground-faint">{formatTime(props.at)}</span>
      )}
    </div>
  )
}

/**
 * An AskUserQuestion prompt in the composer slot, in Orca's question
 * card anatomy: one question at a time — a single-select choice
 * advances to the next question, multi-select and free text move with
 * the footer button. The answers payload is unchanged (answers keyed
 * by question text; a question left untouched is absent, the
 * protocol's own convention); スキップ sends whatever is answered so
 * far, or dismisses the prompt when nothing is.
 */
function QuestionPanel(props: {
  pending: PendingQuestion
  /** Batch BB: the usage-limit dock card sits directly above — square the top corners to join it. */
  joinedTop?: boolean
  onAnswer: (requestId: string, answers: QuestionAnswers) => void
  onDismiss: (requestId: string) => void
}): React.JSX.Element {
  const { pending } = props
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState<Record<number, string[]>>({})
  const [texts, setTexts] = useState<Record<number, string>>({})
  const question = pending.questions[index]
  const isLast = index >= pending.questions.length - 1

  const isAnswered = (i: number): boolean =>
    (selected[i] ?? []).length > 0 || (texts[i] ?? '').trim() !== ''

  const answeredCount = pending.questions.filter((_, i) => isAnswered(i)).length

  const toggle = (label: string): void => {
    if (!question) return
    setSelected((prev) => {
      const current = prev[index] ?? []
      const next = question.multiSelect
        ? current.includes(label)
          ? current.filter((value) => value !== label)
          : [...current, label]
        : current.includes(label)
          ? []
          : [label]
      return { ...prev, [index]: next }
    })
    if (!question.multiSelect && !isLast) {
      setIndex((current) => Math.min(current + 1, pending.questions.length - 1))
    }
  }

  const submit = (): void => {
    const answers: QuestionAnswers = {}
    pending.questions.forEach((q, i) => {
      const chosen = (selected[i] ?? []).filter((label) =>
        q.options.some((option) => option.label === label)
      )
      const other = (texts[i] ?? '').trim()
      if (q.multiSelect) {
        const values = [...chosen, ...(other ? [other] : [])]
        if (values.length > 0) answers[q.question] = values
      } else {
        const value = other || chosen[0]
        if (value) answers[q.question] = value
      }
    })
    if (Object.keys(answers).length === 0) {
      props.onDismiss(pending.requestId)
      return
    }
    props.onAnswer(pending.requestId, answers)
  }

  const confirm = (): void => {
    if (!isLast) {
      setIndex((current) => Math.min(current + 1, pending.questions.length - 1))
      return
    }
    submit()
  }

  // Digit keys pick the numbered options (Orca's
  // use-native-chat-question-keys; the badges already show the
  // numbers). Never while typing — the free-text field keeps its
  // digits, and an IME composition is left alone.
  const onPanelKeyDown = (e: React.KeyboardEvent): void => {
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

  return (
    <div
      className={cn(
        'question-panel rounded-xl border border-primary/28 bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] shadow-sm',
        props.joinedTop && 'rounded-t-none'
      )}
      onKeyDown={onPanelKeyDown}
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
      <div className="px-3.5 pt-1.5">
        <Input
          className="question-other h-8 w-full rounded-lg"
          value={texts[index] ?? ''}
          onChange={(e) => setTexts((prev) => ({ ...prev, [index]: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isAnswered(index)) {
              e.preventDefault()
              confirm()
            }
          }}
          placeholder={translate('その他の回答（自由入力）')}
        />
      </div>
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
        <Button size="sm" variant="outline" onClick={submit}>
          {answeredCount === 0 ? translate('スキップ') : translate('回答を送信')}
        </Button>
        <Button size="sm" onClick={confirm} disabled={!isAnswered(index)}>
          {isLast ? translate('確認') : translate('次へ')}
        </Button>
      </div>
    </div>
  )
}

/**
 * The schedule definition form, shared by the settings add block
 * and the edit dialog (G13): the same fields in both places, so an
 * edit is the add form prefilled — including the automation's own
 * model and extra agent args (S5).
 */
function ScheduleFormFields(props: {
  name: string
  prompt: string
  kind: ScheduleTrigger['kind']
  interval: string
  time: string
  day: string
  onceAt: string
  expression: string
  timezone: string
  model: string
  extraArgs: string
  grace: string
  resultsTo: 'chat' | 'none'
  modelOptions: { value: string; label: string }[]
  precheck: SchedulePrecheckResult | null
  onName: (value: string) => void
  onPrompt: (value: string) => void
  onKind: (value: ScheduleTrigger['kind']) => void
  onInterval: (value: string) => void
  onTime: (value: string) => void
  onDay: (value: string) => void
  onOnceAt: (value: string) => void
  onExpression: (value: string) => void
  onTimezone: (value: string) => void
  onModel: (value: string) => void
  onExtraArgs: (value: string) => void
  onGrace: (value: string) => void
  onResultsTo: (value: 'chat' | 'none') => void
  onPrecheck: () => void
  onSubmit: () => void
  submitLabel: string
}): React.JSX.Element {
  const zoned =
    props.kind === 'daily' ||
    props.kind === 'weekdays' ||
    props.kind === 'weekly' ||
    props.kind === 'custom'
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="min-w-32 flex-1"
          value={props.name}
          onChange={(e) => props.onName(e.target.value)}
          placeholder={translate('スケジュールの名前')}
        />
        <FormSelect
          value={props.kind}
          onValueChange={(value) => props.onKind(value as ScheduleTrigger['kind'])}
          options={[
            { value: 'interval', label: translate('間隔') },
            { value: 'daily', label: translate('毎日') },
            { value: 'weekdays', label: translate('平日') },
            { value: 'weekly', label: translate('毎週') },
            { value: 'once', label: translate('一回限り') },
            { value: 'custom', label: translate('式') }
          ]}
        />
        {props.kind === 'interval' && (
          <>
            <Input
              className="w-20"
              value={props.interval}
              onChange={(e) => props.onInterval(e.target.value)}
              placeholder={translate('分')}
              inputMode="numeric"
            />
            <span className="text-[13px] text-foreground">{translate('分ごと')}</span>
          </>
        )}
        {(props.kind === 'daily' || props.kind === 'weekdays' || props.kind === 'weekly') && (
          <Input
            className="w-28"
            type="time"
            value={props.time}
            onChange={(e) => props.onTime(e.target.value)}
          />
        )}
        {props.kind === 'custom' && (
          <Input
            className="w-64"
            value={props.expression}
            onChange={(e) => props.onExpression(e.target.value)}
            placeholder={translate('30 9 * * * または FREQ=DAILY;BYHOUR=9;BYMINUTE=30')}
          />
        )}
        {zoned && (
          <Input
            className="w-40"
            value={props.timezone}
            onChange={(e) => props.onTimezone(e.target.value)}
            placeholder={translate('Asia/Tokyo（任意）')}
          />
        )}
        {props.kind === 'weekly' && (
          <FormSelect
            value={props.day}
            onValueChange={props.onDay}
            options={weekdayLabels().map((label, day) => ({
              value: String(day),
              label: translate('{label}曜', { label: label })
            }))}
          />
        )}
        {props.kind === 'once' && (
          <Input
            className="w-52"
            type="datetime-local"
            value={props.onceAt}
            onChange={(e) => props.onOnceAt(e.target.value)}
          />
        )}
      </div>
      <div className="flex items-center gap-2">
        <Input
          className="flex-1"
          value={props.prompt}
          onChange={(e) => props.onPrompt(e.target.value)}
          placeholder={translate('実行するプロンプト')}
        />
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground"
          onClick={props.onPrecheck}
          disabled={!props.name.trim() || !props.prompt.trim()}
        >
          {translate('検証')}</Button>
        <Button
          size="xs"
          variant="secondary"
          onClick={props.onSubmit}
          disabled={!props.name.trim() || !props.prompt.trim()}
        >
          {props.submitLabel}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FormSelect
          size="sm"
          value={props.model}
          onValueChange={props.onModel}
          options={props.modelOptions}
          title={translate('このスケジュールの実行に使うモデル')}
        />
        <Input
          className="min-w-48 flex-1"
          value={props.extraArgs}
          onChange={(e) => props.onExtraArgs(e.target.value)}
          placeholder={translate('追加のエージェント引数（任意）')}
          aria-label={translate('追加のエージェント引数')}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-foreground">{translate('取りこぼしの猶予')}</span>
        <Input
          className="w-24"
          value={props.grace}
          onChange={(e) => props.onGrace(e.target.value)}
          placeholder="720"
          inputMode="numeric"
          aria-label={translate('取りこぼしの猶予（分）')}
        />
        <span className="text-[13px] text-muted-foreground">
          {translate('分（アプリが閉じていた間に過ぎた実行を、どれだけ遡って実行するか。空欄 = 720 分）')}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-foreground">{translate('結果の届け先')}</span>
        <FormSelect
          size="sm"
          value={props.resultsTo}
          onValueChange={(value) => props.onResultsTo(value as 'chat' | 'none')}
          options={[
            { value: 'chat', label: translate('チャットに届ける') },
            { value: 'none', label: translate('届けない') }
          ]}
          title={translate('実行結果をこの Bot のメインチャットに届けるか')}
        />
      </div>
      {props.precheck && (
        <div className="text-[13px] text-muted-foreground">
          {props.precheck.ok
            ? translate('検証 OK：次回は {value}', { value: props.precheck.nextRunAt ? formatDateTime(props.precheck.nextRunAt) : translate('（なし）') })
            : translate('検証エラー：{error}', { error: props.precheck.error })}
        </div>
      )}
    </div>
  )
}

/** The schedule form's field values, as an editor surface holds them. */
interface ScheduleFormValues {
  name: string
  prompt: string
  kind: ScheduleTrigger['kind']
  interval: string
  time: string
  day: string
  onceAt: string
  expression: string
  timezone: string
  model: string
  extraArgs: string
  grace: string
  resultsTo: 'chat' | 'none'
}

/** The add-mode defaults for the schedule form. */
function emptyScheduleFormValues(): ScheduleFormValues {
  return {
    name: '',
    prompt: '',
    kind: 'daily',
    interval: '60',
    time: '09:00',
    day: '1',
    onceAt: '',
    expression: '',
    timezone: '',
    model: '',
    extraArgs: '',
    grace: '',
    resultsTo: 'chat'
  }
}

/** A stored schedule's form values (the edit dialog's prefill). */
function scheduleFormValuesOf(schedule: ScheduleSummary): ScheduleFormValues {
  const values = emptyScheduleFormValues()
  values.name = schedule.name
  values.prompt = schedule.prompt
  values.timezone = schedule.timezone ?? ''
  values.model = schedule.model ?? ''
  values.extraArgs = schedule.extraArgs ?? ''
  values.grace =
    schedule.missedRunGraceMinutes !== undefined
      ? String(schedule.missedRunGraceMinutes)
      : ''
  values.resultsTo = schedule.resultsTo ?? 'chat'
  const trigger = schedule.trigger
  values.kind = trigger.kind
  if (trigger.kind === 'interval') values.interval = String(trigger.everyMinutes)
  if (trigger.kind === 'daily' || trigger.kind === 'weekdays') values.time = trigger.time
  if (trigger.kind === 'weekly') {
    values.time = trigger.time
    values.day = String(trigger.dayOfWeek)
  }
  if (trigger.kind === 'once') {
    const at = new Date(trigger.at)
    const pad = (value: number): string => String(value).padStart(2, '0')
    values.onceAt = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
  }
  if (trigger.kind === 'custom') values.expression = trigger.expression
  return values
}

/**
 * The form values as a ScheduleInput, or the validation problem as a
 * message — the same rules the bot-settings form enforces (its
 * buildScheduleFormInput), returned instead of reported so an editor
 * surface can show the problem where its form lives.
 */
function scheduleInputFromForm(
  values: ScheduleFormValues
): { input: ScheduleInput } | { error: string } {
  let trigger: ScheduleTrigger
  if (values.kind === 'interval') {
    const every = Number(values.interval)
    if (!Number.isInteger(every) || every < 1) {
      return { error: translate('間隔は1以上の整数（分）で指定してください。') }
    }
    trigger = { kind: 'interval', everyMinutes: every }
  } else if (values.kind === 'daily') {
    trigger = { kind: 'daily', time: values.time }
  } else if (values.kind === 'weekdays') {
    trigger = { kind: 'weekdays', time: values.time }
  } else if (values.kind === 'weekly') {
    trigger = { kind: 'weekly', dayOfWeek: Number(values.day), time: values.time }
  } else if (values.kind === 'custom') {
    if (!values.expression.trim()) {
      return { error: translate('式を指定してください（cron 5フィールド、または RRULE）。') }
    }
    trigger = { kind: 'custom', expression: values.expression.trim() }
  } else {
    if (!values.onceAt) {
      return { error: translate('一回限りの実行日時を指定してください。') }
    }
    trigger = { kind: 'once', at: new Date(values.onceAt).toISOString() }
  }
  const zoned =
    values.kind === 'daily' ||
    values.kind === 'weekdays' ||
    values.kind === 'weekly' ||
    values.kind === 'custom'
  let grace: number | undefined
  if (values.grace.trim()) {
    const parsed = Number(values.grace)
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { error: translate('取りこぼしの猶予は0以上の整数（分）で指定してください。') }
    }
    grace = parsed
  }
  return {
    input: {
      name: values.name.trim(),
      prompt: values.prompt,
      trigger,
      enabled: true,
      ...(grace !== undefined ? { missedRunGraceMinutes: grace } : {}),
      ...(zoned && values.timezone.trim() ? { timezone: values.timezone.trim() } : {}),
      model: values.model || null,
      extraArgs: values.extraArgs.trim() || null,
      resultsTo: values.resultsTo
    }
  }
}

/** A run record's status as the history surfaces show it. */
function scheduleRunStatusLabel(status: string): string {
  switch (status) {
    case 'done':
      return translate('完了')
    case 'failed':
      return translate('失敗')
    case 'cancelled':
      return translate('取り消し')
    case 'skipped-paused':
      return translate('一時停止のためスキップ')
    case 'skipped-missed':
      return translate('アプリ停止中に経過')
    case 'corrupt':
      return ''
    default:
      return ''
  }
}

/** Orca's tool-line iconography: the tool family picks the glyph. */
function toolIcon(tool: string): typeof Wrench {
  const name = tool.toLowerCase()
  if (
    name.includes('bash') ||
    name.includes('shell') ||
    name.includes('terminal') ||
    name.includes('command') ||
    name.includes('exec')
  ) {
    return SquareTerminal
  }
  if (name.includes('edit') || name.includes('write') || name.includes('patch')) {
    return Pencil
  }
  if (name.includes('search') || name.includes('grep') || name.includes('find')) {
    return Search
  }
  if (name.includes('fetch') || name.includes('web') || name.includes('url')) {
    return Globe
  }
  if (name.includes('read') || name.includes('file')) {
    return FileText
  }
  return Wrench
}

/**
 * One tool call as Orca's tool line: a category icon with the run state
 * as a corner badge, the tool name, and the one-line summary. The
 * capped input/output sits behind the row's expand toggle.
 */
function ToolRow(props: { item: ToolItem; onToggle: () => void }): React.JSX.Element {
  const { item } = props
  const Icon = toolIcon(item.tool)
  return (
    <div className={cn('tool-row', item.state)}>
      <button
        type="button"
        className="tool-row-head group/tool-line flex min-h-6.5 w-full items-center gap-2 rounded-md text-left font-sans text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none disabled:cursor-default"
        onClick={props.onToggle}
        disabled={!item.detail}
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <Icon
            className="size-3.5 text-chat-foreground-faint transition-colors group-hover/tool-line:text-chat-foreground"
            strokeWidth={1.75}
          />
          {item.state === 'running' && (
            <Loader2 className="absolute -right-1 -bottom-1 size-2 animate-spin text-chat-foreground-faint" />
          )}
          {item.state === 'failed' && (
            <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
              <X className="size-1.5 text-white" strokeWidth={3.5} />
            </span>
          )}
          {item.state === 'completed' && (
            <span className="absolute -right-1 -bottom-1 size-2 rounded-full bg-status-success ring-1 ring-chat-canvas" />
          )}
        </span>
        <span className="shrink-0 font-medium text-chat-foreground-faint transition-colors group-hover/tool-line:text-chat-foreground">
          {item.tool}
        </span>
        <span className="min-w-0 flex-1 truncate text-chat-foreground-faint">
          {item.summary}
        </span>
        {item.detail &&
          (item.open ? (
            <ChevronDown className="size-3.5 shrink-0 text-chat-foreground-faint" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-chat-foreground-faint" />
          ))}
      </button>
      {item.open && item.detail && (
        <pre className="tool-detail scrollbar-sleek mt-0.5 max-h-64 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code break-words whitespace-pre-wrap text-chat-foreground">
          {item.detail}
        </pre>
      )}
    </div>
  )
}

/**
 * A run of consecutive tool rows folded into one (batch F, Orca's
 * NativeChatToolRun): the header counts the run and its state; the
 * rows themselves sit behind the toggle. A run with anything still
 * running defaults open; a settled run defaults closed.
 */
function ToolRun(props: {
  items: ToolItem[]
  open: boolean
  onToggleRun: () => void
  onToggleItem: (id: string) => void
}): React.JSX.Element {
  const running = props.items.some((item) => item.state === 'running')
  const failed = props.items.some((item) => item.state === 'failed')
  return (
    <div className="tool-run">
      <button
        type="button"
        className="tool-run-head flex min-h-6.5 w-full items-center gap-2 rounded-md text-left font-sans text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        onClick={props.onToggleRun}
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <Wrench
            className="size-3.5 text-chat-foreground-faint"
            strokeWidth={1.75}
          />
          {running && (
            <Loader2 className="absolute -right-1 -bottom-1 size-2 animate-spin text-chat-foreground-faint" />
          )}
          {failed && !running && (
            <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
              <X className="size-1.5 text-white" strokeWidth={3.5} />
            </span>
          )}
        </span>
        <span className="shrink-0 font-medium text-chat-foreground-faint">
          {translate('ツール')}{props.items.length} {translate('件')}</span>
        <span className="min-w-0 flex-1 truncate text-chat-foreground-faint">
          {props.items[props.items.length - 1]?.summary ?? ''}
        </span>
        {props.open ? (
          <ChevronDown className="size-3.5 shrink-0 text-chat-foreground-faint" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-chat-foreground-faint" />
        )}
      </button>
      {props.open && (
        <div className="mt-0.5 flex flex-col gap-5">
          {props.items.map((item) => (
            <ToolRow
              key={item.id}
              item={item}
              onToggle={() => props.onToggleItem(item.id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * The running turn's status line at the transcript tail (batch F,
 * Orca's NativeChatWorkingStatus): what the bot is doing right now —
 * thinking, working (with the current activity), retrying, or waiting
 * on the owner — and how long the turn has been running. Waiting is
 * derived from the pending cards, which outrank the stream's word.
 */
function TurnStatusLine(props: {
  activity: TurnActivity | undefined
  waiting: boolean
  elapsedSeconds: number
}): React.JSX.Element {
  let icon: React.ReactNode
  let label: string
  if (props.waiting) {
    icon = <Hand className="size-3.5 shrink-0 text-chat-warning" />
    label = translate('承認・回答を待っています')
  } else if (props.activity?.kind === 'thinking') {
    icon = <Brain className="size-3.5 shrink-0 animate-pulse text-chat-foreground-faint" />
    label = translate('考え中…')
  } else if (props.activity?.kind === 'retrying') {
    icon = (
      <RefreshCw className="size-3.5 shrink-0 animate-spin text-chat-foreground-faint" />
    )
    label = props.activity.text ? translate('再試行中： {text}', { text: props.activity.text }) : translate('再試行中…')
  } else {
    icon = (
      <Loader2 className="size-3.5 shrink-0 animate-spin text-chat-foreground-faint" />
    )
    label =
      props.activity?.kind === 'working' && props.activity.text
        ? props.activity.text
        : translate('作業中…')
  }
  return (
    <div className="turn-status flex items-center gap-1.5 text-[13px] text-chat-foreground-faint">
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 tabular-nums">{props.elapsedSeconds}{translate('秒')}</span>
    </div>
  )
}

/**
 * The agent's plan checklist above the composer (batch F, Orca's
 * plan surface): the latest TodoWrite / plan snapshot, collapsible,
 * with its progress in the header.
 */
function PlanPanel(props: {
  entries: PlanEntry[]
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const done = props.entries.filter((entry) => entry.status === 'completed').length
  return (
    <div className="plan-panel rounded-xl border border-border bg-card p-1.5">
      <button
        type="button"
        className="flex min-h-6.5 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={props.onToggle}
      >
        <ListTodo className="size-4 shrink-0 text-chat-foreground-faint" />
        <span className="shrink-0 font-medium text-card-foreground">{translate('計画')}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {done}/{props.entries.length} {translate('完了')}</span>
        <span className="flex-1" />
        {props.open ? (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        )}
      </button>
      {props.open &&
        props.entries.map((entry, index) => (
          <div
            key={index}
            className="flex items-start gap-2 px-2 py-0.5 text-[13px]"
          >
            {entry.status === 'completed' ? (
              <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full bg-status-success">
                <Check className="size-2.5 text-white" strokeWidth={3} />
              </span>
            ) : entry.status === 'in_progress' ? (
              <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-chat-foreground-faint" />
            ) : (
              <Circle className="mt-0.5 size-3.5 shrink-0 text-chat-foreground-faint" />
            )}
            <span
              className={
                entry.status === 'completed'
                  ? 'text-muted-foreground line-through'
                  : 'text-card-foreground'
              }
            >
              {entry.content}
            </span>
          </div>
        ))}
    </div>
  )
}

function placementLabel(placement: WorkerPlacement): string {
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
function WorkerCard(props: {
  dispatch: DispatchSummary
  /** The dispatch account as the owner names it (batch W): display label or slug. */
  accountLabel: string
  onDiscard: (dispatchId: string) => void
  /** Open the worker's own conversation (batch AF; Orca's card → chat tab). */
  onOpenWorker?: (workerId: string) => void
}): React.JSX.Element {
  const { dispatch } = props
  const [expanded, setExpanded] = useState(false)
  const statusLabel =
    dispatch.status === 'running'
      ? translate('実行中')
      : dispatch.status === 'failed'
        ? translate('失敗')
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
        {dispatch.status === 'running' && (
          <Loader2 className="absolute -right-1 -bottom-1 size-2 animate-spin" />
        )}
        {dispatch.status === 'failed' && (
          <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
            <X className="size-1.5 text-white" strokeWidth={3.5} />
          </span>
        )}
        {dispatch.status === 'done' && (
          <span className="absolute -right-1 -bottom-1 size-2 rounded-full bg-status-success ring-1 ring-chat-canvas" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={expanded}
          data-dispatch-toggle=""
          onClick={() => setExpanded((value) => !value)}
          className="flex w-full min-w-0 items-center gap-1 rounded-sm text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="min-w-0 flex-1 truncate">
            {translate('ワーカー「')}{dispatch.workerName}{translate('」 ·')}{dispatch.projectName} — {statusLabel}
          </span>
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          )}
        </button>
        {dispatch.workerId && props.onOpenWorker && (
          <button
            type="button"
            className="worker-open-conversation mt-0.5 inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => props.onOpenWorker?.(dispatch.workerId as string)}
          >
            <MessageSquare className="size-3" />
            {translate('ワーカーとの会話を開く')}
          </button>
        )}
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
          {dispatch.status === 'done' && dispatch.resultText && (
            <div className="mt-2 text-chat-foreground">
              <MarkdownMessage text={dispatch.resultText} />
              {dispatch.resultTruncated && dispatch.resultFile && (
                <div className="mt-1 text-xs text-chat-foreground-faint">
                  {translate('結果が長いため省略されました。全文：')}{dispatch.resultFile}
                </div>
              )}
            </div>
          )}
          {dispatch.status === 'done' && !dispatch.resultText && (
            <div className="mt-1 text-xs text-chat-foreground-faint">
              {translate('（出力はありませんでした）')}</div>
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

/**
 * A system line as Orca's notice row: a tone icon and the text, with a
 * failed turn's row lifted into the bordered notice box that carries
 * the failure guidance.
 */
/**
 * The text a host-injected turn shows as its system notice (batch
 * AC). The compact kinds announce Manta's own action — the wire
 * text '/compact' would read as a command the owner typed, and the
 * compaction's own seam line (会話をコンパクトしました。) follows as
 * the result. Every other kind shows the turn's text itself: it is
 * the content, and its "[Manta: …]" framing names the sender.
 */
function hostTurnNoticeText(item: { hostTurn?: string; text: string }): string {
  switch (item.hostTurn) {
    case 'compact':
      return translate('Manta: 会話をコンパクトします。')
    case 'compact-idle':
      return translate('Manta: しばらく使われていない会話をコンパクトします。')
    default:
      return item.text
  }
}

function SystemRow(props: {
  item: Extract<ChatItem, { kind: 'message' }>
  failureGuidance: React.ReactNode
}): React.JSX.Element {
  const { item } = props
  const notice = item.failure
    ? failureNotice(item.failure)
    : item.tone === 'error'
      ? { Icon: AlertCircle, className: 'text-destructive' }
      : { Icon: Info, className: 'text-chat-foreground-faint' }
  const Icon = notice.Icon
  const body = (
    <>
      <Icon className={cn('mt-0.5 size-4 shrink-0', notice.className)} />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="break-words whitespace-pre-wrap">{item.text}</div>
        {props.failureGuidance}
      </div>
    </>
  )
  if (item.failure) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-border bg-muted/20 p-3 text-sm text-chat-foreground">
        {body}
      </div>
    )
  }
  return (
    <div className="flex items-start gap-2 text-sm text-chat-foreground">{body}</div>
  )
}

/** A recorded memory line's fact words (the record's line format, bot-memory.ts). */
function memoryFactText(line: string): string {
  return line
    .replace(/^\s*[-*]\s+/, '')
    .replace(/^\d{4}-\d{2}-\d{2}(?:\s*[:–—-]\s*|\s+)/, '')
    .replace(/\s+·\s+from:\s+.*$/, '')
}

/**
 * A turn end's memory receipt (batch AS; Orca's
 * NativeChatMemoryUpdatedRow): the summary line, expandable to the
 * changes themselves — added words, removed words struck through,
 * changed notes in mono, an index-change line when MEMORY.md moved
 * outside the facts — and the open-memory action landing on the
 * settings memory page.
 */
function MemoryUpdatedRow(props: {
  note: BotMemoryUpdatedNote
  onOpenMemory: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const rows = botMemoryUpdatedRows(props.note)
  return (
    <div className="text-sm text-chat-foreground">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>{botMemoryUpdatedSummary(props.note, translate)}</span>
        <ChevronRight
          className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
        />
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col items-start gap-1 border-l-2 border-border pl-3">
          {rows.map((row) => (
            <div key={row.key} className="flex items-baseline gap-2">
              <span className="shrink-0 text-xs text-chat-foreground-faint">
                {row.change === 'added'
                  ? translate('追加')
                  : row.change === 'removed'
                    ? translate('削除')
                    : translate('メモを変更')}
              </span>
              <span
                className={cn(
                  row.change === 'noteChanged' && 'font-mono text-xs',
                  row.change === 'removed' && 'line-through'
                )}
              >
                {row.text}
              </span>
            </div>
          ))}
          {props.note.otherChanges > 0 && (
            <div className="text-xs text-chat-foreground-faint">
              {translate('MEMORY.md を変更')}
            </div>
          )}
          <button
            type="button"
            className="text-sm underline"
            onClick={props.onOpenMemory}
          >
            {translate('メモリーを開く')}
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * An upkeep run's tidy-up line (batch AS; Orca's BotTidyUpLine):
 * a quiet line whose change count opens the run's review dialog.
 */
function TidyUpLine(props: {
  note: BotTidyUpNote
  onOpenReview: () => void
}): React.JSX.Element {
  return (
    <p className="text-sm text-chat-foreground-faint">
      {translate('メモリーを整理しました · ')}
      <button
        type="button"
        className="underline"
        aria-label={translate('{count} 件の変更を確認', { count: props.note.changes })}
        onClick={props.onOpenReview}
      >
        {translate('{count} 件の変更', { count: props.note.changes })}
      </button>
    </p>
  )
}

/**
 * The tidy-up review (batch AS; Orca's BotTidyUpReview): the last
 * run's shape, read from the upkeep state and the record's own
 * history row for that run — what it learned, what it tidied — with
 * the run's Undo going through the record like every other history
 * undo. Fetched when opened: the dialog always shows the run as it
 * stands now, undone state included.
 */
function TidyUpReviewDialog(props: {
  botName: string | null
  onClose: () => void
  onOpenHistory: (botName: string) => void
  onUndoApplied: (botName: string, surface: BotMemorySurface) => void
}): React.JSX.Element {
  const botName = props.botName
  const [upkeep, setUpkeep] = useState<MemoryUpkeepView | null>(null)
  const [surface, setSurface] = useState<BotMemorySurface | null>(null)
  const [undoing, setUndoing] = useState(false)
  useEffect(() => {
    if (!botName) {
      setUpkeep(null)
      setSurface(null)
      return
    }
    let live = true
    void (async () => {
      try {
        const [view, memory] = await Promise.all([
          window.manta.getMemoryUpkeep(botName),
          window.manta.getBotMemory(botName)
        ])
        if (live) {
          setUpkeep(view)
          setSurface(memory)
        }
      } catch {
        // The dialog keeps its empty state; the records are in main.
      }
    })()
    return () => {
      live = false
    }
  }, [botName])
  const last = upkeep?.last ?? null
  const row = last?.rowId
    ? (surface?.history.find((entry) => entry.id === last.rowId) ?? null)
    : null
  const undone = row?.undone ?? false
  const learned = row
    ? row.change.added
        .map((entry) => memoryFactText(entry.line))
        .filter((text) => !/memory\/[a-z0-9-]+\.md/.test(text))
    : []
  const tidied: string[] = []
  if (last) {
    if (last.merged > 0) {
      tidied.push(
        translate('重複していた {count} 行をまとめました', { count: last.merged })
      )
    }
    for (const fact of last.replacedFacts ?? []) {
      tidied.push(translate('置き換え済みにしました: {fact}', { fact }))
    }
    for (const entry of last.filed ?? []) {
      tidied.push(
        translate('{count} 行を memory/{topic}.md に整理しました', {
          count: entry.count,
          topic: entry.topic
        })
      )
    }
    if (last.moved > 0) {
      tidied.push(
        translate('古い {count} 行を memory/archive.md に移動しました', {
          count: last.moved
        })
      )
    }
  }
  const title =
    last && new Date(last.at).getHours() < 9
      ? translate('昨夜の整理')
      : translate('前回の整理')
  const undo = async (): Promise<void> => {
    if (!botName || !last?.rowId || undone || undoing) return
    setUndoing(true)
    try {
      const fresh = await window.manta.undoBotMemoryHistoryRow(botName, last.rowId)
      setSurface(fresh)
      props.onUndoApplied(botName, fresh)
    } catch {
      // The dialog keeps its state; the record is unchanged.
    } finally {
      setUndoing(false)
    }
  }
  return (
    <Dialog
      open={botName !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {last && <DialogDescription>{formatDateTime(last.at)}</DialogDescription>}
        </DialogHeader>
        {last === null ? (
          <p className="text-sm text-muted-foreground">
            {translate('まだ整理は走っていません')}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {learned.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">
                  {translate('チャットから学んだこと')}
                </p>
                {learned.map((line, index) => (
                  <p key={index} className="text-sm">
                    {line}
                  </p>
                ))}
              </div>
            )}
            {tidied.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">
                  {translate('整理済み')}
                </p>
                {tidied.map((line, index) => (
                  <p key={index} className="text-sm">
                    {line}
                  </p>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {undone
                ? translate('元に戻しました: MEMORY.md はこの整理の前の状態に戻っています。')
                : translate('元に戻すと、MEMORY.md がこの整理の前の状態に一括で戻ります。トピックファイルとアーカイブのコピーはそのまま残ります。')}
            </p>
          </div>
        )}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={undone || !last?.rowId || undoing}
            onClick={() => void undo()}
          >
            <RotateCcw />
            {translate('整理を元に戻す')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              if (botName) {
                props.onOpenHistory(botName)
                props.onClose()
              }
            }}
          >
            {translate('履歴を開く')}
          </Button>
          <DialogClose asChild>
            <Button>{translate('完了')}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Orca's nativeChatContrastMix (F7): the owner's contrast setting as
 * the percentage of foreground mixed into chat text colors — 88% at
 * the default 100, easing toward the theme's low end at 50 and full
 * foreground at 150.
 */
function chatContrastMix(contrast: number, dark: boolean): number {
  const value = Math.min(150, Math.max(50, contrast))
  const lowest = dark ? 56 : 64
  if (value < 100) return 88 - ((100 - value) * (88 - lowest)) / 50
  return 88 + ((value - 100) * 12) / 50
}

/** A bot's last-activity age, Orca's compact relative form. */
function relativeAge(at: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000))
  if (seconds < 60) return translate('今')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return translate('{minutes}分', { minutes: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return translate('{hours}時間', { hours: hours })
  return translate('{value}日', { value: Math.floor(hours / 24) })
}

/**
 * Batch AK: Orca's short relative form (5m / 3h / 2d, 今 under a
 * minute) — the age the bot rows and chat-tree rows carry. The
 * longer relativeAge stays for panels and cards that have room.
 */
function shortAge(at: number): string {
  return formatShortTimeAgo(at, Date.now(), translate('今'))
}

type BotAttention =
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
function BotRow(props: {
  bot: BotSummary
  selected: boolean
  unread: boolean
  busy: boolean
  attention: BotAttention
  /** The row's subtitle line (botRowLine's text). */
  activity: string
  /** The subtitle line's own age, short form; '' when the line has none. */
  age: string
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
          <span className="truncate text-xs leading-4 text-muted-foreground">
            {props.activity}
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

type NeedKind = 'approval' | 'question' | 'failure' | 'auth' | 'proposal'

interface NeedEntry {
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
function NeedGlyph(props: { kind: NeedKind }): React.JSX.Element {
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

interface PanelAsk {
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
}

/** The panel ask callbacks, all bound in the App root to the shared handlers. */
interface PanelAskActions {
  onApproval: (ask: PanelAsk, decision: ApprovalDecision) => void
  onAnswer: (ask: PanelAsk, answers: QuestionAnswers) => void
  onDismiss: (ask: PanelAsk) => void
  onLogin: () => void
}

/**
 * One ask row in the panel's Needs you group: the panel row anatomy,
 * expanding in place to the same answer UI the transcript carries
 * (ApprovalCardLite / QuestionPanel). A failure row is informational —
 * it clears with the bot's next turn, as the transcript's does. The
 * auth row carries the sign-in action itself.
 */
function PanelAskRow(props: {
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
          <ApprovalCardLite
            approval={ask.approvalPrompt}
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
type PanelTab = 'activity' | 'chats'

/**
 * One section of the right Bot panel: Orca's BotPanelSection anatomy —
 * the sidebar's section header (h-7, text-xs semibold muted) over flush
 * rows. Manta's sections do not fold (Orca folds per bot; the panel is
 * short enough without it — recorded in BENCHMARK).
 */
function PanelSection(props: {
  title: string
  summary?: number
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-0.5" aria-label={props.title}>
      <div className="flex h-7 min-w-0 items-center gap-1 pr-2 pl-2">
        <h3 className="min-w-0 truncate text-xs font-semibold text-muted-foreground/80 select-none">
          {props.title}
        </h3>
        {props.summary !== undefined && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {props.summary}
          </span>
        )}
      </div>
      <div className="flex flex-col">{props.children}</div>
    </section>
  )
}

/**
 * One row of the right Bot panel: Orca's BotPanelRow anatomy — icon slot
 * h-5 w-4, title text-[13px] leading-5, muted detail under it, trailing
 * tabular time. A row with onClick is a button; otherwise a plain row.
 */
function PanelRow(props: {
  glyph: React.ReactNode
  title: string
  detail?: string
  trailing?: string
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
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] leading-5 text-foreground">
          {props.title}
        </span>
        {props.detail && (
          <span className="block truncate text-xs leading-4 text-muted-foreground">
            {props.detail}
          </span>
        )}
      </span>
      {props.trailing && (
        <span
          className={cn(
            'shrink-0 text-xs text-muted-foreground tabular-nums',
            props.hoverActions &&
              'group-hover/item:invisible group-has-[:focus-visible]/item:invisible'
          )}
        >
          {props.trailing}
        </span>
      )}
    </>
  )
  const className =
    'group/item flex min-w-0 items-start gap-2 rounded-sm px-2 py-1 hover:bg-accent'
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
          className="pointer-events-none absolute top-0.5 right-1 flex items-center gap-0.5 bg-[linear-gradient(to_right,transparent,var(--accent)_16px)] pl-[18px] opacity-0 group-hover/item:pointer-events-auto group-hover/item:opacity-100 group-has-[:focus-visible]/item:pointer-events-auto group-has-[:focus-visible]/item:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100"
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

/** A schedule's next run in Orca's short form ("12分後" / time / date). */
function nextRunShort(iso: string): string {
  const diff = Date.parse(iso) - Date.now()
  if (Number.isNaN(diff) || diff <= 0) return translate('まもなく')
  const minutes = Math.floor(diff / 60000)
  if (minutes < 60) return translate('{value}分後', { value: Math.max(1, minutes) })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return translate('{hours}時間後', { hours: hours })
  return formatDateTime(iso)
}

/** A dispatch's state glyph, Orca's event-row status set. */
function dispatchGlyph(status: DispatchSummary['status']): React.JSX.Element {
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
function scheduleGlyph(schedule: ScheduleSummary): React.JSX.Element {
  if (!schedule.enabled)
    return <Pause className="size-3.5 text-muted-foreground" />
  if (schedule.lastRunStatus === 'running')
    return <Loader2 className="size-3.5 animate-spin text-agent-working" />
  if (schedule.lastRunStatus === 'failed')
    return <CircleAlert className="size-3.5 text-destructive" />
  return <CalendarClock className="size-3.5 text-muted-foreground" />
}

/** Item status labels (Orca's bot item statuses). Batch S: lazy. */
function itemStatusLabels(): Record<BotItemStatus, string> {
  return {
    planned: translate('予定'),
    working: translate('進行中'),
    waiting: translate('待ち'),
    needs_you: translate('対応待ち'),
    done: translate('完了'),
    canceled: translate('キャンセル')
  }
}

/** The board's group sections (Orca's bot-item-groups order and folds). */
/** Batch S (i18n): lazy like weekdayLabels — group labels are UI copy. */
function itemGroups(): {
  id: BotItemView['group']
  label: string
  foldedByDefault: boolean
}[] {
  return [
    { id: 'needs_you', label: translate('対応待ち'), foldedByDefault: false },
    { id: 'working', label: translate('進行中'), foldedByDefault: false },
    { id: 'waiting', label: translate('待ち'), foldedByDefault: false },
    { id: 'planned', label: translate('予定'), foldedByDefault: true },
    { id: 'snoozed', label: translate('スヌーズ中'), foldedByDefault: true },
    { id: 'stale', label: translate('停滞'), foldedByDefault: true },
    { id: 'closed', label: translate('完了・終了'), foldedByDefault: true }
  ]
}

/** An item row's state glyph (the panel's status set). */
function itemGlyph(item: BotItemView): React.JSX.Element {
  if (item.snoozed) return <Moon className="size-3.5 text-muted-foreground" />
  switch (item.status) {
    case 'needs_you':
      return <CircleHelp className="size-3.5 text-agent-question" />
    case 'working':
      return <Loader2 className="size-3.5 animate-spin text-agent-working" />
    case 'waiting':
      return <Clock className="size-3.5 text-muted-foreground" />
    case 'done':
      return <Check className="size-3.5 text-status-success" />
    case 'canceled':
      return <X className="size-3.5 text-muted-foreground" />
    default:
      return item.stale ? (
        <AlertTriangle className="size-3.5 text-muted-foreground" />
      ) : (
        <Circle className="size-3.5 text-muted-foreground" />
      )
  }
}

/**
 * Snooze presets (Orca's bot-item-snooze picker): later today, tomorrow,
 * Monday, next week — 9:00 local, "later" at 18:00 or three hours out.
 * The main process holds the same math for the store (items.ts); the
 * panel computes the instant it asks for.
 */
function itemSnoozeOptions(now = new Date()): { id: string; label: string; until: number }[] {
  const at = (day: Date, hour: number): number => {
    const value = new Date(day)
    value.setHours(hour, 0, 0, 0)
    return value.getTime()
  }
  const options: { id: string; label: string; until: number }[] = []
  const later = new Date(now)
  if (now.getHours() >= 17) later.setHours(now.getHours() + 3)
  else later.setHours(18, 0, 0, 0)
  options.push({ id: 'later', label: translate('あとで'), until: later.getTime() })
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  options.push({ id: 'tomorrow', label: translate('明日'), until: at(tomorrow, 9) })
  const monday = new Date(now)
  monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7))
  options.push({ id: 'monday', label: translate('月曜'), until: at(monday, 9) })
  const week = new Date(now)
  week.setDate(week.getDate() + 7)
  options.push({ id: 'week', label: translate('来週'), until: at(week, 9) })
  return options
}

/** Who an item sits with, as the board names it. */
function itemAssigneeLabel(item: BotItemView, bot: BotSummary, allBots: BotSummary[]): string {
  const assignee = item.assignee
  if (!assignee) return bot.name
  if (assignee.kind === 'owner') return translate('あなた')
  return (
    allBots.find((candidate) => candidate.id === assignee.botId)?.name ??
    assignee.name ??
    translate('別のボット')
  )
}

/** One event of an item's history, as a thread line. */
function itemEventLine(
  event: BotItemDetail['events'][number],
  botNameFor: (botId: string) => string
): string {
  const actor =
    event.actor.kind === 'owner'
      ? translate('あなた')
      : event.actor.kind === 'bot'
        ? botNameFor(event.actor.botId)
        : 'Manta'
  const data = event.data
  const text = typeof data['text'] === 'string' ? data['text'] : ''
  const note = typeof data['note'] === 'string' ? data['note'] : ''
  const ask = typeof data['ask'] === 'string' ? data['ask'] : ''
  switch (event.kind) {
    case 'made':
      return translate('{actor} が作成', { actor: actor })
    case 'commented':
      return `${actor}: ${text}`
    case 'status': {
      const to = typeof data['to'] === 'string' ? (data['to'] as BotItemStatus) : null
      const label = to ? itemStatusLabels()[to] : translate('変更')
      const extra = ask || note
      return translate('{actor} が「{label}」に変更{value}', { actor: actor, label: label, value: extra ? `: ${extra}` : '' })
    }
    case 'edited':
      return translate('{actor} が編集', { actor: actor })
    case 'linked': {
      const link = data['link'] as { label?: string } | undefined
      return translate('{actor} がリンクを追加{value}', { actor: actor, value: link?.label ? `: ${link.label}` : '' })
    }
    case 'reassigned': {
      const to = data['to'] as { kind?: string; name?: string | null } | undefined
      const target = to?.kind === 'owner' ? translate('あなた') : (to?.name ?? translate('別のボット'))
      return translate('{actor} が担当を {target} に変更{value}', { actor: actor, target: target, value: note ? `: ${note}` : '' })
    }
    case 'snoozed':
      return translate('{actor} がスヌーズ', { actor: actor })
    case 'unsnoozed':
      return translate('{actor} がスヌーズを解除', { actor: actor })
    default:
      return actor
  }
}

/**
 * A Needs you ask's decisions (batch AH, AE #4; Orca's bot-item
 * quick replies): each question's options are buttons — a
 * single-select answer to a lone question posts in one tap; a
 * multi-select or several questions collect picks and post together
 * with the send button. The recommended option is badged. Answering
 * goes through main (items:answer), which records the picks on the
 * answer comment and wakes the bot like any other answer.
 */
function ItemAskDecisions(props: {
  bot: BotSummary
  item: BotItemView
  onSurface: (surface: BotItemsSurface) => void
  onError: (message: string) => void
}): React.JSX.Element {
  const ask = props.item.question?.ask
  const [picks, setPicks] = useState<number[][]>([])
  const [sending, setSending] = useState(false)
  if (!ask) return <></>
  const single = ask.questions.length === 1 && ask.questions[0]?.multi !== true
  const answer = async (next: number[][]): Promise<void> => {
    setSending(true)
    try {
      props.onSurface(await window.manta.answerItem(props.bot.name, props.item.uid, next))
    } catch (cause) {
      props.onError(cause instanceof Error ? cause.message : String(cause))
      setSending(false)
    }
  }
  const choose = (qIndex: number, optionIndex: number, multi: boolean): void => {
    if (sending) return
    const next = ask.questions.map((_, i) => {
      const current = picks[i] ?? []
      if (i !== qIndex) return current
      return multi
        ? current.includes(optionIndex)
          ? current.filter((at) => at !== optionIndex)
          : [...current, optionIndex].sort((a, b) => a - b)
        : [optionIndex]
    })
    setPicks(next)
    if (single) void answer(next)
  }
  const complete = ask.questions.every(
    (question, i) => question.options.length === 0 || (picks[i] ?? []).length > 0
  )
  const answerable = ask.questions.every((question) => question.options.length > 0)
  return (
    <div className="flex flex-col gap-2" data-item-ask={props.item.number}>
      {ask.context && (
        <p className="text-[13px] leading-5 whitespace-pre-wrap text-foreground">
          {ask.context}
        </p>
      )}
      {ask.questions.map((question, qIndex) => (
        <div key={qIndex} className="flex flex-col gap-1">
          <div className="text-[13px] leading-5 text-foreground">
            {ask.questions.length > 1 ? `${qIndex + 1}. ` : ''}
            {question.prompt}
            {question.multi && (
              <span className="ml-1 text-xs text-muted-foreground">
                {translate('（複数選択可）')}
              </span>
            )}
          </div>
          <div className="flex flex-col gap-1">
            {question.options.map((option, optionIndex) => {
              const chosen = (picks[qIndex] ?? []).includes(optionIndex)
              return (
                <button
                  key={optionIndex}
                  type="button"
                  disabled={sending}
                  data-ask-option={`${qIndex}:${optionIndex}`}
                  aria-pressed={chosen}
                  onClick={() => choose(qIndex, optionIndex, question.multi === true)}
                  className={
                    chosen
                      ? 'rounded-md bg-primary/15 px-2 py-1.5 text-left ring-1 ring-primary/50 ring-inset'
                      : 'rounded-md bg-background/60 px-2 py-1.5 text-left ring-1 ring-border ring-inset hover:bg-accent'
                  }
                >
                  <span className="flex items-center gap-1.5 text-[13px] text-foreground">
                    {option.label}
                    {question.recommended === optionIndex && (
                      <span className="rounded bg-primary/15 px-1 text-[11px] text-primary">
                        {translate('おすすめ')}
                      </span>
                    )}
                  </span>
                  {option.detail && (
                    <span className="block text-xs text-muted-foreground">{option.detail}</span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      {!single && answerable && (
        <div>
          <Button
            size="sm"
            disabled={!complete || sending}
            onClick={() => void answer(picks)}
          >
            {translate('回答を送信')}
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * The item board in the panel's Activity tab (batch AD; Orca's
 * BotItemsSection): the bot's persistent work items in Orca's group
 * sections, with the owner's action set — comment (an answer to a
 * Needs you question), status moves, links, snooze, close, and
 * reassignment (which wakes the target bot). There is no creation
 * form: Orca's panel has none — items arrive when the bot takes
 * something on, and the owner creates by asking in chat (the bot
 * files it through its CLI). Mutations answer with the fresh board
 * from main, so the board renders the record, never optimism.
 */
function ItemsBoard(props: {
  bot: BotSummary
  surface: BotItemsSurface | undefined
  allBots: BotSummary[]
  onSurface: (surface: BotItemsSurface) => void
  /** Batch AR (SW-01): the bot's pending asks, leading Needs you. */
  asks: PanelAsk[]
  askActions: PanelAskActions
  /**
   * Batch AT (SW-04): opening an item hands the panel its walk —
   * the board's shown items flattened in board order under the
   * filter as it stands — and the pane takes the panel over.
   * `action: 'cancel'` is the row hover action's route in: the
   * pane opens with its cancel-reason form engaged (Manta's store
   * takes no reasonless cancel).
   */
  onOpenItem: (uid: string, walk: string[], action?: 'cancel') => void
  /** The item pane is open over the board: its chords own the keys. */
  suspended?: boolean
  /**
   * Batch AU (SW-06): the group board's adaptations — the board
   * renders several bots' items merged, so an action routes to the
   * store that holds its item (`BotItemView.ownerBotName`), the
   * returned surface lands in that bot's slot, opening the board
   * marks every shown bot's items seen, and the empty line speaks
   * for the group. Absent on the single-bot board, whose items all
   * live in its own store.
   */
  onSurfaceFor?: (botName: string, surface: BotItemsSurface) => void
  seenNames?: string[]
  boardKey?: string
  emptyText?: string
  /** Rows name their owning bot (a merged board's #numbers repeat across stores). */
  showOwnerName?: boolean
}): React.JSX.Element {
  const { bot, surface } = props
  /** The store an item's actions address: its owner's, never the board's host bot. */
  const storeOf = (item: BotItemView): string => item.ownerBotName ?? bot.name
  const applySurface = (botName: string, next: BotItemsSurface): void => {
    if (props.onSurfaceFor) props.onSurfaceFor(botName, next)
    else props.onSurface(next)
  }
  const [expandedAskKey, setExpandedAskKey] = useState<string | null>(null)
  const [needsYouExpanded, setNeedsYouExpanded] = useState(false)
  /** Batch AR (SW-03): the panel items filter — Orca's BotItemFilter
   * reduced to its single-owner part, the Needs you only toggle. */
  const [needsYouOnly, setNeedsYouOnly] = useState(false)
  const [folded, setFolded] = useState<ReadonlySet<string>>(
    () => new Set(itemGroups().filter((group) => group.foldedByDefault).map((g) => g.id))
  )
  const [error, setError] = useState<string | null>(null)

  const items = surface?.items ?? []
  const shownItems = needsYouOnly
    ? items.filter((item) => item.group === 'needs_you')
    : items
  const needsYouItemCount = items.filter((item) => item.group === 'needs_you').length

  /** The walk an open takes: board order under the current filter. */
  const walkOf = (): string[] =>
    itemWalkOf(
      itemGroups().map((group) =>
        shownItems.filter((item) => item.group === group.id).map((item) => item.uid)
      )
    )
  const openItem = (uid: string, action?: 'cancel'): void => {
    setFocusedUid(uid)
    props.onOpenItem(uid, walkOf(), action)
  }

  /** A row hover action's write (batch AT, SW-05), the board's
   * error line carrying a refusal like the pane's does. The fresh
   * surface lands in the slot of the store the action addressed
   * (batch AU: a merged board's items live in different stores). */
  const runAction = async (
    storeName: string,
    action: () => Promise<BotItemsSurface>
  ): Promise<void> => {
    try {
      setError(null)
      applySurface(storeName, await action())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  /**
   * Keyboard navigation (batch R; Orca's §24 items keys): j / k and
   * the arrow keys walk the item list, Enter opens the focused item
   * in the pane, Escape clears the focus. Never while typing in a
   * field. (The pane has its own chords — see ItemPane.)
   */
  const [focusedUid, setFocusedUid] = useState<string | null>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (props.suspended) return
      const target = event.target as HTMLElement | null
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target?.isContentEditable ?? false)
      ) {
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const list = surface?.items ?? []
      if (list.length === 0) return
      const currentIndex = list.findIndex((item) => item.uid === focusedUid)
      if (event.key === 'ArrowDown' || event.key === 'j') {
        event.preventDefault()
        const next = list[Math.min(currentIndex + 1, list.length - 1)] ?? list[0]
        if (next) setFocusedUid(next.uid)
      } else if (event.key === 'ArrowUp' || event.key === 'k') {
        event.preventDefault()
        const prev = list[Math.max(currentIndex - 1, 0)] ?? list[list.length - 1]
        if (prev) setFocusedUid(prev.uid)
      } else if (event.key === 'Enter' && focusedUid) {
        event.preventDefault()
        openItem(focusedUid)
      } else if (event.key === 'Escape') {
        setFocusedUid(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    setError(null)
    setExpandedAskKey(null)
    setNeedsYouExpanded(false)
    setNeedsYouOnly(false)
  }, [props.boardKey ?? bot.name])

  // Opening the board marks the bot's items seen (batch AH, AE #12;
  // Orca's markItemsSeen): the surface on screen keeps the unseen
  // flags it was loaded with — the mark applies from the next load.
  // A merged board marks every shown bot (batch AU).
  const seenKey = (props.seenNames ?? [bot.name]).join('\n')
  useEffect(() => {
    for (const name of seenKey.split('\n')) {
      void window.manta.markItemsSeen(name).catch(() => {})
    }
  }, [seenKey])

  return (
    <div className="flex flex-col gap-3.5" data-items-tab="">
      {error && (
        <div className="px-2 text-xs leading-4 text-destructive" role="alert">
          {error}
        </div>
      )}
      {(surface?.corruptCount ?? 0) > 0 && (
        <div className="px-2 text-xs leading-4 text-destructive">
          {translate('項目の記録に読み取れない行が')}{surface?.corruptCount} {translate("件あります（記録は保護のため\n          書き込みを停止しています）")}</div>
      )}
      <div className="flex items-center gap-1.5 px-2" data-items-filter="">
        {needsYouOnly && (
          <span className="flex h-6 items-center gap-1 rounded-md border border-input bg-background pr-1 pl-2 text-xs text-foreground">
            {translate('対応待ちのみ')}
            <button
              type="button"
              aria-label={translate('対応待ちのみ')}
              onClick={() => setNeedsYouOnly(false)}
              className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3" />
            </button>
          </span>
        )}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={translate('絞り込み')}
              title={translate('絞り込み')}
              data-items-filter-button=""
              className="relative text-muted-foreground"
            >
              <ListFilter />
              {needsYouOnly && (
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuCheckboxItem
              checked={needsYouOnly}
              onCheckedChange={(checked) => setNeedsYouOnly(checked === true)}
            >
              {translate('対応待ちのみ')}
              <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
                {needsYouItemCount + props.asks.length}
              </span>
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {itemGroups().map((group) => {
        const groupItems = shownItems.filter((item) => item.group === group.id)
        const groupAsks = group.id === 'needs_you' ? props.asks : []
        if (groupItems.length === 0 && groupAsks.length === 0) return null
        // Batch AR (SW-01): the Needs you group folds asks + items as
        // one list (needsYouFold) — approvals first, never folded.
        const askFold =
          group.id === 'needs_you'
            ? needsYouFold(
                [
                  ...groupAsks.map((ask) => ({
                    key: ask.key,
                    approval: ask.approval,
                    ask
                  })),
                  ...groupItems.map((item) => ({
                    key: `item:${item.uid}`,
                    approval: false,
                    ask: null as PanelAsk | null,
                    item
                  }))
                ],
                { expanded: needsYouExpanded }
              )
            : null
        if (askFold && !askFold.folds && needsYouExpanded) {
          // Too few rows to fold: the group starts folded again when
          // it grows back (Orca's rule).
          setNeedsYouExpanded(false)
        }
        const shownAsks = askFold
          ? askFold.ordered
              .filter((row) => row.ask && askFold.visible.has(row.key))
              .map((row) => row.ask!)
          : []
        const shownGroupItems = askFold
          ? groupItems.filter((item) => askFold.visible.has(`item:${item.uid}`))
          : groupItems
        const isFolded = folded.has(group.id)
        return (
          <section key={group.id} className="flex flex-col gap-0.5" aria-label={group.label}>
            <button
              type="button"
              onClick={() =>
                setFolded((prev) => {
                  const next = new Set(prev)
                  if (next.has(group.id)) next.delete(group.id)
                  else next.add(group.id)
                  return next
                })
              }
              className="flex h-7 min-w-0 items-center gap-1 px-2 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            >
              {isFolded ? (
                <ChevronRight className="size-3.5 text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3.5 text-muted-foreground" />
              )}
              <h3 className="min-w-0 truncate text-xs font-semibold text-muted-foreground/80 select-none">
                {group.label}
              </h3>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {groupItems.length + groupAsks.length}
              </span>
            </button>
            {!isFolded &&
              shownAsks.map((ask) => (
                <PanelAskRow
                  key={ask.key}
                  ask={ask}
                  expanded={expandedAskKey === ask.key}
                  onToggle={() =>
                    setExpandedAskKey(expandedAskKey === ask.key ? null : ask.key)
                  }
                  actions={props.askActions}
                />
              ))}
            {!isFolded &&
              shownGroupItems.map((item) => {
                const rawDetailLine =
                  item.status === 'needs_you' && item.question
                    ? item.question.text
                    : item.status === 'waiting' && item.wait
                      ? item.wait.text
                      : translate('担当: {value}', { value: itemAssigneeLabel(item, bot, props.allBots) })
                const detailLine = props.showOwnerName
                  ? `${storeOf(item)} · ${rawDetailLine}`
                  : rawDetailLine
                const open = item.status !== 'done' && item.status !== 'canceled'
                return (
                  <div
                    key={item.uid}
                    className={
                      focusedUid === item.uid
                        ? 'flex flex-col rounded-sm ring-2 ring-primary/60'
                        : 'flex flex-col'
                    }
                  >
                    <PanelRow
                      glyph={
                        <span className="relative flex">
                          {itemGlyph(item)}
                          {item.unseen && (
                            <span
                              data-unseen=""
                              className="absolute -top-0.5 -right-1 size-1.5 rounded-full bg-primary"
                            />
                          )}
                        </span>
                      }
                      title={`#${item.number} ${item.title}`}
                      detail={detailLine}
                      trailing={relativeAge(item.lastActivityAt)}
                      onClick={() => openItem(item.uid)}
                      hoverActions={
                        open ? (
                          <ItemRowHoverActions
                            item={item}
                            onDone={() =>
                              void runAction(storeOf(item), () =>
                                window.manta.doneItem(storeOf(item), item.uid)
                              )
                            }
                            onSnooze={(until) =>
                              void runAction(storeOf(item), () =>
                                window.manta.snoozeItem(storeOf(item), item.uid, until)
                              )
                            }
                            onUnsnooze={() =>
                              void runAction(storeOf(item), () =>
                                window.manta.unsnoozeItem(storeOf(item), item.uid)
                              )
                            }
                            onCancel={() => openItem(item.uid, 'cancel')}
                          />
                        ) : undefined
                      }
                    />
                  </div>
                )
              })}
            {!isFolded && askFold && askFold.hidden > 0 && (
              <button
                type="button"
                aria-expanded={false}
                onClick={() => setNeedsYouExpanded(true)}
                data-needs-you-more=""
                className="self-start py-0.5 pr-2 pl-8 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              >
                {translate('あと {count} 件を表示', { count: askFold.hidden })}
              </button>
            )}
          </section>
        )
      })}
      {items.length === 0 && props.asks.length === 0 && (
        <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
          {props.emptyText ??
            translate('項目はまだありません。{name} が何かを引き受けると、ここに表示されます。', { name: bot.name })}</div>
      )}
    </div>
  )
}

/**
 * An open item row's hover quick actions (batch AT, SW-05; Orca's
 * BotItemRow hover set, the same three in kind): Done closes the
 * item at once, Snooze opens its menu, Cancel routes into the pane
 * with its cancel form engaged — Manta's store takes no reasonless
 * cancel, where Orca's row cancels outright (BENCHMARK §45).
 */
function ItemRowHoverActions(props: {
  item: BotItemView
  onDone: () => void
  onSnooze: (until: number) => void
  onUnsnooze: () => void
  onCancel: () => void
}): React.JSX.Element {
  const { item } = props
  return (
    <>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={translate('完了')}
        title={translate('完了')}
        data-item-action="done"
        onClick={props.onDone}
      >
        <Check className="size-3.5" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={translate('スヌーズ')}
            title={translate('スヌーズ')}
            data-item-action="snooze"
          >
            <Clock className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {itemSnoozeOptions().map((option) => (
            <DropdownMenuItem
              key={option.id}
              onSelect={() => props.onSnooze(option.until)}
            >
              {option.label}
            </DropdownMenuItem>
          ))}
          {item.snoozedUntil !== null && (
            <DropdownMenuItem onSelect={props.onUnsnooze}>
              {translate('スヌーズを解除')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={translate('キャンセル')}
        title={translate('キャンセル')}
        data-item-action="cancel"
        onClick={props.onCancel}
      >
        <X className="size-3.5" />
      </Button>
    </>
  )
}

/**
 * A comment's image in the pane's event list: its bytes come from
 * main as a data URL (the avatar precedent), behind the staged-
 * files containment; until they land — or if they never do — the
 * image's name stands in its place.
 */
function ItemCommentImage(props: {
  botName: string
  image: BotItemCommentImage
}): React.JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.manta
      .itemAttachmentDataUrl(props.botName, props.image.path)
      .then((url) => {
        if (live) setSrc(url)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [props.botName, props.image.path])
  if (!src) {
    return (
      <span className="flex items-center gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs text-muted-foreground">
        <Paperclip className="size-3" />
        {props.image.name}
      </span>
    )
  }
  return (
    <img
      src={src}
      alt={translate('添付画像')}
      title={props.image.name}
      className="max-h-40 max-w-full rounded-md border border-border object-contain"
    />
  )
}

/**
 * The open item's pane (batch AT, SW-04; Orca's BotItemPane): the
 * item takes the panel over — a back row over the item, its detail
 * scrolling in the middle, the comment box pinned under it with
 * the walk stepper （項目 X / Y, ↑ ↓) at its foot. Esc, Cmd+[ and
 * Alt+Left go back from anywhere in the pane; ⌥⌘↑ / ⌥⌘↓ step even
 * while typing. The walk is the board's snapshot from the open;
 * stepping skips items the board no longer holds.
 *
 * The detail body is the board's former inline expansion, moved
 * whole: description, the question card, links, the event thread
 * (comment images inline now), and the same status / snooze /
 * reassign / done / cancel controls. The comment box takes files
 * like the composer does — picker, paste and drop stage through
 * the same intake — and a comment may carry attachments alone.
 */
function ItemPane(props: {
  bot: BotSummary
  item: BotItemView
  allBots: BotSummary[]
  onSurface: (surface: BotItemsSurface) => void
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
  const [error, setError] = useState<string | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  const [commentAttachments, setCommentAttachments] = useState<SessionAttachment[]>([])
  const [linkDraft, setLinkDraft] = useState('')
  const [pendingAction, setPendingAction] = useState<'waiting' | 'needs_you' | 'cancel' | null>(
    null
  )
  const [pendingText, setPendingText] = useState('')
  const rootRef = useRef<HTMLDivElement | null>(null)

  // Stepping onto another item starts its drafts clean, as the
  // board's row click did for the inline expansion.
  useEffect(() => {
    setCommentDraft('')
    setCommentAttachments([])
    setLinkDraft('')
    setPendingAction(props.initialAction ?? null)
    setPendingText('')
    setError(null)
  }, [item.uid])

  useEffect(() => {
    let live = true
    window.manta
      .showItem(bot.name, item.uid)
      .then((next) => {
        if (live) setDetail(next)
      })
      .catch(() => {
        if (live) setDetail(null)
      })
    return () => {
      live = false
    }
  }, [bot.name, item.uid, item.version])

  // Open: focus the pane root, so its chords work before any
  // control is touched (Orca focuses its pane the same way).
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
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
          document.querySelector(
            '[role="menu"], [role="dialog"], [data-radix-popper-content-wrapper]'
          ))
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
      if (
        event.metaKey &&
        event.altKey &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
      ) {
        event.preventDefault()
        props.onStep(event.key === 'ArrowDown' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const drop = useFileDrop((files) => {
    const paths = droppedFilePaths(files)
    if (paths.length === 0) return
    void window.manta
      .stageAttachments(bot.name, paths)
      .then((staged) =>
        setCommentAttachments((prev) => [...prev, ...staged])
      )
      .catch(() => {})
  })

  const run = async (action: () => Promise<BotItemsSurface>): Promise<void> => {
    try {
      setError(null)
      props.onSurface(await action())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const applyPendingAction = async (): Promise<void> => {
    if (!pendingAction) return
    const text = pendingText.trim()
    if (pendingAction === 'waiting') {
      if (!text) return
      await run(() =>
        window.manta.setItem(bot.name, item.uid, { status: 'waiting', note: text })
      )
    } else if (pendingAction === 'needs_you') {
      await run(() =>
        window.manta.setItem(bot.name, item.uid, {
          status: 'needs_you',
          ...(text ? { ask: text } : {})
        })
      )
    } else {
      if (!text) return
      await run(() => window.manta.cancelItem(bot.name, item.uid, text))
    }
    setPendingAction(null)
    setPendingText('')
  }

  const sendComment = (): void => {
    const text = commentDraft.trim()
    const attachments = commentAttachments
    if (!text && attachments.length === 0) return
    setCommentDraft('')
    setCommentAttachments([])
    void run(() =>
      window.manta.commentItem(
        bot.name,
        item.uid,
        text,
        attachments.length > 0 ? attachments : undefined
      )
    )
  }

  const place = itemWalkPlace(props.walk, item.uid)
  const canPrev = itemWalkCanStep(props.walk, props.liveUids, item.uid, -1)
  const canNext = itemWalkCanStep(props.walk, props.liveUids, item.uid, 1)
  const open = item.status !== 'done' && item.status !== 'canceled'

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-item-pane=""
      className="relative flex min-h-0 flex-1 flex-col outline-none"
      {...drop.dropProps}
    >
      {drop.dragActive && <DropAttachOverlay />}
      <div className="flex items-center gap-1 pb-1 text-xs text-muted-foreground">
        <Button variant="ghost" size="xs" onClick={props.onBack}>
          <ArrowLeft />
          {translate('ホーム')}
        </Button>
      </div>
      {error && (
        <div className="px-2 pb-1 text-xs leading-4 text-destructive" role="alert">
          {error}
        </div>
      )}
      <div
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2"
        data-item-detail={item.number}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-5 w-4 shrink-0 items-center justify-center">
            {itemGlyph(item)}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] leading-5 font-medium text-foreground">
            #{item.number} {item.title}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {itemStatusLabels()[item.status]}
          </span>
        </div>
        {item.description && (
          <p className="text-[13px] leading-5 whitespace-pre-wrap text-foreground">
            {item.description}
          </p>
        )}
        {item.doneMeans && (
          <p className="text-xs leading-4 text-muted-foreground">
            {translate('完了条件:')}{item.doneMeans}
          </p>
        )}
        {item.status === 'needs_you' && item.question && (
          <div className="rounded-md bg-foreground/5 px-2 py-1.5">
            {item.question.ask?.questions.some(
              (question) => question.options.length > 0
            ) ? (
              <ItemAskDecisions
                bot={bot}
                item={item}
                onSurface={props.onSurface}
                onError={setError}
              />
            ) : (
              <>
                <div className="text-[13px] leading-5 text-foreground">
                  {translate('質問:')}{item.question.text}
                </div>
                <span className="block text-xs text-muted-foreground">
                  {translate('下のコメントで答えると、この Bot に伝わって進行中に戻ります')}</span>
              </>
            )}
          </div>
        )}
        {item.links.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {item.links.map((link) => (
              <span
                key={`${link.kind}:${link.ref}`}
                className="flex items-center gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs text-muted-foreground"
              >
                {link.kind === 'dispatch'
                  ? (link.title ?? link.ref)
                  : link.ref}
                {link.kind === 'dispatch' && link.state === 'working'
                  ? translate(' · 実行中')
                  : link.kind === 'dispatch' && link.state === 'completed'
                    ? translate(' · 完了')
                    : link.kind === 'dispatch' && link.state === 'failed'
                      ? translate(' · 失敗')
                      : ''}
              </span>
            ))}
          </div>
        )}
        {detail && detail.item.uid === item.uid && (
          <div className="flex flex-col gap-1 border-l border-border pl-2">
            {detail.events.map((event) => {
              const images =
                event.kind === 'commented' ? botItemCommentImages(event.data) : []
              return (
                <div key={event.id} className="flex flex-col gap-1">
                  <div className="text-xs leading-4 break-words whitespace-pre-wrap text-muted-foreground">
                    {itemEventLine(
                      event,
                      (botId) =>
                        props.allBots.find(
                          (candidate) => candidate.id === botId
                        )?.name ?? 'Bot'
                    )}
                    <span className="ml-1 tabular-nums">
                      {relativeAge(event.at)}
                    </span>
                  </div>
                  {images.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {images.map((image) => (
                        <ItemCommentImage
                          key={image.path}
                          botName={bot.name}
                          image={image}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {item.closeNote && (
          <p className="text-xs leading-4 text-muted-foreground">
            {item.status === 'done' ? translate('完了メモ') : translate('理由')}: {item.closeNote}
          </p>
        )}
      </div>
      {open && (
        <div className="flex shrink-0 flex-col gap-2 px-2 pt-2">
          <AttachmentChips
            attachments={commentAttachments}
            onRemove={(path) =>
              setCommentAttachments((prev) =>
                prev.filter((entry) => entry.path !== path)
              )
            }
          />
          <div className="flex items-start gap-1.5">
            <button
              type="button"
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={translate('ファイルを添付')}
              title={translate('ファイルを添付')}
              onClick={() => {
                void window.manta
                  .pickAttachments(bot.name)
                  .then((staged) =>
                    setCommentAttachments((prev) => [...prev, ...staged])
                  )
                  .catch(() => {})
              }}
            >
              <Paperclip className="size-4" />
            </button>
            <Textarea
              value={commentDraft}
              onChange={(event) => setCommentDraft(event.target.value)}
              onPaste={(event) => {
                void handleComposerPaste(event, {
                  botName: bot.name,
                  onAttachments: (staged) =>
                    setCommentAttachments((prev) => [...prev, ...staged])
                })
              }}
              placeholder={translate('コメント（Bot に届きます）')}
              aria-label={translate('コメント')}
              rows={2}
              className="flex-1 resize-none text-[13px]"
            />
            <Button
              size="sm"
              disabled={!commentDraft.trim() && commentAttachments.length === 0}
              onClick={sendComment}
            >
              {translate('送信')}</Button>
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              value={linkDraft}
              onChange={(event) => setLinkDraft(event.target.value)}
              placeholder={translate('リンク（URL や PR）')}
              aria-label={translate('リンク')}
              className="h-8 flex-1 text-[13px]"
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!linkDraft.trim()}
              onClick={() => {
                const ref = linkDraft.trim()
                setLinkDraft('')
                void run(() => window.manta.linkItem(bot.name, item.uid, ref))
              }}
            >
              {translate('追加')}</Button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="secondary">
                  {translate('状態:')}{itemStatusLabels()[item.status]}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem
                  onSelect={() =>
                    void run(() =>
                      window.manta.setItem(bot.name, item.uid, {
                        status: 'working'
                      })
                    )
                  }
                >
                  {translate('進行中にする')}</DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    void run(() =>
                      window.manta.setItem(bot.name, item.uid, {
                        status: 'planned'
                      })
                    )
                  }
                >
                  {translate('予定にする')}</DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => setPendingAction('waiting')}
                >
                  {translate('待ちにする（理由つき）')}</DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => setPendingAction('needs_you')}
                >
                  {translate('対応待ちにする（質問つき）')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="secondary">
                  <Moon />
                  {translate('スヌーズ')}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {itemSnoozeOptions().map((option) => (
                  <DropdownMenuItem
                    key={option.id}
                    onSelect={() =>
                      void run(() =>
                        window.manta.snoozeItem(
                          bot.name,
                          item.uid,
                          option.until
                        )
                      )
                    }
                  >
                    {option.label}
                  </DropdownMenuItem>
                ))}
                {item.snoozedUntil !== null && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void run(() => window.manta.unsnoozeItem(bot.name, item.uid))
                    }
                  >
                    {translate('スヌーズを解除')}</DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="secondary">
                  {translate('担当を変更')}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem
                  onSelect={() =>
                    void run(() =>
                      window.manta.reassignItem(bot.name, item.uid, {
                        kind: 'owner'
                      })
                    )
                  }
                >
                  {translate('あなた')}</DropdownMenuItem>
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
                      {candidate.name}{translate('（起こします）')}</DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              size="sm"
              onClick={() =>
                void run(() => window.manta.doneItem(bot.name, item.uid))
              }
            >
              <Check />
              {translate('完了')}</Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setPendingAction('cancel')}
            >
              {translate('キャンセル')}</Button>
          </div>
          {pendingAction && (
            <div className="flex items-start gap-1.5">
              <Textarea
                value={pendingText}
                onChange={(event) => setPendingText(event.target.value)}
                placeholder={
                  pendingAction === 'waiting'
                    ? translate('何を待っているか')
                    : pendingAction === 'needs_you'
                      ? translate('質問（空でも可）')
                      : translate('キャンセルの理由')
                }
                aria-label={translate('理由や質問')}
                rows={2}
                className="flex-1 resize-none text-[13px]"
              />
              <Button
                size="sm"
                disabled={
                  pendingAction !== 'needs_you' && !pendingText.trim()
                }
                onClick={() => void applyPendingAction()}
              >
                {translate('適用')}</Button>
            </div>
          )}
        </div>
      )}
      {place && (
        <div
          className="flex shrink-0 items-center gap-0.5 px-2 pt-1.5"
          role="group"
          aria-label={translate('項目 {index} / {total}', place)}
          data-item-stepper=""
        >
          <span className="flex-1" />
          <span className="px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {translate('{index} / {total}', place)}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={translate('前の項目')}
            title={translate('前の項目')}
            data-item-step="previous"
            disabled={!canPrev}
            onClick={() => props.onStep(-1)}
          >
            <ChevronUp />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={translate('次の項目')}
            title={translate('次の項目')}
            data-item-step="next"
            disabled={!canNext}
            onClick={() => props.onStep(1)}
          >
            <ChevronDown />
          </Button>
        </div>
      )}
    </div>
  )
}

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
 * Look around, Orca's other built-in row, stays not-adopted
 * (connector premise, owner decision 2026-12-07); the tidy-up row
 * stands because Manta's upkeep model exists (MemoryUpkeepView).
 */
function PanelAutomations(props: {
  bot: BotSummary
  schedules: ScheduleSummary[]
  upkeep: MemoryUpkeepView | undefined
  onToggleSchedule: (schedule: ScheduleSummary, enabled: boolean) => void
  onRunSchedule: (schedule: ScheduleSummary) => void
  onDeleteSchedule: (schedule: ScheduleSummary) => Promise<void>
  onToggleUpkeep: (on: boolean) => void
  onOpenSettingsPage: (page: BotSettingsPageId) => void
  onOpenAllAutomations: () => void
}): React.JSX.Element {
  const behavior = useContext(ChatBehaviorContext)
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState<ScheduleSummary | null>(null)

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
    Date.now()
  )
  const { visible, automationTotal, folds } = visiblePanelAutomationRows(rows)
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
    <PanelSection title={translate('自動化')} summary={automationTotal}>
      <div data-panel-automations="">
        {visible.map((row) => {
          if (row.kind === 'tidy-up') {
            return (
              <div
                key={row.key}
                data-automation-row="tidy-up"
                className="group flex min-w-0 items-start gap-2 rounded-sm px-2 py-1 hover:bg-accent"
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
                  <span className="block truncate text-xs leading-4 text-muted-foreground">
                    {row.on
                      ? props.upkeep?.setting.every === 'week'
                        ? translate('毎週')
                        : translate('毎晩')
                      : translate('一時停止中')}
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
          const schedule = row.schedule
          const running = schedule.lastRunStatus === 'running'
          const failed = schedule.lastRunStatus === 'failed'
          const detail = [
            scheduleTriggerLabel(schedule.trigger),
            scheduleOriginLabel(schedule),
            !schedule.enabled
              ? translate('一時停止中')
              : failed
                ? translate('失敗')
                : null
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <div
              key={row.key}
              data-automation-row={row.kind}
              data-schedule-id={schedule.id}
              className="group flex min-w-0 items-start gap-2 rounded-sm px-2 py-1 hover:bg-accent"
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
                <span className="block truncate text-xs leading-4 text-muted-foreground">
                  {detail}
                </span>
              </button>
              {schedule.enabled && schedule.nextRunAt && (
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {nextRunShort(schedule.nextRunAt)}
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
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[13px] leading-5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          >
            {translate('すべての自動化（{count}）', { count: automationTotal })}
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
 * section (the bot's pending proposals, in Orca's Up next place —
 * Look around itself stays unadopted, owner decision 2026-12-07),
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
function BotPanel(props: {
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
  onToggleSchedule: (schedule: ScheduleSummary, enabled: boolean) => void
  onRunSchedule: (schedule: ScheduleSummary) => void
  onDeleteSchedule: (schedule: ScheduleSummary) => Promise<void>
  onToggleUpkeep: (on: boolean) => void
  onOpenSettingsPage: (page: BotSettingsPageId) => void
  onOpenAllAutomations: () => void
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
      className="bot-panel relative flex shrink-0 flex-col border-l border-border bg-sidebar"
      style={{ width: props.width }}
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
        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-2 py-3">
        {props.tab === 'activity' && (
          <>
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
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={translate('設定')}
                title={translate('設定')}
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
            <ItemsBoard
              bot={bot}
              surface={props.itemsSurface}
              allBots={props.allBots}
              onSurface={(surface) => props.onItemsSurface(bot.name, surface)}
              asks={props.asks}
              askActions={props.askActions}
              onOpenItem={(uid, walk, action) => setOpenItem({ uid, walk, action })}
              suspended={openItem !== null}
            />
            <PanelAutomations
              bot={bot}
              schedules={props.schedules}
              upkeep={props.upkeep}
              onToggleSchedule={props.onToggleSchedule}
              onRunSchedule={props.onRunSchedule}
              onDeleteSchedule={props.onDeleteSchedule}
              onToggleUpkeep={props.onToggleUpkeep}
              onOpenSettingsPage={props.onOpenSettingsPage}
              onOpenAllAutomations={props.onOpenAllAutomations}
            />
            {props.proposalEntries.length > 0 && (
              <PanelSection
                title={translate('提案')}
                summary={props.proposalEntries.length}
              >
                {props.proposalEntries.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex min-w-0 items-start gap-2 rounded-sm px-2 py-1 hover:bg-accent"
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
            )}
            <PanelSection title={translate('ワーカー')} summary={dispatches.length}>
              {dispatches.map((dispatch) => (
                <PanelRow
                  key={dispatch.id}
                  glyph={dispatchGlyph(dispatch.status)}
                  title={dispatch.task}
                  detail={`${dispatch.workerName} · ${dispatch.projectName}`}
                  trailing={relativeAge(
                    Date.parse(dispatch.finishedAt ?? dispatch.createdAt)
                  )}
                  onClick={() => props.onOpenDispatch(dispatch.id)}
                />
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
 * The strip the surface-following panels wear (batch AU, SW-06):
 * the bot panel's segment set belongs to a bot; a group room and a
 * worker conversation each have just the one place — their items /
 * activity — so the strip shows the single ホーム segment as the
 * active place and the close control, nothing else.
 */
function PanelSurfaceStrip(props: {
  onClosePanel: () => void
}): React.JSX.Element {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-sidebar-border bg-sidebar px-2">
      <button
        type="button"
        aria-selected={true}
        className="h-6.5 shrink-0 rounded-full bg-background px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.12)]"
      >
        {translate('ホーム')}
      </button>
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
function GroupPanel(props: {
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
      className="bot-panel relative flex shrink-0 flex-col overflow-hidden border-l border-sidebar-border bg-sidebar text-sidebar-foreground [--group-face-ring:var(--sidebar)]"
      style={{ width: props.width }}
    >
      <PanelResizeHandle
        width={props.width}
        onResize={props.onResizePanel}
        onCommit={props.onCommitPanelWidth}
      />
      <PanelSurfaceStrip onClosePanel={props.onClosePanel} />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div className="scrollbar-sleek flex h-full flex-col gap-2 overflow-y-auto px-2 pt-1 pb-3">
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
function WorkerActivityPanel(props: {
  bot: BotSummary
  /** The open worker conversation whose own dispatches these are. */
  worker: WorkerSummary
  workers: WorkerSummary[]
  onOpenWorker: (workerId: string) => void
  onStopWorker: (workerId: string) => void
  width: number
  onResizePanel: (width: number) => void
  onCommitPanelWidth: (width: number) => void
  onClosePanel: () => void
}): React.JSX.Element {
  const nested = props.workers.filter(
    (worker) =>
      worker.chat?.kind === 'worker' && worker.chat.workerId === props.worker.id
  )
  const running = nested.filter((worker) => worker.status === 'running')
  const finished = nested.filter((worker) => worker.status !== 'running')
  const originName = props.worker.lastTask?.task ?? props.worker.workerName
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
      className="bot-panel relative flex shrink-0 flex-col overflow-hidden border-l border-sidebar-border bg-sidebar text-sidebar-foreground"
      style={{ width: props.width }}
    >
      <PanelResizeHandle
        width={props.width}
        onResize={props.onResizePanel}
        onCommit={props.onCommitPanelWidth}
      />
      <PanelSurfaceStrip onClosePanel={props.onClosePanel} />
      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pt-1 pb-3">
        {nested.length === 0 && (
          <p className="px-2 py-1 text-[13px] text-muted-foreground">
            {translate('まだ依頼はありません')}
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

/** A memory history row's author, in the surface's words. */
function memoryAuthorLabel(by: BotMemoryHistoryView['by']): string {
  switch (by.kind) {
    case 'chat':
      return by.source ? translate('チャット · {source}', { source: by.source }) : translate('チャット')
    case 'kept':
      return translate('保持（消えた事実の復元）')
    case 'owner':
      return translate('オーナー（設定から）')
    case 'upkeep':
      return translate('記憶の整理（自動）')
    case 'undo':
      return translate('元に戻す')
  }
}

/** A recorded memory line without its bullet, for row labels. */
function memoryLineText(line: string): string {
  return line.replace(/^\s*[-*]\s+/, '')
}

/**
 * The facts list both memory surfaces share (G12; Orca's
 * BotMemoryList): a search filter over the facts, an editor per fact
 * (the words are the identity — saving goes through the same
 * guard/history machinery as 忘れる）, and the topic files listed
 * under the facts (the archive apart, as Orca lists it). The editor
 * is a dialog with a real multiline field (batch M): the panel's
 * inline strip was too cramped to reword a fact in, which is the
 * whole point of the surface.
 */
function MemoryFactsList(props: {
  surface: BotMemorySurface | undefined
  onForget: (fact: BotMemoryFactView) => void
  onEdit: (fact: BotMemoryFactView, newText: string) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [editingFact, setEditingFact] = useState<BotMemoryFactView | null>(null)
  const [draft, setDraft] = useState('')
  const facts = props.surface?.facts ?? []
  const needle = query.trim().toLowerCase()
  const shown = needle
    ? facts.filter((fact) => fact.text.toLowerCase().includes(needle))
    : facts
  const topics = props.surface?.topics ?? []
  return (
    <div className="flex min-w-0 flex-col">
      {facts.length > 3 && (
        <div className="px-2 pt-1 pb-1.5">
          <Input
            className="h-7 text-[13px]"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={translate('記憶を検索')}
            aria-label={translate('記憶を検索')}
          />
        </div>
      )}
      {shown.map((fact) => (
        <div
          key={fact.line}
          className="group/item flex min-w-0 items-start gap-2 rounded-sm px-2 py-1 hover:bg-accent"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-5 text-foreground">
              {fact.text}
            </span>
            <span className="block truncate text-xs leading-4 text-muted-foreground">
              {[fact.date, fact.source ? `from: ${fact.source}` : null]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            onClick={() => {
              setDraft(fact.text)
              setEditingFact(fact)
            }}
          >
            {translate('編集')}</Button>
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            onClick={() => props.onForget(fact)}
          >
            {translate('忘れる')}</Button>
        </div>
      ))}
      <Dialog
        open={editingFact !== null}
        onOpenChange={(open) => {
          if (!open) setEditingFact(null)
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{translate('記憶を編集')}</DialogTitle>
            <DialogDescription>
              {translate('この Bot が覚えている事実を書き直します。元の文は「記憶の履歴」に残るので、あとから元に戻せます。')}</DialogDescription>
          </DialogHeader>
          <Textarea
            autoFocus
            rows={6}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label={translate('事実を編集')}
            className="text-[13px] leading-6"
          />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEditingFact(null)}>
              {translate('キャンセル')}</Button>
            <Button
              size="sm"
              disabled={!draft.trim() || draft.trim() === editingFact?.text}
              onClick={() => {
                if (editingFact && draft.trim()) {
                  props.onEdit(editingFact, draft)
                  setEditingFact(null)
                }
              }}
            >
              {translate('保存')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {facts.length === 0 && (
        <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
          {translate('まだありません。会話の中で Bot が覚えた事実がここに並びます')}</div>
      )}
      {facts.length > 0 && shown.length === 0 && (
        <div className="px-2 py-1 text-xs leading-4 text-muted-foreground">
          {translate('「')}{query}{translate('」に一致する事実はありません')}</div>
      )}
      {(topics.length > 0 || props.surface?.archive) && (
        <div className="px-2 pt-2">
          <div className="pb-1 text-xs font-medium text-muted-foreground">{translate('トピック')}</div>
          {topics.map((topic) => (
            <div
              key={topic.name}
              className="flex min-w-0 items-baseline gap-2 py-0.5 text-[13px] leading-5"
            >
              <span className="min-w-0 flex-1 truncate text-foreground">
                {topic.name}.md
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {topic.facts} {translate('件')}</span>
            </div>
          ))}
          {props.surface?.archive && (
            <div className="flex min-w-0 items-baseline gap-2 py-0.5 text-[13px] leading-5">
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {translate('archive.md（整理で退避した事実）')}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * A form dropdown on the ported Radix Select primitive — the renderer
 * has no native <select> left. Options are plain value/label pairs;
 * the trigger takes Orca's sizes (the settings shell's density rules
 * shrink triggers there, as in Orca).
 */
function FormSelect(props: {
  value: string
  onValueChange: (value: string) => void
  options: { value: string; label: string }[]
  className?: string
  size?: 'xs' | 'sm' | 'default'
  disabled?: boolean
  title?: string
}): React.JSX.Element {
  return (
    <Select value={props.value} onValueChange={props.onValueChange} disabled={props.disabled}>
      <SelectTrigger size={props.size ?? 'sm'} className={props.className} title={props.title}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {props.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * The settings segmented control (batch BA) — ported from Orca's
 * SettingsSegmentedControl (settings/form-controls, MIT): a
 * radiogroup of roving-tabindex buttons with arrow/Home/End keys.
 * Reduced to what Manta's settings use (text options, no tooltips
 * or disabled entries); the anatomy and classes are Orca's.
 */
function SettingsSegmentedControl(props: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  ariaLabel: string
}): React.JSX.Element {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const activeIndex = props.options.findIndex((option) => option.value === props.value)
  const tabStopIndex = activeIndex === -1 ? 0 : activeIndex
  const moveSelection = (startIndex: number, step: 1 | -1 | 'first' | 'last'): void => {
    const count = props.options.length
    const nextIndex =
      step === 'first'
        ? 0
        : step === 'last'
          ? count - 1
          : (startIndex + step + count) % count
    const next = props.options[nextIndex]
    if (next && next.value !== props.value) props.onChange(next.value)
    buttonRefs.current[nextIndex]?.focus()
  }
  return (
    <div
      role="radiogroup"
      aria-label={props.ariaLabel}
      className="inline-flex items-center rounded-md border border-border bg-background/50 p-0.5"
    >
      {props.options.map((option, index) => {
        const active = option.value === props.value
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={index === tabStopIndex ? 0 : -1}
            onClick={() => props.onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault()
                moveSelection(index, 1)
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault()
                moveSelection(index, -1)
              } else if (event.key === 'Home') {
                event.preventDefault()
                moveSelection(index, 'first')
              } else if (event.key === 'End') {
                event.preventDefault()
                moveSelection(index, 'last')
              }
            }}
            className={cn(
              'rounded-sm px-3 py-1 text-center text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
              active
                ? 'bg-accent font-medium text-accent-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The settings shell's section anatomy, copied from Orca's
 * SettingsSection: a ruled header (title + description) over a stack
 * of groups.
 */
function SettingsSection(props: {
  title: string
  description?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-6">
      <div className="border-b border-border/60 pb-5">
        <h2 className="text-2xl font-semibold leading-tight">{props.title}</h2>
        {props.description && (
          <p className="pt-1 text-sm leading-6 text-muted-foreground">{props.description}</p>
        )}
      </div>
      <div className="flex flex-col gap-8">{props.children}</div>
    </section>
  )
}

/**
 * One settings group, copied from Orca's SettingsGroup: the title sits
 * outside the card; rows inside divide by hairlines the group body
 * draws (nested rows — an add form's second line — stay undivided,
 * Orca's own rule).
 */
function SettingsGroup(props: {
  title: string
  description?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-3">
      <div>
        <h3 data-settings-group-heading="" className="text-base font-semibold">
          {props.title}
        </h3>
        {props.description && (
          <p
            data-settings-group-description=""
            className="pt-0.5 text-xs leading-relaxed text-muted-foreground"
          >
            {props.description}
          </p>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card/50 shadow-xs">
        <div className="px-5 [&_[data-settings-row]:not(:where([data-settings-row] [data-settings-row]))]:border-t [&_[data-settings-row]:not(:where([data-settings-row] [data-settings-row]))]:border-t-border [&_[data-settings-row]:not(:where([data-settings-row] [data-settings-row])):first-child]:border-t-0">
          {props.children}
        </div>
      </div>
    </section>
  )
}

/**
 * One leaf row inside a settings group: label + detail on the left,
 * the control on the right. The shell's density CSS gives the row its
 * padding and scales the label/detail text.
 */
function SettingsRow(props: {
  label: string
  description?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div data-settings-row="" className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <div data-slot="label" className="truncate font-medium">
          {props.label}
        </div>
        {props.description && (
          <p className="truncate text-xs text-muted-foreground" title={props.description}>
            {props.description}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{props.children}</div>
    </div>
  )
}

/**
 * The bot settings view's inset groups and rows (batch AL) — ported
 * from Orca's BotSettingsRows: a muted card of rows under a small
 * heading, with an optional foot line. Hairlines between rows start
 * at the text, under an icon only when both rows have one. Direct
 * children mark themselves with `data-inset-row` (set by
 * SettingsInsetRow) instead of a universal sibling selector.
 */
const INSET_GROUP = cn(
  'overflow-hidden rounded-[10px] bg-foreground/[0.035]',
  '[&>[data-inset-row]+[data-inset-row]]:relative [&>[data-inset-row]+[data-inset-row]]:before:pointer-events-none [&>[data-inset-row]+[data-inset-row]]:before:absolute [&>[data-inset-row]+[data-inset-row]]:before:top-0',
  "[&>[data-inset-row]+[data-inset-row]]:before:right-0 [&>[data-inset-row]+[data-inset-row]]:before:left-3 [&>[data-inset-row]+[data-inset-row]]:before:border-t [&>[data-inset-row]+[data-inset-row]]:before:border-border [&>[data-inset-row]+[data-inset-row]]:before:content-['']",
  '[&>[data-inset-row][data-row-icon]+[data-inset-row][data-row-icon]]:before:left-[38px]'
)

function SettingsInsetGroup(props: {
  title?: React.ReactNode
  /** At the heading's end, such as Add. */
  action?: React.ReactNode
  foot?: React.ReactNode
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section className={cn('flex min-w-0 flex-col gap-1.5', props.className)}>
      {props.title || props.action ? (
        <div className="flex min-h-5 items-center gap-1.5 px-3">
          <h3 className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-muted-foreground">
            {props.title}
          </h3>
          {props.action}
        </div>
      ) : null}
      <div className={INSET_GROUP}>{props.children}</div>
      {props.foot ? (
        <p className="px-3 text-xs leading-[17px] text-muted-foreground">{props.foot}</p>
      ) : null}
    </section>
  )
}

const INSET_ROW =
  'flex min-h-11 w-full min-w-0 items-center gap-2.5 py-2 pr-2.5 pl-3 in-data-bot-settings-root:min-h-9 in-data-bot-settings-root:py-1 text-left text-[13px] outline-none'

function InsetRowText(props: {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  wrapDetail?: boolean
  value?: string | null
  muted?: boolean
}): React.JSX.Element {
  return (
    <>
      {props.icon ? (
        <span
          className={cn(
            'flex w-4 shrink-0 justify-center text-muted-foreground [&_svg]:size-4 in-data-bot-settings-root:[&_svg]:size-3.5',
            props.detail ? 'self-start pt-px' : null
          )}
        >
          {props.icon}
        </span>
      ) : null}
      {/* With a value, the title keeps its width up to 70% and the value gives way first. */}
      <span className={cn('min-w-0', props.value ? 'max-w-[70%] flex-[1_0_auto]' : 'flex-1')}>
        <span
          className={cn(
            'block truncate font-medium leading-[18px]',
            props.muted ? 'text-muted-foreground' : null
          )}
        >
          {props.title}
        </span>
        {props.detail ? (
          <span
            className={cn(
              'block text-xs leading-4 text-muted-foreground',
              props.wrapDetail ? 'break-words' : 'truncate'
            )}
          >
            {props.detail}
          </span>
        ) : null}
      </span>
      {props.value ? (
        // Whole or not at all: a value wider than its room wraps past the empty first item onto a
        // clipped second line. Screen readers still hear "Computer, This Mac" as the row's name.
        <span className="ml-auto flex h-4 min-w-0 flex-wrap justify-end overflow-hidden text-xs leading-4 text-muted-foreground">
          <span aria-hidden className="h-4 w-0 shrink-0" />
          <span className="shrink-0 whitespace-nowrap">
            <span className="sr-only">, </span>
            {props.value}
          </span>
        </span>
      ) : null}
    </>
  )
}

type SettingsInsetRowProps = {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  /** The second line wraps instead of truncating, for descriptions. */
  wrapDetail?: boolean
  /** A short muted value at the row's end; shown only when it fits whole. */
  value?: string | null
  /** A control at the row's end (a switch, a button). Without one, `onOpen` draws a chevron. */
  end?: React.ReactNode
  onOpen?: () => void
  /** The subpage it opens, so Back returns focus here. */
  page?: BotSettingsPageId
  /** Wraps the end control under the text when the view is narrow. */
  wrapEnd?: boolean
  muted?: boolean
  className?: string
}

/** One row: opens a subpage when it has `onOpen` and no `end`; otherwise holds its control. */
function SettingsInsetRow({
  end,
  onOpen,
  page,
  wrapEnd,
  className,
  ...text
}: SettingsInsetRowProps): React.JSX.Element {
  if (onOpen && end === undefined) {
    return (
      <button
        type="button"
        data-inset-row=""
        data-settings-page={page}
        data-row-icon={text.icon ? '' : undefined}
        aria-label={typeof text.title === 'string' ? text.title : undefined}
        onClick={onOpen}
        className={cn(
          INSET_ROW,
          'transition-colors hover:bg-accent/60 focus-visible:bg-accent/60',
          className
        )}
      >
        <InsetRowText {...text} />
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    )
  }
  return (
    <div
      data-inset-row=""
      data-row-icon={text.icon ? '' : undefined}
      className={cn(
        INSET_ROW,
        wrapEnd ? '@max-[420px]/bot-settings-view:flex-wrap' : null,
        onOpen ? 'transition-colors has-[>button:hover]:bg-accent/60' : null,
        className
      )}
    >
      {onOpen ? (
        // The text opens the subpage; the control at the end acts on its own.
        <button
          type="button"
          data-settings-page={page}
          aria-label={typeof text.title === 'string' ? text.title : undefined}
          onClick={onOpen}
          className="-my-2 -ml-3 flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-2 pl-3 in-data-bot-settings-root:-my-1 in-data-bot-settings-root:py-1 text-left outline-none focus-visible:bg-accent/60"
        >
          <InsetRowText {...text} />
        </button>
      ) : (
        <InsetRowText {...text} />
      )}
      {end ? (
        <div
          className={cn(
            'flex shrink-0 items-center gap-1.5',
            wrapEnd
              ? '@max-[420px]/bot-settings-view:basis-full @max-[420px]/bot-settings-view:pl-6.5'
              : null
          )}
        >
          {end}
        </div>
      ) : null}
    </div>
  )
}

/** A switch in a bot settings row (Orca's BotSettingsSwitch): compact track, extended pointer target. */
function BotSettingsSwitch(
  props: React.ComponentProps<typeof Switch>
): React.JSX.Element {
  return (
    <Switch {...props} size="compact" className="relative after:absolute after:-inset-2" />
  )
}

/**
 * One drill-in of the bot settings view (batch AL); the root has
 * none. 'schedules' and 'workers' are Manta's own pages — Orca hosts
 * automations in the panel home and has no per-bot worker roster —
 * recorded in BENCHMARK §37. Orca's 'connectors' / 'who-can-ask' /
 * 'look-around' / 'sharing' pages have no Manta counterpart (F3 /
 * owner decisions) and are absent on purpose.
 */
type BotSettingsPageId =
  | 'agent'
  | 'permissions'
  | 'computer'
  | 'schedules'
  | 'tidy-up'
  | 'soul'
  | 'memory'
  | 'tools'
  | 'skills'
  | 'workers'

function botSettingsPageTitle(page: BotSettingsPageId): string {
  switch (page) {
    case 'agent':
      return translate('Agent とモデル')
    case 'permissions':
      return translate('権限')
    case 'computer':
      return translate('コンピュータ')
    case 'schedules':
      return translate('スケジュール')
    case 'tidy-up':
      return translate('メモリーのメンテナンス')
    case 'soul':
      return translate('ソウル')
    case 'memory':
      return translate('メモリー')
    case 'tools':
      return translate('ツール')
    case 'skills':
      return translate('スキル')
    case 'workers':
      return translate('ワーカー')
  }
}

/**
 * One account in the settings Accounts page, on Orca's AccountCard
 * anatomy: name + runtime tag (+ an attention tag when signed out),
 * the identity line under it, and the sign-in action on the right.
 * Manta has no "active account" state to mark — accounts are only
 * referenced by bots — so the card's states are signed-in and
 * needs-sign-in only (map adaptation A10).
 */
/**
 * The remaining time until an ISO instant, in Orca's compact
 * duration form (batch AN; its formatResetDuration floors to whole
 * units: "47m", "3h 54m", "6d 7h" — the label a usage window
 * carries next to its percent). A passed reset reads as the now
 * word, as Orca's does.
 */
function usageResetDuration(resetsAt: string | null, now: number): string | null {
  if (!resetsAt) return null
  const ms = Date.parse(resetsAt) - now
  if (!Number.isFinite(ms)) return null
  if (ms <= 0) return translate('今')
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) {
    return translate('{durationMinutes}分', { durationMinutes: Math.max(1, minutes) })
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    const rest = minutes % 60
    return rest > 0
      ? translate('{durationHours}時間{durationMinutes}分', {
          durationHours: hours,
          durationMinutes: rest
        })
      : translate('{durationHours}時間', { durationHours: hours })
  }
  const days = Math.floor(hours / 24)
  const restHours = hours % 24
  return restHours > 0
    ? translate('{durationDays}日{durationHours}時間', {
        durationDays: days,
        durationHours: restHours
      })
    : translate('{durationDays}日', { durationDays: days })
}

/**
 * One usage window as the strip and the account menu speak it
 * (batch AN, Orca's status-bar section form): the used percent and
 * the window's OWN reset duration — "72% 1h 53m" — with the
 * window's name standing in only when the provider names no reset.
 * Every window gets its segment; no window's reset stands in for
 * another's. A window with no percent (a session announcement that
 * carried none) speaks its label and status instead, with its
 * duration while the reset is still ahead.
 */
function usageWindowSegment(
  window: UsageWindow,
  now: number,
  display: UsagePercentageDisplay
): string {
  const duration = usageResetDuration(window.resetsAt, now)
  if (window.usedPercent !== null) {
    return `${getDisplayedUsagePercentage(window.usedPercent, display)}% ${duration ?? window.label}`
  }
  const status =
    window.status === 'rejected'
      ? translate('上限に達しています')
      : (window.status ?? '')
  const ahead =
    window.resetsAt !== null && Date.parse(window.resetsAt) > now ? duration : null
  return [window.label, status, ahead].filter(Boolean).join(' ')
}

/**
 * The provider glyphs (batch AY; Orca's ProviderIcon — the Claude
 * and OpenAI marks ported verbatim from provider-icons.tsx, MIT).
 * Orca's Antigravity mark is a raster favicon; Manta draws the
 * Gemini sparkle as a vector in its place.
 */
function ProviderIcon(props: {
  provider: AgentKind
  size?: number
}): React.JSX.Element {
  const size = props.size ?? 13
  if (props.provider === 'codex') {
    return (
      <svg
        fill="currentColor"
        fillRule="evenodd"
        height={size}
        width={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
      </svg>
    )
  }
  if (props.provider === 'antigravity') {
    return (
      <svg
        fill="currentColor"
        height={size}
        width={size}
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <path d="M12 1l2.5 8.5L23 12l-8.5 2.5L12 23l-2.5-8.5L1 12l8.5-2.5L12 1z" />
      </svg>
    )
  }
  return (
    <svg
      height={size}
      width={size}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
        fill="#D97757"
        fillRule="nonzero"
      />
    </svg>
  )
}

/**
 * One usage bar (batch AY; Orca's UsageBar). The track stays
 * neutral; the fill is the DISPLAYED percent, while its COLOR is
 * the tone's business: 'plain' (the default — muted grey) on every
 * surface except a provider's details card, which passes 'health'
 * and colors the fill by the RAW used percent. The saturated
 * green/amber fills Manta used to give the strip and the popover
 * at every level were never Orca's (BENCHMARK §51).
 */
function UsageBar(props: {
  usedPercent: number
  display: UsagePercentageDisplay
  tone?: UsageBarTone
  className?: string
  trackClassName?: string
}): React.JSX.Element {
  return (
    <span
      data-usage-bar
      className={cn(
        'block overflow-hidden rounded-full',
        props.trackClassName ?? 'bg-muted',
        props.className
      )}
    >
      <span
        className={cn(
          'block h-full rounded-full transition-all duration-300',
          usageBarClass(props.usedPercent, props.tone ?? 'plain')
        )}
        style={{
          width: `${getDisplayedUsagePercentage(props.usedPercent, props.display)}%`
        }}
      />
    </span>
  )
}

/** A window's consumption as surfaces rank it: a rejection reads as spent. */
function usageEffectivePercent(window: UsageWindow): number | null {
  if (window.status === 'rejected') return 100
  return window.usedPercent
}

/**
 * The tightest window of a reading (batch AY; Orca's
 * getTightestUsageSection): the most-consumed window, ranked by
 * the RAW used percent even when the display reads remaining.
 * `primaryOnly` skips scoped (per-model) windows — the roster
 * headline's scope; the strip's mini bar ranks every window.
 */
function usageTightestWindow(
  usage: AccountUsage,
  primaryOnly: boolean
): UsageWindow | null {
  let best: UsageWindow | null = null
  let bestPercent = -1
  for (const window of usage.windows) {
    if (primaryOnly && window.scoped) continue
    const percent = usageEffectivePercent(window)
    if (percent === null) continue
    if (percent > bestPercent) {
      best = window
      bestPercent = percent
    }
  }
  return best
}

/** The most-consumed scoped window at or above 90% (Orca's urgent scoped flag). */
function usageUrgentScopedWindow(usage: AccountUsage): UsageWindow | null {
  let best: UsageWindow | null = null
  let bestPercent = -1
  for (const window of usage.windows) {
    if (!window.scoped) continue
    const percent = usageEffectivePercent(window)
    if (percent === null || percent < 90) continue
    if (percent > bestPercent) {
      best = window
      bestPercent = percent
    }
  }
  return best
}

/**
 * The collapsed verbose row's metric line (batch AY; Orca's
 * DetailMetric row in UsageRosterPanel): one inline mini segment
 * per window — a small label, a 28×5 PLAIN bar, the value — never
 * the full-width labeled bars batch AQ rendered here. What the
 * 詳細/コンパクト tabs switch is exactly this: verbose carries
 * these metrics under the name; compact carries the one-line
 * summary at the header's right (UsageRowSummary).
 */
function UsageDetailMetrics(props: {
  usage: AccountUsage
  display: UsagePercentageDisplay
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {props.usage.windows.map((window) => {
        // Only a REPORTED percent becomes a metric: a rejection
        // announcement that carried none must not fabricate a
        // number here (its state reads in the details body).
        if (window.usedPercent === null) return null
        const percent = window.usedPercent
        return (
          <span key={window.label} className="flex shrink-0 items-center gap-1.5">
            <span className="text-[10px] text-muted-foreground">{window.label}</span>
            <UsageBar
              usedPercent={percent}
              display={props.display}
              className="h-[5px] w-7"
            />
            <span className="text-[11px] tabular-nums">
              {getDisplayedUsagePercentage(percent, props.display)}%
            </span>
          </span>
        )
      })}
    </div>
  )
}

/**
 * The compact row's right-aligned summary (batch AY; Orca's
 * UsageRosterRowSummary): the headline window's reset label — or,
 * while the headline is not itself urgent, the urgent scoped
 * window's flag — then the headline's PLAIN bar and value. The
 * headline is the tightest PRIMARY window; scoped windows never
 * stand in for it.
 */
function UsageRowSummary(props: {
  usage: AccountUsage
  now: number
  display: UsagePercentageDisplay
}): React.JSX.Element | null {
  const { usage, now, display } = props
  const headline = usageTightestWindow(usage, true)
  if (!headline) return null
  if (headline.usedPercent === null) {
    // A rejection that reported no percent: the summary carries
    // the state, never an invented number.
    return (
      <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
        {headline.status === 'rejected'
          ? translate('上限に達しています')
          : (headline.status ?? '')}
      </span>
    )
  }
  const headlinePercent = usageEffectivePercent(headline) ?? 0
  const scoped =
    getUsageHealthTone(headlinePercent) !== 'urgent'
      ? usageUrgentScopedWindow(usage)
      : null
  const resetDuration =
    !scoped && headline.resetsAt !== null && Date.parse(headline.resetsAt) > now
      ? usageResetDuration(headline.resetsAt, now)
      : null
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2">
      {scoped ? (
        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
          {scoped.label}{' '}
          {getDisplayedUsagePercentage(usageEffectivePercent(scoped) ?? 0, display)}%
        </span>
      ) : resetDuration ? (
        <span className="shrink-0 text-2xs text-muted-foreground">{resetDuration}</span>
      ) : null}
      <UsageBar
        usedPercent={headlinePercent}
        display={display}
        className="h-[5px] w-[30px]"
      />
      <span className="w-9 shrink-0 text-right text-[12px] font-medium tabular-nums">
        {getDisplayedUsagePercentage(headlinePercent, display)}%
      </span>
    </span>
  )
}

/**
 * One account's details form (batch AY; Orca's ProviderPanel —
 * the provider details card the roster row drills into, and the
 * shape Settings → Accounts' UsageBlock shares): the reset-credit
 * block under the identity (the available count and the next
 * expiry, Orca's sentence form), then one section per window —
 * the label with its own reset caption, the value, and a
 * full-width HEALTH bar under it (this card is the one surface
 * whose fills are colored, by the raw used percent) — then the
 * pay-as-you-go credits section, whose balance renders through
 * formatCreditCount ("61,555"), never as the raw decimal the
 * app-server sent. The consume action Orca puts next to the
 * credits is NOT here: spending a reset credit is the owner's
 * call, never a surface default (BENCHMARK §42, OWNER-DECISION).
 */
function UsageDetailsBody(props: {
  usage: AccountUsage
  now: number
  display: UsagePercentageDisplay
  /** The bar track: the popover's panel takes Orca's bg-muted; a card-embedded block takes bg-foreground/10. */
  trackClassName?: string
}): React.JSX.Element {
  const { usage, now, display } = props
  const creditExpiry =
    usage.resetCreditExpiresAt !== null
      ? usageResetDuration(usage.resetCreditExpiresAt, now)
      : null
  return (
    <div className="flex flex-col gap-3">
      {(usage.resetCredits !== null || creditExpiry !== null) && (
        <div className="text-[11px] leading-4 text-muted-foreground">
          {usage.resetCredits !== null && (
            <div>
              {translate('レート制限リセットが{count}回利用可能', {
                count: usage.resetCredits
              })}
            </div>
          )}
          {creditExpiry !== null && (
            <div className="text-muted-foreground/80">
              {translate('次は {duration} 後に期限切れ', { duration: creditExpiry })}
            </div>
          )}
        </div>
      )}
      {usage.windows.map((window) => {
        const percent = usageEffectivePercent(window)
        const caption =
          window.resetsAt !== null && Date.parse(window.resetsAt) > now
            ? usageResetDuration(window.resetsAt, now)
            : null
        return (
          <div key={window.label} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className="font-semibold text-foreground">{window.label}</span>
                {caption ? (
                  <span className="text-muted-foreground">
                    {' · '}
                    {translate('{duration}後にリセット', { duration: caption })}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 font-semibold text-foreground tabular-nums">
                {window.status === 'rejected'
                  ? translate('上限に達しています')
                  : percent !== null
                    ? `${getDisplayedUsagePercentage(percent, display)}%`
                    : (window.status ?? '')}
              </span>
            </div>
            {percent !== null && (
              <UsageBar
                usedPercent={percent}
                display={display}
                tone="health"
                className="h-[6px] w-full"
                trackClassName={props.trackClassName}
              />
            )}
          </div>
        )
      })}
      {usage.creditBalance !== null && (
        <div className="space-y-1">
          <div className="font-medium text-foreground">{translate('クレジット')}</div>
          <div className="text-muted-foreground">
            {usage.creditBalance.unlimited
              ? translate('無制限')
              : translate('利用可能 {amount} クレジット', {
                  amount: formatCreditCount(usage.creditBalance.amount)
                })}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * One account's proactive usage (D6; Orca's usage-tracking shape):
 * each plan window with its used percentage and its own reset
 * duration, the provider's own status where it reports one, and
 * Orca's details health tones on the bars (emerald / yellow from
 * 80% / red from 90%). `compact` renders the header menu's one
 * line — every window's segment, the strip's form (batch AN).
 */
function UsageBlock(props: {
  provider: AgentKind
  account: string
  compact?: boolean
}): React.JSX.Element | null {
  const { display } = useContext(UsageDisplayContext)
  const [usage, setUsage] = useState<AccountUsage | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let live = true
    window.manta
      .getAccountUsage(props.provider, props.account)
      .then((next) => {
        if (live) setUsage(next)
      })
      .catch(() => {
        if (live) setUsage(null)
      })
    return () => {
      live = false
    }
  }, [props.provider, props.account])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  if (!usage) return null
  if (props.compact) {
    // Batch AN: the menu's one line carries every window's own
    // segment (percent + its reset duration), the strip's form —
    // not the worst percent with some other window's reset.
    // Batch AY: the text itself stays uncolored at every level —
    // Orca colors no usage text outside the details card's bars.
    if (usage.windows.length === 0) return null
    return (
      <span>
        {usage.windows.map((window) => usageWindowSegment(window, now, display)).join(' · ')}
      </span>
    )
  }
  return (
    <div className="flex flex-col gap-1 pt-1">
      {usage.source === 'unavailable' && (
        <span className="text-2xs leading-4 text-muted-foreground">
          {translate('このプロバイダーには使用量の読み取りがありません')}</span>
      )}
      {usage.source === 'error' && (
        <span className="text-2xs leading-4 text-destructive">
          {translate('使用量を取得できませんでした')}{usage.error ? translate('：{error}', { error: usage.error }) : ''}
        </span>
      )}
      {usage.source === 'session' && usage.windows.length === 0 && (
        <span className="text-2xs leading-4 text-muted-foreground">
          {translate('使用量はまだ取得できていません（会話すると更新されます）')}</span>
      )}
      <UsageDetailsBody
        usage={usage}
        now={now}
        display={display}
        trackClassName="bg-foreground/10"
      />
      <button
        type="button"
        className="self-start text-2xs leading-4 text-muted-foreground underline-offset-2 hover:underline"
        onClick={() => {
          window.manta
            .getAccountUsage(props.provider, props.account, true)
            .then(setUsage)
            .catch(() => {})
        }}
      >
        {translate('使用量を更新')}</button>
    </div>
  )
}

/**
 * The usage roster (batch AQ): EVERY account's usage, through the
 * same per-account read UsageBlock uses. Batch T/AN's strip showed
 * only the selected bot's account; the owner's real-machine
 * comparison (2026-12-08) proved Orca's strip is account-global —
 * and a single-account fixture could not tell the two scopes
 * apart. Entries are ordered by provider (picker order), then by
 * the accounts list's own order. A read that itself fails answers
 * as an error entry, never a stuck spinner.
 */
interface UsageRosterEntry {
  account: AccountSummary
  usage: AccountUsage
}

function useUsageRoster(refreshKey: string): {
  entries: UsageRosterEntry[] | null
  refreshing: boolean
  refresh: (force: boolean) => void
  now: number
} {
  const [entries, setEntries] = useState<UsageRosterEntry[] | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const load = useCallback((force: boolean) => {
    setRefreshing(true)
    void window.manta
      .listAccounts()
      .then((accounts) => {
        const ordered = [...accounts].sort(
          (a, b) => AGENT_KINDS.indexOf(a.provider) - AGENT_KINDS.indexOf(b.provider)
        )
        // The account identities (labels included) land at once,
        // carrying each account's previous reading until its fresh
        // one resolves — a rename shows immediately, and one slow
        // read never holds the whole roster back.
        setEntries((previous) => {
          const before = new Map(
            (previous ?? []).map((entry) => [
              `${entry.account.provider}/${entry.account.name}`,
              entry.usage
            ])
          )
          return ordered.map((account) => ({
            account,
            usage: before.get(`${account.provider}/${account.name}`) ?? {
              provider: account.provider,
              account: account.name,
              readAt: new Date().toISOString(),
              source: 'session',
              windows: [],
              plan: null,
              resetCredits: null,
              resetCreditExpiresAt: null,
              creditBalance: null,
              error: null
            }
          }))
        })
        let pending = ordered.length
        if (pending === 0) setRefreshing(false)
        for (const account of ordered) {
          window.manta
            .getAccountUsage(account.provider, account.name, force)
            .catch(
              (): AccountUsage => ({
                provider: account.provider,
                account: account.name,
                readAt: new Date().toISOString(),
                source: 'error',
                windows: [],
                plan: null,
                resetCredits: null,
                resetCreditExpiresAt: null,
                creditBalance: null,
                error: null
              })
            )
            .then((usage) => {
              setEntries((current) =>
                (current ?? []).map((entry) =>
                  entry.account.provider === account.provider &&
                  entry.account.name === account.name
                    ? { account: entry.account, usage }
                    : entry
                )
              )
              pending -= 1
              if (pending === 0) setRefreshing(false)
            })
        }
      })
      .catch(() => setRefreshing(false))
  }, [])
  useEffect(() => {
    load(false)
    const timer = setInterval(() => load(false), 60_000)
    return () => clearInterval(timer)
  }, [load])
  // A rename of the current bot's account (its label is part of
  // the key) re-reads the roster at once instead of waiting out
  // the cadence — the strip names accounts by their labels.
  const firstKey = useRef(refreshKey)
  useEffect(() => {
    if (firstKey.current === refreshKey) return
    firstKey.current = refreshKey
    load(false)
  }, [refreshKey, load])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return { entries, refreshing, refresh: load, now }
}

/** The unit label at the strip's left edge (Orca's UsageUnitLabel):
 * it names what the percentages count — 使用済み or 残り. */
function usageUnitLabel(display: UsagePercentageDisplay): string {
  return display === 'used' ? translate('使用済み') : translate('残り')
}

/**
 * One window's strip segment text (batch AY; Orca's WindowLabel):
 * the percent and, in the verbose density, the window's own reset
 * duration (or its name when the provider names no reset). The
 * compact density renders the value alone, bright with its unit
 * smaller and faded — Orca's compact headline label is empty
 * (batch AZ). Neither form colors the text — Orca's strip carries
 * no amber at any level (the ≥80% rule there drives chip
 * retention under width pressure, a layout Manta does not have).
 */
function UsageStripSegmentText(props: {
  window: UsageWindow
  now: number
  display: UsagePercentageDisplay
  compact: boolean
}): React.JSX.Element {
  const { window, now, display } = props
  // The percent form needs a REPORTED percent; a percent-less
  // window (a bare status announcement) keeps the text form.
  const percent = window.usedPercent
  if (percent === null) {
    return (
      <span className="tabular-nums">{usageWindowSegment(window, now, display)}</span>
    )
  }
  const duration = usageResetDuration(window.resetsAt, now)
  const rest = duration ?? window.label
  const shown = getDisplayedUsagePercentage(percent, display)
  if (!props.compact) {
    return <span className="tabular-nums">{`${shown}% ${rest}`}</span>
  }
  // Batch AZ: Orca's compact headline section carries an EMPTY label
  // for time windows ("Compact shows the percent only; reset
  // countdowns live in the tooltip") — the compact strip segment is
  // the percent alone, no duration, no window name.
  return (
    <span className="tabular-nums">
      <span className="text-foreground">
        {shown}
        <span className="text-[0.82em] opacity-70">%</span>
      </span>
    </span>
  )
}

/**
 * One account's strip segment group (batch AY; Orca's
 * ProviderSegment anatomy): the PROVIDER ICON leads (12px) — no
 * provider or account name text at all when the provider has a
 * single account in the roster; the account's own label joins
 * only when a second account of the same provider must be told
 * apart (Orca's strip carries one segment per provider — its
 * active account — and tells accounts apart by label in its
 * account rows; Manta's account-global strip keeps every account
 * and borrows that label for exactly the multi-account case).
 * Then, in the verbose density, ONE mini bar for the tightest
 * window (48×6, PLAIN fill — the strip is never colored, at any
 * level) and every window's own segment joined by '·'; the
 * compact density keeps only the headline percent (batch AZ).
 * The segment form follows the popover's density mode, as Orca's
 * StatusBarUsageMode drives both surfaces. Batch AN/AQ's amber
 * bar and amber text here are superseded (BENCHMARK §51).
 */
function UsageAccountSegments(props: {
  entry: UsageRosterEntry
  now: number
  display: UsagePercentageDisplay
  mode: UsagePopoverMode
  showAccountName: boolean
}): React.JSX.Element {
  const { entry, now, display } = props
  const usage = entry.usage
  const tightest = usageTightestWindow(usage, false)
  // Batch AZ: the strip form follows Orca's StatusBarUsageMode for
  // real (getStatusBarUsageSections): VERBOSE renders the headline
  // mini bar plus every window's section with its reset label;
  // COMPACT (the default on both sides) renders NO bar and only the
  // headline (tightest) window's percent. AY had ported the number
  // transform and the compact percent typography but kept the
  // verbose anatomy in both modes — the AZ rig's seeded-usage sweep
  // caught it, because at matched defaults Orca's strip showed a
  // bare percent where Manta showed bars and durations.
  const compact = props.mode === 'compact'
  const segmentWindows = compact ? (tightest ? [tightest] : []) : usage.windows
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <ProviderIcon provider={entry.account.provider} size={12} />
      {props.showAccountName && (
        <span className="text-muted-foreground">
          {entry.account.displayName ?? entry.account.name}
        </span>
      )}
      {!compact && tightest && (
        <UsageBar
          usedPercent={usageEffectivePercent(tightest) ?? 0}
          display={display}
          className="h-[6px] w-[48px] shrink-0"
        />
      )}
      <span className="flex shrink-0 items-center gap-1.5">
        {segmentWindows.map((window, index) => (
          <span key={window.label} className="flex shrink-0 items-center gap-1.5">
            {index > 0 && <span className="text-muted-foreground">·</span>}
            <UsageStripSegmentText
              window={window}
              now={now}
              display={display}
              compact={compact}
            />
          </span>
        ))}
      </span>
    </span>
  )
}

/**
 * The strip popover's density (Orca's StatusBarUsageMode): the
 * popover's own persisted choice, defaulting to Orca's default.
 */
type UsagePopoverMode = 'verbose' | 'compact'

const USAGE_POPOVER_MODE_KEY = 'manta.usage.popoverMode'

function storedUsagePopoverMode(): UsagePopoverMode {
  try {
    return window.localStorage.getItem(USAGE_POPOVER_MODE_KEY) === 'verbose'
      ? 'verbose'
      : 'compact'
  } catch {
    return 'compact'
  }
}

/** The soonest future reset among a usage's windows, as a caption. */
function usageSoonestResetCaption(usage: AccountUsage, now: number): string | null {
  let soonest: string | null = null
  for (const window of usage.windows) {
    if (window.resetsAt === null) continue
    if (Date.parse(window.resetsAt) <= now) continue
    if (soonest === null || window.resetsAt < soonest) soonest = window.resetsAt
  }
  if (soonest === null) return null
  const duration = usageResetDuration(soonest, now)
  return duration
    ? translate('{duration}後にリセット', { duration })
    : null
}

/**
 * One account's row in the usage popover (batch AY; Orca's
 * UsageRow, converged onto Manta's account-first roster): the
 * provider icon in its bordered chip, the name (agent · plan,
 * plus the account's own label only when the provider has a
 * second account to tell apart — the strip's rule), the current
 * bot's account checked (batch AQ's mapping of Orca's
 * active-account mark), then the mode's own body: verbose carries
 * the soonest-reset caption in the header and the inline metric
 * line under the name; compact carries the one-line summary at
 * the header's right. A row with details EXPANDS in place on
 * click — Orca drills into the provider details submenu; the
 * popover's in-place form shows the same ProviderPanel body
 * (UsageDetailsBody) under the row, chevron turned down. An
 * account whose read failed shows Orca's unfetchable row: the
 * plain fact plus a sign-in action.
 */
function UsagePopoverRow(props: {
  entry: UsageRosterEntry
  bot: BotSummary
  now: number
  display: UsagePercentageDisplay
  mode: UsagePopoverMode
  showAccountName: boolean
  onSignInAccount: (account: AccountSummary) => void
}): React.JSX.Element {
  const { entry, now, display, mode } = props
  const usage = entry.usage
  const [expanded, setExpanded] = useState(false)
  const isCurrent =
    entry.account.provider === props.bot.agent &&
    entry.account.name === props.bot.account
  const expandable =
    usage.windows.length > 0 || usage.resetCredits !== null || usage.creditBalance !== null
  const soonest =
    mode === 'verbose' && !expanded ? usageSoonestResetCaption(usage, now) : null
  const header = (
    <>
      {isCurrent ? (
        <Check className="size-3.5 shrink-0 text-foreground" />
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border bg-secondary">
        <ProviderIcon provider={entry.account.provider} size={13} />
      </span>
      <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
        {agentLabel(entry.account.provider)}
        {usage.plan ? (
          <span className="font-normal text-muted-foreground"> · {usage.plan}</span>
        ) : null}
        {props.showAccountName && (
          <span className="font-normal text-muted-foreground">
            {' '}
            · {entry.account.displayName ?? entry.account.name}
          </span>
        )}
      </span>
      {soonest && (
        <span className="shrink-0 text-[11px] text-muted-foreground">{soonest}</span>
      )}
      {mode === 'compact' && usage.windows.length > 0 && (
        <UsageRowSummary usage={usage} now={now} display={display} />
      )}
      {expandable && (
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform',
            expanded && 'rotate-90'
          )}
        />
      )}
    </>
  )
  return (
    <div className="flex flex-col gap-1 px-3.5 py-2.5">
      {expandable ? (
        <button
          type="button"
          className="flex w-full items-center gap-2.5 text-left"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {header}
        </button>
      ) : (
        <div className="flex items-center gap-2.5">{header}</div>
      )}
      {usage.source === 'unavailable' && (
        <span className="pl-[52px] text-[11px] text-muted-foreground">
          {translate('このプロバイダーには使用量の読み取りがありません')}</span>
      )}
      {usage.source === 'error' && (
        <div className="flex items-center gap-2 pl-[52px]">
          <span className="min-w-0 text-[11px] break-words text-muted-foreground">
            {translate('使用量を取得できません')}</span>
          <button
            type="button"
            className="shrink-0 rounded-md border border-border bg-secondary px-2.5 py-0.5 text-xs text-foreground hover:bg-accent"
            onClick={() => props.onSignInAccount(entry.account)}
          >
            {translate('サインイン')}</button>
        </div>
      )}
      {usage.source === 'session' && usage.windows.length === 0 && (
        <span className="pl-[52px] text-[11px] text-muted-foreground">
          {translate('使用量はまだ取得できていません（会話すると更新されます）')}</span>
      )}
      {mode === 'verbose' && !expanded && usage.windows.length > 0 && (
        <div className="pl-[52px]">
          <UsageDetailMetrics usage={usage} display={display} />
        </div>
      )}
      {expanded && (
        <div className="pt-1.5 pl-[52px]">
          <UsageDetailsBody usage={usage} now={now} display={display} />
        </div>
      )}
    </div>
  )
}

/**
 * The usage popover (batch AQ; Orca's UsageRosterPanel): header
 * (使用量 · 全 Agent, a refresh, and the used/remaining toggle at
 * the top right — the perch Orca gives it, flipping the same host
 * setting the Appearance page edits), the 詳細/コンパクト density
 * segmented control, one row per account, and the footer. Orca's
 * other footer row （使用量の詳細と履歴） has no Manta counterpart
 * and is not rendered (BENCHMARK §42). The reset-credit consume
 * button Orca shows in its expanded Codex detail is likewise not
 * ported — OWNER-DECISION, §42.
 */
function UsagePopoverBody(props: {
  entries: UsageRosterEntry[]
  bot: BotSummary
  now: number
  refreshing: boolean
  mode: UsagePopoverMode
  onModeChange: (mode: UsagePopoverMode) => void
  providerCounts: Map<AgentKind, number>
  onRefresh: () => void
  onOpenAccounts: () => void
  onSignInAccount: (account: AccountSummary) => void
}): React.JSX.Element {
  const { display, onChangeDisplay } = useContext(UsageDisplayContext)
  const mode = props.mode
  const changeMode = props.onModeChange
  return (
    <div className="usage-popover w-full text-xs">
      <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2">
        <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <span className="text-[13px] font-semibold text-foreground">
            {translate('使用量')}</span>
          <span className="truncate text-[11px]">· {translate('全 Agent')}</span>
          <button
            type="button"
            aria-label={translate('使用量を更新')}
            className="flex size-5 items-center justify-center rounded hover:bg-accent hover:text-foreground"
            onClick={props.onRefresh}
          >
            <RefreshCw size={12} className={props.refreshing ? 'animate-spin' : ''} />
          </button>
        </div>
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
          title={
            display === 'used'
              ? translate('残りの使用量を表示')
              : translate('使用済みの使用量を表示')
          }
          aria-label={
            display === 'used'
              ? translate('残りの使用量を表示')
              : translate('使用済みの使用量を表示')
          }
          data-usage-display-toggle={display}
          onClick={() => onChangeDisplay(display === 'used' ? 'remaining' : 'used')}
        >
          {usageUnitLabel(display)}
          <ArrowUpDown className="size-3" />
        </button>
      </div>
      <div className="px-3.5 pb-2.5">
        <div className="flex rounded-lg bg-foreground/5 p-0.5">
          {(
            [
              ['verbose', translate('詳細')],
              ['compact', translate('コンパクト')]
            ] as Array<[UsagePopoverMode, string]>
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={cn(
                'flex-1 rounded-md px-2 py-1 text-[11px]',
                mode === value
                  ? 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() => changeMode(value)}
            >
              {label}</button>
          ))}
        </div>
      </div>
      <div className="border-t border-border/70" />
      <div className="max-h-80 overflow-y-auto">
        {props.entries.map((entry) => (
          <UsagePopoverRow
            key={`${entry.account.provider}/${entry.account.name}`}
            entry={entry}
            bot={props.bot}
            now={props.now}
            display={display}
            mode={mode}
            showAccountName={(props.providerCounts.get(entry.account.provider) ?? 0) > 1}
            onSignInAccount={props.onSignInAccount}
          />
        ))}
      </div>
      <div className="border-t border-border/70" />
      <button
        type="button"
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[13px] text-foreground hover:bg-accent"
        onClick={props.onOpenAccounts}
      >
        {translate('アカウントを管理...')}
        <ChevronRight size={14} className="text-muted-foreground" />
      </button>
    </div>
  )
}

/**
 * The strip's keep-awake segment (batch AQ; Orca's
 * CaffeinateStatusSegment perch): the coffee icon, lit while the
 * machine is being held awake. Orca's icon opens a mode menu;
 * Manta's mode lives on the host settings page, so the click goes
 * there — the state and its perch are Orca's, the menu is not
 * duplicated.
 */
function StripKeepAwakeButton(props: {
  onOpenHost: () => void
}): React.JSX.Element | null {
  const [integration, setIntegration] = useState<HostIntegration | null>(null)
  useEffect(() => {
    let live = true
    const load = (): void => {
      window.manta
        .getHostIntegration()
        .then((next) => {
          if (live) setIntegration(next)
        })
        .catch(() => {})
    }
    load()
    const timer = setInterval(load, 60_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])
  if (!integration) return null
  const active = integration.keepAwakeActive
  return (
    <button
      type="button"
      className={cn(
        'flex shrink-0 items-center rounded p-1 hover:bg-accent',
        active ? 'text-foreground' : 'text-muted-foreground/60 hover:text-foreground'
      )}
      title={translate('スリープ防止')}
      aria-label={translate('スリープ防止')}
      onClick={props.onOpenHost}
    >
      <Coffee className="size-3.5" />
    </button>
  )
}

/**
 * The strip's update segment (batch AQ; Orca's attention-pill
 * download): the count of agent CLIs with an update available,
 * opening the host settings page where CLI updates run. App
 * updates keep their own card (batch AI) and are not counted
 * here — the pill is the CLI half of Orca's pill, at its perch.
 */
function StripCliUpdatePill(props: {
  onOpenHost: () => void
}): React.JSX.Element | null {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let live = true
    const load = (): void => {
      window.manta
        .checkCliUpdates()
        .then((statuses) => {
          if (live) setCount(statuses.filter((s) => s.updateAvailable).length)
        })
        .catch(() => {})
    }
    load()
    const timer = setInterval(load, 600_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])
  if (count === 0) return null
  return (
    <button
      type="button"
      className="flex shrink-0 items-center gap-1 rounded-full bg-foreground/10 px-2 py-0.5 text-[11px] text-foreground hover:bg-foreground/15"
      title={translate('更新があります')}
      aria-label={translate('更新があります')}
      onClick={props.onOpenHost}
    >
      <Download className="size-3" />
      {count}
    </button>
  )
}

/**
 * The bottom usage strip (batch T; account-global since batch AQ):
 * usage for EVERY signed-in account, on screen at all times under
 * the chat view — Orca's status-bar usage area at Manta's chrome
 * scale (h-8). The unit label names what the percentages count
 * （使用済み/残り， the display mode), then each readable account's
 * segment group, then a refresh; the trailing segments are the
 * keep-awake coffee and the CLI-update pill. A click on the usage
 * area opens the usage popover; when NO account has a readable
 * window yet, the strip falls back to the selected bot's account's
 * honest state line (loading / not-yet-read / unavailable / error)
 * and a click opens Settings → Accounts, as before. Numbers come
 * only from the per-account read; nothing is invented.
 */
function UsageStrip(props: {
  bot: BotSummary
  /** The bot's account as the owner names it (batch W): display label or slug. */
  accountLabel: string
  onOpenUsage: () => void
  onOpenHost: () => void
  onSignInAccount: (account: AccountSummary) => void
}): React.JSX.Element {
  const { bot } = props
  const { display } = useContext(UsageDisplayContext)
  const { entries, refreshing, refresh, now } = useUsageRoster(
    `${bot.agent}/${bot.account}/${props.accountLabel}`
  )
  // The density is one choice for both surfaces (batch AY; Orca's
  // StatusBarUsageMode drives the popover rows and the strip's
  // segment form alike), persisted where batch AQ put it.
  const [mode, setMode] = useState<UsagePopoverMode>(storedUsagePopoverMode)
  const changeMode = (next: UsagePopoverMode): void => {
    setMode(next)
    try {
      window.localStorage.setItem(USAGE_POPOVER_MODE_KEY, next)
    } catch {
      // The density lives for the run only.
    }
  }
  const providerCounts = new Map<AgentKind, number>()
  for (const entry of entries ?? []) {
    providerCounts.set(
      entry.account.provider,
      (providerCounts.get(entry.account.provider) ?? 0) + 1
    )
  }
  const [popoverOpen, setPopoverOpen] = useState(false)
  // Opening the popover re-reads the roster (Orca refreshes on
  // open too) — renames and fresh windows are never a cadence
  // behind when the owner actually looks.
  useEffect(() => {
    if (popoverOpen) refresh(false)
  }, [popoverOpen, refresh])
  const readable = (entries ?? []).filter((entry) => entry.usage.windows.length > 0)
  const ownEntry = (entries ?? []).find(
    (entry) => entry.account.provider === bot.agent && entry.account.name === bot.account
  )
  return (
    <div className="usage-strip-bar flex h-8 shrink-0 items-center gap-3 overflow-hidden border-t border-border bg-shell-frame px-3 whitespace-nowrap">
      {entries === null || readable.length > 0 ? (
        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="usage-strip flex min-w-0 items-center gap-3 overflow-hidden rounded px-1 py-0.5 text-left text-xs focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={translate('使用量')}
              title={translate('使用量の詳細を開く')}
            >
              {entries === null ? (
                <span className="text-muted-foreground">{translate('使用量を取得中…')}</span>
              ) : (
                <>
                  <span className="shrink-0 text-muted-foreground">
                    {usageUnitLabel(display)}</span>
                  {readable.map((entry) => (
                    <UsageAccountSegments
                      key={`${entry.account.provider}/${entry.account.name}`}
                      entry={entry}
                      now={now}
                      display={display}
                      mode={mode}
                      showAccountName={(providerCounts.get(entry.account.provider) ?? 0) > 1}
                    />
                  ))}
                </>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            sideOffset={8}
            // Batch AZ: Orca's usage popover is a dropdown "picker"
            // surface — opaque --popover at rounded-xl (rig-measured
            // rgb(23,23,23) / 12px) — not the generic popover's
            // translucent floating surface at rounded-md. The class
            // overrides ride twMerge over the tone variant.
            className="w-[440px] max-w-[calc(100vw-1rem)] rounded-[12px] bg-popover p-0 backdrop-blur-none"
          >
            {entries !== null && (
              <UsagePopoverBody
                entries={entries}
                bot={bot}
                now={now}
                refreshing={refreshing}
                mode={mode}
                onModeChange={changeMode}
                providerCounts={providerCounts}
                onRefresh={() => refresh(true)}
                onOpenAccounts={() => {
                  setPopoverOpen(false)
                  props.onOpenUsage()
                }}
                onSignInAccount={(account) => {
                  setPopoverOpen(false)
                  props.onSignInAccount(account)
                }}
              />
            )}
          </PopoverContent>
        </Popover>
      ) : (
        <button
          type="button"
          className="usage-strip flex min-w-0 items-center gap-1.5 overflow-hidden rounded px-1 py-0.5 text-left text-xs text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          aria-label={translate('使用量')}
          title={translate('使用量の詳細を開く')}
          onClick={props.onOpenUsage}
        >
          <ProviderIcon provider={bot.agent} size={12} />
          <span className="shrink-0">
            {agentLabel(bot.agent)} · {props.accountLabel}
          </span>
          {ownEntry?.usage.source === 'unavailable' && (
            <span className="truncate">
              {translate('このプロバイダーには使用量の読み取りがありません')}</span>
          )}
          {ownEntry?.usage.source === 'error' && (
            <span className="truncate text-destructive">
              {translate('使用量を取得できませんでした')}</span>
          )}
          {ownEntry && ownEntry.usage.source !== 'unavailable' && ownEntry.usage.source !== 'error' && (
            <span className="truncate">
              {translate('使用量はまだ取得できていません（会話すると更新されます）')}</span>
          )}
        </button>
      )}
      {entries !== null && readable.length > 0 && (
        <button
          type="button"
          className="flex shrink-0 items-center rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={translate('使用量を更新')}
          title={translate('使用量を更新')}
          onClick={() => refresh(true)}
        >
          <RefreshCw className={cn('size-3', refreshing && 'animate-spin')} />
        </button>
      )}
      <span className="flex-1" />
      <StripKeepAwakeButton onOpenHost={props.onOpenHost} />
      <StripCliUpdatePill onOpenHost={props.onOpenHost} />
    </div>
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
 * row's strip, batch AK), and neither does Manta now. Workers stay
 * a flat group after the chats — Manta's dispatch records carry no
 * dispatching-chat id, so Orca's per-chat nesting is an owner
 * decision, not an anatomy port (BENCHMARK §36).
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
            className="relative flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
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

function BotSidebarTree(props: {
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
    <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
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
        <span className="shrink-0 text-3xs text-agent-question">
          {translate('対応が必要')}
        </span>
      )
    }
    if (worker.status === 'running' && worker.lastTask) {
      return (
        <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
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
        <button
          key={worker.id}
          type="button"
          style={pad}
          className={cn(
            rowClass(
              props.activeTab !== 'main' &&
                props.activeTab.kind === 'worker' &&
                props.activeTab.id === worker.id
            ),
            'group/worker'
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
                className="cursor-pointer px-1 text-3xs whitespace-nowrap text-muted-foreground hover:text-foreground"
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
                {withStatus &&
                  dot(
                    { kind: 'chat', id: chat.id },
                    props.chatBusy[`${bot.name}\n${chat.id}`] ?? chat.busy
                  )}
                {time(Date.parse(chat.updatedAt))}
              </span>
              <span className="absolute top-1/2 right-0 -translate-y-1/2">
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
                {dot('main', props.mainBusy)}
                {props.homeAt !== null && time(props.homeAt)}
              </span>
              <span className="absolute top-1/2 right-0 -translate-y-1/2">
                <TreeChatMoreButton onOpen={openHome} />
              </span>
            </span>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          <TreeChatMenuItems kind="context" onOpen={openHome} />
        </ContextMenuContent>
      </ContextMenu>
      {renderWorkers('home', 0)}
      {recentChats.map((chat) => (
        <Fragment key={chat.id}>
          {chatRow(chat)}
          {renderWorkers(dispatchChatKey({ kind: 'chat', chatId: chat.id }), 0)}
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
            {renderWorkers(dispatchChatKey({ kind: 'chat', chatId: chat.id }), 0)}
          </Fragment>
        ))}
      {schedulesWithWorkers.map((schedule) => (
        <Fragment key={schedule.id}>
          <div className="flex h-6 w-full items-center gap-1.5 pr-2 pl-7 text-xs text-muted-foreground">
            <CalendarClock className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{schedule.name}</span>
          </div>
          {renderWorkers(`schedule:${schedule.id}`, 0)}
        </Fragment>
      ))}
      {memberGroups.map((group) => {
        const open = (): void => props.onOpenGroup(group.id)
        const remove = (): void => props.onDeleteGroup(group.id)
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
                      {group.busy && (
                        <span className="size-2 shrink-0 animate-pulse rounded-full bg-agent-working" />
                      )}
                    </span>
                    <span className="absolute top-1/2 right-0 -translate-y-1/2">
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
            {renderWorkers(dispatchChatKey({ kind: 'group', groupId: group.id }), 0)}
          </Fragment>
        )
      })}
    </div>
  )
}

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
function AppTitlebar(props: {
  sidebarVisible: boolean
  sidebarWidth: number
  /** The sidebar surface treatment (tint/translucency) for the left segment. */
  surfaceStyle: React.CSSProperties
  showAppName: boolean
  onHideAppName: () => void
  onToggleSidebar: () => void
  fullScreen: boolean
  /** The panel toggle shows only while the panel is closed. */
  showPanelToggle: boolean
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
          ...(props.sidebarVisible ? { width: props.sidebarWidth } : {}),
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
            aria-label={translate('ボットパネル')}
            title={translate('ボットパネル')}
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

function ConversationTabs(props: {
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
}): React.JSX.Element {
  const { bot } = props
  const activeKey = tabIdKey(props.activeTab)
  // The tab being dragged, and the tab currently targeted as its
  // drop slot (batch AG) — the sidebar bot rows' HTML5 drag shape.
  const [dragRef, setDragRef] = useState<ConversationTabRef | null>(null)
  const [dropKey, setDropKey] = useState<string | null>(null)
  const renderTab = (
    tab: ConversationTabId,
    label: string,
    Icon: typeof MessageSquare,
    running: boolean,
    iconNode?: React.ReactNode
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
      className="conversation-tabs flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
            const worker = props.workers.find((row) => row.id === tab.id)
            node = renderTab(
              tab,
              worker?.workerName ?? translate('ワーカー'),
              Workflow,
              worker?.status === 'running'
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
      <button
        type="button"
        aria-label={translate('サイド会話を追加')}
        title={translate('サイド会話を追加')}
        onClick={props.onNew}
        className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
}

function AccountCard(props: {
  account: AccountSummary
  loginActive: boolean
  onLogin: (account: AccountSummary) => void
  onDelete: (account: AccountSummary) => void
  /** Set or clear (null) the account's display label (batch W). */
  onRename: (account: AccountSummary, label: string | null) => void
  onRefreshConfig?: (account: AccountSummary) => void
  /** Provider-order moves (batch R); absent at the list's edges. */
  onMoveUp?: () => void
  onMoveDown?: () => void
}): React.JSX.Element {
  const { account } = props
  const attention = !account.loginStatus.loggedIn
  // The display-label editor (batch W): the name line swaps for an
  // input; saving an empty field clears the label back to the slug.
  const [editingLabel, setEditingLabel] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  return (
    <div
      className={cn(
        'account-card relative flex items-center justify-between gap-2.5 rounded-md border px-3 py-2.5',
        attention ? 'border-destructive/50 bg-destructive/5' : 'border-border/70'
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {editingLabel ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <Input
                className="h-7 w-44"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                placeholder={translate('表示名')}
                aria-label={translate('表示名')}
                autoFocus
              />
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  props.onRename(account, labelDraft.trim() ? labelDraft : null)
                  setEditingLabel(false)
                }}
              >
                {translate('保存')}</Button>
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => setEditingLabel(false)}
              >
                {translate('キャンセル')}</Button>
            </span>
          ) : (
            <>
              <span className="truncate text-sm leading-5 font-medium">
                {account.displayName ?? account.name}
              </span>
              {account.displayName && (
                <span className="truncate text-xs leading-4 text-muted-foreground">
                  {account.name}
                </span>
              )}
              <button
                type="button"
                className="flex size-[26px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                title={translate('表示名を変更')}
                aria-label={translate('表示名を変更')}
                onClick={() => {
                  setLabelDraft(account.displayName ?? '')
                  setEditingLabel(true)
                }}
              >
                <Pencil className="size-3.5" />
              </button>
            </>
          )}
          <Badge variant="accountRuntimeTag">{agentLabel(account.provider)}</Badge>
          {attention && <Badge variant="accountAttentionTag">{translate('要ログイン')}</Badge>}
        </div>
        <div
          className={cn(
            'truncate text-2xs leading-4',
            attention ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {account.loginStatus.loggedIn
            ? account.identity
              ? `${account.identity.email}${account.identity.organizationName ? ` · ${account.identity.organizationName}` : ''}`
              : translate('ログイン済み')
            : translate('未ログイン — ログインすると Bot が使えるようになります')}
        </div>
        {account.provider === 'antigravity' &&
          account.agyAuthSummary &&
          account.agyAuthSummary.method !== 'google' && (
            <div className="truncate text-2xs leading-4 text-muted-foreground">
              {translate('サインイン方法：')}{account.agyAuthSummary.method === 'gemini-api-key'
                ? translate('Gemini API キー')
                : translate('Google Agent Platform（ADC）')}
            </div>
          )}
        {account.configSync?.warning && (
          <div className="flex items-start gap-1.5 text-2xs leading-4 text-destructive">
            <span className="min-w-0 flex-1">{account.configSync.warning}</span>
            {props.onRefreshConfig && (
              <button
                type="button"
                className="shrink-0 underline underline-offset-2"
                onClick={() => props.onRefreshConfig?.(account)}
              >
                {translate('再同期')}</button>
            )}
          </div>
        )}
        {account.loginStatus.loggedIn && (
          <UsageBlock provider={account.provider} account={account.name} />
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {props.onMoveUp && (
          <button
            type="button"
            className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            title={translate('上へ')}
            aria-label={translate('アカウントを上へ')}
            onClick={() => props.onMoveUp?.()}
          >
            <ChevronUp className="size-3.5" />
          </button>
        )}
        {props.onMoveDown && (
          <button
            type="button"
            className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            title={translate('下へ')}
            aria-label={translate('アカウントを下へ')}
            onClick={() => props.onMoveDown?.()}
          >
            <ChevronDown className="size-3.5" />
          </button>
        )}
        <Button
          size="xs"
          variant="secondary"
          onClick={() => props.onLogin(account)}
          disabled={props.loginActive}
        >
          {props.loginActive
            ? translate('ログイン中…')
            : account.loginStatus.loggedIn
              ? translate('ログインし直す')
              : translate('ログインする')}
        </Button>
        <button
          type="button"
          className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          title={translate('アカウントを削除')}
          aria-label={translate('アカウントを削除')}
          onClick={() => props.onDelete(account)}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

/**
 * A compact approval card for the side-chat and group surfaces
 * (batch K): the same decision as the main chat's card — allow,
 * always-allow when offered, deny — without the feedback field and
 * detail expander those transcripts carry.
 */
function ApprovalCardLite(props: {
  approval: PendingApproval
  botName?: string
  onRespond: (requestId: string, decision: ApprovalDecision) => void
}): React.JSX.Element {
  const { approval } = props
  return (
    <SecuritySurface>
      <div className="approval-panel rounded-lg border border-border bg-card px-2.5 pt-1.5 pb-2 dark:border-foreground/10">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-start gap-1.5">
            <ShieldQuestion className="mt-[5px] size-3.5 shrink-0 text-chat-foreground-faint" />
            <span className="min-w-0 flex-1 text-sm leading-relaxed font-medium text-chat-foreground">
              {translate('ツールの使用許可：')}{approval.toolName}
              {props.botName ? translate('（{botName}）', { botName: props.botName }) : ''}
            </span>
          </div>
          <div className="pl-5 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-chat-foreground">
            {approval.summary}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-5">
            <Button
              size="xs"
              onClick={() => props.onRespond(approval.requestId, 'allow')}
            >
              {translate('許可')}</Button>
            {approval.alwaysAllowLabel && (
              <Button
                size="xs"
                className="bg-chat-foreground/5 text-foreground shadow-none hover:bg-chat-foreground/10"
                onClick={() => props.onRespond(approval.requestId, 'allow_always')}
              >
                {translate('常に許可')}</Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => props.onRespond(approval.requestId, 'deny')}
            >
              {translate('拒否')}</Button>
          </div>
        </div>
      </div>
    </SecuritySurface>
  )
}

/** A transcript for a side chat: the main chat's row shapes, compact. */
function SideChatTranscript(props: {
  items: ChatItem[]
  busy: boolean
  onToggleTool: (id: string) => void
  /** Set a message as this chat's reply target (batch AM). */
  onReply?: (item: ChatItem) => void
  /** The memory receipt's open-memory action (batch AS). */
  onOpenMemory?: () => void
  /** The tidy-up line's review action (batch AS). */
  onOpenTidyReview?: () => void
  /** The find-in-chat current row (batch R), or null when no match is current. */
  findCurrentRow?: number | null
}): React.JSX.Element {
  return (
    <>
      {props.items.map((item, index) => {
        const findCurrent = props.findCurrentRow === index
        if (item.kind === 'tool') {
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
            <div
              key={index}
              data-find-current={findCurrent || undefined}
              className={cn(
                'group flex w-full flex-col items-end',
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
                onReply={props.onReply ? () => props.onReply?.(item) : undefined}
              />
            </div>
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
                  />
                </>
              ) : props.busy ? (
                <span className="text-chat-foreground-faint">…</span>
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
 * A stored model id's display label through the resolved catalog
 * (batch Q): the live row's label, the fallback row's label when
 * the stored id is unknown to the account, and 「既定のモデル」
 * when nothing resolves it — the raw id is never rendered.
 */
function modelDisplayLabel(
  catalog: ComposerCatalog | null | undefined,
  model: string | null
): string | null {
  if (!model) return null
  if (catalog?.modelFallback) return catalog.modelFallback.using ?? translate('既定のモデル')
  return catalog?.models.find((row) => row.id === model)?.label ?? translate('既定のモデル')
}

/**
 * The model + effort picker chips (batch F/M for the main composer;
 * shared since batch N). One component, three composers: the main
 * conversation, a side chat, and — for the single bot that would
 * answer — a group room. Every surface feeds it that conversation's
 * own catalog and writes back through that conversation's own
 * setters, so a chip never displays one conversation's choice while
 * steering another's session. `subject` names whose choices these
 * are in the labels (この会話 / the member bot's name in a group),
 * so a group chip never reads as a room-wide setting.
 */
function ModelEffortChips(props: {
  catalog: ComposerCatalog | null
  botModel: string | null
  botEffort: string | null
  subject: string
  onModel: (model: string) => void
  onEffort: (effort: string) => void
}): React.JSX.Element {
  const catalog = props.catalog
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={translate('{subject}のモデル', { subject: props.subject })}
            title={translate('{subject}のモデル', { subject: props.subject })}
            className="model-chip flex max-w-44 shrink-0 items-center gap-1 rounded-full bg-foreground/5 px-2 py-0.5 text-2xs font-medium text-muted-foreground hover:bg-foreground/10 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="truncate">
              {catalog?.modelFallback
                ? (catalog.modelFallback.using ?? translate('既定のモデル'))
                : catalog?.modelChoice
                  ? (catalog.models.find(
                      (model) => model.id === catalog.modelChoice
                    )?.label ?? translate('既定のモデル'))
                  : translate('既定のモデル')}
            </span>
            <ChevronDown className="size-3 shrink-0" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuLabel>{props.subject}{translate('のモデル')}</DropdownMenuLabel>
          {catalog?.modelFallback && (
            <div className="mx-1 mb-1 rounded-md bg-destructive/10 px-2 py-1.5 text-xs leading-relaxed text-destructive">
              {translate('「')}{catalog.modelFallback.stored}
              {translate('」はこのアカウントでは使えないため、既定のモデル')}{catalog.modelFallback.using
                ? translate('（{using}）', { using: catalog.modelFallback.using })
                : ''}
              {translate('で実行します')}</div>
          )}
          <DropdownMenuRadioGroup
            value={catalog?.modelChoice ?? ''}
            onValueChange={(value) => props.onModel(value)}
          >
            <DropdownMenuRadioItem value="">
              <span className="flex flex-col">
                <span>{translate('既定のモデル')}</span>
                <span className="text-xs text-muted-foreground">
                  {translate('ボットの設定')}{props.botModel ? translate('（{botModel}）', { botModel: props.botModel }) : translate('（エージェント標準）')}
                  {translate('に従います')}</span>
              </span>
            </DropdownMenuRadioItem>
            {(catalog?.models ?? []).map((model) => (
              <DropdownMenuRadioItem key={model.id} value={model.id}>
                <span className="flex flex-col">
                  <span>{model.label}</span>
                  {model.description && (
                    <span className="text-xs text-muted-foreground">
                      {model.description}
                    </span>
                  )}
                </span>
              </DropdownMenuRadioItem>
            ))}
            {catalog?.modelChoice &&
              !catalog.models.some((model) => model.id === catalog.modelChoice) && (
                <DropdownMenuRadioItem value={catalog.modelChoice}>
                  {catalog.modelChoice}
                </DropdownMenuRadioItem>
              )}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {catalog?.effortAvailable && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={translate('{subject}のエフォート', { subject: props.subject })}
              title={translate('{subject}のエフォート（推論の深さ）', { subject: props.subject })}
              className="effort-chip flex max-w-44 shrink-0 items-center gap-1 rounded-full bg-foreground/5 px-2 py-0.5 text-2xs font-medium text-muted-foreground hover:bg-foreground/10 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Brain className="size-3 shrink-0" />
              <span className="truncate">
                {catalog.effortChoice
                  ? (catalog.efforts.find(
                      (entry) => entry.value === catalog.effortChoice
                    )?.label ?? translate('エフォート既定'))
                  : translate('エフォート既定')}
              </span>
              <ChevronDown className="size-3 shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuLabel>{props.subject}{translate('のエフォート')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={catalog.effortChoice ?? ''}
              onValueChange={(value) => props.onEffort(value)}
            >
              <DropdownMenuRadioItem value="">
                <span className="flex flex-col">
                  <span>{translate('既定のエフォート')}</span>
                  <span className="text-xs text-muted-foreground">
                    {translate('ボットの設定')}{props.botEffort ? translate('（{botEffort}）', { botEffort: props.botEffort }) : translate('（モデルの標準）')}
                    {translate('に従います')}</span>
                </span>
              </DropdownMenuRadioItem>
              {catalog.efforts.map((effort) => (
                <DropdownMenuRadioItem key={effort.value} value={effort.value}>
                  <span className="flex flex-col">
                    <span>{effort.label}</span>
                    {effort.description && (
                      <span className="text-xs text-muted-foreground">
                        {effort.description}
                      </span>
                    )}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )
}

/**
 * The pending-attachment chips row, shared by the three composers
 * (batch Y; the markup is the main composer's from batch F). Rows
 * are anything with a name and a path: staged copies for the main
 * and side composers, source paths for a group (whose staged copies
 * are made per responder at delivery).
 */
function AttachmentChips(props: {
  attachments: { name: string; path: string }[]
  onRemove: (path: string) => void
}): React.JSX.Element | null {
  if (props.attachments.length === 0) return null
  return (
    <div className="attachment-chips flex flex-wrap gap-1 px-1 pb-1">
      {props.attachments.map((attachment) => (
        <span
          key={attachment.path}
          className="flex items-center gap-1 rounded-md bg-foreground/5 px-1.5 py-0.5 text-xs text-foreground"
        >
          <FileText className="size-3 shrink-0" />
          <span className="max-w-48 truncate">{attachment.name}</span>
          <button
            type="button"
            aria-label={translate('{name} を外す', { name: attachment.name })}
            className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
            onClick={() => props.onRemove(attachment.path)}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
    </div>
  )
}

/**
 * The drop affordance shown while a file drag hovers a conversation
 * surface (batch Y): Orca's native-chat drop overlay — a dashed
 * card centered over the pane, pointer-transparent so the drag
 * never interacts with it.
 */
function DropAttachOverlay(): React.JSX.Element {
  return (
    <div className="drop-overlay pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-chat-canvas/80">
      <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-foreground/30 bg-card px-8 py-5 text-center shadow-md">
        <span className="mb-1 flex size-9 items-center justify-center rounded-full bg-foreground/10">
          <Paperclip className="size-4" />
        </span>
        <span className="text-sm font-medium">{translate('ドロップして添付')}</span>
        <span className="text-xs text-muted-foreground">
          {translate('ファイルはコピーされ、メッセージに添付されます')}
        </span>
      </div>
    </div>
  )
}

/**
 * Composer file drag-and-drop (batch Y) — Orca's native-chat drop
 * contract at Manta's scale. A drag is claimed ONLY when its
 * dataTransfer carries OS files (the `Files` type): dragover is
 * prevented with a copy effect so the surface accepts the drop,
 * and the drop delivers the files. Every other drag (text, links)
 * is never intercepted — dragging text into the textarea keeps its
 * native behavior, and an unclaimed file drop elsewhere is not
 * this surface's business. The whole conversation surface (main,
 * side, group) is the target, as Orca's whole pane is; the staged
 * files join the conversation's pending attachments through the
 * picker's own intake.
 */
function useFileDrop(onFiles: (files: File[]) => void): {
  dragActive: boolean
  dropProps: {
    onDragEnter: (event: React.DragEvent) => void
    onDragOver: (event: React.DragEvent) => void
    onDragLeave: (event: React.DragEvent) => void
    onDrop: (event: React.DragEvent) => void
  }
} {
  const [dragActive, setDragActive] = useState(false)
  const depthRef = useRef(0)
  const callbackRef = useRef(onFiles)
  useEffect(() => {
    callbackRef.current = onFiles
  }, [onFiles])
  const reset = useCallback((): void => {
    depthRef.current = 0
    setDragActive(false)
  }, [])
  // A drag that ends outside the surface (or the window) must not
  // leave the overlay up: document-level drop/dragend always reset.
  useEffect(() => {
    document.addEventListener('drop', reset)
    document.addEventListener('dragend', reset)
    return () => {
      document.removeEventListener('drop', reset)
      document.removeEventListener('dragend', reset)
    }
  }, [reset])
  const isFileDrag = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files')
  return {
    dragActive,
    dropProps: {
      onDragEnter: (event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        depthRef.current += 1
        setDragActive(true)
      },
      onDragOver: (event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      },
      onDragLeave: (event) => {
        if (!isFileDrag(event)) return
        depthRef.current -= 1
        if (depthRef.current <= 0) reset()
      },
      onDrop: (event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        const files = Array.from(event.dataTransfer?.files ?? [])
        reset()
        if (files.length > 0) callbackRef.current(files)
      }
    }
  }
}

/** Resolve dropped files to local paths ('' = no local path, skipped). */
function droppedFilePaths(files: File[]): string[] {
  const paths: string[] = []
  for (const file of files) {
    try {
      const path = window.manta.getPathForFile(file)
      if (path) paths.push(path)
    } catch {
      // A virtual file may have no local path.
    }
  }
  return paths
}

/**
 * The composer paste intake (batch AM, Orca's paste rules): pasted
 * files and images become attachments — by path when the clipboard
 * file has one, by staged bytes when it does not (a copied image);
 * a paste of 32 KiB or more becomes a "Pasted text" file instead of
 * landing in the draft. Returns true when the paste was consumed
 * (the caller then skips the default paste). In group rooms
 * (`botName` null) attachments arrive as source paths, the room's
 * own intake shape.
 */
async function handleComposerPaste(
  event: React.ClipboardEvent,
  targets: {
    botName: string | null
    onAttachments: (attachments: SessionAttachment[]) => void
    onSourcePaths?: (files: { path: string; name: string }[]) => void
  }
): Promise<boolean> {
  const clipboard = event.clipboardData
  if (!clipboard) return false
  const files = Array.from(clipboard.files ?? [])
  if (files.length > 0) {
    event.preventDefault()
    const staged: SessionAttachment[] = []
    const sourcePaths: { path: string; name: string }[] = []
    const localPaths: string[] = []
    for (const file of files) {
      let path = ''
      try {
        path = window.manta.getPathForFile(file)
      } catch {
        path = ''
      }
      if (path) {
        if (targets.botName) localPaths.push(path)
        else sourcePaths.push({ path, name: file.name })
        continue
      }
      try {
        const data = await file.arrayBuffer()
        if (targets.botName) {
          staged.push(
            await window.manta.stageAttachmentData(
              targets.botName,
              file.name || 'pasted-image.png',
              data
            )
          )
        } else {
          const temp = await window.manta.stageTempFile(
            file.name || 'pasted-file',
            data
          )
          sourcePaths.push({ path: temp, name: file.name || 'pasted-file' })
        }
      } catch {
        // A file that will not stage simply does not attach.
      }
    }
    if (targets.botName && localPaths.length > 0) {
      try {
        staged.push(...(await window.manta.stageAttachments(targets.botName, localPaths)))
      } catch {
        // Same contract as the drop intake: what staged is what shows.
      }
    }
    if (staged.length > 0) targets.onAttachments(staged)
    if (sourcePaths.length > 0) targets.onSourcePaths?.(sourcePaths)
    return true
  }
  const text = clipboard.getData('text/plain')
  if (text && isLongPaste(text)) {
    event.preventDefault()
    try {
      if (targets.botName) {
        const attachment = await window.manta.stagePastedText(targets.botName, text)
        targets.onAttachments([attachment])
      } else {
        const path = await window.manta.stageTempFile(
          PASTED_TEXT_FILE_NAME,
          new TextEncoder().encode(text).buffer as ArrayBuffer
        )
        targets.onSourcePaths?.([{ path, name: PASTED_TEXT_FILE_NAME }])
      }
    } catch {
      // Staging failed: the paste is still consumed — a 32 KiB wall
      // of text in the draft is the outcome the rule exists to avoid.
    }
    return true
  }
  return false
}

/**
 * The composer's live-Markdown backdrop (batch AM): Orca decorates
 * the draft in its ProseMirror composer — headings grow, quote
 * lines gain a bar and mute, marks style with faint delimiters,
 * fences read as code. Manta's composers are textareas, whose caret
 * model forbids touching the text layout, so the same reading
 * (shared/composer-markdown) is painted on a backdrop behind the
 * textarea and the textarea's own text goes transparent. Two
 * adaptations, both forced by the textarea (BENCHMARK §38): markers
 * stay visible but faint (Orca hides them off the caret line, which
 * would shift glyphs against the caret), and a quote line's text is
 * not indented (the bar rides in the padding gutter instead), so
 * the caret always sits exactly on the glyph it edits.
 *
 * The caller mirrors the textarea's text metrics in
 * `metricsClassName`, syncs scroll through `innerRef`, and hides
 * the backdrop while an IME composition is live (the composing text
 * must show as the textarea renders it).
 */
function ComposerBackdrop(props: {
  text: string
  metricsClassName: string
  /** The quote bar's offset from the text's left edge (gutter side). */
  barLeft: number
  innerRef?: React.RefObject<HTMLDivElement | null>
  className?: string
}): React.JSX.Element {
  const lines = composerLines(props.text)
  const rawLines = props.text.replace(/\r\n?/g, '\n').split('\n')
  return (
    <div
      aria-hidden
      className={cn(
        'composer-backdrop pointer-events-none absolute inset-0 overflow-hidden',
        props.className
      )}
    >
      <div
        ref={props.innerRef}
        className={cn('whitespace-pre-wrap break-words', props.metricsClassName)}
      >
        {lines.map((line, index) => (
          <ComposerBackdropLine
            key={index}
            text={rawLines[index] ?? ''}
            line={line}
            barLeft={props.barLeft}
          />
        ))}
      </div>
    </div>
  )
}

const BACKDROP_FAINT = 'text-chat-foreground-faint'
const BACKDROP_MARK_CLASS: Record<string, string> = {
  strong: 'font-semibold text-chat-foreground-strong',
  emphasis: 'italic',
  strike: 'line-through',
  code: 'rounded-[3px] bg-foreground/10 px-0.5 font-mono text-[0.95em]'
}

function ComposerBackdropLine(props: {
  text: string
  line: ComposerLine
  barLeft: number
}): React.JSX.Element {
  const { text, line } = props
  // Paint order: the line marker and each mark's delimiters faint,
  // mark contents styled. Intervals clip against what is already
  // painted, so an overlap (a mark touching the marker) can never
  // double-paint a glyph.
  const intervals: { from: number; to: number; className?: string }[] = []
  if (line.marker) {
    intervals.push({ from: line.marker.from, to: line.marker.to, className: BACKDROP_FAINT })
  }
  for (const mark of line.marks) {
    intervals.push({ from: mark.from, to: mark.from + mark.open, className: BACKDROP_FAINT })
    intervals.push({
      from: mark.from + mark.open,
      to: mark.to - mark.close,
      className: BACKDROP_MARK_CLASS[mark.kind]
    })
    intervals.push({ from: mark.to - mark.close, to: mark.to, className: BACKDROP_FAINT })
  }
  intervals.sort((a, b) => a.from - b.from)
  const nodes: React.ReactNode[] = []
  let cursor = 0
  let key = 0
  const push = (from: number, to: number, className?: string): void => {
    if (to <= from) return
    nodes.push(
      <span key={key++} className={className}>
        {text.slice(from, to)}
      </span>
    )
  }
  for (const interval of intervals) {
    if (interval.to <= cursor) continue
    const from = Math.max(interval.from, cursor)
    push(cursor, from)
    push(from, interval.to, interval.className)
    cursor = interval.to
  }
  push(cursor, text.length)
  const lineClass = cn(
    'relative',
    line.style === 'heading1' && 'text-[1.2857em] font-semibold text-chat-foreground-strong',
    line.style === 'heading2' && 'text-[1.1429em] font-semibold text-chat-foreground-strong',
    line.style === 'heading3' && 'text-[1.0714em] font-semibold text-chat-foreground-strong',
    line.style === 'quote' && 'text-chat-foreground-faint',
    line.style === 'code' && 'bg-foreground/[0.05] font-mono',
    line.style === 'fence' && 'bg-foreground/[0.05] font-mono text-chat-foreground-faint',
    line.style === 'rule' && 'text-chat-foreground-faint'
  )
  return (
    <div className={lineClass}>
      {line.style === 'quote' && (
        <span
          className="absolute top-0 bottom-0 w-[2px] bg-border"
          style={{ left: props.barLeft }}
        />
      )}
      {line.style === 'rule' && (
        <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-chat-foreground-faint/50" />
      )}
      {nodes.length > 0 ? nodes : '​'}
    </div>
  )
}

/**
 * The selection-quote popover (batch AM, Orca's
 * SelectionAddToChatPopover): when a selection settles inside an
 * assistant message (marked `data-quote-source`), a small
 * "add to chat" action floats over the selection's top edge;
 * choosing it appends the selection to the draft as a Markdown
 * quote. The host renders one over each transcript surface and
 * wires `onAdd` to that surface's composer.
 */
function SelectionQuotePopover(props: {
  containerRef: React.RefObject<HTMLElement | null>
  onAdd: (text: string) => void
}): React.JSX.Element | null {
  const [offer, setOffer] = useState<{ text: string; x: number; y: number } | null>(null)
  useEffect(() => {
    const read = (): void => {
      const container = props.containerRef.current
      const selection = window.getSelection()
      if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        setOffer(null)
        return
      }
      const range = selection.getRangeAt(0)
      const anchor = range.commonAncestorContainer
      const anchorEl =
        anchor instanceof Element ? anchor : (anchor.parentElement ?? null)
      if (!anchorEl || !container.contains(anchorEl) || !anchorEl.closest('[data-quote-source]')) {
        setOffer(null)
        return
      }
      const text = selection.toString()
      if (text.trim() === '') {
        setOffer(null)
        return
      }
      const rect = range.getBoundingClientRect()
      setOffer({ text, x: rect.left + rect.width / 2, y: rect.top })
    }
    const onMouseUp = (): void => read()
    const onSelectionChange = (): void => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) setOffer(null)
    }
    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [props.containerRef])
  if (!offer) return null
  return (
    <button
      type="button"
      className="selection-quote-popover fixed z-50 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-full bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md ring-1 ring-border/50"
      style={{ left: offer.x, top: offer.y - 6 }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        props.onAdd(offer.text)
        window.getSelection()?.removeAllRanges()
        setOffer(null)
      }}
    >
      <Reply className="size-3" />
      {translate('チャットに追加')}
    </button>
  )
}

/**
 * One bot's side chat (batch K, G10): its own conversation — own
 * journal stream, own provider session — beside the home chat. The
 * header returns to the home conversation; the composer is the
 * chat's own, with its own model/effort catalog since batch N (the
 * choices persist on the chat's record; drafts and queue remain
 * per-surface renderer state).
 */
/**
 * The prompt suggestion's ghost (batch AG, AE #15): while a
 * composer is empty and its conversation has a sent-prompt
 * history, the newest prompt shows as faint ghost text in the
 * input, with Orca's Tab badge at its end. Accepting (Tab,
 * ArrowRight, or the badge) fills the draft — it never sends. The
 * overlay mirrors the textarea's text metrics (the caller passes
 * them); the textarea itself shows no placeholder while the ghost
 * is up.
 */
function PromptSuggestionGhost(props: {
  suggestion: string
  metricsClassName: string
  onAccept: () => void
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden',
        props.metricsClassName
      )}
    >
      <span className="whitespace-pre-wrap break-words text-chat-foreground-faint">
        {props.suggestion}
      </span>{' '}
      <button
        type="button"
        tabIndex={-1}
        aria-label={translate('提案を受け入れる')}
        onClick={props.onAccept}
        className="pointer-events-auto inline-flex -translate-y-px items-center rounded border border-border bg-background px-1 py-px align-middle text-[10px] font-medium text-muted-foreground hover:text-foreground"
      >
        Tab
      </button>
    </div>
  )
}

function SideChatView(props: {
  bot: BotSummary
  chat: BotChatSummary
  items: ChatItem[]
  busy: boolean
  approvals: PendingApproval[]
  questions: PendingQuestion[]
  catalog: ComposerCatalog | null
  /** This chat's own composer draft (batch AG: per conversation). */
  draft: string
  onDraftChange: (value: string) => void
  onModel: (model: string) => void
  onEffort: (effort: string) => void
  onBack: () => void
  onSend: (text: string, attachments: SessionAttachment[]) => void
  onStop: () => void
  onRename: (title: string) => void
  onDelete: () => void
  onApproval: (requestId: string, decision: ApprovalDecision) => void
  onAnswerQuestion: (requestId: string, answers: QuestionAnswers) => void
  onDismissQuestion: (requestId: string) => void
  onToggleTool: (id: string) => void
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
    own: WorkerDockWorkerView[]
    elsewhere: { key: string; running: number; title: string; openable: boolean }[]
    open: boolean
    onToggle: () => void
    onClose: () => void
    onOpenWorker: (workerId: string) => void
    onStopWorker: (worker: WorkerDockWorkerView) => void
    onOpenElsewhere: (key: string) => void
  } | null
}): React.JSX.Element {
  const draft = props.draft
  const setDraft = props.onDraftChange
  // The prompt suggestion (batch AG): this chat's newest sent prompt.
  const suggestion = draft === '' ? latestPromptSuggestion(props.items) : null
  const [pendingAttachments, setPendingAttachments] = useState<SessionAttachment[]>([])
  // The reply target (batch AM): this chat's own, like its draft.
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null)
  const [composing, setComposing] = useState(false)
  const backdropInnerRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(props.chat.title)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const behavior = useContext(ChatBehaviorContext)
  // Find in this side chat (batch R): this surface is frontmost
  // while it is mounted, so its bar answers Cmd+F.
  const find = useFindInChat(
    props.items.map((item) =>
      item.kind === 'tool' ? `${item.tool} ${item.summary}` : item.kind === 'worker' ? '' : item.text
    ),
    true
  )
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [props.items, props.approvals, props.questions])
  const send = (): void => {
    const trimmed = draft.trim()
    if (!trimmed) return
    // A reply target quotes itself into the sent text (batch AM).
    const text = withReplyContext(trimmed, replyTarget)
    setReplyTarget(null)
    const attachments = pendingAttachments
    setDraft('')
    setPendingAttachments([])
    // Auto-name (batch R): a still-default-titled chat with no
    // owner message of its own yet takes its name from the first
    // message. Since batch AG a new chat starts as a fork of the
    // home conversation, so "of its own" counts only the lines
    // after the branch divider — the inherited transcript is the
    // parent's history, not this chat's. (The divider is found by
    // its catalog text, written by the main process in the same
    // host locale the renderer reads; a language switch between
    // the fork and the first message simply skips the rename.)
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
    props.onSend(text, attachments)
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
            setDraft(appendSelectionQuote(draft, formatSelectionQuote(text)))
            textareaRef.current?.focus()
          }}
        />
        <div ref={scrollRef} className="scrollbar-sleek h-full overflow-y-auto">
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5 px-[5px] pt-12 pb-6">
            {props.items.length === 0 && (
              <div className="chat-empty flex flex-col items-center gap-1 py-16 text-center">
                <p className="text-sm text-chat-foreground">
                  {translate('サイド会話です。本題から離れた質問を、ホームの流れを汚さずに聞けます。')}</p>
              </div>
            )}
            <SideChatTranscript
              items={props.items}
              busy={props.busy}
              onToggleTool={props.onToggleTool}
              onOpenMemory={props.onOpenMemory}
              onOpenTidyReview={props.onOpenTidyReview}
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
              <ApprovalCardLite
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
              onClear={() => setReplyTarget(null)}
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
                  text={draft}
                  metricsClassName="px-3 py-2 text-base md:text-sm"
                  barLeft={-8}
                  innerRef={backdropInnerRef}
                  className={composing ? 'invisible' : undefined}
                />
              )}
              <Textarea
                ref={textareaRef}
                value={draft}
                spellCheck={behavior.composerSpellcheck}
                onChange={(e) => setDraft(e.target.value)}
                onScroll={(e) => {
                  const inner = backdropInnerRef.current
                  if (inner) {
                    inner.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`
                  }
                }}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onPaste={(e) => {
                  void handleComposerPaste(e, {
                    botName: props.bot.name,
                    onAttachments: (staged) =>
                      setPendingAttachments((prev) => [...prev, ...staged])
                  })
                }}
                style={
                  behavior.composerMarkdown && !composing
                    ? {
                        color: 'transparent',
                        caretColor: 'var(--chat-foreground-strong)'
                      }
                    : undefined
                }
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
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
                    send()
                  }
                }}
                placeholder={
                  suggestion
                    ? ''
                    : translate('{title} に送信', { title: props.chat.title })
                }
                aria-label={translate('サイド会話へのメッセージ')}
                className="max-h-40 min-h-9 w-full resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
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
              onClick={send}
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
                onModel={props.onModel}
                onEffort={props.onEffort}
              />
            </div>
          )}
        </div>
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
function WorkerView(props: {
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
  /** This worker conversation's own draft (batch AG: per conversation). */
  draft: string
  onDraftChange: (value: string) => void
  onBack: () => void
  /** Send an owner message; resolves 'queued' when it waits for the
   * running task, 'sent' when a task started, or an error string. */
  onSend: (text: string) => Promise<'sent' | 'queued' | string>
  onStop: () => void
  onApproval: (requestId: string, decision: ApprovalDecision) => void
  onAnswerQuestion: (requestId: string, answers: QuestionAnswers) => void
  onDismissQuestion: (requestId: string) => void
}): React.JSX.Element {
  const draft = props.draft
  const setDraft = props.onDraftChange
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [queuedNote, setQueuedNote] = useState(false)
  const [composing, setComposing] = useState(false)
  const backdropInnerRef = useRef<HTMLDivElement | null>(null)
  const behavior = useContext(ChatBehaviorContext)
  const scrollRef = useRef<HTMLDivElement | null>(null)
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

  // Follow the transcript's end as tasks land (the view is a record
  // first; the owner scrolls up to re-read and new turns are quiet
  // about it only when they were already near the end).
  const taskCount = read?.tasks.length ?? 0
  const nearBottomRef = useRef(true)
  useEffect(() => {
    const el = scrollRef.current
    if (el && nearBottomRef.current) el.scrollTop = el.scrollHeight
  }, [taskCount, read?.worker.queuedBriefs?.length])

  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    setSendError(null)
    try {
      const result = await props.onSend(text)
      if (result === 'sent' || result === 'queued') {
        setDraft('')
        setQueuedNote(result === 'queued')
      } else {
        setSendError(result)
      }
    } finally {
      setSending(false)
    }
  }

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
    <div className="worker-view relative flex min-w-0 flex-1 flex-col">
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
        <span className="pointer-events-auto absolute top-1/2 left-1/2 flex h-8 max-w-[55%] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 truncate rounded-full bg-(--notice-surface) px-3 shadow-(--bot-home-banner-shadow)">
          <Workflow className="size-4 shrink-0 text-chat-foreground-faint" />
          <span className="min-w-0 truncate text-[13px] font-medium text-popover-foreground">
            {worker?.workerName ?? translate('ワーカー')}
          </span>
          {statusChip && (
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn('size-1.5 rounded-full', statusChip.dot)} />
              {statusChip.label}
            </span>
          )}
        </span>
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
      {worker && (
        <div className="mt-12 shrink-0 truncate px-3 pt-2 pl-12 text-xs text-chat-foreground-faint">
          {worker.projectName} · {agentLabel(worker.agent)} {translate('· アカウント')}
          {props.accountLabel} {translate('· 作業場所')} {worker.workdir}
          {worker.branch ? translate(' · ブランチ {branch}', { branch: worker.branch }) : ''}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          className="scrollbar-sleek h-full overflow-y-auto"
          onScroll={(event) => {
            const el = event.currentTarget
            nearBottomRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 240
          }}
        >
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5 px-[5px] pt-4 pb-6">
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
                        <div className="font-sans text-sm text-destructive">
                          {task.errorMessage ?? translate('ワーカーが失敗しました。')}
                        </div>
                      )}
                      {task.status === 'running' && (
                        <div className="flex items-center gap-1.5 font-sans text-sm text-chat-foreground-faint">
                          <Loader2 className="size-3.5 animate-spin" />
                          {translate('実行中')}</div>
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
                      <SecuritySurface key={prompt.requestId}>
                        <div className="approval-panel rounded-lg border border-border bg-card dark:border-foreground/10 dark:bg-[color-mix(in_srgb,var(--foreground)_4.5%,var(--card))]">
                          <div className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-2">
                            <div className="flex items-start gap-1.5">
                              <Workflow className="mt-[5px] size-3.5 shrink-0 text-chat-foreground-faint" />
                              <span className="min-w-0 flex-1 text-sm leading-relaxed font-medium text-chat-foreground">
                                {translate('ワーカー「')}{prompt.workerName}{translate('」の承認待ち：')}{prompt.toolName}
                              </span>
                            </div>
                            <div className="pl-5 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-chat-foreground">
                              {prompt.summary}
                            </div>
                            <div className="flex gap-1.5 pl-5">
                              <Button
                                size="sm"
                                onClick={() =>
                                  props.onApproval(prompt.requestId, 'allow')
                                }
                              >
                                {translate('許可')}</Button>
                              {prompt.alwaysAllowLabel && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    props.onApproval(prompt.requestId, 'allow_always')
                                  }
                                >
                                  {prompt.alwaysAllowLabel}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  props.onApproval(prompt.requestId, 'deny')
                                }
                              >
                                {translate('拒否')}</Button>
                            </div>
                          </div>
                        </div>
                      </SecuritySurface>
                    ) : null
                  )}
              </>
            )}
          </div>
        </div>
      </div>
      {questionPending && (
        <div className="shrink-0 px-3 pb-2">
          <QuestionPanel
            pending={questionPending}
            onAnswer={(requestId, answers) =>
              props.onAnswerQuestion(requestId, answers)
            }
            onDismiss={() => props.onDismissQuestion(questionPending.requestId)}
          />
        </div>
      )}
      <div className="shrink-0 px-3 pb-3">
        {discarded ? (
          <div className="worker-readonly-note mx-auto w-full max-w-(--chat-content-max-width) rounded-xl border border-border bg-card px-3 py-2.5 text-[13px] text-chat-foreground-faint">
            {read?.worker.worktreeCleanedAt
              ? translate('このワーカーは破棄され、ワークツリーも削除されました。記録は残りますが、新しいメッセージは送れません。')
              : translate('このワーカーは破棄されました。記録は残りますが、新しいメッセージは送れません。')}
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1 rounded-xl border border-border bg-card p-1.5">
            {released && (
              <div className="px-2 pt-1 text-xs text-chat-foreground-faint">
                {translate('このワーカーは解放されています。送信すると、同じ作業フォルダで新しいセッションが始まります。')}</div>
            )}
            {running && (
              <div className="px-2 pt-1 text-xs text-chat-foreground-faint">
                {translate('実行中です。送信したメッセージは、現在のタスクが終わった後にこのワーカーへ届きます。')}</div>
            )}
            {queuedNote && !running && (
              <div className="px-2 pt-1 text-xs text-chat-foreground-faint">
                {translate('メッセージは送信待ちに並んでいます。')}</div>
            )}
            <div className="relative">
              {behavior.composerMarkdown && (
                <ComposerBackdrop
                  text={draft}
                  metricsClassName="px-2 pt-1.5 text-sm"
                  barLeft={-5}
                  innerRef={backdropInnerRef}
                  className={composing ? 'invisible' : undefined}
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
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.shiftKey) return
                  if (event.nativeEvent.isComposing) return
                  event.preventDefault()
                  void send()
                }}
                placeholder={translate('{name} へのメッセージ', {
                  name: worker?.workerName ?? translate('ワーカー')
                })}
                rows={2}
                style={
                  behavior.composerMarkdown && !composing
                    ? {
                        color: 'transparent',
                        caretColor: 'var(--chat-foreground-strong)'
                      }
                    : undefined
                }
                className="scrollbar-sleek max-h-[8lh] min-h-12 w-full resize-none bg-transparent px-2 pt-1.5 text-sm text-chat-foreground-strong outline-none placeholder:text-chat-foreground-faint disabled:opacity-60"
              />
            </div>
            {sendError && (
              <div className="worker-send-error px-2 text-xs text-destructive">
                {sendError}
              </div>
            )}
            <div className="flex items-center gap-1.5 px-0.5 pt-0.5">
              <span className="flex-1" />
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
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * A group's overlapping member faces (batch AU, SW-12; Orca's
 * BotGroupFaces over the shared/group-faces layout): up to three
 * members, then two faces and a "+N" circle, each face cut out of
 * the next by a gap ring in the surface color — the caller sets
 * `--group-face-ring` to the color behind the cluster (panel:
 * sidebar, room header: background, menu: popover).
 */
function GroupFaces(props: {
  members: BotSummary[]
  /** The slot's side in px (Orca's panel header slot is 36). */
  size?: number
  avatarSrcFor?: (bot: BotSummary) => string | null
  className?: string
}): React.JSX.Element {
  const size = props.size ?? 36
  const faces = botGroupFaces(
    props.members,
    (bot) => bot.id,
    size / BOT_GROUP_FACE_SLOT
  )
  return (
    <span
      className={cn('relative block shrink-0', props.className)}
      style={{ width: size, height: size }}
      data-group-faces=""
    >
      {faces.map((face) => (
        <span
          key={face.key}
          className="absolute overflow-hidden rounded-full"
          style={{
            left: face.x,
            top: face.y,
            width: face.size,
            height: face.size,
            boxShadow: `0 0 0 ${BOT_GROUP_FACE_GAP}px var(--group-face-ring, transparent)`
          }}
        >
          {'member' in face.face ? (
            <BotAvatar
              name={face.face.member.name}
              avatar={face.face.member.avatar}
              uploadSrc={props.avatarSrcFor?.(face.face.member)}
              color={face.face.member.avatarColor}
              className="size-full rounded-full"
            />
          ) : (
            <span
              className="flex size-full items-center justify-center bg-muted font-medium text-muted-foreground"
              style={{ fontSize: face.font }}
            >
              +{face.face.more}
            </span>
          )}
        </span>
      ))}
    </span>
  )
}

/**
 * The members dropdown shared by the room header and the group
 * panel header (batch AU, SW-12; Orca's BotGroupPanelHeader cluster
 * menu): a Members label with the count, one row per member (its
 * face, name and purpose — the row opens the member's home), and
 * the manage-members entry at the foot.
 */
function GroupMembersMenu(props: {
  group: BotGroupSummary
  members: BotSummary[]
  avatarSrcFor?: (bot: BotSummary) => string | null
  onOpenMemberHome: (botId: string) => void
  onManageMembers: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{props.children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>
          {translate('メンバー {count}', { count: props.members.length })}
        </DropdownMenuLabel>
        <div className="scrollbar-sleek max-h-[16.5rem] overflow-y-auto">
          {props.members.map((bot) => (
            <DropdownMenuItem
              key={bot.id}
              onSelect={() => props.onOpenMemberHome(bot.id)}
            >
              <BotAvatar
                name={bot.name}
                avatar={bot.avatar}
                uploadSrc={props.avatarSrcFor?.(bot)}
                color={bot.avatarColor}
                className="size-7 shrink-0 rounded-full text-sm"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] leading-5">{bot.name}</span>
                {bot.purpose && (
                  <span className="block truncate text-xs leading-4 text-muted-foreground">
                    {bot.purpose}
                  </span>
                )}
              </span>
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={props.onManageMembers}>
          <Users />
          {translate('メンバーを管理…')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Member management for an existing group (batch AU, SW-12; Orca's
 * BotGroupMembersDialog edit shape): the room's faces, its name,
 * and the member pick rows. Saving sends ONE updateGroup patch
 * (name + members) — the store validates it (a name, at least two
 * existing bots) and the refusal lands on the dialog's error line.
 * Removing the bot the reply mode names turns the mode
 * mentions-only (the store's rule, batch AU); the dialog says so
 * before it happens. Delete lives at the footer's left, as Orca's
 * does. Creation keeps the root's existing dialog — this one edits.
 */
function GroupMembersDialog(props: {
  group: BotGroupSummary
  bots: BotSummary[]
  avatarSrcFor?: (bot: BotSummary) => string | null
  onClose: () => void
  onSave: (patch: { name: string; memberBotIds: string[] }) => Promise<void>
  onDelete: () => void
}): React.JSX.Element {
  const { group } = props
  const [name, setName] = useState(group.name)
  const [selected, setSelected] = useState<string[]>(group.memberBotIds)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picked = selected
    .map((id) => props.bots.find((bot) => bot.id === id))
    .filter((bot): bot is BotSummary => bot !== undefined)
  const replyBotId = group.replyMode.kind === 'bot' ? group.replyMode.botId : null
  const removedDefault = replyBotId !== null && !selected.includes(replyBotId)
  const removedDefaultName =
    replyBotId !== null
      ? (props.bots.find((bot) => bot.id === replyBotId)?.name ?? '')
      : ''
  const missing =
    name.trim() === ''
      ? translate('名前を入力してください')
      : selected.length < 2
        ? translate('Bot を2つ以上選んでください')
        : null
  const unchanged =
    name.trim() === group.name &&
    selected.length === group.memberBotIds.length &&
    selected.every((id, index) => id === group.memberBotIds[index])
  const shownBots = query.trim()
    ? props.bots.filter((bot) =>
        bot.name.toLowerCase().includes(query.trim().toLowerCase())
      )
    : props.bots
  const toggle = (bot: BotSummary): void => {
    setSelected((prev) =>
      prev.includes(bot.id) ? prev.filter((id) => id !== bot.id) : [...prev, bot.id]
    )
  }
  const save = async (): Promise<void> => {
    if (saving || missing || unchanged) return
    setSaving(true)
    try {
      await props.onSave({ name: name.trim(), memberBotIds: selected })
      props.onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setSaving(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) props.onClose()
      }}
    >
      <DialogContent className="group-members-dialog sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('メンバーを管理')}</DialogTitle>
          <DialogDescription>
            {translate('グループの Bot は1つの部屋を共有します。')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex h-32 items-center justify-center">
          <GroupFaces
            members={picked}
            size={96}
            avatarSrcFor={props.avatarSrcFor}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="group-members-name" className="sr-only">
            {translate('名前')}
          </Label>
          <Input
            id="group-members-name"
            value={name}
            autoComplete="off"
            spellCheck={false}
            placeholder={translate('グループ名を入力')}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void save()
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label id="group-members-label">{translate('メンバー')}</Label>
            <span className="text-xs text-muted-foreground tabular-nums">
              {selected.length > 0
                ? translate('{count} 件選択中', { count: selected.length })
                : null}
            </span>
          </div>
          {props.bots.length > 6 && (
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={translate('ボットを検索')}
              aria-label={translate('ボットを検索')}
              className="h-8 text-[13px]"
            />
          )}
          <div
            role="group"
            aria-labelledby="group-members-label"
            className="scrollbar-sleek flex max-h-64 flex-col gap-0.5 overflow-y-auto"
          >
            {shownBots.map((bot) => {
              const on = selected.includes(bot.id)
              return (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={on}
                  disabled={saving}
                  onClick={() => toggle(bot)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
                    on ? 'bg-accent' : 'hover:bg-accent/50'
                  )}
                >
                  <BotAvatar
                    name={bot.name}
                    avatar={bot.avatar}
                    uploadSrc={props.avatarSrcFor?.(bot)}
                    color={bot.avatarColor}
                    className="size-8 shrink-0 rounded-full"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] leading-5 text-foreground">
                      {bot.name}
                    </span>
                    {bot.purpose && (
                      <span className="block truncate text-xs leading-4 text-muted-foreground">
                        {bot.purpose}
                      </span>
                    )}
                  </span>
                  {on && <Check className="size-4 shrink-0 text-foreground" />}
                </button>
              )
            })}
            {shownBots.length === 0 && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {translate('一致する Bot がありません')}
              </p>
            )}
          </div>
        </div>
        {removedDefault && (
          <p className="text-xs text-muted-foreground">
            {translate('「{name}」を外すと、応答はメンションのみになります', {
              name: removedDefaultName
            })}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="items-center">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={props.onDelete}
          >
            {translate('グループを削除')}
          </Button>
          {missing && !unchanged && (
            <span className="mr-auto text-xs text-muted-foreground">{missing}</span>
          )}
          <Button variant="ghost" size="sm" onClick={props.onClose} disabled={saving}>
            {translate('キャンセル')}
          </Button>
          <Button
            size="sm"
            onClick={() => void save()}
            disabled={saving || missing !== null || unchanged}
          >
            {saving ? translate('保存中…') : translate('保存')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The room's approval dock (batch AU, SW-13; Orca's
 * BotGroupApprovalDock): above the group composer, the members'
 * parked prompts — one member's first prompt at a time, with a
 * member picker while more than one member waits. Approvals lead
 * (the needs-you fold's rule; Manta keeps approvals and questions
 * in separate lists, so no cross-kind order exists to read).
 * Resolving goes through the room's own handlers — the same ones
 * the transcript cards use; the cards stay in the transcript too.
 */
function GroupApprovalDock(props: {
  members: BotSummary[]
  approvals: (PendingApproval & { botName: string })[]
  questions: (PendingQuestion & { botName: string })[]
  onApproval: (botName: string, requestId: string, decision: ApprovalDecision) => void
  onAnswerQuestion: (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ) => void
  onDismissQuestion: (botName: string, requestId: string) => void
}): React.JSX.Element | null {
  const waiting = props.members
    .map((bot) => ({
      bot,
      approval: props.approvals.find((entry) => entry.botName === bot.name),
      question: props.questions.find((entry) => entry.botName === bot.name)
    }))
    .filter((entry) => entry.approval || entry.question)
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const member = waiting.find((entry) => entry.bot.name === selectedName) ?? waiting[0]
  if (!member) return null
  return (
    <div className="shrink-0 px-3 pb-2" data-group-approval-dock="">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col">
        {waiting.length > 1 ? (
          <FormSelect
            size="sm"
            value={member.bot.name}
            onValueChange={setSelectedName}
            options={waiting.map((entry) => ({
              value: entry.bot.name,
              label: translate('{name} · 対応待ち', { name: entry.bot.name })
            }))}
          />
        ) : (
          <div className="pb-1 text-xs text-muted-foreground">
            {translate('{name} · 対応待ち', { name: member.bot.name })}
          </div>
        )}
        {member.approval ? (
          <ApprovalCardLite
            approval={member.approval}
            botName={member.bot.name}
            onRespond={(requestId, decision) =>
              props.onApproval(member.bot.name, requestId, decision)
            }
          />
        ) : member.question ? (
          <QuestionPanel
            pending={member.question}
            onAnswer={(requestId, answers) =>
              props.onAnswerQuestion(member.bot.name, requestId, answers)
            }
            onDismiss={(requestId) =>
              props.onDismissQuestion(member.bot.name, requestId)
            }
          />
        ) : null}
      </div>
    </div>
  )
}

/**
 * A group chat room (batch K, G15): the shared transcript, member
 * replies attributed by bot, the members' parked prompts answered
 * here, and the room's composer. Each member answers in its own
 * session on its own account; the room is the shared context.
 */
function GroupView(props: {
  group: BotGroupSummary
  bots: BotSummary[]
  lines: GroupJournalLine[]
  approvals: (PendingApproval & { botName: string })[]
  questions: (PendingQuestion & { botName: string })[]
  catalogs: Record<string, ComposerCatalog | null>
  /** This room's own composer draft (batch AG: per conversation). */
  draft: string
  onDraftChange: (value: string) => void
  onMemberModel: (botName: string, model: string) => void
  onMemberEffort: (botName: string, effort: string) => void
  onSend: (text: string, sourcePaths: string[]) => void
  onApproval: (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
  ) => void
  onAnswerQuestion: (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ) => void
  onDismissQuestion: (botName: string, requestId: string) => void
  onReplyMode: (mode: CreateGroupInput['replyMode']) => void
  onDelete: () => void
  /** A member receipt's open-memory action (batch AS). */
  onOpenMemory?: (botName: string) => void
  /** Batch AU (SW-12): the members dialog opens from the room header's cluster menu. */
  onManageMembers: () => void
  /** Batch AU (SW-12): a member row in the cluster menu opens that member's home. */
  onOpenMemberHome: (botId: string) => void
  avatarSrcFor?: (bot: BotSummary) => string | null
}): React.JSX.Element {
  const draft = props.draft
  const setDraft = props.onDraftChange
  // Pending group attachments (batch Y): SOURCE paths + display
  // names, not staged rows — the room owns no folder, and each
  // responder's staged copy is made from the source at delivery.
  const [pendingFiles, setPendingFiles] = useState<{ path: string; name: string }[]>([])
  // Mention completion (batch AM): the caret position drives the
  // @ query; the menu mirrors the main composer's slash picker.
  const [caret, setCaret] = useState<number | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  // The composer's reply target (batch AU, OD-2): the room gains
  // the home composer's reply machinery — the quote rides as
  // context in the sent text, never as an address: the mention
  // parser blanks blockquote lines, so who answers stays the
  // mentions in the owner's own words, else the room's reply mode
  // (the owner's 2026-12-08 decision, Orca's rule).
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null)
  useEffect(() => {
    setReplyTarget(null)
  }, [props.group.id])
  const backdropInnerRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const behavior = useContext(ChatBehaviorContext)
  // Find in this room (batch R): frontmost while mounted.
  const find = useFindInChat(
    props.lines.map((line) => line.text),
    true
  )
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [props.lines, props.approvals, props.questions])
  const memberName = (botId?: string): string =>
    props.bots.find((bot) => bot.id === botId)?.name ?? 'Bot'
  // The room's members and the mention shapes the parser reads
  // (batch AI): draft, send and display all read mentions through
  // the one parser in shared/group-mentions.ts — the same reading
  // the main send path runs.
  const memberBots = props.group.memberBotIds
    .map((id) => props.bots.find((bot) => bot.id === id))
    .filter((bot): bot is BotSummary => bot !== undefined)
  const memberShapes = memberBots.map((bot) => ({ id: bot.id, name: bot.name }))
  const roomShape = {
    memberIds: props.group.memberBotIds,
    replyMode: props.group.replyMode
  }
  const send = (): void => {
    const text = draft.trim()
    if (!text) return
    // The reply target composes first (batch AU, OD-2): the quote
    // head and excerpt are blockquote lines, which the parser
    // blanks, so the audience reading of the composed text is the
    // draft's own reading — a quote never retargets the room.
    const composed = withReplyContext(text, replyTarget)
    // A draft whose mentions the parser refuses (ambiguous, or an
    // unknown name in the leading address list) never sends; the
    // composer shows the correction hint instead (Orca's shape).
    if (botGroupDraftAudience(composed, roomShape, memberShapes) === 'invalid') return
    const paths = pendingFiles.map((file) => file.path)
    setDraft('')
    setPendingFiles([])
    setReplyTarget(null)
    props.onSend(composed, paths)
  }
  // File drop (batch Y): the room surface is a drop target like
  // the other composers; dropped files join the draft as source
  // paths (a file with no local path cannot be staged per member
  // later, so it never becomes a chip).
  const drop = useFileDrop((files) => {
    const additions: { path: string; name: string }[] = []
    for (const file of files) {
      let path = ''
      try {
        path = window.manta.getPathForFile(file)
      } catch {
        path = ''
      }
      if (path) additions.push({ path, name: file.name })
    }
    if (additions.length > 0) {
      setPendingFiles((prev) => [
        ...prev.filter((entry) => !additions.some((a) => a.path === entry.path)),
        ...additions
      ])
    }
  })
  const mode = props.group.replyMode
  // Who would answer the current draft — the same parser reading
  // the send path runs (batch AI: mentions narrow first, then the
  // reply mode; an invalid reading blocks the send). Model and
  // effort belong to one bot, so the chips show only while exactly
  // one member would answer (Orca's group composer rule), and they
  // edit that member's conversation in this room — never a
  // room-wide setting.
  const draftAudience = botGroupDraftAudience(draft, roomShape, memberShapes)
  const mentionInvalid = draftAudience === 'invalid'
  const audience =
    draftAudience === 'invalid'
      ? []
      : draftAudience.ids
          .map((id) => memberBots.find((bot) => bot.id === id))
          .filter((bot): bot is BotSummary => bot !== undefined)
  const recipient = audience.length === 1 ? audience[0]! : null
  const recipientCatalog = recipient
    ? (props.catalogs[recipient.name] ?? null)
    : null
  // The mention being typed at the caret (batch AM): an `@` at the
  // parser's own boundary (shared/group-mentions' MENTION_START —
  // not preceded by a letter, number, `_`, `.` or `@`), with no
  // whitespace between it and the caret. Completing inserts the
  // full name, which the parser always reads unambiguously.
  const mentionQuery = ((): { start: number; query: string } | null => {
    if (caret === null) return null
    const before = draft.slice(0, caret)
    const at = before.lastIndexOf('@')
    if (at < 0) return null
    const query = before.slice(at + 1)
    if (/\s/.test(query) || query.includes('@')) return null
    const prev = at > 0 ? (before[at - 1] ?? '') : ''
    if (prev !== '' && /[\p{L}\p{N}_.@]/u.test(prev)) return null
    return { start: at, query }
  })()
  const mentionCandidates: { name: string; bot: BotSummary | null }[] = (() => {
    if (!mentionQuery) return []
    const query = mentionQuery.query.toLowerCase()
    const members = memberBots
      .filter((bot) => bot.name.toLowerCase().includes(query))
      .sort((a, b) => {
        const aPrefix = a.name.toLowerCase().startsWith(query) ? 0 : 1
        const bPrefix = b.name.toLowerCase().startsWith(query) ? 0 : 1
        return aPrefix - bPrefix
      })
      .map((bot) => ({ name: bot.name, bot: bot as BotSummary | null }))
    if ('everyone'.startsWith(query)) {
      members.push({ name: 'everyone', bot: null })
    }
    return members
  })()
  const mentionOpen =
    mentionQuery !== null &&
    mentionCandidates.length > 0 &&
    mentionDismissed !== draft.slice(0, caret ?? 0)
  const pickMention = (candidate: { name: string }): void => {
    if (!mentionQuery || caret === null) return
    const insert = `@${candidate.name} `
    const next = draft.slice(0, mentionQuery.start) + insert + draft.slice(caret)
    setDraft(next)
    const nextCaret = mentionQuery.start + insert.length
    setCaret(nextCaret)
    setMentionIndex(0)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(nextCaret, nextCaret)
      }
    })
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...drop.dropProps}>
      {drop.dragActive && <DropAttachOverlay />}
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border bg-background px-3 [--group-face-ring:var(--background)]">
        <GroupMembersMenu
          group={props.group}
          members={memberBots}
          avatarSrcFor={props.avatarSrcFor}
          onOpenMemberHome={props.onOpenMemberHome}
          onManageMembers={props.onManageMembers}
        >
          <button
            type="button"
            aria-label={translate('メンバー')}
            title={translate('メンバー')}
            className="shrink-0 rounded-full focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          >
            <GroupFaces
              members={memberBots}
              size={28}
              avatarSrcFor={props.avatarSrcFor}
            />
          </button>
        </GroupMembersMenu>
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {props.group.name}
        </span>
        <span className="flex-1" />
        <FormSelect
          size="sm"
          value={mode.kind === 'bot' ? `bot:${mode.botId}` : mode.kind}
          onValueChange={(value) => {
            if (value === 'all') props.onReplyMode({ kind: 'all' })
            else if (value === 'mentions') props.onReplyMode({ kind: 'mentions' })
            else if (value.startsWith('bot:')) {
              props.onReplyMode({ kind: 'bot', botId: value.slice(4) })
            }
          }}
          options={[
            { value: 'all', label: translate('全員が応答') },
            { value: 'mentions', label: translate('メンションのみ') },
            ...props.group.memberBotIds.map((id) => ({
              value: `bot:${id}`,
              label: translate('{value} のみ', { value: memberName(id) })
            }))
          ]}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={translate('グループを削除')}
          title={translate('グループを削除')}
          className="text-muted-foreground"
          onClick={props.onDelete}
        >
          <Trash2 />
        </Button>
      </div>
      <SelectionQuotePopover
        containerRef={scrollRef as React.RefObject<HTMLElement | null>}
        onAdd={(text) =>
          setDraft(appendSelectionQuote(draft, formatSelectionQuote(text)))
        }
      />
      <div className="relative min-h-0 flex-1">
        {find.open && <FindBar find={find} />}
        <div ref={scrollRef} className="scrollbar-sleek h-full overflow-y-auto">
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5 px-[5px] pt-4 pb-6">
            {props.lines.length === 0 && (
              <div className="chat-empty flex flex-col items-center gap-1 py-16 text-center">
                <p className="text-sm text-chat-foreground">
                  {translate('グループチャットです。メンバー全員に同じ話題を聞けます。')}</p>
              </div>
            )}
            {props.lines.map((line, index) =>
              line.role === 'user' ? (
                // A sent reply reads its quote back as the chip over
                // the rest of the message (batch AU, OD-2), the same
                // read-back the home transcript does; the rest keeps
                // the room's mention highlighting.
                (() => {
                  const quote = replyQuoteOf(line.text)
                  const bodyText = quote ? quote.rest : line.text
                  return (
                <div
                  key={index}
                  data-find-current={find.currentRow === index || undefined}
                  className={cn(
                    'group flex w-full flex-col items-end',
                    findRowClass(find.currentRow === index)
                  )}
                >
                  <div className="min-w-0 max-w-[80%] rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground-strong">
                    {quote && (
                      <ReplyQuoteChip
                        author={quote.author}
                        label={quote.label}
                        excerpt={quote.excerpt}
                      />
                    )}
                    <div className="break-words whitespace-pre-wrap" data-quote-source>
                      {botGroupMentionSegments(
                        bodyText,
                        memberBots.map((bot) => bot.name)
                      ).map((segment, segmentIndex) =>
                        segment.mention ? (
                          <span
                            key={segmentIndex}
                            className="rounded bg-foreground/10 px-0.5 font-medium"
                          >
                            {segment.text}
                          </span>
                        ) : (
                          <span key={segmentIndex}>
                            <LinkifiedText
                              text={segment.text}
                              enabled={behavior.linkPreviews}
                            />
                          </span>
                        )
                      )}
                    </div>
                    {line.attachments && line.attachments.length > 0 && (
                      <div className="message-attachments mt-1.5 flex flex-wrap gap-1">
                        {line.attachments.map((name) => (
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
                    text={line.text}
                    at={line.at}
                    onReply={() =>
                      setReplyTarget({
                        author: 'user',
                        label: null,
                        excerpt: replyExcerpt(line.text)
                      })
                    }
                  />
                </div>
                  )
                })()
              ) : line.role === 'assistant' ? (
                <div
                  key={index}
                  data-find-current={find.currentRow === index || undefined}
                  className={cn(
                    'group flex max-w-full flex-col gap-1',
                    findRowClass(find.currentRow === index)
                  )}
                >
                  <span className="flex items-center gap-1.5 text-xs text-chat-foreground-faint">
                    <Bot className="size-3" />
                    {line.botName ?? memberName(line.botId)}
                  </span>
                  <div
                    className="text-sm leading-relaxed text-chat-foreground select-text"
                    data-quote-source
                  >
                    <MarkdownMessage text={line.text} />
                  </div>
                  <MessageActions
                    text={line.text}
                    at={line.at}
                    onReply={() =>
                      setReplyTarget({
                        author: 'agent',
                        label: line.botName ?? memberName(line.botId),
                        excerpt: replyExcerpt(line.text)
                      })
                    }
                  />
                </div>
              ) : line.memoryUpdated ? (
                <div
                  key={index}
                  data-find-current={find.currentRow === index || undefined}
                  className={cn(
                    'flex max-w-full flex-col gap-1',
                    findRowClass(find.currentRow === index)
                  )}
                >
                  <span className="flex items-center gap-1.5 text-xs text-chat-foreground-faint">
                    <Bot className="size-3" />
                    {line.botName ?? memberName(line.botId)}
                  </span>
                  <MemoryUpdatedRow
                    note={line.memoryUpdated}
                    onOpenMemory={() =>
                      line.botName && props.onOpenMemory?.(line.botName)
                    }
                  />
                </div>
              ) : (
                <div
                  key={index}
                  data-find-current={find.currentRow === index || undefined}
                  className={cn(
                    'mx-auto max-w-[90%] text-center text-xs text-chat-foreground-faint',
                    findRowClass(find.currentRow === index)
                  )}
                >
                  {line.text}
                </div>
              )
            )}
            {props.approvals.map((approval) => (
              <ApprovalCardLite
                key={approval.requestId}
                approval={approval}
                botName={approval.botName}
                onRespond={(requestId, decision) =>
                  props.onApproval(approval.botName, requestId, decision)
                }
              />
            ))}
          </div>
        </div>
      </div>
      <GroupApprovalDock
        members={memberBots}
        approvals={props.approvals}
        questions={props.questions}
        onApproval={props.onApproval}
        onAnswerQuestion={props.onAnswerQuestion}
        onDismissQuestion={props.onDismissQuestion}
      />
      <div className="shrink-0 px-3 pb-3">
        <div className="relative mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1 rounded-xl border border-border bg-card p-1.5">
          {replyTarget && (
            <ReplyQuoteChip
              author={replyTarget.author}
              label={replyTarget.label}
              excerpt={replyTarget.excerpt}
              onClear={() => setReplyTarget(null)}
            />
          )}
          {mentionOpen && (
            <div className="mention-picker scrollbar-sleek absolute inset-x-0 bottom-full z-10 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-md">
              {mentionCandidates.map((candidate, candidateIndex) => (
                <button
                  key={candidate.name}
                  type="button"
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]',
                    candidateIndex === mentionIndex && 'bg-accent'
                  )}
                  onMouseEnter={() => setMentionIndex(candidateIndex)}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    pickMention(candidate)
                  }}
                >
                  {candidate.bot ? (
                    <BotAvatar
                      name={candidate.bot.name}
                      avatar={candidate.bot.avatar}
                      color={candidate.bot.avatarColor}
                      className="size-5 shrink-0 rounded-full"
                    />
                  ) : (
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/5">
                      <Users className="size-3" />
                    </span>
                  )}
                  <span className="shrink-0 font-medium text-popover-foreground">
                    @{candidate.name}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {candidate.bot ? candidate.bot.purpose : translate('部屋の全員')}
                  </span>
                </button>
              ))}
            </div>
          )}
          <AttachmentChips
            attachments={pendingFiles}
            onRemove={(path) =>
              setPendingFiles((prev) => prev.filter((entry) => entry.path !== path))
            }
          />
          <div className="flex items-end gap-1.5">
            <div className="relative min-w-0 flex-1">
              {behavior.composerMarkdown && (
                <ComposerBackdrop
                  text={draft}
                  metricsClassName="px-3 py-2 text-base md:text-sm"
                  barLeft={-8}
                  innerRef={backdropInnerRef}
                  className={composing ? 'invisible' : undefined}
                />
              )}
              <Textarea
                ref={textareaRef}
                value={draft}
                spellCheck={behavior.composerSpellcheck}
                onChange={(e) => {
                  setDraft(e.target.value)
                  setCaret(e.target.selectionStart)
                  setMentionIndex(0)
                }}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                onScroll={(e) => {
                  const inner = backdropInnerRef.current
                  if (inner) {
                    inner.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`
                  }
                }}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onPaste={(e) => {
                  void handleComposerPaste(e, {
                    botName: null,
                    onAttachments: () => {},
                    onSourcePaths: (files) =>
                      setPendingFiles((prev) => [
                        ...prev.filter(
                          (entry) => !files.some((file) => file.path === entry.path)
                        ),
                        ...files
                      ])
                  })
                }}
                style={
                  behavior.composerMarkdown && !composing
                    ? {
                        color: 'transparent',
                        caretColor: 'var(--chat-foreground-strong)'
                      }
                    : undefined
                }
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (mentionOpen) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setMentionIndex((index) =>
                        Math.min(index + 1, mentionCandidates.length - 1)
                      )
                      return
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setMentionIndex((index) => Math.max(index - 1, 0))
                      return
                    }
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault()
                      const candidate =
                        mentionCandidates[mentionIndex] ?? mentionCandidates[0]
                      if (candidate) pickMention(candidate)
                      return
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setMentionDismissed(draft.slice(0, caret ?? 0))
                      return
                    }
                  }
                  if (
                    behavior.composerMarkdown &&
                    applyComposerMarkdownKey(e, draft, setDraft)
                  ) {
                    return
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
                placeholder={translate('{name} に送信（@Bot名 でメンション）', { name: props.group.name })}
                aria-label={translate('グループへのメッセージ')}
                className="max-h-40 min-h-9 w-full resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
                rows={1}
              />
            </div>
            <Button
              size="icon-sm"
              aria-label={translate('送信')}
              title={translate('送信')}
              disabled={!draft.trim() || props.group.busy || mentionInvalid}
              onClick={send}
            >
              <ArrowUp />
            </Button>
          </div>
          {mentionInvalid && (
            <div className="flex items-center gap-1.5 px-0.5">
              <span className="truncate text-2xs text-destructive">
                {translate('メンションを修正')}</span>
            </div>
          )}
          {recipient && recipientCatalog && (
            <div className="flex items-center gap-1.5 px-0.5">
              <ModelEffortChips
                catalog={recipientCatalog}
                botModel={recipient.model}
                botEffort={recipient.effort}
                subject={recipient.name}
                onModel={(model) => props.onMemberModel(recipient.name, model)}
                onEffort={(effort) => props.onMemberEffort(recipient.name, effort)}
              />
              <span className="truncate text-2xs text-muted-foreground">
                {recipient.name} {translate('が応答します')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** One pending decision gate's card (panel Activity, batch K). */
function GateCard(props: {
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

/**
 * The MCP server list editor shared by the host's MCP page and a
 * bot's Tools group (batch K, G11): rows with a remove button, and a
 * paste-any-format add (Orca's custom-server paste — URL, command
 * line, mcpServers JSON, `claude mcp add …`) that lists what it
 * found before adding.
 */
function McpServersEditor(props: {
  servers: McpServerConfig[]
  onChange: (servers: McpServerConfig[]) => void
}): React.JSX.Element {
  const [paste, setPaste] = useState('')
  const [pasteError, setPasteError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const addServers = (found: McpServerConfig[]): void => {
    const next = [...props.servers]
    for (const server of found) {
      if (next.some((entry) => entry.name === server.name)) {
        setPasteError(translate('「{name}」は既にあります。', { name: server.name }))
        return
      }
      next.push(server)
    }
    setPasteError(null)
    setPaste('')
    props.onChange(next)
  }
  return (
    <div className="flex flex-col gap-2">
      {props.servers.map((server) => (
        <SettingsRow
          key={server.name}
          label={server.name}
          description={
            'url' in server
              ? server.url
              : [server.command, ...server.args].join(' ')
          }
        >
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() =>
              props.onChange(props.servers.filter((entry) => entry.name !== server.name))
            }
          >
            {translate('削除')}</Button>
        </SettingsRow>
      ))}
      {props.servers.length === 0 && (
        <SettingsRow label={translate('MCP サーバー')} description={translate('まだ登録されていません')}>
          <span />
        </SettingsRow>
      )}
      <div className="flex flex-col gap-1.5 px-3 py-1">
        <Textarea
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          placeholder={translate('貼り付けで追加：URL / コマンド行 / mcpServers JSON / claude mcp add …')}
          aria-label={translate('MCP サーバーを貼り付けで追加')}
          className="min-h-16 text-[13px]"
        />
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            disabled={!paste.trim()}
            onClick={() => {
              void window.manta.parseMcpPaste(paste).then((found) => {
                if (found.length === 0) {
                  setPasteError(translate('読み取れる MCP サーバーがありませんでした。'))
                  return
                }
                addServers(found)
              })
            }}
          >
            {translate('貼り付けから追加')}</Button>
          {pasteError && <span className="text-xs text-destructive">{pasteError}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            className="h-7 w-36 text-[13px]"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={translate('名前')}
            aria-label={translate('MCP サーバー名')}
          />
          <Input
            className="h-7 flex-1 text-[13px]"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder={translate('URL、またはコマンド（引数は空白区切り）')}
            aria-label={translate('MCP サーバーの URL またはコマンド')}
          />
          <Button
            size="xs"
            variant="outline"
            disabled={!name.trim() || !endpoint.trim()}
            onClick={() => {
              const value = endpoint.trim()
              const server: McpServerConfig = /^https?:\/\//.test(value)
                ? { name: name.trim(), url: value }
                : {
                    name: name.trim(),
                    command: value.split(/\s+/)[0]!,
                    args: value.split(/\s+/).slice(1)
                  }
              setName('')
              setEndpoint('')
              addServers([server])
            }}
          >
            {translate('追加')}</Button>
        </div>
      </div>
    </div>
  )
}

/**
 * The host MCP registry page (batch K, G11): servers every bot may
 * opt into. Adding is the same paste-any-format flow as a bot's own
 * tools; the enabled switch is the host's master gate — a disabled
 * server is delivered to no bot.
 */
function HostMcpPage(props: {
  servers: HostMcpServer[]
  onAdd: (config: McpServerConfig) => void
  onSetEnabled: (id: string, enabled: boolean) => void
  onRemove: (id: string) => void
}): React.JSX.Element {
  const [paste, setPaste] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const add = (config: McpServerConfig): void => {
    if (props.servers.some((entry) => entry.name === config.name)) {
      setError(translate('「{name}」は既にあります。', { name: config.name }))
      return
    }
    setError(null)
    props.onAdd(config)
  }
  return (
    <SettingsSection
      title={translate('MCP サーバー')}
      description={translate('ホストに登録した MCP サーバーです。Bot ごとに「ホストの MCP サーバーを使う」をオンにした Bot にだけ渡されます。ここで無効にすると、どの Bot にも渡されません。')}
    >
      <SettingsGroup
        title={translate('サーバー')}
        description={translate('登録済みのサーバー一覧です。有効・無効の切り替えと削除、新しいサーバーの追加はここで行います。')}
      >
        {props.servers.map((server) => (
          <SettingsRow
            key={server.id}
            label={server.name}
            description={
              'url' in server
                ? server.url
                : [server.command, ...server.args].join(' ')
            }
          >
            <span className="flex items-center gap-1.5">
              <Switch
                checked={server.enabled}
                onCheckedChange={(checked) =>
                  props.onSetEnabled(server.id, checked)
                }
                aria-label={translate('{name} を有効にする', { name: server.name })}
              />
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => props.onRemove(server.id)}
              >
                {translate('削除')}</Button>
            </span>
          </SettingsRow>
        ))}
        {props.servers.length === 0 && (
          <SettingsRow label={translate('登録済みのサーバー')} description={translate('まだありません')}>
            <span />
          </SettingsRow>
        )}
        <div className="flex flex-col gap-1.5 px-3 py-1">
          <Textarea
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={translate('貼り付けで追加：URL / コマンド行 / mcpServers JSON / claude mcp add …')}
            aria-label={translate('MCP サーバーを貼り付けで追加')}
            className="min-h-16 text-[13px]"
          />
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              disabled={!paste.trim()}
              onClick={() => {
                void window.manta.parseMcpPaste(paste).then((found) => {
                  if (found.length === 0) {
                    setError(translate('読み取れる MCP サーバーがありませんでした。'))
                    return
                  }
                  setPaste('')
                  for (const config of found) add(config)
                })
              }}
            >
              {translate('貼り付けから追加')}</Button>
            {error && <span className="text-xs text-destructive">{error}</span>}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              className="h-7 w-36 text-[13px]"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={translate('名前')}
              aria-label={translate('MCP サーバー名')}
            />
            <Input
              className="h-7 flex-1 text-[13px]"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={translate('URL、またはコマンド（引数は空白区切り）')}
              aria-label={translate('MCP サーバーの URL またはコマンド')}
            />
            <Button
              size="xs"
              variant="outline"
              disabled={!name.trim() || !endpoint.trim()}
              onClick={() => {
                const value = endpoint.trim()
                add(
                  /^https?:\/\//.test(value)
                    ? { name: name.trim(), url: value }
                    : {
                        name: name.trim(),
                        command: value.split(/\s+/)[0]!,
                        args: value.split(/\s+/).slice(1)
                      }
                )
                setName('')
                setEndpoint('')
              }}
            >
              {translate('追加')}</Button>
          </div>
        </div>
      </SettingsGroup>
    </SettingsSection>
  )
}

/**
 * The host orchestration page (batch K, F2): the two host-wide
 * orchestration knobs — how deep worker nesting may go, and whether
 * a coordinator bot may answer its workers' parked approvals from
 * its chat (off by default; questions always stay with the owner).
 */
function OrchestrationPage(props: {
  settings: OrchestrationSettings
  onChange: (settings: OrchestrationSettings) => void
}): React.JSX.Element {
  const { settings } = props
  return (
    <SettingsSection
      title={translate('ワーカー連携')}
      description={translate('ワーカーの階層と、調整役 Bot の権限に関するホスト全体の設定です（オーケストレーション設定）。')}
    >
      <SettingsGroup
        title={translate('ワーカー')}
        description={translate('ワーカーの階層の深さと、調整役 Bot がワーカーの承認に答えられる範囲を決めます。')}
      >
        <SettingsRow
          label={translate('ワーカーの最大の深さ')}
          description={translate('Bot → ワーカー → ヘルパー…と委任できる段数。これを超える開始は拒否されます。')}
        >
          <Input
            type="number"
            min={1}
            max={8}
            className="h-7 w-20 text-[13px]"
            value={settings.maxWorkerDepth}
            aria-label={translate('ワーカーの最大の深さ')}
            onChange={(e) => {
              const value = Number(e.target.value)
              if (Number.isInteger(value) && value >= 1 && value <= 8) {
                props.onChange({ ...settings, maxWorkerDepth: value })
              }
            }}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('調整役がワーカーの承認に答える')}
          description={translate('オンにすると、Bot が自分のワーカーのツール承認にチャットから答えられます。質問への回答は常にあなたのままです。')}
        >
          <Switch
            checked={settings.coordinatorApproveWorkerPrompts}
            onCheckedChange={(checked) =>
              props.onChange({
                ...settings,
                coordinatorApproveWorkerPrompts: checked
              })
            }
            aria-label={translate('調整役がワーカーの承認に答える')}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={translate('片付け')}
        description={translate('終わったワーカーのワークツリーを片付け、空いたワーカーを解放します。起動時の自動実行と同じ処理です。')}
      >
        <SettingsRow
          label={translate('空いたワーカーを自動で解放')}
          description={translate('タスクがすべて終わって待機しているワーカーを、片付けのタイミングで自動的に解放します。「開いたままにする」ワーカーは対象外です。')}
        >
          <Switch
            checked={settings.workerAutoReleaseEnabled}
            onCheckedChange={(checked) =>
              props.onChange({ ...settings, workerAutoReleaseEnabled: checked })
            }
            aria-label={translate('空いたワーカーを自動で解放')}
          />
        </SettingsRow>
        <WorkerCleanupPanel />
      </SettingsGroup>
    </SettingsSection>
  )
}

/**
 * The worker cleanup surface (batch R; Orca's §17 rows): run the
 * sweep now, and read what the sweeps (automatic and manual) have
 * done — worktrees cleaned, worktrees kept with their reason,
 * workers released. The activity is derived from the worker records
 * in main; this panel only reads and triggers.
 */
function WorkerCleanupPanel(): React.JSX.Element {
  const [activity, setActivity] = useState<WorkerCleanupActivity[] | null>(null)
  const [running, setRunning] = useState(false)
  const load = useCallback(async (): Promise<void> => {
    const rows = await window.manta.listCleanupActivity()
    setActivity(rows)
  }, [])
  useEffect(() => {
    void load().catch(() => undefined)
  }, [load])
  const runNow = async (): Promise<void> => {
    setRunning(true)
    try {
      const rows = await window.manta.cleanupWorkersNow()
      setActivity(rows)
    } finally {
      setRunning(false)
    }
  }
  const outcomeLabel = (row: WorkerCleanupActivity): string =>
    row.outcome === 'cleaned'
      ? translate('ワークツリーを削除')
      : row.outcome === 'released'
        ? translate('ワーカーを解放')
        : translate('ワークツリーを保持{value}', { value: row.reason ? `（${row.reason}）` : '' })
  return (
    <div className="flex flex-col gap-1.5 px-3 py-1">
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="secondary" disabled={running} onClick={() => void runNow()}>
          {running ? translate('片付け中…') : translate('今すぐ片付ける')}
        </Button>
        <span className="text-xs text-muted-foreground">
          {translate('終わったワーカーのワークツリーを片付けます（未コミットの変更があるものは残ります）。')}</span>
      </div>
      {activity !== null && activity.length === 0 && (
        <p className="text-xs text-muted-foreground">{translate('片付けの記録はまだありません。')}</p>
      )}
      {(activity ?? []).map((row, index) => (
        <div key={index} className="flex items-baseline gap-2 text-[13px]">
          <span className="shrink-0 text-muted-foreground">
            {formatDateTime(row.at)}
          </span>
          <span className="min-w-0 truncate">
            {row.botName} / {row.workerName}{translate('：')}{outcomeLabel(row)}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * The diagnostics bundle row (batch R; Orca's §19): export a
 * redacted JSON snapshot — structure and counts only, no message
 * text, no credential values, environment exported as key names —
 * and show where it landed.
 */
function DiagnosticsExportRow(): React.JSX.Element {
  const [path, setPath] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <SettingsRow
      label={translate('診断バンドル')}
      description={
        path
          ? translate('書き出しました：{path}', { path: path })
          : translate('設定と件数のスナップショットを JSON で書き出します（会話の本文や認証情報は含みません）')
      }
    >
      <Button
        size="xs"
        variant="secondary"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void window.manta
            .exportDiagnostics()
            .then((written) => setPath(written))
            .catch(() => undefined)
            .finally(() => setBusy(false))
        }}
      >
        {busy ? translate('書き出し中…') : translate('診断バンドルを書き出す')}
      </Button>
    </SettingsRow>
  )
}

/**
 * One project's display editor (batch R; Orca's §18 project rows):
 * the display name, an icon glyph, a color, and the worktree base
 * ref new worker worktrees branch from. Saves through the same
 * setBotProjects path as the env editor.
 */
function ProjectDisplayEditor(props: {
  project: ProjectRef
  onSave: (patch: {
    name?: string
    icon?: string
    color?: string
    worktreeBaseRef?: string
  }) => void
}): React.JSX.Element {
  const { project } = props
  const [name, setName] = useState(project.name)
  const [icon, setIcon] = useState(project.icon ?? '')
  const [color, setColor] = useState(project.color ?? '#7c6cf0')
  const [baseRef, setBaseRef] = useState(project.worktreeBaseRef ?? '')
  useEffect(() => {
    setName(project.name)
    setIcon(project.icon ?? '')
    setColor(project.color ?? '#7c6cf0')
    setBaseRef(project.worktreeBaseRef ?? '')
  }, [project])
  const dirty =
    name.trim() !== project.name ||
    icon !== (project.icon ?? '') ||
    (project.color ? color !== project.color : false) ||
    baseRef.trim() !== (project.worktreeBaseRef ?? '')
  return (
    <div className="flex flex-col gap-1.5 px-3 py-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          className="h-7 w-44 text-[13px]"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={translate('表示名')}
          aria-label={translate('プロジェクトの表示名')}
        />
        <FormSelect
          className="w-32"
          value={icon}
          onValueChange={setIcon}
          options={[
            { value: '', label: translate('アイコンなし') },
            { value: 'folder', label: translate('フォルダ') },
            { value: 'code', label: translate('コード') },
            { value: 'box', label: translate('ボックス') },
            { value: 'star', label: translate('スター') },
            { value: 'flask', label: translate('フラスコ') }
          ]}
        />
        <input
          type="color"
          className="h-7 w-12 cursor-pointer rounded-md border border-input bg-transparent"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          aria-label={translate('プロジェクトの色')}
        />
        <Input
          className="h-7 w-40 text-[13px]"
          value={baseRef}
          onChange={(e) => setBaseRef(e.target.value)}
          placeholder={translate('ワークツリーの基点（例: main）')}
          aria-label={translate('ワークツリーの基点')}
        />
        <Button
          size="xs"
          variant="secondary"
          disabled={!dirty || !name.trim()}
          onClick={() =>
            props.onSave({
              name: name.trim(),
              icon,
              color,
              worktreeBaseRef: baseRef.trim()
            })
          }
        >
          {translate('表示を保存')}</Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {translate('基点は Git プロジェクトで新しいワークツリーを作るときの分岐元です（空欄 = HEAD）。')}</p>
    </div>
  )
}

/**
 * The per-bot session settings (batch R): the idle stop override,
 * the idle compaction switch, the SOUL.md editor, and the items
 * stale threshold. SOUL.md follows the memory editor's shape — a
 * roomy dialog, the file on disk stays the source of truth, and
 * main records every save as a revision (the count shows here).
 */
/**
 * The bot settings view's soul page (batch AL): the SOUL.md editor
 * inline, Orca's shape — before batch AL this was a dialog behind a
 * row in the flat settings list (the old BotSessionSettings). The
 * file on disk is the truth; every save leaves a revision. No leave
 * guard: leaving the page drops the draft, as the old dialog's
 * Cancel did (recorded in BENCHMARK §37).
 */
function BotSoulSettingsPage(props: { bot: BotSummary }): React.JSX.Element {
  const { bot } = props
  const [soulText, setSoulText] = useState<string | null>(null)
  const [soulDraft, setSoulDraft] = useState('')
  const [soulRevisions, setSoulRevisions] = useState(0)
  useEffect(() => {
    let cancelled = false
    void window.manta.getBotSoul(bot.name).then((soul) => {
      if (cancelled) return
      setSoulText(soul.text)
      setSoulDraft(soul.text)
      setSoulRevisions(soul.revisions)
    })
    return () => {
      cancelled = true
    }
  }, [bot.name])
  const saveSoul = async (): Promise<void> => {
    const soul = await window.manta.setBotSoul(bot.name, soulDraft)
    setSoulText(soul.text)
    setSoulDraft(soul.text)
    setSoulRevisions(soul.revisions)
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs leading-[17px] text-muted-foreground">
        {translate('この Bot の人格・口調を決めるファイルです。ディスク上のファイルが正で、保存のたびに履歴が残ります')}
        {translate('（これまでの保存 {count} 件）', { count: soulRevisions })}
      </p>
      <Textarea
        rows={14}
        value={soulDraft}
        disabled={soulText === null}
        onChange={(e) => setSoulDraft(e.target.value)}
        aria-label={translate('SOUL.md を編集')}
        className="text-[13px] leading-6"
      />
      <div className="flex justify-end">
        <Button size="sm" disabled={soulText === null || soulDraft === soulText} onClick={() => void saveSoul()}>
          {translate('保存')}</Button>
      </div>
    </div>
  )
}

/**
 * The bot settings card's inline name edit (batch AL, Orca's
 * BotSettingsName): the name reads as text until clicked, then an
 * input takes its place — Enter or blur saves, Escape cancels.
 */
function BotSettingsNameEdit(props: {
  name: string
  onRename: (name: string) => Promise<void>
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(props.name)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) setDraft(props.name)
  }, [props.name, editing])
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])
  const commit = (): void => {
    setEditing(false)
    const next = draft.trim()
    if (next && next !== props.name) void props.onRename(next)
  }
  if (!editing) {
    return (
      <button
        type="button"
        data-bot-settings-name=""
        onClick={() => setEditing(true)}
        title={translate('クリックして名前を変更')}
        className="-mx-1 min-w-0 max-w-full truncate rounded px-1 text-left text-[13px] font-medium leading-5 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent/60"
      >
        {props.name}
      </button>
    )
  }
  return (
    <Input
      ref={inputRef}
      data-bot-settings-name-edit=""
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          setDraft(props.name)
          setEditing(false)
        }
      }}
      aria-label={translate('ボット名')}
      className="h-6 w-full min-w-0 px-1 text-[13px] font-medium"
    />
  )
}

/**
 * One provider's host rows (batch R; Orca's §7 agent rows): the CLI
 * command override with the path it resolves to, the default CLI
 * arguments, the default environment, and the provider's disabled
 * flag. Each field saves on its own button, the settings page's
 * shape for free-text values.
 */
function AgentHostSettingsBlock(props: { kind: AgentKind }): React.JSX.Element {
  const [loaded, setLoaded] = useState<{
    settings: AgentHostSettings
    resolvedPath: string | null
  } | null>(null)
  const [override, setOverride] = useState('')
  const [args, setArgs] = useState('')
  const [envText, setEnvText] = useState('')
  const [envError, setEnvError] = useState<string | null>(null)
  useEffect(() => {
    void window.manta
      .getAgentSettings(props.kind)
      .then((value) => {
        setLoaded(value)
        setOverride(value.settings.commandOverride ?? '')
        setArgs(value.settings.defaultArgs)
        setEnvText(
          Object.entries(value.settings.defaultEnv)
            .map(([key, val]) => `${key}=${val}`)
            .join('\n')
        )
      })
      .catch(() => undefined)
  }, [props.kind])
  const save = async (patch: Partial<AgentHostSettings>): Promise<void> => {
    const next = await window.manta.setAgentSettings(props.kind, patch)
    setLoaded(next)
  }
  const saveEnv = async (): Promise<void> => {
    const env: Record<string, string> = {}
    for (const line of envText.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const eq = trimmed.indexOf('=')
      const key = eq === -1 ? '' : trimmed.slice(0, eq).trim()
      if (eq === -1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        setEnvError(translate('環境変数の行が読み取れません：{trimmed}', { trimmed: trimmed }))
        return
      }
      env[key] = trimmed.slice(eq + 1)
    }
    setEnvError(null)
    await save({ defaultEnv: env })
  }
  if (!loaded) {
    return (
      <SettingsRow label={agentLabel(props.kind)} description={translate('読み込み中…')}>
        <span />
      </SettingsRow>
    )
  }
  const { settings, resolvedPath } = loaded
  return (
    <>
      <SettingsRow
        label={agentLabel(props.kind)}
        description={
          settings.disabled
            ? translate('無効です。新規ボットの候補に出ません。')
            : (resolvedPath ?? translate('この Mac では見つかりません'))
        }
      >
        <Switch
          checked={!settings.disabled}
          onCheckedChange={(checked) => void save({ disabled: !checked })}
          aria-label={translate('{value} を有効にする', { value: agentLabel(props.kind) })}
        />
      </SettingsRow>
      <div className="flex flex-col gap-1.5 px-3 py-1">
        <div className="flex items-center gap-1.5">
          <Input
            className="h-7 flex-1 text-[13px]"
            value={override}
            onChange={(e) => setOverride(e.target.value)}
            placeholder={translate('コマンドの上書き（パス、またはコマンド名。空欄 = 自動検出）')}
            aria-label={translate('{value} のコマンド上書き', { value: agentLabel(props.kind) })}
          />
          <Button
            size="xs"
            variant="secondary"
            disabled={(override.trim() || null) === settings.commandOverride}
            onClick={() => void save({ commandOverride: override.trim() || null })}
          >
            {translate('保存')}</Button>
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            className="h-7 flex-1 text-[13px]"
            value={args}
            onChange={(e) => setArgs(e.target.value)}
            placeholder={translate('既定の CLI 引数（セッションとワーカーの起動に付きます）')}
            aria-label={translate('{value} の既定の引数', { value: agentLabel(props.kind) })}
          />
          <Button
            size="xs"
            variant="secondary"
            disabled={args === settings.defaultArgs}
            onClick={() => void save({ defaultArgs: args })}
          >
            {translate('保存')}</Button>
        </div>
        <Textarea
          value={envText}
          onChange={(e) => setEnvText(e.target.value)}
          placeholder={translate('既定の環境変数（1行に1つ、KEY=VALUE）')}
          aria-label={translate('{value} の既定の環境変数', { value: agentLabel(props.kind) })}
          className="min-h-14 text-[13px]"
        />
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="secondary" onClick={() => void saveEnv()}>
            {translate('環境変数を保存')}</Button>
          {envError && <span className="text-xs text-destructive">{envError}</span>}
          <span className="text-xs text-muted-foreground">
            {translate('プロジェクトの環境変数がこれより優先されます。秘密情報はここではなくプロジェクトの秘密（キーチェーン）に置いてください。')}</span>
        </div>
      </div>
    </>
  )
}

/**
 * The global notifications pane (batch R; Orca's §11): the master
 * switch, focus suppression, the sound, the Dock badge, a test
 * notification, and the per-bot mute list (the muted-sources half
 * of Orca's pane — the same record flag the sidebar row menu sets).
 */
function NotificationsPage(props: {
  bots: BotSummary[]
  onToggleMuted: (botName: string, muted: boolean) => void
}): React.JSX.Element {
  const [settings, setSettings] = useState<GlobalNotificationSettings | null>(null)
  const [customSound, setCustomSound] = useState('')
  useEffect(() => {
    void window.manta
      .getNotificationSettings()
      .then((value) => {
        setSettings(value)
        setCustomSound(value.customSoundPath ?? '')
      })
      .catch(() => undefined)
  }, [])
  const patch = async (next: Partial<GlobalNotificationSettings>): Promise<void> => {
    setSettings(await window.manta.setNotificationSettings(next))
  }
  return (
    <SettingsSection
      title={translate('通知')}
      description={translate('Bot からの通知の届き方です。Bot ごとの通知の種類は各 Bot の設定で、ここは全体の開閉と音、バッジを決めます。')}
    >
      <SettingsGroup title={translate('全体')} description={translate('すべての Bot の通知に効く開閉です。')}>
        <SettingsRow label={translate('通知')} description={translate('オフにすると、どの Bot の通知も届きません')}>
          <Switch
            checked={settings?.master ?? true}
            onCheckedChange={(checked) => void patch({ master: checked })}
            aria-label={translate('通知')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('アプリが前面の間は通知しない')}
          description={translate('Manta を見ている間は、通知を出さずにアプリ内の表示に任せます')}
        >
          <Switch
            checked={settings?.suppressWhenFocused ?? false}
            onCheckedChange={(checked) => void patch({ suppressWhenFocused: checked })}
            aria-label={translate('アプリが前面の間は通知しない')}
          />
        </SettingsRow>
        <SettingsRow label={translate('Dock バッジ')} description={translate('対応待ちの Bot の数を Dock に出します')}>
          <Switch
            checked={settings?.dockBadge ?? true}
            onCheckedChange={(checked) => void patch({ dockBadge: checked })}
            aria-label={translate('Dock バッジ')}
          />
        </SettingsRow>
        <SettingsRow label={translate('テスト通知')} description={translate('今の設定で1件送って、届き方を確認します')}>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => void window.manta.sendTestNotification()}
          >
            {translate('テスト通知を送る')}</Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={translate('音')} description={translate('通知の音です。カスタムの音ファイルを指定すると、名前の選択より優先されます。')}>
        <SettingsRow label={translate('通知音')}>
          <FormSelect
            className="w-44"
            value={settings?.soundId ?? 'default'}
            onValueChange={(value) => void patch({ soundId: value })}
            options={[
              { value: 'default', label: translate('既定') },
              { value: 'none', label: translate('なし') },
              ...[
                'Basso',
                'Blow',
                'Bottle',
                'Frog',
                'Funk',
                'Glass',
                'Hero',
                'Morse',
                'Ping',
                'Pop',
                'Purr',
                'Sosumi',
                'Submarine',
                'Tink'
              ].map((name) => ({ value: name, label: name }))
            ]}
          />
        </SettingsRow>
        <SettingsRow label={translate('カスタムの音ファイル')} description={translate('音ファイルへのパス（任意）')}>
          <Input
            className="w-64"
            value={customSound}
            onChange={(e) => setCustomSound(e.target.value)}
            placeholder="/Users/you/Sounds/notice.aiff"
          />
          <Button
            size="xs"
            variant="secondary"
            disabled={(customSound.trim() || null) === (settings?.customSoundPath ?? null)}
            onClick={() => void patch({ customSoundPath: customSound.trim() || null })}
          >
            {translate('保存')}</Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={translate('ボットごとのミュート')}
        description={translate('ミュートした Bot は、種類ごとの設定にかかわらず通知しません。サイドバーの行メニューと同じ設定です。')}
      >
        {props.bots.map((bot) => (
          <SettingsRow
            key={bot.name}
            label={bot.name}
            description={bot.notificationsMuted ? translate('ミュート中') : translate('通知します')}
          >
            <Switch
              checked={!bot.notificationsMuted}
              onCheckedChange={(checked) => props.onToggleMuted(bot.name, !checked)}
              aria-label={translate('{name} の通知', { name: bot.name })}
            />
          </SettingsRow>
        ))}
        {props.bots.length === 0 && (
          <SettingsRow label="Bot" description={translate('まだありません')}>
            <span />
          </SettingsRow>
        )}
      </SettingsGroup>
    </SettingsSection>
  )
}

/**
 * The chat behaviour pane (batch R; Orca's Settings > Chat): the
 * composer and transcript toggles, the shell-environment rows the
 * session launches read, the Claude prompt-cache timer, and the
 * confirmation toggles.
 */
function ChatBehaviorPage(props: {
  behavior: ChatBehaviorSettings
  onChange: (patch: Partial<ChatBehaviorSettings>) => void
  promptCache: PromptCacheSettings | null
  onPromptCacheChange: (patch: Partial<PromptCacheSettings>) => void
}): React.JSX.Element {
  const { behavior } = props
  const [allowlistText, setAllowlistText] = useState<string | null>(null)
  const allowlist = allowlistText ?? behavior.shellEnvAllowlist.join('\n')
  return (
    <SettingsSection
      title={translate('チャット')}
      description={translate('入力欄と会話の表示、セッションの環境、確認ダイアログの振る舞いです。すべての Bot の会話に適用されます。')}
    >
      <SettingsGroup title={translate('入力')} description={translate('メッセージ入力欄の補助と、サイド会話の名前の付け方です。')}>
        <SettingsRow label={translate('スペルチェック')} description={translate('入力欄でスペルチェックを有効にします')}>
          <Switch
            checked={behavior.composerSpellcheck}
            onCheckedChange={(checked) => props.onChange({ composerSpellcheck: checked })}
            aria-label={translate('スペルチェック')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('Markdown 入力ルール')}
          description={translate('Cmd+B / Cmd+I で太字・斜体、リストの行で Enter を押すと次の項目が続きます')}
        >
          <Switch
            checked={behavior.composerMarkdown}
            onCheckedChange={(checked) => props.onChange({ composerMarkdown: checked })}
            aria-label={translate('Markdown 入力ルール')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('会話の自動命名')}
          description={translate('サイド会話の最初のメッセージから、タイトルを自動で付けます（既定のタイトルのままのときだけ）')}
        >
          <Switch
            checked={behavior.autoNameChats}
            onCheckedChange={(checked) => props.onChange({ autoNameChats: checked })}
            aria-label={translate('会話の自動命名')}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={translate('表示')} description={translate('会話の読み方に関わる表示の切り替えです。')}>
        <SettingsRow label={translate('画像をインライン表示')} description={translate('オフにすると、メッセージ内の画像はリンクとして表示されます')}>
          <Switch
            checked={behavior.inlineVisuals}
            onCheckedChange={(checked) => props.onChange({ inlineVisuals: checked })}
            aria-label={translate('画像をインライン表示')}
          />
        </SettingsRow>
        <SettingsRow
          label={translate('リンクプレビュー')}
          description={translate('Web リンクにホバーするとプレビューカードが表示されます。カードを作るために Manta がページを取得するので、サイト側からそのリクエストが見えます。')}
        >
          <Switch
            checked={behavior.linkPreviews}
            onCheckedChange={(checked) => props.onChange({ linkPreviews: checked })}
            aria-label={translate('リンクプレビュー')}
          />
        </SettingsRow>
        <SettingsRow label={translate('新着マーカー')} description={translate('Bot を離れている間に届いたメッセージの先頭に区切りを表示します')}>
          <Switch
            checked={behavior.markNewMessages}
            onCheckedChange={(checked) => props.onChange({ markNewMessages: checked })}
            aria-label={translate('新着マーカー')}
          />
        </SettingsRow>
        <SettingsRow label={translate('送信時に最新へスクロール')} description={translate('自分のメッセージを送ったら、会話の末尾へスクロールします')}>
          <Switch
            checked={behavior.scrollToLatestOnSend}
            onCheckedChange={(checked) => props.onChange({ scrollToLatestOnSend: checked })}
            aria-label={translate('送信時に最新へスクロール')}
          />
        </SettingsRow>
        <SettingsRow label={translate('ターンの活動表示')} description={translate('ツール実行の行をどれだけ見せるかです')}>
          <FormSelect
            className="w-44"
            value={behavior.turnActivityDisplay}
            onValueChange={(value) =>
              props.onChange({
                turnActivityDisplay: value as ChatBehaviorSettings['turnActivityDisplay']
              })
            }
            options={[
              { value: 'full', label: translate('すべて') },
              { value: 'compact', label: translate('簡易（1行にまとめる）') },
              { value: 'hidden', label: translate('隠す') }
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={translate('セッションの環境')}
        description={translate('エージェントのプロセスが受け取る環境変数です。プロジェクトの環境変数とアカウントの固定値は、ここより優先されます。')}
      >
        <SettingsRow
          label={translate('シェル環境を引き継ぐ')}
          description={translate('オフにすると、最小限の変数と下の許可リストだけで起動します')}
        >
          <Switch
            checked={behavior.inheritShellEnvironment}
            onCheckedChange={(checked) =>
              props.onChange({ inheritShellEnvironment: checked })
            }
            aria-label={translate('シェル環境を引き継ぐ')}
          />
        </SettingsRow>
        <div className="flex flex-col gap-1.5 px-3 py-1">
          <Textarea
            value={allowlist}
            onChange={(e) => setAllowlistText(e.target.value)}
            placeholder={translate('引き継がない場合に通す変数名（1行に1つ）')}
            aria-label={translate('環境変数の許可リスト')}
            className="min-h-14 text-[13px]"
          />
          <div>
            <Button
              size="xs"
              variant="secondary"
              disabled={allowlistText === null}
              onClick={() => {
                props.onChange({
                  shellEnvAllowlist: allowlist
                    .split('\n')
                    .map((name) => name.trim())
                    .filter(Boolean)
                })
                setAllowlistText(null)
              }}
            >
              {translate('許可リストを保存')}</Button>
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup
        title={translate('プロンプトキャッシュ')}
        description={translate('Claude の会話で、前のターンのプロンプトキャッシュが切れるまでの目安をヘッダーに出します。アイドル時のコンパクトも、この期限を目安に判断します。')}
      >
        <SettingsRow label={translate('残り時間を表示')} description={translate('Claude Bot のヘッダーにカウントダウンを出します')}>
          <Switch
            checked={props.promptCache?.timerEnabled ?? false}
            onCheckedChange={(checked) => props.onPromptCacheChange({ timerEnabled: checked })}
            aria-label={translate('プロンプトキャッシュの残り時間を表示')}
          />
        </SettingsRow>
        <SettingsRow label={translate('キャッシュの期限')} description={translate('プロバイダのプランに合わせます')}>
          <FormSelect
            className="w-44"
            value={String(props.promptCache?.ttlMs ?? 300000)}
            onValueChange={(value) =>
              props.onPromptCacheChange({ ttlMs: Number(value) as 300000 | 3600000 })
            }
            options={[
              { value: '300000', label: translate('5分') },
              { value: '3600000', label: translate('1時間') }
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={translate('確認')} description={translate('取り返しのつかない操作の前に確認します。')}>
        <SettingsRow label={translate('実行中の会話があるとき、終了前に確認')} description={translate('ウィンドウを閉じようとしたとき、実行中のターンがあれば確認します')}>
          <Switch
            checked={behavior.confirmCloseRunningConversation}
            onCheckedChange={(checked) =>
              props.onChange({ confirmCloseRunningConversation: checked })
            }
            aria-label={translate('実行中の会話があるとき、終了前に確認')}
          />
        </SettingsRow>
        <SettingsRow label={translate('自動化の削除前に確認')}>
          <Switch
            checked={behavior.confirmDeleteAutomation}
            onCheckedChange={(checked) =>
              props.onChange({ confirmDeleteAutomation: checked })
            }
            aria-label={translate('自動化の削除前に確認')}
          />
        </SettingsRow>
        <SettingsRow label={translate('会話の削除前に確認')} description={translate('サイド会話の削除で確認します')}>
          <Switch
            checked={behavior.confirmDeleteChat}
            onCheckedChange={(checked) => props.onChange({ confirmDeleteChat: checked })}
            aria-label={translate('会話の削除前に確認')}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  )
}

/**
 * The schedule editor dialog (batch AV; Orca's
 * AutomationsPageEditorDialog): create and edit in place, on the
 * cross-bot Automations view. The fields are the existing
 * ScheduleFormFields and the save is the same wholesale setSchedules
 * the bot settings use — the dialog holds its own field state so it
 * can serve any bot, where the settings form's state belongs to the
 * selected bot. A create picks its bot; an edit stays with the
 * schedule's bot (a schedule cannot move between bots).
 */
function ScheduleEditorDialog(props: {
  bots: BotSummary[]
  initialBotName: string
  schedule: ScheduleSummary | null
  modelOptionsFor: (botName: string) => { value: string; label: string }[]
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const [botName, setBotName] = useState(props.initialBotName)
  const [values, setValues] = useState<ScheduleFormValues>(() =>
    props.schedule ? scheduleFormValuesOf(props.schedule) : emptyScheduleFormValues()
  )
  const [precheck, setPrecheck] = useState<SchedulePrecheckResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<ScheduleFormValues>): void => {
    setValues((prev) => ({ ...prev, ...patch }))
  }
  const editing = props.schedule
  const submit = async (): Promise<void> => {
    if (!values.name.trim() || !values.prompt.trim()) return
    const built = scheduleInputFromForm(values)
    if ('error' in built) {
      setError(built.error)
      return
    }
    setError(null)
    try {
      const current = await window.manta.listSchedules(botName)
      const next = editing
        ? current.map((row) =>
            row.id === editing.id
              ? { ...built.input, id: row.id, enabled: row.enabled }
              : scheduleToInput(row)
          )
        : [...current.map(scheduleToInput), built.input]
      await window.manta.setSchedules(botName, next)
      props.onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const runPrecheck = async (): Promise<void> => {
    if (!values.name.trim() || !values.prompt.trim()) return
    const built = scheduleInputFromForm(values)
    if ('error' in built) {
      setError(built.error)
      return
    }
    setError(null)
    try {
      setPrecheck(await window.manta.precheckSchedule(botName, built.input))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {editing ? translate('スケジュールを編集') : translate('新しい自動化')}</DialogTitle>
          <DialogDescription>
            {editing
              ? translate('実行中の状態や履歴はそのままに、定義だけを書き換えます。')
              : translate('選んだ Bot に新しい自動実行を作ります。')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {!editing && props.bots.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-foreground">{translate('対象のボット')}</span>
              <FormSelect
                size="sm"
                value={botName}
                onValueChange={setBotName}
                options={props.bots.map((bot) => ({ value: bot.name, label: bot.name }))}
              />
            </div>
          )}
          <ScheduleFormFields
            name={values.name}
            prompt={values.prompt}
            kind={values.kind}
            interval={values.interval}
            time={values.time}
            day={values.day}
            onceAt={values.onceAt}
            expression={values.expression}
            timezone={values.timezone}
            model={values.model}
            extraArgs={values.extraArgs}
            grace={values.grace}
            resultsTo={values.resultsTo}
            modelOptions={props.modelOptionsFor(botName)}
            precheck={precheck}
            onName={(value) => set({ name: value })}
            onPrompt={(value) => set({ prompt: value })}
            onKind={(value) => set({ kind: value })}
            onInterval={(value) => set({ interval: value })}
            onTime={(value) => set({ time: value })}
            onDay={(value) => set({ day: value })}
            onOnceAt={(value) => set({ onceAt: value })}
            onExpression={(value) => set({ expression: value })}
            onTimezone={(value) => set({ timezone: value })}
            onModel={(value) => set({ model: value })}
            onExtraArgs={(value) => set({ extraArgs: value })}
            onGrace={(value) => set({ grace: value })}
            onResultsTo={(value) => set({ resultsTo: value })}
            onPrecheck={() => void runPrecheck()}
            onSubmit={() => void submit()}
            submitLabel={editing ? translate('保存') : translate('追加')}
          />
          {error && <p className="text-[13px] text-destructive">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The top-level Automations view (batch AV; sweep SW-14; Orca's
 * Automations page): every bot's automations in one list under the
 * 自動化 tab — bot filter and ⌘F search in the toolbar, create/edit
 * in place — and the cross-bot run history under 実行. It replaces
 * the settings-shell page batch R built: one automations surface,
 * reached from the sidebar's 自動化 row. Pause, run-now and delete
 * reach the same per-bot machinery everything else uses
 * (setSchedules / runScheduleNow).
 */
function AutomationsView(props: {
  bots: BotSummary[]
  modelOptionsFor: (botName: string) => { value: string; label: string }[]
}): React.JSX.Element {
  const behavior = useContext(ChatBehaviorContext)
  const [tab, setTab] = useState<'automations' | 'runs'>('automations')
  const [listings, setListings] = useState<BotScheduleListing[] | null>(null)
  const [runListings, setRunListings] = useState<BotScheduleRunListing[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<AutomationListFilterState>(EMPTY_AUTOMATION_FILTER)
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<{
    botName: string
    schedule: ScheduleSummary | null
    nonce: number
  } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<{
    botName: string
    schedule: ScheduleSummary
  } | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const load = useCallback(async (): Promise<void> => {
    const [schedules, runs] = await Promise.all([
      window.manta.listAllSchedules(),
      window.manta.listAllScheduleRuns()
    ])
    setListings(schedules)
    setRunListings(runs)
  }, [])
  useEffect(() => {
    void load().catch(() => undefined)
  }, [load])
  // ⌘F focuses the list search (Orca's search field carries the hint).
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const mutate = async (
    botName: string,
    change: (schedules: ScheduleSummary[]) => ScheduleInput[]
  ): Promise<void> => {
    setError(null)
    try {
      const current = await window.manta.listSchedules(botName)
      await window.manta.setSchedules(botName, change(current))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const toggleEnabled = (botName: string, schedule: ScheduleSummary): void => {
    void mutate(botName, (schedules) =>
      schedules.map((row) =>
        row.id === schedule.id
          ? { ...scheduleToInput(row), enabled: !row.enabled }
          : scheduleToInput(row)
      )
    )
  }
  const remove = (botName: string, schedule: ScheduleSummary): void => {
    if (behavior.confirmDeleteAutomation) {
      setConfirmDelete({ botName, schedule })
      return
    }
    void mutate(botName, (schedules) =>
      schedules.filter((row) => row.id !== schedule.id).map(scheduleToInput)
    )
  }
  const runNow = async (botName: string, schedule: ScheduleSummary): Promise<void> => {
    setError(null)
    try {
      await window.manta.runScheduleNow(botName, schedule.id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const rows = listings ? filterAutomationRows(listings, filter, query) : []
  const merged = runListings
    ? mergeScheduleRuns(runListings)
    : { runs: [], corruptNotices: [] }
  const activeFilters = automationFilterCount(filter)
  const openCreate = (): void => {
    const first = filter.botName ?? props.bots[0]?.name
    if (first) setEditor({ botName: first, schedule: null, nonce: Date.now() })
  }
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-automations-view=""
    >
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-6 pt-5 pb-6">
        <div className="flex items-center gap-3">
          <h2 className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight">
            {translate('自動化')}</h2>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={translate('再読み込み')}
            title={translate('再読み込み')}
            onClick={() => void load().catch(() => undefined)}
          >
            <RefreshCw className="size-4" />
          </Button>
          <Button size="sm" onClick={openCreate} disabled={props.bots.length === 0}>
            <Plus className="size-4" />
            {translate('新しい自動化')}</Button>
        </div>
        <div className="mt-4 flex items-center gap-4 border-b border-border">
          {(
            [
              { id: 'automations', label: translate('自動化') },
              { id: 'runs', label: translate('実行') }
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-automations-tab={entry.id}
              aria-current={tab === entry.id ? 'page' : undefined}
              onClick={() => setTab(entry.id)}
              className={cn(
                '-mb-px border-b-2 px-1 pb-2 text-[13px]',
                tab === entry.id
                  ? 'border-foreground font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {entry.label}</button>
          ))}
        </div>
        {error && <p className="pt-3 text-[13px] text-destructive">{error}</p>}
        {tab === 'automations' && (
          <>
            <div className="flex items-center gap-2 pt-4">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" data-automations-filter="">
                    <ListFilter className="size-4" />
                    {translate('フィルター')}
                    {activeFilters > 0 && (
                      <span className="flex size-4 items-center justify-center rounded-full bg-foreground text-[10px] font-medium text-background">
                        {activeFilters}</span>
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuLabel>{translate('対象のボット')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={filter.botName ?? ''}
                    onValueChange={(value) =>
                      setFilter((prev) => ({ ...prev, botName: value || null }))
                    }
                  >
                    <DropdownMenuRadioItem value="">
                      {translate('すべてのボット')}</DropdownMenuRadioItem>
                    {props.bots.map((bot) => (
                      <DropdownMenuRadioItem key={bot.name} value={bot.name}>
                        {bot.name}</DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{translate('状態')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={filter.status}
                    onValueChange={(value) =>
                      setFilter((prev) => ({
                        ...prev,
                        status: value as AutomationListFilterState['status']
                      }))
                    }
                  >
                    <DropdownMenuRadioItem value="all">
                      {translate('すべて')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="enabled">
                      {translate('有効')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="paused">
                      {translate('一時停止')}</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{translate('前回の実行')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={filter.lastRun}
                    onValueChange={(value) =>
                      setFilter((prev) => ({
                        ...prev,
                        lastRun: value as AutomationListFilterState['lastRun']
                      }))
                    }
                  >
                    <DropdownMenuRadioItem value="all">
                      {translate('すべて')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="failed">
                      {translate('失敗')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="succeeded">
                      {translate('完了')}</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="never">
                      {translate('未実行')}</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <div className="relative ml-auto">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={translate('検索…')}
                  aria-label={translate('検索…')}
                  data-automations-search=""
                  className="h-8 w-64 pr-14 pl-8 text-[13px]"
                />
                <span className="pointer-events-none absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-0.5">
                  <kbd className="flex size-4 items-center justify-center rounded border border-border bg-muted text-[10px] text-muted-foreground">
                    ⌘</kbd>
                  <kbd className="flex size-4 items-center justify-center rounded border border-border bg-muted text-[10px] text-muted-foreground">
                    F</kbd>
                </span>
              </div>
            </div>
            <div className="scrollbar-sleek mt-3 min-h-0 flex-1 overflow-y-auto">
              {listings === null && (
                <p className="text-[13px] text-muted-foreground">{translate('読み込み中…')}</p>
              )}
              {listings !== null && listings.length === 0 && (
                <p className="text-[13px] text-muted-foreground">
                  {translate('自動化はまだありません')}</p>
              )}
              {listings !== null && listings.length > 0 && rows.length === 0 && (
                <p className="text-[13px] text-muted-foreground">
                  {translate('条件に合う自動化がありません')}</p>
              )}
              {rows.length > 0 && (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {rows.map(({ botName, schedule }) => {
                    const origin = scheduleOriginLabel(schedule)
                    return (
                      <div
                        key={`${botName}:${schedule.id}`}
                        className="flex items-center gap-3 px-3 py-2.5"
                        data-automation-row=""
                      >
                        {scheduleGlyph(schedule)}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <button
                              type="button"
                              className="min-w-0 truncate text-left text-[13px] font-medium text-foreground hover:underline"
                              onClick={() =>
                                setEditor({
                                  botName,
                                  schedule,
                                  nonce: Date.now()
                                })
                              }
                            >
                              {schedule.name}</button>
                            {origin && (
                              <span className="shrink-0 text-[11px] text-muted-foreground">
                                {origin}</span>
                            )}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {botName}
                            {' · '}
                            {scheduleTriggerLabel(schedule.trigger)}
                            {' · '}
                            {translate('次回の実行')}
                            {' '}
                            {schedule.nextRunAt
                              ? formatDateTime(schedule.nextRunAt)
                              : '—'}
                            {' · '}
                            {translate('前回の実行')}
                            {' '}
                            {scheduleStatusLabel(schedule)}
                          </div>
                        </div>
                        <Switch
                          checked={schedule.enabled}
                          onCheckedChange={() => toggleEnabled(botName, schedule)}
                          aria-label={translate('{name} を有効にする', { name: schedule.name })}
                        />
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => void runNow(botName, schedule)}
                        >
                          {translate('今すぐ実行')}</Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() =>
                            setEditor({ botName, schedule, nonce: Date.now() })
                          }
                        >
                          {translate('編集')}</Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => remove(botName, schedule)}
                        >
                          {translate('削除')}</Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        )}
        {tab === 'runs' && (
          <div className="scrollbar-sleek mt-3 min-h-0 flex-1 overflow-y-auto pt-1">
            {runListings === null && (
              <p className="text-[13px] text-muted-foreground">{translate('読み込み中…')}</p>
            )}
            {runListings !== null && merged.runs.length === 0 && (
              <p className="text-[13px] text-muted-foreground">
                {translate('まだ実行履歴がありません。')}</p>
            )}
            {merged.runs.length > 0 && (
              <div className="divide-y divide-border rounded-lg border border-border">
                {merged.runs.map(({ botName, run }, index) => (
                  <div
                    key={`${botName}:${run.scheduleId}:${run.firedAt}:${index}`}
                    className="flex items-center gap-3 px-3 py-2.5"
                    data-automation-run-row=""
                  >
                    <span
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        run.status === 'done' && 'bg-emerald-500',
                        run.status === 'failed' && 'bg-destructive',
                        (run.status === 'cancelled' ||
                          run.status === 'skipped-paused' ||
                          run.status === 'skipped-missed') &&
                          'bg-muted-foreground'
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
                          {run.name}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {botName}</span>
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {formatDateTime(run.firedAt)}
                        {' · '}
                        {scheduleRunStatusLabel(run.status)}
                        {run.finishedAt &&
                          ` · ${formatElapsedDuration(new Date(run.firedAt).getTime(), new Date(run.finishedAt).getTime())}`}
                        {run.detail && ` · ${run.detail}`}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {merged.corruptNotices.map((notice) => (
              <p
                key={notice.botName}
                className="pt-3 text-[13px] text-muted-foreground"
              >
                {notice.botName}
                {'：'}
                {notice.detail}</p>
            ))}
          </div>
        )}
      </div>
      {editor && (
        <ScheduleEditorDialog
          key={editor.nonce}
          bots={props.bots}
          initialBotName={editor.botName}
          schedule={editor.schedule}
          modelOptionsFor={props.modelOptionsFor}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null)
            void load().catch(() => undefined)
          }}
        />
      )}
      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null)
        }}
      >
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>
              {translate('「')}{confirmDelete?.schedule.name}{translate('」を削除しますか？')}</DialogTitle>
            <DialogDescription>
              {confirmDelete?.botName} {translate('の自動実行を削除します。実行履歴は残ります。')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (!confirmDelete) return
                const { botName, schedule } = confirmDelete
                setConfirmDelete(null)
                void mutate(botName, (schedules) =>
                  schedules
                    .filter((row) => row.id !== schedule.id)
                    .map(scheduleToInput)
                )
              }}
            >
              {translate('削除する')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
function PromptCacheCountdown(props: {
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

export default function App(): React.JSX.Element {
  /**
   * Batch S (i18n): subscribing the root re-renders the whole tree
   * when the locale changes, so every `t()` call below re-evaluates.
   */
  useLocale()
  const [bots, setBots] = useState<BotSummary[]>([])
  const [accounts, setAccounts] = useState<AccountSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  /**
   * The create dialog starts on the owner's default agent (docs-full
   * G5 sharpening): the agent of the last bot they created, kept in
   * localStorage — Orca starts on the owner's configured default;
   * Manta has no such setting, so the last choice is the default.
   */
  const [agent, setAgent] = useState<AgentKind>(() => {
    try {
      const stored = window.localStorage.getItem('manta.bots.lastAgent')
      return stored === 'codex' || stored === 'antigravity' ? stored : 'claude-code'
    } catch {
      return 'claude-code'
    }
  })
  const [permissionMode, setPermissionMode] = useState<PermissionChoice>('own')
  /** Providers the host settings disable (batch R): out of the creation picker. */
  const [disabledAgents, setDisabledAgents] = useState<AgentKind[]>([])
  useEffect(() => {
    void Promise.all(
      AGENT_KINDS.map((kind) =>
        window.manta.getAgentSettings(kind).then((value) => ({ kind, value }))
      )
    )
      .then((rows) => {
        setDisabledAgents(
          rows.filter((row) => row.value.settings.disabled).map((row) => row.kind)
        )
      })
      .catch(() => undefined)
    // The host's default agent wins over the last-used choice for a
    // fresh dialog (batch R); no host default keeps the last choice.
    void window.manta
      .getDefaultAgent()
      .then((value) => {
        if (value) setAgent(value)
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (disabledAgents.length > 0 && disabledAgents.includes(agent)) {
      const firstEnabled = AGENT_KINDS.find((kind) => !disabledAgents.includes(kind))
      if (firstEnabled) setAgent(firstEnabled)
    }
  }, [disabledAgents, agent])
  const [purpose, setPurpose] = useState('')
  /** The creation dialog's model choice (G14); '' is the agent default. */
  const [createModel, setCreateModel] = useState('')
  const [createModelOptions, setCreateModelOptions] = useState<
    { value: string; label: string }[]
  >([])
  /** The dialog's resolved model rows, kept whole for their effort lists (batch N). */
  const [createModelRows, setCreateModelRows] = useState<ModelOption[]>([])
  /** The provider's effort ladder from the catalog call (batch N). */
  const [createEffortLadder, setCreateEffortLadder] = useState<EffortOption[]>([])
  /** The creation dialog's effort choice (batch N); '' is the model's own default. */
  const [createEffort, setCreateEffort] = useState('')
  /** The bot template picked in the creation dialog, if any (G14). */
  const [appliedTemplate, setAppliedTemplate] = useState<BotTemplateSeed | null>(null)
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false)
  /** The top-level surface: the chat, or the settings shell (map §6). */
  const [view, setView] = useState<'chat' | 'settings' | 'automations'>('chat')
  /** The settings shell's page: 'accounts', 'about', or `bot:<name>`. */
  const [settingsPage, setSettingsPage] = useState('accounts')

  const [settingsModel, setSettingsModel] = useState('')
  const [settingsEffort, setSettingsEffort] = useState('')
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [accountChoice, setAccountChoice] = useState<string>(NEW_ACCOUNT)
  const [error, setError] = useState<string | null>(null)
  const [showAccountForm, setShowAccountForm] = useState(false)
  const [accountName, setAccountName] = useState('')
  const [accountProvider, setAccountProvider] = useState<AgentKind>('claude-code')
  const [accountError, setAccountError] = useState<string | null>(null)
  /** The account whose delete confirmation dialog is open, if any. */
  const [accountDeleteTarget, setAccountDeleteTarget] = useState<AccountSummary | null>(
    null
  )
  const [messages, setMessages] = useState<Record<string, ChatItem[]>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  /** Send-queue snapshots from the main process, per bot. */
  const [queues, setQueues] = useState<
    Record<
      string,
      {
        items: QueuedItemView[]
        held: boolean
        pendingContinue?: { fireAt: string } | null
      }
    >
  >({})
  /**
   * The running turn's latest activity per bot (batch F status line),
   * and when the turn started (for its elapsed clock).
   */
  const [activities, setActivities] = useState<Record<string, TurnActivity>>({})
  const [turnStartedAt, setTurnStartedAt] = useState<Record<string, number>>({})
  /** The agent's latest plan snapshot per bot (batch F plan panel). */
  const [plans, setPlans] = useState<Record<string, PlanEntry[]>>({})
  /** Bots whose plan panel the owner collapsed. */
  const [planCollapsed, setPlanCollapsed] = useState<Record<string, boolean>>({})
  /** Composer catalogs per bot (models / skills / commands / plan). */
  const [catalogs, setCatalogs] = useState<Record<string, ComposerCatalog>>({})
  /** Files picked to attach to the next message, per bot. */
  const [pendingAttachments, setPendingAttachments] = useState<
    Record<string, SessionAttachment[]>
  >({})
  /**
   * The main composer's reply target per bot (batch AM): the message
   * the next send answers, quoted into the sent text by
   * withReplyContext. Ephemeral composer state, like Orca's — it is
   * not part of the draft and does not persist.
   */
  const [replyTargets, setReplyTargets] = useState<Record<string, ReplyTarget | null>>({})
  /** The main composer backdrop's inner box (batch AM): scroll sync
   *  is imperative, no re-render per scroll frame. */
  const composerBackdropInnerRef = useRef<HTMLDivElement | null>(null)
  const mainTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  /** An IME composition is live in the main composer (batch AM): the
   *  backdrop hides and the textarea's own text shows meanwhile. */
  const [mainComposing, setMainComposing] = useState(false)
  /** The queue row being edited in place, and its working text. */
  const [queueEdit, setQueueEdit] = useState<{ id: string; text: string } | null>(null)
  /** Grouped tool runs the owner toggled, by first item id. */
  const [toolRunOpen, setToolRunOpen] = useState<Record<string, boolean>>({})
  /** The slash picker's highlighted row. */
  const [slashIndex, setSlashIndex] = useState(0)
  /** A one-second tick while a turn runs, for the status line's clock. */
  const [tickNow, setTickNow] = useState(() => Date.now())
  const [loginRuns, setLoginRuns] = useState<Record<string, LoginRun>>({})
  const [loginCode, setLoginCode] = useState('')
  const [approvals, setApprovals] = useState<Record<string, PendingApproval[]>>({})
  const [questions, setQuestions] = useState<Record<string, PendingQuestion[]>>({})
  /**
   * Worker prompts parked with the owner, per bot (batch E item 3):
   * approvals and questions a bot's workers routed here. Loaded on
   * refresh and kept current by worker:prompt broadcasts.
   */
  const [workerPrompts, setWorkerPrompts] = useState<Record<string, WorkerPrompt[]>>({})
  /**
   * Batch BB: the limit dock's per-bot state — the failure message
   * the owner cancelled the auto-continue on (keyed by message so a
   * later, different stop starts fresh), and the worker roster's
   * open state per bot.
   */
  const [continueCancelledFor, setContinueCancelledFor] = useState<
    Record<string, string>
  >({})
  const [workerDockOpen, setWorkerDockOpen] = useState<Record<string, boolean>>({})
  /**
   * The conversation tree (batch K, G10): each bot's side chats,
   * which one is open (absent/null = the home conversation), and the
   * side chats' own transcripts and parked prompts, keyed
   * `<botName>\n<chatId>`.
   */
  const [chats, setChats] = useState<Record<string, BotChatSummary[]>>({})
  const [activeChatId, setActiveChatId] = useState<Record<string, string | null>>({})
  /**
   * Conversation tabs (batch T): each bot's open side/group chats,
   * persisted in localStorage like the panel-closed set and the
   * composer drafts. The main conversation is the strip's pinned
   * first tab and is never stored; which tab is active stays
   * derived from activeGroupId / activeChatId (see
   * lib/conversation-tabs for the semantics).
   */
  const [openTabs, setOpenTabs] = useState<Record<string, ConversationTabRef[]>>(
    () => {
      try {
        return parseOpenTabsRecord(
          JSON.parse(window.localStorage.getItem('manta.bots.openTabs') ?? 'null')
        )
      } catch {
        return {}
      }
    }
  )
  const openTabsRef = useRef(openTabs)
  useEffect(() => {
    openTabsRef.current = openTabs
    try {
      window.localStorage.setItem(
        'manta.bots.openTabs',
        JSON.stringify(openTabs)
      )
    } catch {
      // A full or unavailable store: tabs live for the run only.
    }
  }, [openTabs ])
  /** Tabs with unseen finished activity, keyed by tabUnreadKey. */
  const [tabUnread, setTabUnread] = useState<Record<string, boolean>>({})
  /**
   * The sidebar chats tree's fold state (batch AG, AE #2): bots
   * whose tree the owner folded shut, persisted by bot name (an
   * absent bot is open — the tree is the default shape). Session
   * state beside it: which bots show their older chats, and how
   * many workers each bot's tree shows.
   */
  const [chatTreeClosed, setChatTreeClosed] = useState<Record<string, boolean>>(
    () => {
      try {
        const parsed: unknown = JSON.parse(
          window.localStorage.getItem('manta.sidebar.chatTreeClosed') ?? '{}'
        )
        if (typeof parsed !== 'object' || parsed === null) return {}
        return Object.fromEntries(
          Object.entries(parsed as Record<string, unknown>).filter(
            (entry): entry is [string, boolean] => entry[1] === true
          )
        )
      } catch {
        return {}
      }
    }
  )
  useEffect(() => {
    try {
      window.localStorage.setItem(
        'manta.sidebar.chatTreeClosed',
        JSON.stringify(chatTreeClosed)
      )
    } catch {
      // A full or unavailable store: folds live for the run only.
    }
  }, [chatTreeClosed])
  const [olderChatsShown, setOlderChatsShown] = useState<Record<string, boolean>>({})
  // The tree's per-parent worker windows (batch AO): bot name →
  // tree parent key → extra pages past the caps.
  const [treeWorkerCounts, setTreeWorkerCounts] = useState<
    Record<string, Record<string, number>>
  >({})
  const [chatMessages, setChatMessages] = useState<Record<string, ChatItem[]>>({})
  const [chatBusy, setChatBusy] = useState<Record<string, boolean>>({})
  const [chatApprovals, setChatApprovals] = useState<
    Record<string, PendingApproval[]>
  >({})
  const [chatQuestions, setChatQuestions] = useState<
    Record<string, PendingQuestion[]>
  >({})
  const chatLoadedRef = useRef<Set<string>>(new Set())
  /** Group chats (batch K, G15): the rooms, the open one, its lines. */
  const [groups, setGroups] = useState<BotGroupSummary[]>([])
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null)
  // The members dialog's target room (batch AU, SW-12): opened
  // from the room header's cluster menu, the group panel, or a
  // group row's menu; the dialog edits that room's name + members.
  const [managingGroupId, setManagingGroupId] = useState<string | null>(null)
  const [groupLines, setGroupLines] = useState<Record<string, GroupJournalLine[]>>(
    {}
  )
  const [groupApprovals, setGroupApprovals] = useState<
    Record<string, (PendingApproval & { botName: string })[]>
  >({})
  const [groupQuestions, setGroupQuestions] = useState<
    Record<string, (PendingQuestion & { botName: string })[]>
  >({})
  /** The group-creation dialog's working state. */
  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupMembers, setGroupMembers] = useState<string[]>([])
  const [groupError, setGroupError] = useState<string | null>(null)
  /** Decision gates per bot (batch K, F2), for the panel's cards. */
  const [gates, setGates] = useState<Record<string, DecisionGate[]>>({})
  /** The host MCP registry (settings page) and the bot page's skill surface. */
  const [hostMcpServers, setHostMcpServers] = useState<HostMcpServer[]>([])
  const [skillSurface, setSkillSurface] = useState<
    Record<string, SkillSurfaceRow[]>
  >({})
  /** Host orchestration settings (settings page). */
  const [orchestration, setOrchestration] = useState<OrchestrationSettings | null>(
    null
  )
  /**
   * Composer permission overrides per bot: the choice the owner set
   * in the composer picker. Absent = the conversation follows the
   * bot record's choice (the main process holds the same rule).
   */
  const [composerChoices, setComposerChoices] = useState<
    Record<string, PermissionChoice>
  >({})
  /** The host chat permission default (the record choice 'own' resolves through it). */
  const [chatPermission, setChatPermission] = useState<PermissionChoice>('ask')
  /** Stored always-allow rules per bot, for the settings Permissions page. */
  const [rules, setRules] = useState<Record<string, PermissionRule[]>>({})
  /** The latest unresolved turn failure per bot, for the Needs you section. */
  const [failures, setFailures] = useState<
    Record<string, { message: string; failure?: FailureInfo }>
  >({})
  /** The memory surface (facts + history) per bot, for the settings 記憶 groups. */
  const [memory, setMemory] = useState<Record<string, BotMemorySurface>>({})
  const [upkeep, setUpkeep] = useState<Record<string, MemoryUpkeepView>>({})
  /** Worker dispatch records per bot, for the chat's worker cards. */
  const [dispatches, setDispatches] = useState<Record<string, DispatchSummary[]>>({})
  /** Persistent worker instances per bot (batch AF): the dock strip,
   * the worker tabs and the worker conversation read from these. */
  const [workersByBot, setWorkersByBot] = useState<Record<string, WorkerSummary[]>>({})
  /** Worker conversation reads (worker + its tasks), keyed `bot\nworkerId`. */
  const [workerReads, setWorkerReads] = useState<Record<string, WorkerReadResult>>({})
  /** Worker reads that failed (unknown or corrupt record): the view's unavailable state. */
  const [workerReadErrors, setWorkerReadErrors] = useState<Record<string, boolean>>({})
  /** The worker conversation open in the main column, per bot (batch AF). */
  const [activeWorkerId, setActiveWorkerId] = useState<Record<string, string | null>>({})
  /** Which worker reads have been requested (live events refresh only those). */
  const workerReadLoadedRef = useRef<Set<string>>(new Set())
  /** Bot item boards per bot, for the panel's item board. */
  const [items, setItems] = useState<Record<string, BotItemsSurface>>({})
  /** Pending and resolved bot proposals, for the Needs you rows (F10). */
  const [proposals, setProposals] = useState<BotProposal[]>([])
  /** The create dialog's import mode and its discovered sources (D3). */
  const [createMode, setCreateMode] = useState<'create' | 'import'>('create')
  const [importSources, setImportSources] = useState<BotImportSource[]>([])
  const [importSourcesLoaded, setImportSourcesLoaded] = useState(false)
  const [importSourcesLoading, setImportSourcesLoading] = useState(false)
  const [selectedImportKey, setSelectedImportKey] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  /** The dispatch form (from the chat, to one of the bot's workers). */
  const [showDispatch, setShowDispatch] = useState(false)
  const [dispatchWorker, setDispatchWorker] = useState('')
  const [dispatchProject, setDispatchProject] = useState('')
  const [dispatchTask, setDispatchTask] = useState('')
  const [dispatchError, setDispatchError] = useState<string | null>(null)
  /** Schedules per bot, loaded from the main process like dispatches. */
  const [schedules, setSchedules] = useState<Record<string, ScheduleSummary[]>>({})
  /** The settings surface's schedule-add form state. */
  const [schedName, setSchedName] = useState('')
  const [schedPrompt, setSchedPrompt] = useState('')
  const [schedKind, setSchedKind] = useState<ScheduleTrigger['kind']>('daily')
  const [schedInterval, setSchedInterval] = useState('60')
  const [schedTime, setSchedTime] = useState('09:00')
  const [schedDay, setSchedDay] = useState('1')
  const [schedOnceAt, setSchedOnceAt] = useState('')
  const [schedExpression, setSchedExpression] = useState('')
  const [schedTimezone, setSchedTimezone] = useState('')
  const [schedModel, setSchedModel] = useState('')
  const [schedExtraArgs, setSchedExtraArgs] = useState('')
  /** The schedule form's missed-run grace in minutes ('' = the 720 default). */
  const [schedGrace, setSchedGrace] = useState('')
  const [schedResultsTo, setSchedResultsTo] = useState<'chat' | 'none'>('chat')
  const [schedEditingId, setSchedEditingId] = useState<string | null>(null)
  /** The schedule whose run history is expanded in settings, and its records. */
  const [schedHistoryFor, setSchedHistoryFor] = useState<string | null>(null)
  const [schedRuns, setSchedRuns] = useState<ScheduleRunRecord[]>([])
  /** A run thread's transcript, shown inline under its history row. */
  const [threadView, setThreadView] = useState<{
    threadId: string
    messages: JournalMessage[]
  } | null>(null)
  /** The settings surface's project/worker editing state. */
  const [projectPath, setProjectPath] = useState('')
  const [workerName, setWorkerName] = useState('')
  const [workerAgent, setWorkerAgent] = useState<AgentKind>('claude-code')
  const [workerAccount, setWorkerAccount] = useState('')
  const [workerModel, setWorkerModel] = useState('')
  const [workerPermission, setWorkerPermission] = useState<PermissionMode>('ask')
  const [workerPlacement, setWorkerPlacement] = useState<WorkerPlacement>('new-top-level')
  /**
   * Composer drafts, per CONVERSATION (batch F scoped them per bot;
   * batch AG, AE #6, scopes them the way Orca does — to the
   * conversation surface itself): the main conversation, each side
   * chat, each worker conversation and each group room owns its
   * draft, keyed by lib/composer-drafts, and drafts persist across
   * restarts in localStorage. The pre-AG per-bot store migrates
   * destructively on load (a bare bot-name key was the main
   * composer's draft — the only composer there was).
   */
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    try {
      return parseComposerDrafts(
        JSON.parse(window.localStorage.getItem('manta.composer.drafts') ?? '{}')
      )
    } catch {
      return {}
    }
  })
  useEffect(() => {
    try {
      window.localStorage.setItem('manta.composer.drafts', JSON.stringify(drafts))
    } catch {
      // A full or unavailable store: drafts live for the run only.
    }
  }, [drafts])
  /** Bots with unseen activity, for the sidebar's unread weight. */
  const [unread, setUnread] = useState<Record<string, boolean>>({})
  /** Last session/worker activity per bot, for the sidebar's age. */
  const [lastActivity, setLastActivity] = useState<Record<string, number>>({})
  /**
   * Batch AK: each bot's newest assistant line as committed by the
   * live event stream (the sidebar row's subtitle between list
   * refreshes; botSummary's latestLine is the stored equivalent).
   * The streaming buffer itself lives in a ref — only the finished
   * turn's text becomes the row's line, as in Orca.
   */
  const [liveLines, setLiveLines] = useState<
    Record<string, { text: string; at: number }>
  >({})
  const streamTextRef = useRef<Record<string, string>>({})
  /** Approval cards whose detail block is expanded, by request id. */
  const [approvalDetailsOpen, setApprovalDetailsOpen] = useState<Record<string, boolean>>(
    {}
  )
  /** Deny feedback being written on an approval card, by request id. */
  const [approvalFeedback, setApprovalFeedback] = useState<Record<string, string>>({})
  /** The right Bot panel's active tab. */
  const [panelTab, setPanelTab] = useState<PanelTab>('activity')
  /**
   * The panel Activity tab's place (batch AD; Orca's bot settings
   * place): 'home' for the activity board, 'settings' while the
   * bot's settings are hosted in the panel. Session-local — the
   * panel opens on home, and switching bots leaves the place.
   */
  const [panelPlace, setPanelPlace] = useState<'home' | 'settings'>('home')
  /**
   * The bot settings view's drill-in place per host (batch AL;
   * Orca's bot-settings place): which bot, and which subpage is open
   * (null = the section root). One per host — the panel and the
   * settings shell keep their own place, as Orca's two hosts do.
   */
  const [panelSettingsPlace, setPanelSettingsPlace] = useState<{
    bot: string
    page: BotSettingsPageId | null
  }>({ bot: '', page: null })
  const [shellSettingsPlace, setShellSettingsPlace] = useState<{
    bot: string
    page: BotSettingsPageId | null
  }>({ bot: '', page: null })
  /** The memory page's tab (batch AL): what it knows, or its history. */
  const [memoryTab, setMemoryTab] = useState<'facts' | 'history'>('facts')
  /** The bot whose tidy-up review dialog is open (batch AS), or null. */
  const [tidyReviewBot, setTidyReviewBot] = useState<string | null>(null)
  /** Root scroll positions of the bot settings view, per host and bot (batch AL). */
  const botSettingsScrollRef = useRef(new Map<string, number>())
  /** The subpage last opened in the bot settings view, for focus return (batch AL). */
  const lastSettingsPageRef = useRef<BotSettingsPageId | null>(null)
  /**
   * Bots whose right panel the owner closed (Orca remembers the panel
   * per bot the same way, in localStorage; a bot's panel is open until
   * closed for that bot).
   */
  const [panelClosed, setPanelClosed] = useState<string[]>(() => {
    try {
      const parsed: unknown = JSON.parse(
        window.localStorage.getItem('manta.bots.panelClosed') ?? '[]'
      )
      return Array.isArray(parsed)
        ? parsed.filter((name): name is string => typeof name === 'string')
        : []
    } catch {
      return []
    }
  })
  /** The left sidebar hidden by the Cmd+B keybinding (batch R). */
  const [sidebarHidden, setSidebarHidden] = useState(false)
  /**
   * The left sidebar's width in px (batch M): Orca's chrome layout
   * drags its sidebar and persists the width; Manta persists it in
   * the host settings (settings.ts, next to the window state) and
   * both sidebars (chat and settings) share it. The drag updates
   * this state live; the drop commits through the IPC, which clamps
   * to the same range.
   */
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_WIDTH_DEFAULT)
  useEffect(() => {
    void window.manta
      .getSidebarWidth()
      .then((width) => setSidebarWidth(clampSidebarWidth(width)))
      .catch(() => undefined)
  }, [])
  const commitSidebarWidth = (width: number): void => {
    const clamped = clampSidebarWidth(width)
    setSidebarWidth(clamped)
    void window.manta.setSidebarWidth(clamped).catch(() => undefined)
  }
  /**
   * The right Bot panel's width in px (batch Q): the sidebar
   * width's twin — persisted in the host settings (settings.ts),
   * dragged live, committed on drop through the IPC, which clamps
   * to the same range.
   */
  const [panelWidth, setPanelWidth] = useState(PANEL_WIDTH_DEFAULT)
  useEffect(() => {
    void window.manta
      .getPanelWidth()
      .then((width) => setPanelWidth(clampPanelWidth(width)))
      .catch(() => undefined)
  }, [])
  const commitPanelWidth = (width: number): void => {
    const clamped = clampPanelWidth(width)
    setPanelWidth(clamped)
    void window.manta.setPanelWidth(clamped).catch(() => undefined)
  }
  /** Whether the first bot-list load has landed (skeleton rows until then). */
  const [botsLoaded, setBotsLoaded] = useState(false)
  /**
   * Uploaded bot pictures as data URLs, by bot name (batch G, G6):
   * uploads live in the bot's home in the main process; the renderer
   * fetches each one's bytes once per avatar version.
   */
  const [avatarData, setAvatarData] = useState<Record<string, string>>({})
  /** Agent CLI availability per kind, for the first screen's setup steps. */
  const [agentAvailability, setAgentAvailability] = useState<
    Partial<Record<AgentKind, AgentAvailability>>
  >({})
  /** The agent kind whose CLI install is running, and its last error. */
  const [installingAgent, setInstallingAgent] = useState<AgentKind | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  /** The host chat appearance (batch G, F7), from settings.json via main. */
  const [appearance, setAppearance] = useState<ChatAppearance | null>(null)
  /** The app-wide appearance rows (batch R): theme, sidebar, window material. */
  const [hostAppearance, setHostAppearance] = useState<HostAppearanceSettings | null>(
    null
  )
  /** The stored language setting (batch S): 'system' follows the OS. */
  const [languageSetting, setLanguageSetting] = useState<LanguageSetting>('system')
  /**
   * The usage percentage display mode (batch AQ): every usage
   * surface renders through this host setting, via
   * UsageDisplayContext.
   */
  const [usageDisplay, setUsageDisplay] = useState<UsagePercentageDisplay>('used')
  /** The chat behaviour toggles (batch R), shared through context. */
  const [chatBehavior, setChatBehaviorState] =
    useState<ChatBehaviorSettings>(DEFAULT_CHAT_BEHAVIOR)
  /** The Bots master switch's current value (batch R). */
  const [botsEnabled, setBotsEnabledState] = useState(true)
  /** The prompt-cache countdown settings (batch R). */
  const [promptCache, setPromptCacheState] = useState<PromptCacheSettings | null>(null)
  /** Whether the quit-over-running-work confirmation is showing (batch R). */
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false)
  /** A side chat whose deletion awaits confirmation (batch R). */
  const [chatDeleteTarget, setChatDeleteTarget] = useState<{
    botName: string
    chatId: string
    title: string
  } | null>(null)

  /** Delete a side chat (the record and its journal go with it). */
  const doDeleteChat = (botName: string, chatId: string): void => {
    void window.manta
      .deleteChat(botName, chatId)
      .then((list) => {
        setChats((prev) => ({ ...prev, [botName]: list }))
        if ((activeChatId[botName] ?? null) === chatId) openChat(botName, null)
      })
      .catch(() => {})
  }

  /** Ask first when the confirmation toggle is on (batch R). */
  const requestDeleteChat = (botName: string, chatId: string, title: string): void => {
    if (chatBehavior.confirmDeleteChat) {
      setChatDeleteTarget({ botName, chatId, title })
    } else {
      doDeleteChat(botName, chatId)
    }
  }
  /** The settings shell's nav filter text (batch R settings search). */
  const [settingsQuery, setSettingsQuery] = useState('')
  /** The last-read message index per bot, for the 新着 divider (batch R). */
  const lastReadRef = useRef<Record<string, number>>({})
  /** Each bot's transcript length as last rendered (batch R). */
  const transcriptLengthRef = useRef<Record<string, number>>({})
  /** The previously selected bot, for the divider's switch bookkeeping. */
  const prevSelectedRef = useRef<string | null>(null)
  /** The appearance page's custom font-family text. */
  const [appearanceFontCustom, setAppearanceFontCustom] = useState('')
  /** The sidebar's in-place search text; null while search is closed (G7). */
  const [sidebarQuery, setSidebarQuery] = useState<string | null>(null)
  /** Batch AW (SW-10): the Bots header's options menu pins its
   * reveal-on-hover wrapper visible while the menu is open (Orca's
   * BotSidebarHeaderTools). */
  const [botsOptionsOpen, setBotsOptionsOpen] = useState(false)
  /**
   * Batch AK: the Bots section's sort/filter view (Orca's
   * bot-sidebar-view), persisted across runs like the tree folds.
   */
  const [sidebarView, setSidebarView] = useState<BotSidebarView>(() => {
    try {
      return normalizeBotSidebarView(
        JSON.parse(window.localStorage.getItem('manta.sidebar.botView') ?? 'null')
      )
    } catch {
      return normalizeBotSidebarView(null)
    }
  })
  useEffect(() => {
    try {
      window.localStorage.setItem(
        'manta.sidebar.botView',
        JSON.stringify(sidebarView)
      )
    } catch {
      // A full or unavailable store: the view lives for the run only.
    }
  }, [sidebarView])
  /** The Bots section's own fold (batch AK: the header title is the toggle). */
  const [botsSectionClosed, setBotsSectionClosed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('manta.sidebar.botsClosed') === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      window.localStorage.setItem(
        'manta.sidebar.botsClosed',
        botsSectionClosed ? '1' : '0'
      )
    } catch {
      // A full or unavailable store: the fold lives for the run only.
    }
  }, [botsSectionClosed])
  /** Sidebar drag reorder (F6): the dragged bot and the row under the pointer. */
  const [dragBotName, setDragBotName] = useState<string | null>(null)
  const [dropTargetName, setDropTargetName] = useState<string | null>(null)
  /** The sidebar hover details card (G7): the bot and its row's top. */
  const [hoverCard, setHoverCard] = useState<{ name: string; top: number } | null>(
    null
  )
  const hoverTimerRef = useRef<number | null>(null)
  /** Bots whose notifications the owner muted from the row menu (record flag). */
  const [avatarUploading, setAvatarUploading] = useState(false)
  /** The create dialog's picture choice; null = the app assigns a mascot. */
  const [newAvatar, setNewAvatar] = useState<string | null>(null)
  /** The schedule form's precheck result (validation before saving). */
  const [schedPrecheck, setSchedPrecheck] = useState<
    | { ok: true; nextRunAt: string | null }
    | { ok: false; error: string }
    | null
  >(null)
  /** A schedule run-now / cancel error from the main process, shown in settings. */
  const [schedActionError, setSchedActionError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** Whether the transcript follows new content (Orca's scroll-follow). */
  const followRef = useRef(true)
  /** Set by a wheel/touch scroll-up gesture just before its scroll event. */
  const scrollUpGestureRef = useRef(false)
  const [showJump, setShowJump] = useState(false)
  const selectedRef = useRef<string | null>(null)
  const botsRef = useRef<BotSummary[]>([])
  /** Bots whose persisted history has already been loaded into memory. */
  const historyLoadedRef = useRef<Set<string>>(new Set())

  const refresh = useCallback(async () => {
    const [botList, accountList, proposalList] = await Promise.all([
      window.manta.listBots(),
      window.manta.listAccounts(),
      window.manta.listProposals()
    ])
    botsRef.current = botList
    setBots(botList)
    setAccounts(accountList)
    setProposals(proposalList)
    setBotsLoaded(true)
    // Keep the selection while its bot exists; after a deletion it falls
    // back to the first remaining bot instead of pointing at a ghost.
    // On the first load, restore the last-selected bot (G16 window
    // memory) when it is still there.
    setSelected((current) => {
      if (current && botList.some((bot) => bot.name === current)) return current
      if (!current) {
        try {
          const stored = window.localStorage.getItem('manta.bots.lastSelected')
          if (stored && botList.some((bot) => bot.name === stored)) return stored
        } catch {
          // No store: the first bot is the selection.
        }
      }
      return botList[0]?.name ?? null
    })
    // The stored always-allow rules, for the settings Permissions
    // page. A failed load just leaves the page showing what it has.
    for (const bot of botList) {
      try {
        const botRules = await window.manta.getPermissionRules(bot.name)
        setRules((prev) => ({ ...prev, [bot.name]: botRules }))
      } catch {
        // Rules are a convenience display; the main process enforces them.
      }
    }
    // The memory surface (facts + change history), for the settings
    // 記憶 groups. Loaded on refresh like the rules; forget/undo
    // answers carry the fresh surface back directly.
    for (const bot of botList) {
      try {
        const surface = await window.manta.getBotMemory(bot.name)
        setMemory((prev) => ({ ...prev, [bot.name]: surface }))
      } catch {
        // The groups are a convenience display; the record is in main.
      }
      try {
        const view = await window.manta.getMemoryUpkeep(bot.name)
        setUpkeep((prev) => ({ ...prev, [bot.name]: view }))
      } catch {
        // Same: the setting lives in main.
      }
    }
    // The bot's worker dispatch records, for the worker cards. Loaded
    // on every refresh (records change outside session events too —
    // e.g. a stale run settled at startup); live updates arrive as
    // worker events between refreshes.
    for (const bot of botList) {
      try {
        const list = await window.manta.listDispatches(bot.name)
        setDispatches((prev) => ({ ...prev, [bot.name]: list }))
      } catch {
        // Cards are a convenience display; the records are in main.
      }
      // The persistent workers behind the dispatches (batch AF):
      // the dock strip and the worker tabs read from these.
      try {
        const list = await window.manta.listWorkers(bot.name)
        setWorkersByBot((prev) => ({ ...prev, [bot.name]: list }))
      } catch {
        // Same: a convenience display; the records are in main.
      }
    }
    // The bot's item board, for the panel's Activity tab. Items
    // change outside session events too (the bot's own CLI writes),
    // so the board is loaded on refresh and kept current by item
    // events.
    for (const bot of botList) {
      try {
        const surface = await window.manta.listItems(bot.name)
        setItems((prev) => ({ ...prev, [bot.name]: surface }))
      } catch {
        // The tab is a convenience display; the records are in main.
      }
    }
    // The bot's schedules, for the settings section. The scheduler
    // fires outside session events, so — like dispatches — the list is
    // loaded on refresh and kept current by schedule events.
    for (const bot of botList) {
      try {
        const list = await window.manta.listSchedules(bot.name)
        setSchedules((prev) => ({ ...prev, [bot.name]: list }))
      } catch {
        // The section is a convenience display; the records are in main.
      }
    }
    // Worker prompts parked before this window (re)loaded, and the
    // host chat permission default for the settings 権限 group.
    for (const bot of botList) {
      try {
        const list = await window.manta.listWorkerPrompts(bot.name)
        setWorkerPrompts((prev) => ({ ...prev, [bot.name]: list }))
      } catch {
        // Live prompts still arrive as broadcasts; the records are in main.
      }
    }
    try {
      setChatPermission(await window.manta.getChatPermission())
    } catch {
      // The settings row keeps its last known value.
    }
    // Load each bot's persisted conversation once. A bot that already has
    // in-memory messages (a live session this run) is left alone: those
    // messages are in the journal too, and replacing them would duplicate.
    for (const bot of botList) {
      if (historyLoadedRef.current.has(bot.name)) continue
      historyLoadedRef.current.add(bot.name)
      try {
        const history: JournalMessage[] = await window.manta.getHistory(bot.name)
        // The Needs you section's failure state, seeded from the
        // journal: the last failed turn that no later user message
        // superseded. A live failure recorded this run already wins.
        let failureCandidate: { message: string; failure: FailureInfo } | null = null
        for (const entry of history) {
          if (entry.role === 'user') failureCandidate = null
          if (entry.failureKind) {
            failureCandidate = {
              message: entry.text,
              failure: {
                kind: entry.failureKind,
                ...(entry.failureResetsAt ? { resetsAt: entry.failureResetsAt } : {})
              }
            }
          }
        }
        if (failureCandidate) {
          const candidate = failureCandidate
          setFailures((prev) =>
            prev[bot.name] ? prev : { ...prev, [bot.name]: candidate }
          )
        }
        if (history.length > 0) {
          setMessages((prev) => {
            if ((prev[bot.name] ?? []).length > 0) return prev
            const items: ChatItem[] = []
            const seenDispatches = new Set<string>()
            history.forEach((entry, index) => {
              if (entry.role === 'tool') {
                items.push({
                  kind: 'tool',
                  id: `history-${index}`,
                  tool: entry.toolName ?? 'tool',
                  summary: entry.text,
                  // The recorded detail, with the live rows' precedence:
                  // the call's output when there is one, else its input.
                  ...((entry.toolOutput ?? entry.toolInput)
                    ? { detail: entry.toolOutput ?? entry.toolInput }
                    : {}),
                  state: entry.failed ? 'failed' : 'completed',
                  open: false
                })
              } else if (entry.role === 'worker') {
                // All journal lines of one dispatch fold into a single
                // card at the dispatch's position; the card's state
                // comes from the dispatch record.
                if (entry.dispatchId) {
                  if (seenDispatches.has(entry.dispatchId)) return
                  seenDispatches.add(entry.dispatchId)
                  items.push({ kind: 'worker', dispatchId: entry.dispatchId })
                } else {
                  items.push({ kind: 'message', role: 'system', text: entry.text })
                }
              } else if (
                entry.role === 'assistant' &&
                !entry.scheduleResult &&
                items.length > 0 &&
                items[items.length - 1].kind === 'message' &&
                (items[items.length - 1] as { role?: string }).role === 'assistant' &&
                !(items[items.length - 1] as { scheduleResult?: boolean }).scheduleResult
              ) {
                // Coalesce consecutive assistant records of one turn
                // into the single message the live view showed
                // (batch R, BUG 2; same rule as journalToChatItems).
                // A delivered schedule result (batch AH) never takes
                // part, in either direction — same rule as there.
                const last = items[items.length - 1]
                if (last.kind === 'message') {
                  items[items.length - 1] = { ...last, text: last.text + entry.text }
                }
              } else {
                items.push({
                  kind: 'message',
                  role: entry.role,
                  text: entry.text,
                  ...(entry.at ? { at: entry.at } : {}),
                  ...(entry.scheduleName ? { scheduleName: entry.scheduleName } : {}),
                  ...(entry.scheduleResult ? { scheduleResult: true } : {}),
                  ...(entry.workerWakeName ? { workerWakeName: entry.workerWakeName } : {}),
                  ...(entry.itemWakeNumber !== undefined
                    ? {
                        itemWakeNumber: entry.itemWakeNumber,
                        ...(entry.itemWakeTitle ? { itemWakeTitle: entry.itemWakeTitle } : {})
                      }
                    : {}),
                  ...(entry.autoContinue ? { autoContinue: true } : {}),
                  ...(entry.hostTurn ? { hostTurn: entry.hostTurn } : {}),
                  ...(entry.memoryUpdated ? { memoryUpdated: entry.memoryUpdated } : {}),
                  ...(entry.tidyUp ? { tidyUp: entry.tidyUp } : {}),
                  ...(entry.steered ? { steered: true } : {}),
                  ...(entry.attachments ? { attachments: entry.attachments } : {}),
                  ...(entry.failureKind
                    ? {
                        failure: {
                          kind: entry.failureKind,
                          ...(entry.failureResetsAt
                            ? { resetsAt: entry.failureResetsAt }
                            : {})
                        }
                      }
                    : {})
                })
              }
            })
            return { ...prev, [bot.name]: items }
          })
        }
      } catch {
        // History is a convenience; a failed load just starts the chat empty.
        historyLoadedRef.current.delete(bot.name)
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  /** The last-selected bot is remembered across restarts (G16). */
  useEffect(() => {
    try {
      if (selected) {
        window.localStorage.setItem('manta.bots.lastSelected', selected)
      }
    } catch {
      // The selection still applies for this run.
    }
  }, [selected])

  /**
   * The 新着 divider's bookkeeping (batch R): leaving a bot records
   * its transcript length as seen; arriving at a bot the owner has
   * never opened this session starts fully read.
   */
  useEffect(() => {
    const prev = prevSelectedRef.current
    if (prev && prev !== selected) {
      lastReadRef.current[prev] = transcriptLengthRef.current[prev] ?? 0
    }
    if (selected && lastReadRef.current[selected] === undefined) {
      lastReadRef.current[selected] = transcriptLengthRef.current[selected] ?? 0
    }
    prevSelectedRef.current = selected
  }, [selected])

  /** The host chat appearance, loaded once (F7). */
  useEffect(() => {
    void window.manta
      .getChatAppearance()
      .then((value) => {
        setAppearance(value)
        setAppearanceFontCustom(value.fontFamily ?? '')
      })
      .catch(() => {
        // Appearance is a preference surface; defaults apply without it.
      })
  }, [])

  /** The batch-R host settings, loaded once and kept in App state. */
  useEffect(() => {
    // Batch S (i18n): resolve the startup locale before the first
    // translated paint, then follow `app:locale-changed` for live
    // switching without a restart.
    void window.manta
      .getLanguage()
      .then(({ language, locale }) => {
        setLanguageSetting(language)
        setLocale(locale)
      })
      .catch(() => undefined)
    const offLocale = window.manta.onLocaleChanged((locale) => setLocale(locale))
    void window.manta
      .getUsagePercentageDisplay()
      .then(setUsageDisplay)
      .catch(() => undefined)
    void window.manta
      .getHostAppearance()
      .then(setHostAppearance)
      .catch(() => undefined)
    void window.manta
      .getChatBehavior()
      .then(setChatBehaviorState)
      .catch(() => undefined)
    void window.manta
      .getBotsEnabled()
      .then(setBotsEnabledState)
      .catch(() => undefined)
    void window.manta
      .getPromptCacheSettings()
      .then(setPromptCacheState)
      .catch(() => undefined)
    return offLocale
  }, [])

  /** The language change handler (batch S): persists + re-renders. */
  const handleLanguageChange = async (language: LanguageSetting): Promise<void> => {
    const next = await window.manta.setLanguage(language)
    setLanguageSetting(next.language)
    setLocale(next.locale)
  }

  /** The usage display change handler (batch AQ): optimistic + persisted. */
  const handleUsageDisplayChange = (mode: UsagePercentageDisplay): void => {
    setUsageDisplay(mode)
    void window.manta
      .setUsagePercentageDisplay(mode)
      .then(setUsageDisplay)
      .catch(() => undefined)
  }

  /**
   * The renderer half of the app-wide appearance (batch R): the
   * theme pins or follows the OS (main mirrors it into
   * nativeTheme), the app font family lands on the document, and
   * reduced visual effects is a class the stylesheet honors.
   */
  useEffect(() => {
    if (!hostAppearance) return
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    // Batch BA: the application itself is Orca's applyDocumentTheme
    // (lib/document-theme.ts) — .dark + .light mirror, transitions
    // held for the swap, the resolved palette cached for the next
    // launch's boot seed. This effect is the single owner of the
    // class after boot; the scheme listener keeps the 'system' mode
    // live (a pinned mode resolves the same either way).
    const applyTheme = (): void => {
      applyDocumentTheme(hostAppearance.theme)
    }
    applyTheme()
    scheme.addEventListener('change', applyTheme)
    document.body.style.fontFamily = hostAppearance.appFontFamily ?? ''
    document.documentElement.classList.toggle(
      'reduce-effects',
      hostAppearance.reduceVisualEffects
    )
    return () => scheme.removeEventListener('change', applyTheme)
  }, [hostAppearance])

  /** The main process's quit gate (batch R): work is running; ask. */
  useEffect(() => {
    return window.manta.onCloseRequested(() => setCloseConfirmOpen(true))
  }, [])

  /** Batch AP: full-screen state from the main process — the
   * titlebar's traffic-light pad exists only outside full screen,
   * where the lights themselves are hidden. */
  const [windowFullScreen, setWindowFullScreen] = useState(false)
  useEffect(() => {
    return window.manta.onFullScreen(setWindowFullScreen)
  }, [])

  const handleHostAppearanceChange = async (
    patch: Partial<HostAppearanceSettings>
  ): Promise<void> => {
    const next = await window.manta.setHostAppearance(patch)
    setHostAppearance(next)
  }

  const handleChatBehaviorChange = async (
    patch: Partial<ChatBehaviorSettings>
  ): Promise<void> => {
    const next = await window.manta.setChatBehavior(patch)
    setChatBehaviorState(next)
  }

  const handlePromptCacheChange = async (
    patch: Partial<PromptCacheSettings>
  ): Promise<void> => {
    const next = await window.manta.setPromptCacheSettings(patch)
    setPromptCacheState(next)
  }

  /**
   * Agent CLI availability, checked for every kind a bot uses (the
   * first screen's install step) and re-checked when the bot list's
   * agent set changes.
   */
  useEffect(() => {
    const kinds = [...new Set(bots.map((bot) => bot.agent))]
    for (const kind of kinds) {
      if (agentAvailability[kind]) continue
      void window.manta
        .getAgentAvailability(kind)
        .then((value) =>
          setAgentAvailability((prev) => ({ ...prev, [kind]: value }))
        )
        .catch(() => {
          // Without an answer the first screen keeps its checking state.
        })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bots])

  /** Uploaded bot pictures: fetch each upload's data URL once per version. */
  useEffect(() => {
    for (const bot of bots) {
      const parsed = parseBotAvatar(bot.avatar)
      if (parsed?.kind !== 'upload') continue
      const key = `${bot.name}:${parsed.version}`
      if (avatarData[key]) continue
      void window.manta
        .getBotAvatarData(bot.name)
        .then((dataUrl) => {
          if (dataUrl) {
            setAvatarData((prev) => ({ ...prev, [key]: dataUrl }))
          }
        })
        .catch(() => {
          // The tile falls back to the initial until the data lands.
        })
    }
  }, [bots, avatarData])

  useEffect(() => {
    const off = window.manta.onWorkerEvent(({ botName, dispatch }) => {
      setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
      if (botName !== selectedRef.current) {
        setUnread((prev) => ({ ...prev, [botName]: true }))
      }
      setDispatches((prev) => {
        const list = prev[botName] ?? []
        const index = list.findIndex((entry) => entry.id === dispatch.id)
        const next =
          index >= 0
            ? list.map((entry) => (entry.id === dispatch.id ? dispatch : entry))
            : [...list, dispatch]
        return { ...prev, [botName]: next }
      })
      // The card joins the chat at the end (a dispatch is always "now"
      // live); restored conversations place it from the journal.
      setMessages((prev) => {
        const items = prev[botName] ?? []
        if (items.some((item) => item.kind === 'worker' && item.dispatchId === dispatch.id)) {
          return prev
        }
        return {
          ...prev,
          [botName]: [...items, { kind: 'worker', dispatchId: dispatch.id }]
        }
      })
      // The worker surfaces follow the same event (batch AF): the
      // instance list (dock strip, tabs) and any open worker read.
      void window.manta
        .listWorkers(botName)
        .then((list) => setWorkersByBot((prev) => ({ ...prev, [botName]: list })))
        .catch(() => {})
      if (dispatch.workerId) {
        const key = `${botName}\n${dispatch.workerId}`
        if (workerReadLoadedRef.current.has(key)) {
          void window.manta
            .readWorker(botName, dispatch.workerId)
            .then((read) =>
              setWorkerReads((prev) => ({ ...prev, [key]: read }))
            )
            .catch(() => {})
        }
      }
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onScheduleEvent(({ botName, schedules: list }) => {
      setSchedules((prev) => ({ ...prev, [botName]: list }))
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onItemsEvent(({ botName }) => {
      void window.manta
        .listItems(botName)
        .then((surface) => setItems((prev) => ({ ...prev, [botName]: surface })))
        .catch(() => {
          // The next refresh reloads the board; the records are in main.
        })
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onProposalsEvent(() => {
      void window.manta
        .listProposals()
        .then((list) => setProposals(list))
        .catch(() => {
          // The next refresh reloads proposals; the records are in main.
        })
    })
    return off
  }, [])

  useEffect(() => {
    const offPrompt = window.manta.onWorkerPrompt(({ prompt }) => {
      setWorkerPrompts((prev) => {
        const list = prev[prompt.botName] ?? []
        if (list.some((item) => item.requestId === prompt.requestId)) return prev
        return { ...prev, [prompt.botName]: [...list, prompt] }
      })
      if (prompt.botName !== selectedRef.current) {
        setUnread((prev) => ({ ...prev, [prompt.botName]: true }))
      }
    })
    const offResolved = window.manta.onWorkerPromptResolved(({ botName, requestId }) => {
      setWorkerPrompts((prev) => ({
        ...prev,
        [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
      }))
    })
    const offFocus = window.manta.onFocusBot(({ botName }) => {
      setView('chat')
      setSelected(botName)
    })
    return () => {
      offPrompt()
      offResolved()
      offFocus()
    }
  }, [])

  useEffect(() => {
    const off = window.manta.onSessionEvent(({ botName, event }) => {
      setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
      // Batch K routing: an event tagged with a side chat or a group
      // thread belongs to that conversation's surface, never the
      // bot's home transcript.
      if (event.chatId) {
        const key = `${botName}\n${event.chatId}`
        if (event.type === 'user_message') {
          setChatMessages((prev) => ({
            ...prev,
            [key]: [
              ...(prev[key] ?? []),
              {
                kind: 'message',
                role: 'user',
                text: event.text,
                at: new Date().toISOString(),
                ...(event.hostTurn ? { hostTurn: event.hostTurn } : {}),
                ...(event.attachments ? { attachments: event.attachments } : {})
              },
              { kind: 'message', role: 'assistant', text: '' }
            ]
          }))
          setChatBusy((prev) => ({ ...prev, [key]: true }))
        } else if (event.type === 'text') {
          setChatMessages((prev) => {
            const list = [...(prev[key] ?? [])]
            const last = list[list.length - 1]
            if (last && last.kind === 'message' && last.role === 'assistant') {
              list[list.length - 1] = { ...last, text: last.text + event.text }
            } else {
              list.push({ kind: 'message', role: 'assistant', text: event.text })
            }
            return { ...prev, [key]: list }
          })
        } else if (event.type === 'tool') {
          setChatMessages((prev) => {
            const list = prev[key] ?? []
            if (event.phase === 'start') {
              if (list.some((item) => item.kind === 'tool' && item.id === event.id)) {
                return prev
              }
              return {
                ...prev,
                [key]: [
                  ...list,
                  {
                    kind: 'tool',
                    id: event.id,
                    tool: event.tool,
                    summary: event.summary,
                    detail: event.detail,
                    state: 'running',
                    open: false
                  }
                ]
              }
            }
            return {
              ...prev,
              [key]: list.map((item) =>
                item.kind === 'tool' && item.id === event.id
                  ? {
                      ...item,
                      state: event.failed
                        ? ('failed' as const)
                        : ('completed' as const),
                      detail: event.detail ?? item.detail
                    }
                  : item
              )
            }
          })
        } else if (event.type === 'error') {
          setChatMessages((prev) => ({
            ...prev,
            [key]: [
              ...closeRunningTools(prev[key] ?? []),
              {
                kind: 'message',
                role: 'system',
                text: event.message,
                at: new Date().toISOString(),
                ...(event.failure ? { failure: event.failure } : {})
              }
            ]
          }))
          setChatBusy((prev) => ({ ...prev, [key]: false }))
        } else if (event.type === 'notice') {
          setChatMessages((prev) => ({
            ...prev,
            [key]: appendSystem(prev[key] ?? [], event.message)
          }))
        } else if (event.type === 'memory_updated') {
          // A turn end's memory receipt (batch AS): its own system
          // row in this chat, after the turn's text.
          setChatMessages((prev) => ({
            ...prev,
            [key]: [
              ...(prev[key] ?? []),
              {
                kind: 'message',
                role: 'system',
                text: botMemoryUpdatedSummary(event.note, translate),
                at: new Date().toISOString(),
                memoryUpdated: event.note
              }
            ]
          }))
        } else if (event.type === 'approval_request') {
          setChatApprovals((prev) => {
            const list = prev[key] ?? []
            if (list.some((item) => item.requestId === event.requestId)) return prev
            return {
              ...prev,
              [key]: [
                ...list,
                {
                  requestId: event.requestId,
                  toolName: event.toolName,
                  summary: event.summary,
                  detail: event.detail,
                  alwaysAllowLabel: event.alwaysAllowLabel
                }
              ]
            }
          })
        } else if (event.type === 'approval_resolved') {
          setChatApprovals((prev) => ({
            ...prev,
            [key]: (prev[key] ?? []).filter(
              (item) => item.requestId !== event.requestId
            )
          }))
        } else if (event.type === 'question_request') {
          setChatQuestions((prev) => {
            const list = prev[key] ?? []
            if (list.some((item) => item.requestId === event.requestId)) return prev
            return {
              ...prev,
              [key]: [...list, { requestId: event.requestId, questions: event.questions }]
            }
          })
        } else if (event.type === 'question_resolved') {
          setChatQuestions((prev) => ({
            ...prev,
            [key]: (prev[key] ?? []).filter(
              (item) => item.requestId !== event.requestId
            )
          }))
        } else if (event.type === 'turn_end' || event.type === 'exit') {
          setChatBusy((prev) => ({ ...prev, [key]: false }))
          setChatMessages((prev) => ({
            ...prev,
            [key]: closeRunningTools(prev[key] ?? [])
          }))
          if (event.type === 'exit') {
            setChatApprovals((prev) => ({ ...prev, [key]: [] }))
            setChatQuestions((prev) => ({ ...prev, [key]: [] }))
          }
        }
        return
      }
      if (event.groupId) {
        const groupId = event.groupId
        if (event.type === 'approval_request') {
          setGroupApprovals((prev) => {
            const list = prev[groupId] ?? []
            if (list.some((item) => item.requestId === event.requestId)) return prev
            return {
              ...prev,
              [groupId]: [
                ...list,
                {
                  requestId: event.requestId,
                  toolName: event.toolName,
                  summary: event.summary,
                  detail: event.detail,
                  alwaysAllowLabel: event.alwaysAllowLabel,
                  botName
                }
              ]
            }
          })
        } else if (event.type === 'approval_resolved') {
          setGroupApprovals((prev) => ({
            ...prev,
            [groupId]: (prev[groupId] ?? []).filter(
              (item) => item.requestId !== event.requestId
            )
          }))
        } else if (event.type === 'question_request') {
          setGroupQuestions((prev) => {
            const list = prev[groupId] ?? []
            if (list.some((item) => item.requestId === event.requestId)) return prev
            return {
              ...prev,
              [groupId]: [
                ...list,
                { requestId: event.requestId, questions: event.questions, botName }
              ]
            }
          })
        } else if (event.type === 'question_resolved') {
          setGroupQuestions((prev) => ({
            ...prev,
            [groupId]: (prev[groupId] ?? []).filter(
              (item) => item.requestId !== event.requestId
            )
          }))
        }
        return
      }
      const notable =
        event.type === 'text' ||
        event.type === 'turn_end' ||
        event.type === 'error' ||
        event.type === 'approval_request' ||
        event.type === 'question_request' ||
        event.type === 'schedule_result' ||
        event.type === 'memory_updated' ||
        event.type === 'tidy_up'
      if (notable && botName !== selectedRef.current) {
        setUnread((prev) => ({ ...prev, [botName]: true }))
      }
      if (event.type === 'user_message') {
        // A new turn started: the bot's last failure is superseded,
        // and any uncommitted stream buffer belongs to the old turn.
        streamTextRef.current[botName] = ''
        setFailures((prev) => {
          if (!prev[botName]) return prev
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setContinueCancelledFor((prev) => {
          if (!(botName in prev)) return prev
          const next = { ...prev }
          delete next[botName]
          return next
        })
        // A message was dispatched to the agent (at once, or from the
        // queue): draw its bubble now, with the assistant placeholder the
        // streaming text fills in — the chat shows what the agent saw.
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...(prev[botName] ?? []),
            {
              kind: 'message',
              role: 'user',
              text: event.text,
              at: new Date().toISOString(),
              ...(event.scheduleName ? { scheduleName: event.scheduleName } : {}),
              ...(event.workerWakeName ? { workerWakeName: event.workerWakeName } : {}),
              ...(event.itemWakeNumber !== undefined
                ? {
                    itemWakeNumber: event.itemWakeNumber,
                    ...(event.itemWakeTitle ? { itemWakeTitle: event.itemWakeTitle } : {})
                  }
                : {}),
              ...(event.autoContinue ? { autoContinue: true } : {}),
              ...(event.hostTurn ? { hostTurn: event.hostTurn } : {}),
              ...(event.steered ? { steered: true } : {}),
              ...(event.attachments ? { attachments: event.attachments } : {})
            },
            { kind: 'message', role: 'assistant', text: '' }
          ]
        }))
        setBusy((prev) => ({ ...prev, [botName]: true }))
        setTurnStartedAt((prev) =>
          prev[botName] ? prev : { ...prev, [botName]: Date.now() }
        )
      } else if (event.type === 'schedule_result') {
        // A schedule run's delivered result (batch AH): an assistant
        // row with the run's final text, or a system row for a
        // failed run — appended as its own attributed row, never
        // merged into the live turn's streaming text.
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...(prev[botName] ?? []),
            {
              kind: 'message',
              role: event.failed ? 'system' : 'assistant',
              text: event.text,
              at: new Date().toISOString(),
              scheduleName: event.scheduleName,
              scheduleResult: true,
              ...(event.failed ? { tone: 'error' as const } : {})
            }
          ]
        }))
      } else if (event.type === 'memory_updated') {
        // A turn end's memory receipt (batch AS): its own system
        // row, appended after the turn's text — never merged into
        // the streaming bubble.
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...(prev[botName] ?? []),
            {
              kind: 'message',
              role: 'system',
              text: botMemoryUpdatedSummary(event.note, translate),
              at: new Date().toISOString(),
              memoryUpdated: event.note
            }
          ]
        }))
      } else if (event.type === 'tidy_up') {
        // An upkeep run's tidy-up line (batch AS): the Home Chat's
        // quiet line, appended when the run settles.
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...(prev[botName] ?? []),
            {
              kind: 'message',
              role: 'system',
              text: botTidyUpNoteText(event.note, translate),
              at: new Date().toISOString(),
              tidyUp: event.note
            }
          ]
        }))
      } else if (event.type === 'queue') {
        setQueues((prev) => ({
          ...prev,
          [botName]: {
            items: event.items,
            held: event.held,
            pendingContinue: event.pendingContinue
          }
        }))
      } else if (event.type === 'text') {
        // The sidebar row's live line buffer (batch AK): the finished
        // turn's text becomes the bot's latest line at turn_end.
        streamTextRef.current[botName] =
          (streamTextRef.current[botName] ?? '') + event.text
        setMessages((prev) => {
          const list = [...(prev[botName] ?? [])]
          const last = list[list.length - 1]
          if (last && last.kind === 'message' && last.role === 'assistant') {
            list[list.length - 1] = { ...last, text: last.text + event.text }
          } else {
            list.push({ kind: 'message', role: 'assistant', text: event.text })
          }
          return { ...prev, [botName]: list }
        })
      } else if (event.type === 'tool') {
        setMessages((prev) => {
          const list = prev[botName] ?? []
          if (event.phase === 'start') {
            if (list.some((item) => item.kind === 'tool' && item.id === event.id)) {
              return prev
            }
            return {
              ...prev,
              [botName]: [
                ...list,
                {
                  kind: 'tool',
                  id: event.id,
                  tool: event.tool,
                  summary: event.summary,
                  detail: event.detail,
                  state: 'running',
                  open: false
                }
              ]
            }
          }
          let found = false
          const next = list.map((item) => {
            if (item.kind !== 'tool' || item.id !== event.id) return item
            found = true
            return {
              ...item,
              state: event.failed ? ('failed' as const) : ('completed' as const),
              detail: event.detail ?? item.detail
            }
          })
          if (!found) {
            next.push({
              kind: 'tool',
              id: event.id,
              tool: event.tool,
              summary: event.summary,
              detail: event.detail,
              state: event.failed ? 'failed' : 'completed',
              open: false
            })
          }
          return { ...prev, [botName]: next }
        })
      } else if (event.type === 'activity') {
        setActivities((prev) => ({ ...prev, [botName]: event.activity }))
      } else if (event.type === 'plan') {
        setPlans((prev) => ({ ...prev, [botName]: event.entries }))
      } else if (event.type === 'conversation_cleared') {
        // `/clear`: the pane starts fresh; the old conversation is
        // archived on disk in the bot's folder.
        delete streamTextRef.current[botName]
        setLiveLines((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setMessages((prev) => ({ ...prev, [botName]: [] }))
        setPlans((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setActivities((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setQueues((prev) => ({
          ...prev,
          [botName]: { items: [], held: false, pendingContinue: null }
        }))
        setFailures((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
      } else if (event.type === 'error') {
        setFailures((prev) => ({
          ...prev,
          [botName]: {
            message: event.message,
            ...(event.failure ? { failure: event.failure } : {})
          }
        }))
        setContinueCancelledFor((prev) => {
          if (!(botName in prev)) return prev
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setActivities((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setTurnStartedAt((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...closeRunningTools(prev[botName] ?? []),
            {
              kind: 'message',
              role: 'system',
              text: event.message,
              at: new Date().toISOString(),
              ...(event.failure ? { failure: event.failure } : {})
            }
          ]
        }))
        setBusy((prev) => ({ ...prev, [botName]: false }))
      } else if (event.type === 'notice') {
        setMessages((prev) => ({
          ...prev,
          [botName]: appendSystem(prev[botName] ?? [], event.message)
        }))
      } else if (event.type === 'approval_request') {
        setApprovals((prev) => {
          const list = prev[botName] ?? []
          if (list.some((item) => item.requestId === event.requestId)) return prev
          return {
            ...prev,
            [botName]: [
              ...list,
              {
                requestId: event.requestId,
                toolName: event.toolName,
                summary: event.summary,
                detail: event.detail,
                alwaysAllowLabel: event.alwaysAllowLabel
              }
            ]
          }
        })
      } else if (event.type === 'approval_resolved') {
        setApprovals((prev) => ({
          ...prev,
          [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== event.requestId)
        }))
      } else if (event.type === 'question_request') {
        setQuestions((prev) => {
          const list = prev[botName] ?? []
          if (list.some((item) => item.requestId === event.requestId)) return prev
          return {
            ...prev,
            [botName]: [...list, { requestId: event.requestId, questions: event.questions }]
          }
        })
      } else if (event.type === 'question_resolved') {
        setQuestions((prev) => ({
          ...prev,
          [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== event.requestId)
        }))
      } else if (event.type === 'permission_rules') {
        setRules((prev) => ({ ...prev, [botName]: event.rules }))
      } else if (event.type === 'turn_end') {
        // Commit the turn's streamed text as the bot's latest line
        // for the sidebar row (batch AK).
        const streamed = streamTextRef.current[botName]
        delete streamTextRef.current[botName]
        if (streamed && streamed.trim()) {
          setLiveLines((prev) => ({
            ...prev,
            [botName]: { text: streamed, at: Date.now() }
          }))
        }
        setBusy((prev) => ({ ...prev, [botName]: false }))
        setActivities((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setTurnStartedAt((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setMessages((prev) => {
          // Stamp the finished reply with its completion time (the
          // hover timestamp), then close any tool rows left running.
          const list = [...closeRunningTools(prev[botName] ?? [])]
          for (let i = list.length - 1; i >= 0; i--) {
            const item = list[i]
            if (item?.kind === 'message' && item.role === 'assistant' && !item.at) {
              list[i] = { ...item, at: new Date().toISOString() }
              break
            }
          }
          return { ...prev, [botName]: list }
        })
      } else if (event.type === 'exit') {
        setBusy((prev) => ({ ...prev, [botName]: false }))
        setActivities((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setTurnStartedAt((prev) => {
          const next = { ...prev }
          delete next[botName]
          return next
        })
        setApprovals((prev) => ({ ...prev, [botName]: [] }))
        setQuestions((prev) => ({ ...prev, [botName]: [] }))
        setMessages((prev) => ({
          ...prev,
          [botName]: closeRunningTools(prev[botName] ?? [])
        }))
      }
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onLoginEvent(({ account, event }) => {
      const key = loginKeyOf(account)
      if (event.type === 'url') {
        setLoginRuns((prev) => {
          const run =
            prev[key] ?? { target: account, active: true, url: null, message: null, ok: null }
          return { ...prev, [key]: { ...run, url: event.url } }
        })
      } else if (event.type === 'done') {
        setLoginRuns((prev) => {
          const run =
            prev[key] ?? { target: account, active: false, url: null, message: null, ok: null }
          return {
            ...prev,
            [key]: { ...run, active: false, message: event.message, ok: event.ok }
          }
        })
        // The result message goes to every bot that uses this account.
        const users = botsRef.current.filter(
          (bot) => bot.agent === account.provider && bot.account === account.name
        )
        if (users.length > 0) {
          setMessages((prev) => {
            const next = { ...prev }
            for (const bot of users) {
              next[bot.name] = appendSystem(next[bot.name] ?? [], event.message)
            }
            return next
          })
        }
        if (event.ok) void refresh()
      }
    })
    return off
  }, [refresh])

  /** Load (or refresh) one bot's composer catalog. */
  const loadCatalog = useCallback(async (botName: string): Promise<void> => {
    try {
      const catalog = await window.manta.getComposerCatalog(botName)
      setCatalogs((prev) => ({ ...prev, [botName]: catalog }))
    } catch {
      // The composer still works without a catalog (defaults only).
    }
  }, [])

  useEffect(() => {
    if (selected) void loadCatalog(selected)
  }, [selected, loadCatalog])

  // Scoped catalogs (batch N): a side chat's catalog and each group
  // member's group-thread catalog, keyed like the views' own state
  // (`bot\nchat` / `group\nbot`). They load when the surface opens;
  // a pick reloads its own catalog so the chips show the new choice
  // (and any fallback note) at once.
  const [chatCatalogs, setChatCatalogs] = useState<Record<string, ComposerCatalog>>({})
  const [groupCatalogs, setGroupCatalogs] = useState<Record<string, ComposerCatalog>>({})
  /**
   * Model catalogs for worker definitions (batch Q): a worker's
   * stored model id is displayed resolved through the catalog of
   * the worker's own agent+account (bots:modelCatalog), keyed
   * `agent\naccount`; the settings worker rows read their labels
   * from here and never render the raw id.
   */
  const [workerModelCatalogs, setWorkerModelCatalogs] = useState<
    Record<string, ModelOption[]>
  >({})

  const loadChatCatalog = useCallback(
    async (botName: string, chatId: string): Promise<void> => {
      try {
        const catalog = await window.manta.getComposerCatalog(botName, { chatId })
        setChatCatalogs((prev) => ({
          ...prev,
          [`${botName}\n${chatId}`]: catalog
        }))
      } catch {
        // The chat still works without a catalog (no chips shown).
      }
    },
    []
  )

  const loadGroupCatalog = useCallback(
    async (groupId: string, botName: string): Promise<void> => {
      try {
        const catalog = await window.manta.getComposerCatalog(botName, { groupId })
        setGroupCatalogs((prev) => ({
          ...prev,
          [`${groupId}\n${botName}`]: catalog
        }))
      } catch {
        // The room still works without a catalog (no chips shown).
      }
    },
    []
  )

  // -- Batch K: chats, groups, gates, MCP, skills, orchestration -----

  /** (Re)load one bot's side-chat list and its gates. */
  const loadChatsAndGates = useCallback(async (botName: string): Promise<void> => {
    try {
      const [chatList, gateList] = await Promise.all([
        window.manta.listChats(botName),
        window.manta.listGates(botName)
      ])
      setChats((prev) => ({ ...prev, [botName]: chatList }))
      setGates((prev) => ({ ...prev, [botName]: gateList }))
    } catch {
      // The panel keeps its last known lists.
    }
  }, [])

  useEffect(() => {
    if (selected) void loadChatsAndGates(selected)
  }, [selected, loadChatsAndGates])

  /** Gate changes (a bot parks one, either side resolves one). */
  useEffect(() => {
    const off = window.manta.onGateEvent(({ botName, gate }) => {
      setGates((prev) => {
        const list = prev[botName] ?? []
        const index = list.findIndex((entry) => entry.id === gate.id)
        const next =
          index >= 0
            ? list.map((entry) => (entry.id === gate.id ? gate : entry))
            : [...list, gate]
        return { ...prev, [botName]: next }
      })
    })
    return off
  }, [])

  /** Groups: the list once, then room lines and summary refreshes live. */
  const groupsLoadedRef = useRef(false)
  useEffect(() => {
    void window.manta
      .listGroups()
      .then((list) => {
        groupsLoadedRef.current = true
        setGroups(list)
      })
      .catch(() => {
        // Groups are a surface; the chat still works without the list.
      })
    const off = window.manta.onGroupEvent(({ groupId, line }) => {
      setGroupLines((prev) => ({
        ...prev,
        [groupId]: [...(prev[groupId] ?? []), line]
      }))
      void window.manta
        .listGroups()
        .then(setGroups)
        .catch(() => {})
    })
    return off
  }, [])

  /**
   * Conversation tabs (batch T): prune tabs whose conversation no
   * longer exists (a side chat deleted in the panel, a group
   * disbanded). A bot whose chat list has not loaded yet keeps its
   * chat tabs; group tabs wait for the first groups load.
   */
  useEffect(() => {
    setOpenTabs((prev) => {
      let changed = false
      const next: Record<string, ConversationTabRef[]> = {}
      for (const [botName, list] of Object.entries(prev)) {
        const chatRows = chats[botName]
        const validChats = chatRows
          ? new Set(chatRows.map((chat) => chat.id))
          : new Set(
              list.filter((tab) => tab.kind === 'chat').map((tab) => tab.id)
            )
        const validGroups = groupsLoadedRef.current
          ? new Set(groups.map((group) => group.id))
          : new Set(
              list.filter((tab) => tab.kind === 'group').map((tab) => tab.id)
            )
        // Worker tabs (batch AF) prune against the bot's loaded
        // worker list; until it lands, the tabs are kept.
        const workerRows = workersByBot[botName]
        const validWorkers = workerRows
          ? new Set(workerRows.map((worker) => worker.id))
          : null
        const pruned = pruneOpenTabs(list, validChats, validGroups, validWorkers)
        if (pruned.length !== list.length) changed = true
        next[botName] = pruned
      }
      return changed ? next : prev
    })
  }, [chats, groups, workersByBot])

  /**
   * Conversation tabs (batch T): a tab turns unread when its turn
   * finishes while the tab is not on screen — the sidebar's unread
   * semantics (unseen activity gets the heavy label) one level
   * down. The selected bot's on-screen tab is the active one; every
   * other bot's tabs are all off screen.
   */
  const tabBusyPrevRef = useRef<Record<string, boolean>>({})
  useEffect(() => {
    const current: Record<string, boolean> = {}
    for (const bot of bots) {
      current[tabUnreadKey(bot.name, 'main')] = busy[bot.name] ?? false
      for (const chat of chats[bot.name] ?? []) {
        current[tabUnreadKey(bot.name, { kind: 'chat', id: chat.id })] =
          chatBusy[`${bot.name}\n${chat.id}`] ?? chat.busy
      }
    }
    for (const bot of bots) {
      // A worker tab (batch AF) is "busy" while its instance runs.
      for (const worker of workersByBot[bot.name] ?? []) {
        current[tabUnreadKey(bot.name, { kind: 'worker', id: worker.id })] =
          worker.status === 'running'
      }
    }
    for (const group of groups) {
      for (const [botName, list] of Object.entries(openTabs)) {
        if (list.some((tab) => tab.kind === 'group' && tab.id === group.id)) {
          current[tabUnreadKey(botName, { kind: 'group', id: group.id })] =
            group.busy
        }
      }
    }
    const activeKey = selected
      ? tabUnreadKey(
          selected,
          activeGroupId
            ? { kind: 'group', id: activeGroupId }
            : (activeWorkerId[selected] ?? null)
              ? { kind: 'worker', id: activeWorkerId[selected] as string }
              : (activeChatId[selected] ?? null)
                ? { kind: 'chat', id: activeChatId[selected] as string }
                : 'main'
        )
      : null
    const finished: string[] = []
    for (const [key, isBusy] of Object.entries(current)) {
      if (tabBusyPrevRef.current[key] && !isBusy && key !== activeKey) {
        finished.push(key)
      }
    }
    tabBusyPrevRef.current = current
    if (finished.length > 0) {
      setTabUnread((prev) => {
        const next = { ...prev }
        for (const key of finished) next[key] = true
        return next
      })
    }
  }, [bots, chats, groups, openTabs, busy, chatBusy, selected, activeChatId, activeGroupId, workersByBot, activeWorkerId])

  /** Load a group's shared journal the first time it is opened. */
  const groupLoadedRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!activeGroupId || groupLoadedRef.current.has(activeGroupId)) return
    groupLoadedRef.current.add(activeGroupId)
    const groupId = activeGroupId
    void window.manta
      .getGroupHistory(groupId)
      .then((lines) =>
        setGroupLines((prev) =>
          (prev[groupId] ?? []).length > 0 ? prev : { ...prev, [groupId]: lines }
        )
      )
      .catch(() => {
        groupLoadedRef.current.delete(groupId)
      })
  }, [activeGroupId])

  /** Open a side chat: select it and load its journal once. */
  const openChat = useCallback(
    (botName: string, chatId: string | null): void => {
      setActiveGroupId(null)
      // A worker conversation (batch AF) overlays the same column;
      // opening a chat (or home) closes it, exactly like a group.
      setActiveWorkerId((prev) =>
        prev[botName] ? { ...prev, [botName]: null } : prev
      )
      setActiveChatId((prev) => ({ ...prev, [botName]: chatId }))
      // Batch T: opening a conversation opens its tab (the main
      // conversation's tab is implicit) and marks the tab read.
      if (chatId) {
        setOpenTabs((prev) => ({
          ...prev,
          [botName]: addOpenTab(prev[botName] ?? [], { kind: 'chat', id: chatId })
        }))
      }
      setTabUnread((prev) => {
        const key = tabUnreadKey(botName, chatId ? { kind: 'chat', id: chatId } : 'main')
        return prev[key] ? { ...prev, [key]: false } : prev
      })
      if (!chatId) return
      const key = `${botName}\n${chatId}`
      if (chatLoadedRef.current.has(key)) return
      chatLoadedRef.current.add(key)
      void window.manta
        .getThreadHistory(botName, chatId)
        .then((history) =>
          setChatMessages((prev) =>
            (prev[key] ?? []).length > 0
              ? prev
              : { ...prev, [key]: journalToChatItems(history) }
          )
        )
        .catch(() => {
          chatLoadedRef.current.delete(key)
        })
    },
    []
  )

  /**
   * Open a worker's conversation (batch AF; Orca's
   * openOrchestrationWorker): the worker view overlays the bot's
   * column like a group room, its tab joins the bot's open set, and
   * its read loads on first open (worker events refresh it after).
   * Opening home/another conversation closes it via openChat.
   */
  /**
   * Stop a worker (batch AF's path): the worker panel's Stop, the
   * panel activity rows and — batch AW — the tree row's hover Stop
   * all land here, so the list update is written once.
   */
  /** Batch BB: the limit dock's clock tool cancels the scheduled auto-continue. */
  const handleCancelAutoContinue = (botName: string): void => {
    const entry = failures[botName]
    if (entry) {
      setContinueCancelledFor((prev) => ({ ...prev, [botName]: entry.message }))
    }
    void window.manta.cancelAutoContinue(botName)
  }

  /** Batch BB: the limit dock's clock tool resumes a cancelled auto-continue. */
  const handleResumeAutoContinue = (botName: string): void => {
    const resetsAt = failures[botName]?.failure?.resetsAt
    setContinueCancelledFor((prev) => {
      if (!(botName in prev)) return prev
      const next = { ...prev }
      delete next[botName]
      return next
    })
    if (resetsAt) void window.manta.resumeAutoContinue(botName, resetsAt)
  }

  /** Batch BB: the limit dock's Continue button (ready phase). */
  const handleContinueAfterLimit = (botName: string): void => {
    void window.manta.continueAfterLimit(botName)
  }

  const handleStopWorker = (botName: string, workerId: string): void => {
    void window.manta
      .stopWorker(botName, workerId)
      .then((stopped) =>
        setWorkersByBot((prev) => ({
          ...prev,
          [botName]: (prev[botName] ?? []).map((entry) =>
            entry.id === stopped.id ? stopped : entry
          )
        }))
      )
      .catch(() => {})
  }

  const openWorker = useCallback(
    (botName: string, workerId: string | null): void => {
      setActiveGroupId(null)
      setActiveWorkerId((prev) => ({ ...prev, [botName]: workerId }))
      if (!workerId) return
      setOpenTabs((prev) => ({
        ...prev,
        [botName]: addOpenTab(prev[botName] ?? [], { kind: 'worker', id: workerId })
      }))
      setTabUnread((prev) => {
        const key = tabUnreadKey(botName, { kind: 'worker', id: workerId })
        return prev[key] ? { ...prev, [key]: false } : prev
      })
      const key = `${botName}\n${workerId}`
      if (workerReadLoadedRef.current.has(key)) return
      workerReadLoadedRef.current.add(key)
      void window.manta
        .readWorker(botName, workerId)
        .then((read) => setWorkerReads((prev) => ({ ...prev, [key]: read })))
        .catch(() => {
          setWorkerReadErrors((prev) => ({ ...prev, [key]: true }))
        })
    },
    []
  )

  /**
   * Open a group room (batch T): the room overlays the selected
   * bot's conversations, so its tab joins the SELECTED bot's open
   * set (selecting another bot closes the room, as before — the
   * sidebar's bot rows clear activeGroupId).
   */
  const openGroup = useCallback(
    (groupId: string): void => {
      const botName = selectedRef.current
      if (botName) {
        setOpenTabs((prev) => ({
          ...prev,
          [botName]: addOpenTab(prev[botName] ?? [], { kind: 'group', id: groupId })
        }))
        setTabUnread((prev) => {
          const key = tabUnreadKey(botName, { kind: 'group', id: groupId })
          return prev[key] ? { ...prev, [key]: false } : prev
        })
      }
      setActiveGroupId(groupId)
    },
    []
  )

  /** Activate a tab of the selected bot (batch T). */
  const activateTab = useCallback(
    (botName: string, tab: ConversationTabId): void => {
      if (tab === 'main') {
        openChat(botName, null)
      } else if (tab.kind === 'chat') {
        openChat(botName, tab.id)
      } else if (tab.kind === 'worker') {
        openWorker(botName, tab.id)
      } else {
        openGroup(tab.id)
      }
    },
    [openChat, openGroup, openWorker]
  )

  /**
   * Close a tab (batch T): the conversation is NOT deleted — its
   * record, journal and session stay exactly as they are; only the
   * strip loses the tab. Closing the active tab activates its left
   * neighbor in strip order (main when it was the first open tab).
   */
  const closeTab = useCallback(
    (botName: string, ref: ConversationTabRef, isActive: boolean): void => {
      const list = openTabsRef.current[botName] ?? []
      const neighbor = isActive ? neighborAfterClose(list, ref) : null
      setOpenTabs((prev) => ({
        ...prev,
        [botName]: removeOpenTab(prev[botName] ?? [], ref)
      }))
      setTabUnread((prev) => {
        const key = tabUnreadKey(botName, ref)
        return prev[key] ? { ...prev, [key]: false } : prev
      })
      if (neighbor !== null) activateTab(botName, neighbor)
      else if (isActive && ref.kind === 'group') setActiveGroupId(null)
      else if (isActive && ref.kind === 'worker') openWorker(botName, null)
    },
    [activateTab, openWorker]
  )

  const handleCreateChat = async (botName: string): Promise<string | null> => {
    try {
      // The created chat is the one that was not there before —
      // never "the last row": a refused creation (an agent with no
      // fork, batch AG) returns the unchanged list, and mistaking
      // an existing chat for the new one would open the wrong
      // conversation.
      const before = new Set((chats[botName] ?? []).map((chat) => chat.id))
      const list = await window.manta.createChat(botName)
      setChats((prev) => ({ ...prev, [botName]: list }))
      const created = list.find((chat) => !before.has(chat.id))
      return created?.id ?? null
    } catch {
      return null
    }
  }

  /** The host MCP registry and orchestration settings, loaded once. */
  useEffect(() => {
    void window.manta
      .listHostMcpServers()
      .then(setHostMcpServers)
      .catch(() => {})
    void window.manta
      .getOrchestrationSettings()
      .then(setOrchestration)
      .catch(() => {})
  }, [])

  /** The settings bot page's skill surface, loaded with its bot. */
  const settingsBotName = settingsPage.startsWith('bot:')
    ? settingsPage.slice(4)
    : null
  useEffect(() => {
    if (view !== 'settings' || !settingsBotName) return
    const botName = settingsBotName
    void window.manta
      .getSkillSurface(botName)
      .then((rows) => setSkillSurface((prev) => ({ ...prev, [botName]: rows })))
      .catch(() => {})
  }, [view, settingsBotName])

  const prevBusyRef = useRef<Record<string, boolean>>({})
  useEffect(() => {
    // A turn's end can bring new catalog facts (a live session's
    // models, an ACP agent's advertised commands): refresh then.
    for (const [botName, isBusy] of Object.entries(busy)) {
      if (prevBusyRef.current[botName] && !isBusy) void loadCatalog(botName)
    }
    prevBusyRef.current = busy
  }, [busy, loadCatalog])

  /** The status line's elapsed clock ticks while any turn runs. */
  const anyBusy = Object.values(busy).some(Boolean)
  useEffect(() => {
    if (!anyBusy) return
    const timer = setInterval(() => setTickNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [anyBusy])

  selectedRef.current = selected
  const current = bots.find((bot) => bot.name === selected) ?? null
  /** The selected bot's MAIN-conversation draft (per conversation
   * since batch AG — the main composer edits the main key only). */
  const draft = current ? (drafts[botDraftKey(current.name, 'main')] ?? '') : ''
  const setDraft = (value: string): void => {
    if (!selected) return
    setDrafts((prev) => ({ ...prev, [botDraftKey(selected, 'main')]: value }))
  }
  /** A conversation's draft by key, and its setter (the side /
   * worker / group composers are controlled from here, batch AG). */
  const draftFor = (key: string): string => drafts[key] ?? ''
  const setDraftFor = (key: string, value: string): void => {
    setDrafts((prev) => ({ ...prev, [key]: value }))
  }
  const currentMessages = current ? (messages[current.name] ?? []) : []
  // The prompt suggestion (batch AG, AE #15): the newest prompt
  // sent in the main conversation, ghosted in its empty composer.
  const promptSuggestion =
    current && draft === '' && !current.paused
      ? latestPromptSuggestion(currentMessages)
      : null
  /** Batch K surfaces open in the main column: a group room, or one
   * of the current bot's side chats; neither means the home chat. */
  const activeGroup = activeGroupId
    ? (groups.find((group) => group.id === activeGroupId) ?? null)
    : null
  const currentChatId = current ? (activeChatId[current.name] ?? null) : null
  const currentChat =
    current && currentChatId
      ? ((chats[current.name] ?? []).find((chat) => chat.id === currentChatId) ??
        null)
      : null
  /** The worker conversation open for the current bot (batch AF):
   * the summary from the loaded list, when it has landed. */
  const currentWorkerId = current ? (activeWorkerId[current.name] ?? null) : null
  const currentWorker =
    current && currentWorkerId
      ? ((workersByBot[current.name] ?? []).find(
          (worker) => worker.id === currentWorkerId
        ) ?? null)
      : null
  const currentWorkerKey =
    current && currentWorkerId ? `${current.name}\n${currentWorkerId}` : ''
  const currentChatKey = current && currentChat ? `${current.name}\n${currentChat.id}` : ''
  /**
   * Conversation tabs (batch T): the strip's active tab is derived
   * from the same state that picks the view — a group room overlays
   * the bot's chats, a side chat overlays the home conversation —
   * and the displayed open set always contains the active group,
   * even if it was opened before its tab could be recorded.
   */
  const activeTab: ConversationTabId = activeGroup
    ? { kind: 'group', id: activeGroup.id }
    : currentWorkerId
      ? { kind: 'worker', id: currentWorkerId }
      : currentChat
        ? { kind: 'chat', id: currentChat.id }
        : 'main'
  // The keybindings effect cycles tabs from this ref (batch AG):
  // the effect's own dependencies stay the batch R set.
  const activeTabRef = useRef(activeTab)
  activeTabRef.current = activeTab
  const currentOpenTabs: ConversationTabRef[] = (() => {
    if (!current) return []
    const list = openTabs[current.name] ?? []
    if (
      activeGroup &&
      !list.some((tab) => tab.kind === 'group' && tab.id === activeGroup.id)
    ) {
      return [...list, { kind: 'group', id: activeGroup.id }]
    }
    if (
      currentWorkerId &&
      !list.some((tab) => tab.kind === 'worker' && tab.id === currentWorkerId)
    ) {
      return [...list, { kind: 'worker', id: currentWorkerId }]
    }
    return list
  })()

  // Batch AK extension: which of the current bot's tabs are parked
  // on the owner — a pending approval or question in that
  // conversation (worker tabs: a prompt parked by that worker).
  const currentTabAttention: Record<string, boolean> = (() => {
    if (!current) return {}
    const out: Record<string, boolean> = {}
    const mark = (tab: ConversationTabId, on: boolean): void => {
      if (on) out[tabUnreadKey(current.name, tab)] = true
    }
    mark(
      'main',
      (approvals[current.name]?.length ?? 0) > 0 ||
        (questions[current.name]?.length ?? 0) > 0
    )
    for (const tab of currentOpenTabs) {
      if (tab.kind === 'chat') {
        const key = `${current.name}\n${tab.id}`
        mark(
          tab,
          (chatApprovals[key]?.length ?? 0) > 0 || (chatQuestions[key]?.length ?? 0) > 0
        )
      } else if (tab.kind === 'worker') {
        mark(
          tab,
          (workerPrompts[current.name] ?? []).some((prompt) => prompt.workerId === tab.id)
        )
      } else {
        mark(
          tab,
          (groupApprovals[tab.id]?.length ?? 0) > 0 ||
            (groupQuestions[tab.id]?.length ?? 0) > 0
        )
      }
    }
    return out
  })()

  // A side chat's catalog loads when the chat opens (batch N).
  const currentChatBotName = current?.name ?? null
  const currentChatIdForCatalog = currentChat?.id ?? null
  useEffect(() => {
    if (currentChatBotName && currentChatIdForCatalog) {
      void loadChatCatalog(currentChatBotName, currentChatIdForCatalog)
    }
  }, [currentChatBotName, currentChatIdForCatalog, loadChatCatalog])

  // A group's per-member catalogs load when the room opens (batch N).
  const activeGroupIdForCatalog = activeGroup?.id ?? null
  useEffect(() => {
    if (!activeGroupIdForCatalog) return
    const group = groups.find((entry) => entry.id === activeGroupIdForCatalog)
    if (!group) return
    for (const botId of group.memberBotIds) {
      const bot = bots.find((entry) => entry.id === botId)
      if (bot) void loadGroupCatalog(activeGroupIdForCatalog, bot.name)
    }
  }, [activeGroupIdForCatalog, groups, bots, loadGroupCatalog])

  const currentBusy = current ? (busy[current.name] ?? false) : false
  const currentAvailability = current ? (agentAvailability[current.agent] ?? null) : null
  /**
   * The setup checklist replaces the transcript until the bot has
   * answered once (G5): a first-run bot with no assistant message is
   * still being set up, however the setup ends.
   */
  const showFirstScreen =
    current !== null &&
    current.firstRun &&
    !currentMessages.some(
      (item) => item.kind === 'message' && item.role === 'assistant'
    )
  /** The chat appearance (F7) as inline variables on the chat column. */
  const chatAppearanceStyle: React.CSSProperties | undefined = appearance
    ? ({
        ...(appearance.fontFamily
          ? { '--chat-font-family': appearance.fontFamily }
          : {}),
        '--chat-font-size': `${appearance.fontSize}px`,
        '--chat-code-font-size': `${appearance.codeFontSize}px`,
        '--chat-line-height': String(appearance.lineHeight),
        '--chat-content-max-width':
          appearance.width === 'wide'
            ? '64rem'
            : appearance.width === 'full'
              ? '100%'
              : '46rem',
        '--chat-foreground-mix': `${chatContrastMix(
          appearance.contrast,
          document.documentElement.classList.contains('dark')
        )}%`,
        '--chat-strong-mix': `${Math.min(
          100,
          chatContrastMix(
            appearance.contrast,
            document.documentElement.classList.contains('dark')
          ) + 10
        )}%`
      } as React.CSSProperties)
    : undefined
  const currentTarget: LoginTarget | null = current
    ? { provider: current.agent, name: current.account }
    : null
  const currentLogin = currentTarget ? (loginRuns[loginKeyOf(currentTarget)] ?? null) : null
  const currentApprovals = current ? (approvals[current.name] ?? []) : []
  const currentQuestions = current ? (questions[current.name] ?? []) : []
  const currentRules = current ? (rules[current.name] ?? []) : []
  const currentQueue = current
    ? (queues[current.name] ?? { items: [], held: false })
    : { items: [], held: false }
  const currentActivity = current ? activities[current.name] : undefined
  const currentPlan = current ? (plans[current.name] ?? []) : []
  const currentCatalog = current ? catalogs[current.name] : undefined
  /** Load the model catalog of each distinct worker agent+account
   * the current bot defines (batch Q), for the worker rows' labels. */
  useEffect(() => {
    if (!current) return
    const wanted = new Map<string, { agent: AgentKind; account: string }>()
    for (const worker of current.workers) {
      if (worker.model) {
        wanted.set(`${worker.agent}\n${worker.account}`, {
          agent: worker.agent,
          account: worker.account
        })
      }
    }
    for (const [key, pair] of wanted) {
      if (workerModelCatalogs[key]) continue
      void window.manta
        .getModelCatalog(pair.agent, pair.account)
        .then(({ models }) =>
          setWorkerModelCatalogs((prev) => ({ ...prev, [key]: models }))
        )
        .catch(() => undefined)
    }
  }, [current, workerModelCatalogs])

  /** A worker's stored model as a display label (batch Q): resolved
   * against its own agent+account catalog; unresolved reads as the
   * neutral default, never the raw id. */
  const workerModelLabel = (worker: BotSummary['workers'][number]): string => {
    const models = workerModelCatalogs[`${worker.agent}\n${worker.account}`] ?? []
    return models.find((row) => row.id === worker.model)?.label ?? translate('既定のモデル')
  }
  const currentAttachments = current ? (pendingAttachments[current.name] ?? []) : []
  /** The main composer's reply target for the open bot (batch AM). */
  const currentReplyTarget = current ? (replyTargets[current.name] ?? null) : null
  /** Set a transcript message as the open bot's reply target and
   *  bring the composer into reach (batch AM). */
  const beginReply = (item: ChatItem): void => {
    if (!current || item.kind !== 'message') return
    const botName = current.name
    setReplyTargets((prev) => ({
      ...prev,
      [botName]: {
        author: item.role === 'user' ? 'user' : 'agent',
        excerpt: replyExcerpt(item.text),
        label: botName
      }
    }))
    mainTextareaRef.current?.focus()
  }
  const currentTurnStartedAt = current ? turnStartedAt[current.name] : undefined
  const currentAccounts = current ? accounts.filter((a) => a.provider === current.agent) : []
  /**
   * The owner's name for an account (batch W): its display label when
   * one is set, else the slug. Render-only — storage, env paths and
   * every reference keep using the slug.
   */
  const accountLabel = (provider: AgentKind, name: string): string =>
    accounts.find((a) => a.provider === provider && a.name === name)?.displayName ?? name
  const currentDispatches = current ? (dispatches[current.name] ?? []) : []
  /** Dispatches still running for the background-task strip (batch F). */
  const runningDispatches = currentDispatches.filter((entry) => entry.status === 'running')
  const dispatchById = new Map(currentDispatches.map((entry) => [entry.id, entry]))
  const currentSchedules = current ? (schedules[current.name] ?? []) : []
  const schedModelOptions = [
    { value: '', label: translate('ボットのモデル') },
    ...(current ? (catalogs[current.name]?.models ?? []) : []).map((model) => ({
      value: model.id,
      label: model.label
    }))
  ]
  /** The dispatch form's effective choices (fall back to the first option). */
  const effectiveDispatchWorker =
    current && current.workers.some((worker) => worker.name === dispatchWorker)
      ? dispatchWorker
      : (current?.workers[0]?.name ?? '')
  const effectiveDispatchProject =
    current && current.projects.some((project) => project.path === dispatchProject)
      ? dispatchProject
      : (current?.defaultProject ?? current?.projects[0]?.path ?? '')
  /** Accounts the worker form's agent can use, and its effective choice. */
  const workerAccounts = accounts.filter((account) => account.provider === workerAgent)
  const effectiveWorkerAccount = workerAccounts.some(
    (account) => account.name === workerAccount
  )
    ? workerAccount
    : (workerAccounts[0]?.name ?? '')

  // Scroll-follow (Orca's policy): new content pulls the transcript to
  // the bottom only while the reader is already there; scrolling up
  // detaches and offers the jump-to-latest pill instead.
  useEffect(() => {
    const el = scrollRef.current
    if (el && followRef.current) el.scrollTop = el.scrollHeight
  }, [currentMessages, currentBusy, currentDispatches, currentApprovals])

  const handleScroll = (): void => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    // Detach only on a reader's scroll-up gesture: layout shifts (the
    // dock growing or shrinking, the browser clamping scrollTop) fire
    // scroll events too, and those must not break the follow.
    if (scrollUpGestureRef.current && distance > 4) {
      followRef.current = false
    } else if (distance <= 4) {
      followRef.current = true
    }
    scrollUpGestureRef.current = false
    setShowJump(!followRef.current && distance > 48)
  }

  // Opening a first-run bot's chat sends its creation kickoff. The main
  // process guards every repeat (paused, busy, already answered, both
  // sends spent), so firing this when the selection settles is safe —
  // and switching back to a bot whose first kickoff went unanswered is
  // what gives it its one retry.
  //
  // Batch G (G5): the kickoff now also waits for the setup steps the
  // first screen lists — while the agent CLI is missing or the
  // account is signed out, the kickoff would only fail, so it is held
  // until both are ready; when an install or a sign-in completes, the
  // changed inputs re-run this effect and the flow carries on by
  // itself (Orca's install strip behavior, v1.4.268).
  const selectedFirstRun = current?.firstRun ?? false
  const selectedName = current?.name ?? null
  const selectedAgentReady =
    current != null && agentAvailability[current.agent]?.installed === true
  const selectedLoggedIn = current?.loginStatus.loggedIn ?? false
  useEffect(() => {
    if (selectedName && selectedFirstRun && selectedAgentReady && selectedLoggedIn) {
      void window.manta.kickoffBot(selectedName)
    }
  }, [selectedName, selectedFirstRun, selectedAgentReady, selectedLoggedIn])

  // The settings shell edits the selected bot; switching bots re-seeds
  // its fields, so a half-typed rename never leaks across bots. (The
  // shell itself stays open across a switch — its bot page follows the
  // nav, and the nav selects the bot it opens.)
  useEffect(() => {
    setDeleteConfirm(false)
    setSettingsError(null)
    // A freshly opened conversation starts followed, at its latest line,
    // and its sidebar row is read by definition.
    followRef.current = true
    setShowJump(false)
    if (selectedName) {
      setUnread((prev) => {
        if (!prev[selectedName]) return prev
        const next = { ...prev }
        delete next[selectedName]
        return next
      })
    }
    setPanelPlace('home')
    setPanelSettingsPlace({ bot: selectedName ?? '', page: null })
    setShellSettingsPlace({ bot: selectedName ?? '', page: null })

    setSettingsModel(current?.model ?? '')
    setSettingsEffort(current?.effort ?? '')
    // Only the bot's identity reseeds the form, not its other fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedName])

  const agentAccounts = accounts.filter((a) => a.provider === agent)
  const effectiveAccountChoice =
    accountChoice === NEW_ACCOUNT || agentAccounts.some((a) => a.name === accountChoice)
      ? accountChoice
      : (agentAccounts[0]?.name ?? NEW_ACCOUNT)
  // The dialog's account choice: an existing account's name, or null for
  // the "new login" choice — the app allocates and creates that account
  // itself during bot creation (main's createAutoAccount), so this form
  // never asks the owner to invent an account name. Orca's creation
  // dialog has no account field at all; the picker here exists only
  // because Manta's accounts are named records (DESIGN.md §2), and the
  // new-login choice is its default.
  const createAccountName =
    effectiveAccountChoice === NEW_ACCOUNT ? null : effectiveAccountChoice

  const importCandidateKey = (
    source: BotImportSource,
    candidate: BotImportCandidate
  ): string => `${source.app}:${candidate.absolutePath}`
  const selectedImport = importSources
    .flatMap((source) => source.bots.map((candidate) => ({ source, candidate })))
    .find(({ source, candidate }) => importCandidateKey(source, candidate) === selectedImportKey)

  /** Load the other apps' bots for the create dialog's import view. */
  const loadImportSources = async (): Promise<void> => {
    setImportSourcesLoading(true)
    setImportError(null)
    try {
      const sources = await window.manta.listBotImportSources()
      setImportSources(sources)
      setImportSourcesLoaded(true)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err))
    } finally {
      setImportSourcesLoading(false)
    }
  }

  const enterImportMode = (): void => {
    setCreateMode('import')
    setImportError(null)
    if (!importSourcesLoaded) void loadImportSources()
  }

  const selectImportCandidate = (
    source: BotImportSource,
    candidate: BotImportCandidate
  ): void => {
    setSelectedImportKey(importCandidateKey(source, candidate))
    setImportError(null)
    if (!candidate.importedAs) {
      setName(botNameSuggestion(candidate.name || candidate.agent))
    }
  }

  /** Ask an already-imported bot to re-read its predecessor and post a delta plan. */
  const handleRequestImportUpdate = async (botName: string): Promise<void> => {
    try {
      await window.manta.requestImportUpdate(botName)
      setShowForm(false)
      setCreateMode('create')
      setSelected(botName)
      setView('chat')
      toast.success(translate('Bot「{botName}」にインポートの更新を依頼しました', { botName: botName }))
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err))
    }
  }

  // The creation dialog's model catalog follows the picked agent —
  // and, since batch M, the picked account: an existing account's
  // list is resolved live from the provider (probed under that
  // account's home), so the dialog offers only models that account
  // can actually run. The "new login" choice has no account yet and
  // keeps the static catalog; a stored pick is validated against
  // the live list from the first turn on, with a fallback — never a
  // hard failure — if it turns out unknown.
  useEffect(() => {
    if (!showForm) return
    let live = true
    window.manta
      .getModelCatalog(agent, createAccountName)
      .then(({ models, efforts }) => {
        if (live) {
          setCreateModelOptions([
            { value: '', label: translate('既定のモデル') },
            ...models.map((model) => ({ value: model.id, label: model.label }))
          ])
          setCreateModelRows(models)
          setCreateEffortLadder(efforts)
          // A pick the new list does not offer is not silently kept:
          // return to the default rather than storing a dead model.
          setCreateModel((previous) =>
            previous && !models.some((model) => model.id === previous) ? '' : previous
          )
        }
      })
      .catch(() => {
        if (live) {
          setCreateModelOptions([{ value: '', label: translate('既定のモデル') }])
          setCreateModelRows([])
          setCreateEffortLadder([])
        }
      })
    return () => {
      live = false
    }
  }, [showForm, agent, createAccountName])

  // The dialog's effort options (batch N): the picked model's own
  // list first, then the provider-default model's, then the
  // provider ladder — the composer catalog's narrowing order. An
  // effort the current options do not offer is dropped back to the
  // default rather than stored dead (the model pick's rule).
  const createEffortOptions: EffortOption[] =
    createModelRows.find((row) => row.id === createModel)?.efforts ??
    createModelRows.find((row) => row.isDefault)?.efforts ??
    createModelRows[0]?.efforts ??
    createEffortLadder
  useEffect(() => {
    if (
      createEffort &&
      !createEffortOptions.some((option) => option.value === createEffort)
    ) {
      setCreateEffort('')
    }
  }, [createEffort, createEffortOptions])

  const handleCreate = async (): Promise<void> => {
    setError(null)
    setImportError(null)
    try {
      if (createMode === 'import') {
        if (!selectedImport) {
          setImportError(translate('インポートする Bot を選んでください。'))
          return
        }
        if (selectedImport.candidate.importedAs) {
          setImportError(
            translate('この Bot はすでに「{name}」としてインポート済みです。更新ボタンを使ってください。', { name: selectedImport.candidate.importedAs.name })
          )
          return
        }
      }
      const bot = await window.manta.createBot({
        name: name.trim(),
        agent,
        permissionMode,
        ...(createModel ? { model: createModel } : {}),
        ...(createEffort ? { effort: createEffort } : {}),
        ...(createAccountName ? { account: createAccountName } : {}),
        ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
        ...(newAvatar ? { avatar: newAvatar } : {}),
        ...(createMode === 'import' && selectedImport
          ? {
              importedFrom: {
                app: selectedImport.source.app,
                agent: selectedImport.candidate.agent,
                path: selectedImport.candidate.absolutePath,
                name: selectedImport.candidate.name
              }
            }
          : {})
      })
      const freshLogin = createAccountName === null
      try {
        window.localStorage.setItem('manta.bots.lastAgent', agent)
      } catch {
        // The dialog just starts on the built-in default next time.
      }
      if (appliedTemplate && createMode === 'create') {
        // The template's schedule lands as an ordinary automation
        // on the new bot (its cron expression rides the custom
        // trigger). A failure here leaves the bot created; the
        // schedule can be added from settings.
        try {
          await window.manta.setSchedules(bot.name, [
            {
              name: appliedTemplate.schedule.name,
              prompt: appliedTemplate.schedule.prompt,
              trigger: { kind: 'custom', expression: appliedTemplate.schedule.expression },
              enabled: true
            }
          ])
        } catch {
          // See above: creation itself already succeeded.
        }
      }
      setName('')
      setPurpose('')
      setCreateModel('')
      setCreateEffort('')
      setAppliedTemplate(null)
      setNewAvatar(null)
      setSelectedImportKey(null)
      setCreateMode('create')
      setShowForm(false)
      // Select first, refresh second (batch W) — the same transition
      // as handleCreateProposal: refresh()'s selection keeper
      // preserves a selection that exists in the fresh list, so the
      // new bot is current the moment creation answers.
      setSelected(bot.name)
      await refresh()
      if (freshLogin) {
        // The flow Orca's first screen offers, without the detour: a
        // bot made on the new-login choice opens with its sign-in
        // already running, the panel docked in its chat. The account
        // was created a moment ago, so it cannot be signed in yet.
        const target: LoginTarget = { provider: bot.agent, name: bot.account }
        beginLoginRun(target)
        try {
          await window.manta.startLogin(bot.name)
        } catch (err) {
          failLoginRun(target, err instanceof Error ? err.message : String(err))
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  /** A bot's uploaded picture as a data URL, once the fetch lands. */
  const avatarSrcFor = (bot: BotSummary): string | null => {
    const parsed = parseBotAvatar(bot.avatar)
    if (parsed?.kind !== 'upload') return null
    return avatarData[`${bot.name}:${parsed.version}`] ?? null
  }

  /**
   * The first screen's install strip: run the agent CLI's install
   * command in the main process, then re-check. When the CLI lands,
   * the gated kickoff effect carries the setup on by itself.
   */
  const handleInstallAgent = async (kind: AgentKind): Promise<void> => {
    setInstallingAgent(kind)
    setInstallError(null)
    try {
      const result = await window.manta.installAgent(kind)
      setAgentAvailability((prev) => ({ ...prev, [kind]: result }))
      if (result.installed) {
        toast.success(translate('{value} をインストールしました', { value: agentLabel(kind) }))
      } else {
        setInstallError(
          translate('インストールが終わりましたが、CLI がまだ見つかりません。アプリを再起動して確認してください。')
        )
      }
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err))
    } finally {
      setInstallingAgent(null)
    }
  }

  /** The first screen's Try again: the kickoff, with toast feedback (Orca's). */
  const handleRetryKickoff = async (botName: string): Promise<void> => {
    try {
      await window.manta.kickoffBot(botName)
    } catch (err) {
      toast.error(
        translate('もう一度試せませんでした: {value}', { value: err instanceof Error ? err.message : String(err) })
      )
    }
  }

  /** Save one chat-appearance field through the main process (F7). */
  const handleAppearanceChange = async (
    patch: Partial<ChatAppearance>
  ): Promise<void> => {
    try {
      const next = await window.manta.setChatAppearance(patch)
      setAppearance(next)
      if (patch.fontFamily !== undefined) {
        setAppearanceFontCustom(next.fontFamily ?? '')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  /** Set a bot's picture to a mascot or back to the initial tile. */
  const handleSetAvatar = async (
    botName: string,
    avatar: string | null
  ): Promise<void> => {
    try {
      const updated = await window.manta.setBotAvatar(botName, avatar)
      setBots((prev) => prev.map((bot) => (bot.name === botName ? updated : bot)))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * The picture picker's upload: the main process picks the file;
   * here it is center-cropped square to 512 px on a canvas (Orca
   * crops uploads to a square PNG) and saved into the bot's home.
   */
  const handleUploadAvatar = async (botName: string): Promise<void> => {
    setAvatarUploading(true)
    try {
      const picked = await window.manta.pickAvatarSource(botName)
      if (!picked) return
      const image = new Image()
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error(translate('画像を読み込めませんでした')))
        image.src = picked.dataUrl
      })
      const side = Math.min(image.naturalWidth, image.naturalHeight)
      const canvas = document.createElement('canvas')
      canvas.width = 512
      canvas.height = 512
      const context = canvas.getContext('2d')
      if (!context) throw new Error(translate('画像を処理できませんでした'))
      context.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        512,
        512
      )
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      )
      if (!blob) throw new Error(translate('画像を処理できませんでした'))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const updated = await window.manta.saveBotAvatarUpload(botName, bytes)
      setBots((prev) => prev.map((bot) => (bot.name === botName ? updated : bot)))
      toast.success(translate('Bot の画像を変更しました'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setAvatarUploading(false)
    }
  }

  /** Sidebar drag reorder (F6): persist the full visible order. */
  const handleReorderBots = async (orderedNames: string[]): Promise<void> => {
    try {
      const list = await window.manta.setBotOrder(orderedNames)
      botsRef.current = list
      setBots(list)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
      void refresh()
    }
  }

  /**
   * Open the new-bot dialog (batch AK: the Bots header's + menu is
   * the entry now, Orca's shape). Each opening starts from the
   * default account choice (new login); picking an existing account
   * is a deliberate act inside the dialog, not a leftover.
   */
  const openNewBotDialog = (importMode: boolean): void => {
    setAccountChoice(NEW_ACCOUNT)
    setNewAvatar(null)
    setCreateMode('create')
    setShowForm(true)
    if (importMode) enterImportMode()
  }

  /** The row menu's mute toggle: the record flag the delivery decision reads. */
  const handleToggleMuted = async (bot: BotSummary): Promise<void> => {
    try {
      const updated = await window.manta.setBotNotificationsMuted(
        bot.name,
        !bot.notificationsMuted
      )
      setBots((prev) => prev.map((entry) => (entry.name === bot.name ? updated : entry)))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  /** Copy a bot's home path (Orca's row-menu Copy Path), with a toast. */
  const handleCopyBotPath = async (bot: BotSummary): Promise<void> => {
    try {
      await navigator.clipboard.writeText(bot.homePath)
      toast.success(translate('パスをコピーしました'))
    } catch {
      toast.error(translate('コピーできませんでした'))
    }
  }

  /** Hover details card: open after a short dwell, close on leave (G7). */
  const handleRowHover = (bot: BotSummary, rect: DOMRect): void => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = window.setTimeout(() => {
      setHoverCard({ name: bot.name, top: rect.top })
    }, 350)
  }
  const handleRowHoverEnd = (): void => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = window.setTimeout(() => setHoverCard(null), 150)
  }

  const handleCreateAccount = async (): Promise<void> => {
    setAccountError(null)
    try {
      await window.manta.createAccount({
        provider: accountProvider,
        name: accountName.trim()
      })
      setAccountName('')
      setShowAccountForm(false)
      await refresh()
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDeleteAccount = async (account: AccountSummary): Promise<void> => {
    setAccountError(null)
    try {
      await window.manta.deleteAccount({ provider: account.provider, name: account.name })
      await refresh()
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : String(err))
    }
  }

  /** The account display-label rename (batch W): presentation only. */
  const handleRenameAccount = async (
    account: AccountSummary,
    label: string | null
  ): Promise<void> => {
    setAccountError(null)
    try {
      await window.manta.setAccountDisplayName(
        { provider: account.provider, name: account.name },
        label
      )
      await refresh()
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : String(err))
    }
  }

  const beginLoginRun = (target: LoginTarget): void => {
    setLoginRuns((prev) => ({
      ...prev,
      [loginKeyOf(target)]: { target, active: true, url: null, message: null, ok: null }
    }))
  }

  /**
   * Bring a target's sign-in panel into view and focus it (batch
   * AA): "Sign in again" must always produce a visible response.
   * When a run for the account is already live, the click focuses
   * the open panel instead of silently doing nothing; when a run
   * (re)starts under a settings card, the panel can sit below the
   * fold, so the click scrolls it into view the same way.
   */
  const focusLoginPanel = (target: LoginTarget): void => {
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-login-panel="${loginKeyOf(target)}"]`)
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        el.focus({ preventScroll: true })
      }
    })
  }

  const failLoginRun = (target: LoginTarget, message: string): void => {
    setLoginRuns((prev) => {
      const run = prev[loginKeyOf(target)]
      if (!run) return prev
      return {
        ...prev,
        [loginKeyOf(target)]: { ...run, active: false, message, ok: false }
      }
    })
    const users = botsRef.current.filter(
      (bot) => bot.agent === target.provider && bot.account === target.name
    )
    if (users.length > 0) {
      setMessages((prev) => {
        const next = { ...prev }
        for (const bot of users) {
          next[bot.name] = appendSystem(next[bot.name] ?? [], message)
        }
        return next
      })
    }
  }

  const handleLogin = async (): Promise<void> => {
    if (!current || !currentTarget) return
    // A live run for this account: the click focuses its open panel
    // instead of silently doing nothing (batch AA).
    if (loginRuns[loginKeyOf(currentTarget)]?.active) {
      focusLoginPanel(currentTarget)
      return
    }
    beginLoginRun(currentTarget)
    focusLoginPanel(currentTarget)
    try {
      await window.manta.startLogin(current.name)
    } catch (err) {
      failLoginRun(currentTarget, err instanceof Error ? err.message : String(err))
    }
  }

  const handleAccountLogin = async (account: AccountSummary): Promise<void> => {
    const target: LoginTarget = { provider: account.provider, name: account.name }
    if (loginRuns[loginKeyOf(target)]?.active) {
      focusLoginPanel(target)
      return
    }
    beginLoginRun(target)
    focusLoginPanel(target)
    try {
      await window.manta.startAccountLogin(target)
    } catch (err) {
      failLoginRun(target, err instanceof Error ? err.message : String(err))
    }
  }

  /** Re-run one account's config mirror (batch L, F3) and refresh the list. */
  const handleRefreshAccountConfig = async (account: AccountSummary): Promise<void> => {
    try {
      await window.manta.refreshAccountConfig({
        provider: account.provider,
        name: account.name
      })
      await refresh()
    } catch {
      // The card keeps its last known state; the mirror's own
      // warning (if any) is what the owner reads.
    }
  }

  const handleLoginCancel = async (target: LoginTarget): Promise<void> => {
    await window.manta.cancelAccountLogin(target)
  }

  const handleLoginInput = async (target: LoginTarget): Promise<void> => {
    if (!loginCode.trim()) return
    const code = loginCode
    setLoginCode('')
    await window.manta.sendAccountLoginInput(target, code)
  }

  const dismissLogin = (target: LoginTarget): void => {
    const key = loginKeyOf(target)
    setLoginRuns((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const handleSetAccount = async (accountName: string): Promise<void> => {
    if (!current || accountName === current.account) return
    const botName = current.name
    try {
      await window.manta.setBotAccount(botName, accountName)
      await refresh()
    } catch (err) {
      setMessages((prev) => ({
        ...prev,
        [botName]: appendSystem(
          prev[botName] ?? [],
          err instanceof Error ? err.message : String(err)
        )
      }))
    }
  }

  const settingsFail = (err: unknown): void => {
    setSettingsError(err instanceof Error ? err.message : String(err))
  }

  /** Rename from the settings card's inline name edit (batch AL). */
  const handleRename = async (newNameRaw: string): Promise<void> => {
    if (!current) return
    const oldName = current.name
    const newName = newNameRaw.trim()
    if (!newName || newName === oldName) return
    setSettingsError(null)
    try {
      await window.manta.renameBot(oldName, newName)
      // In-memory chat state is keyed by name; the journal moved with
      // the folder, so dropping the old key and letting the new name's
      // history load restores the same conversation.
      historyLoadedRef.current.delete(newName)
      setMessages((prev) => {
        const next = { ...prev }
        delete next[oldName]
        return next
      })
      setSelected(newName)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleSaveModel = async (): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotModel(current.name, settingsModel.trim() || null)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleSaveEffort = async (): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotEffort(current.name, settingsEffort || null)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleTogglePaused = async (): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotPaused(current.name, !current.paused)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Pause/resume for an arbitrary bot (the sidebar row menu's item). */
  const handleTogglePausedFor = async (botName: string): Promise<void> => {
    const bot = botsRef.current.find((entry) => entry.name === botName)
    if (!bot) return
    try {
      await window.manta.setBotPaused(botName, !bot.paused)
      await refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDeleteBot = async (): Promise<void> => {
    if (!current) return
    const botName = current.name
    setSettingsError(null)
    try {
      await window.manta.deleteBot(botName)
      setView('chat')
      setDeleteConfirm(false)
      historyLoadedRef.current.delete(botName)
      setMessages((prev) => {
        const next = { ...prev }
        delete next[botName]
        return next
      })
      // refresh() moves the selection to a remaining bot.
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleApproval = async (
    requestId: string,
    decision: ApprovalDecision,
    feedback?: string
  ): Promise<void> => {
    if (!current) return
    const botName = current.name
    // Remove the prompt right away; the approval_resolved event would also
    // remove it, and the main process ignores a decision for a request that
    // is no longer pending.
    setApprovals((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    setApprovalFeedback((prev) => {
      const next = { ...prev }
      delete next[requestId]
      return next
    })
    await window.manta.respondApproval(botName, requestId, decision, feedback)
  }

  const handleAnswerQuestion = async (
    requestId: string,
    answers: QuestionAnswers
  ): Promise<void> => {
    if (!current) return
    const botName = current.name
    setQuestions((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.respondQuestion(botName, requestId, answers)
  }

  const handleDismissQuestion = async (requestId: string): Promise<void> => {
    if (!current) return
    const botName = current.name
    setQuestions((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.dismissQuestion(botName, requestId)
  }

  /**
   * Answer a prompt parked in a side chat or a group thread (batch
   * K): the main handlers are bound to the home conversation, so
   * these clear the scoped prompt state by request id (unique across
   * surfaces) and answer through the same IPC — the main process
   * routes the answer to whichever session parked it.
   */
  const handleScopedApproval = async (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
  ): Promise<void> => {
    const drop = <T extends { requestId: string }>(
      map: Record<string, T[]>
    ): Record<string, T[]> =>
      Object.fromEntries(
        Object.entries(map).map(([key, list]) => [
          key,
          list.filter((item) => item.requestId !== requestId)
        ])
      )
    setChatApprovals((prev) => drop(prev))
    setGroupApprovals((prev) => drop(prev))
    await window.manta.respondApproval(botName, requestId, decision)
  }

  const handleScopedAnswerQuestion = async (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ): Promise<void> => {
    const drop = <T extends { requestId: string }>(
      map: Record<string, T[]>
    ): Record<string, T[]> =>
      Object.fromEntries(
        Object.entries(map).map(([key, list]) => [
          key,
          list.filter((item) => item.requestId !== requestId)
        ])
      )
    setChatQuestions((prev) => drop(prev))
    setGroupQuestions((prev) => drop(prev))
    await window.manta.respondQuestion(botName, requestId, answers)
  }

  const handleScopedDismissQuestion = async (
    botName: string,
    requestId: string
  ): Promise<void> => {
    const drop = <T extends { requestId: string }>(
      map: Record<string, T[]>
    ): Record<string, T[]> =>
      Object.fromEntries(
        Object.entries(map).map(([key, list]) => [
          key,
          list.filter((item) => item.requestId !== requestId)
        ])
      )
    setChatQuestions((prev) => drop(prev))
    setGroupQuestions((prev) => drop(prev))
    await window.manta.dismissQuestion(botName, requestId)
  }

  /** Answer a worker's parked approval (the worker waits on this). */
  const handleWorkerApproval = async (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
  ): Promise<void> => {
    setWorkerPrompts((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.respondWorkerApproval(botName, requestId, decision)
  }

  /** Answer a worker's parked question. */
  const handleWorkerAnswerQuestion = async (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ): Promise<void> => {
    setWorkerPrompts((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.respondWorkerQuestion(botName, requestId, answers)
  }

  /** Dismiss a worker's parked question without answering it. */
  const handleWorkerDismissQuestion = async (
    botName: string,
    requestId: string
  ): Promise<void> => {
    setWorkerPrompts((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.dismissWorkerQuestion(botName, requestId)
  }

  /**
   * The settings 権限 radio rows: write the bot record's choice. The
   * live session is not dropped — the new choice applies from the
   * next turn (a turn in flight finishes under its starting mode),
   * and a conversation whose mode was set in the composer keeps it.
   */
  const handleSetBotPermission = async (choice: PermissionChoice): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const updated = await window.manta.setBotPermissionMode(botName, choice)
      setBots((prev) => prev.map((bot) => (bot.name === botName ? updated : bot)))
      botsRef.current = botsRef.current.map((bot) =>
        bot.name === botName ? updated : bot
      )
    } catch (err) {
      settingsFail(err)
    }
  }

  /** The composer picker: this conversation's own permission choice. */
  const handleComposerPermission = async (choice: PermissionChoice): Promise<void> => {
    if (!current) return
    const botName = current.name
    setComposerChoices((prev) => ({ ...prev, [botName]: choice }))
    await window.manta.setSessionPermissionMode(botName, choice)
  }

  /** The composer picker: return this conversation to the bot record's choice. */
  const handleComposerReset = async (): Promise<void> => {
    if (!current) return
    const botName = current.name
    setComposerChoices((prev) => {
      const next = { ...prev }
      delete next[botName]
      return next
    })
    await window.manta.clearSessionPermissionMode(botName)
  }

  /** The host chat permission default (settings 権限 group). */
  const handleSetChatPermission = async (choice: PermissionChoice): Promise<void> => {
    setChatPermission(choice)
    await window.manta.setChatPermission(choice)
  }

  /** One of the bot's notification opt-in toggles (settings 通知 group). */
  const handleToggleNotification = async (
    key: keyof BotNotifications,
    value: boolean
  ): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const updated = await window.manta.setBotNotifications(botName, {
        [key]: value
      } as Partial<BotNotifications>)
      setBots((prev) => prev.map((bot) => (bot.name === botName ? updated : bot)))
      botsRef.current = botsRef.current.map((bot) =>
        bot.name === botName ? updated : bot
      )
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleRevokeRule = async (index: number): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const next = await window.manta.revokePermissionRule(botName, index)
      setRules((prev) => ({ ...prev, [botName]: next }))
    } catch {
      // The bar keeps showing the last known list; the store is unchanged.
    }
  }

  const handleMemoryForget = async (fact: BotMemoryFactView): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const surface = await window.manta.forgetBotMemoryFact(botName, {
        line: fact.line,
        text: fact.text
      })
      setMemory((prev) => ({ ...prev, [botName]: surface }))
    } catch {
      // The groups keep showing the last known surface; the record is unchanged.
    }
  }

  const handleMemoryUndo = async (rowId: string): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const surface = await window.manta.undoBotMemoryHistoryRow(botName, rowId)
      setMemory((prev) => ({ ...prev, [botName]: surface }))
    } catch {
      // The groups keep showing the last known surface; the record is unchanged.
    }
  }

  const handleSetUpkeep = async (patch: {
    on?: boolean
    every?: 'night' | 'week'
  }): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const view = await window.manta.setMemoryUpkeep(botName, patch)
      setUpkeep((prev) => ({ ...prev, [botName]: view }))
    } catch {
      // The group keeps showing the last known view; the record is unchanged.
    }
  }

  const handleTidyNow = async (): Promise<void> => {
    if (!current) return
    const botName = current.name
    setSettingsError(null)
    try {
      const result = await window.manta.tidyMemoryNow(botName)
      setUpkeep((prev) => ({ ...prev, [botName]: result.upkeep }))
      setMemory((prev) => ({ ...prev, [botName]: result.memory }))
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : String(error))
    }
  }

  const handleMemoryEdit = async (
    fact: BotMemoryFactView,
    newText: string
  ): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const surface = await window.manta.editBotMemoryFact(
        botName,
        { text: fact.text },
        newText
      )
      setMemory((prev) => ({ ...prev, [botName]: surface }))
    } catch {
      // The groups keep showing the last known surface; the record is unchanged.
    }
  }

  /** A project back in save shape, env/secrets carried (batch L, F8). */
  const projectSaveShape = (project: ProjectRef): {
    path: string
    name: string
    env?: Record<string, string>
    secrets?: ProjectSecretDeclaration[]
    icon?: string
    color?: string
    worktreeBaseRef?: string
  } => ({
    path: project.path,
    name: project.name,
    ...(project.env ? { env: project.env } : {}),
    ...(project.secrets ? { secrets: project.secrets } : {}),
    ...(project.icon ? { icon: project.icon } : {}),
    ...(project.color ? { color: project.color } : {}),
    ...(project.worktreeBaseRef ? { worktreeBaseRef: project.worktreeBaseRef } : {})
  })

  const handleAddProject = async (): Promise<void> => {
    if (!current || !projectPath.trim()) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        [...current.projects.map(projectSaveShape), { path: projectPath.trim() }],
        current.defaultProject
      )
      setProjectPath('')
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleRemoveProject = async (path: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        current.projects.filter((project) => project.path !== path).map(projectSaveShape),
        current.defaultProject === path ? null : current.defaultProject
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleSetDefaultProject = async (path: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        current.projects.map(projectSaveShape),
        path
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Save one project's env/secret declarations (batch L, F8). */
  /** Save one project's display fields (batch R): name, icon, color, worktree base ref. */
  const handleSaveProjectDisplay = async (
    path: string,
    patch: { name?: string; icon?: string; color?: string; worktreeBaseRef?: string }
  ): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        current.projects.map((project) =>
          project.path === path
            ? {
                ...projectSaveShape(project),
                ...(patch.name !== undefined ? { name: patch.name } : {}),
                ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
                ...(patch.color !== undefined ? { color: patch.color } : {}),
                ...(patch.worktreeBaseRef !== undefined
                  ? { worktreeBaseRef: patch.worktreeBaseRef }
                  : {})
              }
            : projectSaveShape(project)
        ),
        current.defaultProject
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleSaveProjectEnv = async (
    path: string,
    env: Record<string, string>,
    secrets: ProjectSecretDeclaration[]
  ): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        current.projects.map((project) =>
          project.path === path
            ? {
                ...projectSaveShape(project),
                ...(Object.keys(env).length > 0 ? { env } : {}),
                ...(secrets.length > 0 ? { secrets } : {})
              }
            : projectSaveShape(project)
        ),
        current.defaultProject
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleAddWorker = async (): Promise<void> => {
    if (!current || !workerName.trim()) return
    if (!effectiveWorkerAccount) {
      setSettingsError(translate('ワーカーに使うアカウントがありません。先にアカウントを作成してください。'))
      return
    }
    setSettingsError(null)
    try {
      await window.manta.setBotWorkers(current.name, [
        ...current.workers,
        {
          name: workerName.trim(),
          agent: workerAgent,
          account: effectiveWorkerAccount,
          model: workerModel.trim() || null,
          permissionMode: workerPermission,
          placement: workerPlacement
        }
      ])
      setWorkerName('')
      setWorkerModel('')
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleRemoveWorker = async (workerName: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotWorkers(
        current.name,
        current.workers.filter((worker) => worker.name !== workerName)
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Replace one bot's schedules wholesale (the settings form's model). */
  const saveSchedulesFor = async (
    botName: string,
    next: ScheduleInput[]
  ): Promise<ScheduleSummary[]> => {
    const saved = await window.manta.setSchedules(botName, next)
    setSchedules((prev) => ({ ...prev, [botName]: saved }))
    return saved
  }

  /** Replace the current bot's schedules wholesale (the settings form's model). */
  const saveSchedules = async (next: ScheduleInput[]): Promise<void> => {
    if (!current) return
    await saveSchedulesFor(current.name, next)
  }

  /**
   * Batch AR: the panel Automations section's actions — the same
   * wholesale save the settings surfaces use (the Automations
   * view's mutate pattern), bound to the panel's bot.
   */
  const handlePanelToggleSchedule = (
    botName: string,
    schedule: ScheduleSummary,
    enabled: boolean
  ): void => {
    void (async () => {
      try {
        const currentList = await window.manta.listSchedules(botName)
        await saveSchedulesFor(
          botName,
          currentList.map((row) =>
            row.id === schedule.id
              ? { ...scheduleToInput(row), enabled }
              : scheduleToInput(row)
          )
        )
      } catch {
        // The section keeps the last known list; the store is unchanged.
      }
    })()
  }

  /** Delete one schedule from the panel; throws while the store still lists it. */
  const handlePanelDeleteSchedule = async (
    botName: string,
    schedule: ScheduleSummary
  ): Promise<void> => {
    const currentList = await window.manta.listSchedules(botName)
    const saved = await saveSchedulesFor(
      botName,
      currentList.filter((row) => row.id !== schedule.id).map(scheduleToInput)
    )
    if (saved.some((row) => row.id === schedule.id)) {
      throw new Error(`schedule ${schedule.id} is still listed after delete`)
    }
  }

  /** The panel tidy-up row's Pause/Resume: the upkeep setting itself. */
  const handlePanelToggleUpkeep = (botName: string, on: boolean): void => {
    void (async () => {
      try {
        const view = await window.manta.setMemoryUpkeep(botName, { on })
        setUpkeep((prev) => ({ ...prev, [botName]: view }))
      } catch {
        // The row keeps showing the last known view.
      }
    })()
  }

  /** The schedule-add form's fields as a ScheduleInput (null: a local problem was reported). */
  const buildScheduleFormInput = (): ScheduleInput | null => {
    let trigger: ScheduleTrigger
    if (schedKind === 'interval') {
      const every = Number(schedInterval)
      if (!Number.isInteger(every) || every < 1) {
        setSettingsError(translate('間隔は1以上の整数（分）で指定してください。'))
        return null
      }
      trigger = { kind: 'interval', everyMinutes: every }
    } else if (schedKind === 'daily') {
      trigger = { kind: 'daily', time: schedTime }
    } else if (schedKind === 'weekdays') {
      trigger = { kind: 'weekdays', time: schedTime }
    } else if (schedKind === 'weekly') {
      trigger = { kind: 'weekly', dayOfWeek: Number(schedDay), time: schedTime }
    } else if (schedKind === 'custom') {
      if (!schedExpression.trim()) {
        setSettingsError(translate('式を指定してください（cron 5フィールド、または RRULE）。'))
        return null
      }
      trigger = { kind: 'custom', expression: schedExpression.trim() }
    } else {
      if (!schedOnceAt) {
        setSettingsError(translate('一回限りの実行日時を指定してください。'))
        return null
      }
      trigger = { kind: 'once', at: new Date(schedOnceAt).toISOString() }
    }
    const zoned =
      schedKind === 'daily' ||
      schedKind === 'weekdays' ||
      schedKind === 'weekly' ||
      schedKind === 'custom'
    // The missed-run grace (batch R): empty keeps the default; a
    // value must be a non-negative integer of minutes.
    let grace: number | undefined
    if (schedGrace.trim()) {
      const parsed = Number(schedGrace)
      if (!Number.isInteger(parsed) || parsed < 0) {
        setSettingsError(translate('取りこぼしの猶予は0以上の整数（分）で指定してください。'))
        return null
      }
      grace = parsed
    }
    return {
      name: schedName.trim(),
      prompt: schedPrompt,
      trigger,
      enabled: true,
      ...(grace !== undefined ? { missedRunGraceMinutes: grace } : {}),
      ...(zoned && schedTimezone.trim() ? { timezone: schedTimezone.trim() } : {}),
      // The automation's own model and extra agent args (S5): an
      // empty model field clears back to the bot's model, an empty
      // args field clears the extra arguments.
      model: schedModel || null,
      extraArgs: schedExtraArgs.trim() || null,
      // Results delivery (batch AH): always explicit from the form,
      // so an edit cannot silently keep a stale destination.
      resultsTo: schedResultsTo
    }
  }

  /** Reset the schedule form to its add-mode defaults. */
  const resetScheduleForm = (): void => {
    setSchedName('')
    setSchedPrompt('')
    setSchedOnceAt('')
    setSchedExpression('')
    setSchedTimezone('')
    setSchedModel('')
    setSchedExtraArgs('')
    setSchedGrace('')
    setSchedResultsTo('chat')
    setSchedPrecheck(null)
    setSchedEditingId(null)
  }

  /** Open the edit dialog for one schedule, the form prefilled from it (G13). */
  const openScheduleEdit = (schedule: ScheduleSummary): void => {
    setSettingsError(null)
    setSchedPrecheck(null)
    setSchedName(schedule.name)
    setSchedPrompt(schedule.prompt)
    setSchedTimezone(schedule.timezone ?? '')
    setSchedModel(schedule.model ?? '')
    setSchedExtraArgs(schedule.extraArgs ?? '')
    setSchedGrace(
      schedule.missedRunGraceMinutes !== undefined
        ? String(schedule.missedRunGraceMinutes)
        : ''
    )
    setSchedResultsTo(schedule.resultsTo ?? 'chat')
    const trigger = schedule.trigger
    setSchedKind(trigger.kind)
    if (trigger.kind === 'interval') setSchedInterval(String(trigger.everyMinutes))
    if (trigger.kind === 'daily' || trigger.kind === 'weekdays') setSchedTime(trigger.time)
    if (trigger.kind === 'weekly') {
      setSchedTime(trigger.time)
      setSchedDay(String(trigger.dayOfWeek))
    }
    if (trigger.kind === 'once') {
      const at = new Date(trigger.at)
      const pad = (value: number): string => String(value).padStart(2, '0')
      setSchedOnceAt(
        `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
      )
    }
    if (trigger.kind === 'custom') setSchedExpression(trigger.expression)
    setSchedEditingId(schedule.id)
  }

  /** Save the edit dialog: the schedule keeps its id, so its runtime state survives. */
  const handleSaveScheduleEdit = async (): Promise<void> => {
    if (!current || !schedEditingId || !schedName.trim() || !schedPrompt.trim()) return
    setSettingsError(null)
    const input = buildScheduleFormInput()
    if (!input) return
    try {
      await saveSchedules(
        currentSchedules.map((schedule) =>
          schedule.id === schedEditingId
            ? { ...input, id: schedule.id, enabled: schedule.enabled }
            : scheduleToInput(schedule)
        )
      )
      resetScheduleForm()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleAddSchedule = async (): Promise<void> => {
    if (!current || !schedName.trim() || !schedPrompt.trim()) return
    setSettingsError(null)
    const input = buildScheduleFormInput()
    if (!input) return
    try {
      await saveSchedules([...currentSchedules.map(scheduleToInput), input])
      resetScheduleForm()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Validate the form's definition before saving (main's precheck: save-time rules + first firing). */
  const handlePrecheckSchedule = async (): Promise<void> => {
    if (!current || !schedName.trim() || !schedPrompt.trim()) return
    setSettingsError(null)
    const input = buildScheduleFormInput()
    if (!input) return
    try {
      setSchedPrecheck(await window.manta.precheckSchedule(current.name, input))
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Run one schedule immediately (cadence untouched); errors surface in the settings list. */
  const handleRunScheduleNow = async (id: string): Promise<void> => {
    if (!current) return
    const botName = current.name
    setSchedActionError(null)
    try {
      const saved = await window.manta.runScheduleNow(botName, id)
      setSchedules((prev) => ({ ...prev, [botName]: saved }))
    } catch (err) {
      setSchedActionError(err instanceof Error ? err.message : String(err))
    }
  }

  /** Cancel one schedule's run that is still in flight. */
  const handleCancelScheduleRun = async (id: string): Promise<void> => {
    if (!current) return
    const botName = current.name
    setSchedActionError(null)
    try {
      await window.manta.cancelScheduleRun(botName, id)
      const saved = await window.manta.listSchedules(botName)
      setSchedules((prev) => ({ ...prev, [botName]: saved }))
    } catch (err) {
      setSchedActionError(err instanceof Error ? err.message : String(err))
    }
  }

  /** Expand (or collapse) one schedule's run history in the settings list. */
  const handleToggleScheduleHistory = async (id: string): Promise<void> => {
    if (!current) return
    if (schedHistoryFor === id) {
      setSchedHistoryFor(null)
      setThreadView(null)
      return
    }
    setSchedHistoryFor(id)
    setThreadView(null)
    try {
      const runs = await window.manta.listScheduleRuns(current.name)
      // The corrupt-history marker belongs to no schedule; it shows
      // under every expansion, as the file-level fact it is.
      setSchedRuns(
        runs.filter((run) => run.scheduleId === id || run.status === 'corrupt')
      )
    } catch {
      setSchedRuns([])
    }
  }

  /** Show (or hide) one run's conversation thread under its history row. */
  const handleToggleThreadView = async (threadId: string): Promise<void> => {
    if (!current) return
    if (threadView?.threadId === threadId) {
      setThreadView(null)
      return
    }
    try {
      const messages = await window.manta.getThreadHistory(current.name, threadId)
      setThreadView({ threadId, messages })
    } catch {
      setThreadView({ threadId, messages: [] })
    }
  }

  const handleRemoveSchedule = async (id: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await saveSchedules(
        currentSchedules.filter((schedule) => schedule.id !== id).map(scheduleToInput)
      )
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleToggleSchedule = async (id: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await saveSchedules(
        currentSchedules.map((schedule) =>
          schedule.id === id
            ? { ...scheduleToInput(schedule), enabled: !schedule.enabled }
            : scheduleToInput(schedule)
        )
      )
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleDispatch = async (): Promise<void> => {
    if (!current || !effectiveDispatchWorker || !effectiveDispatchProject) return
    if (!dispatchTask.trim()) return
    setDispatchError(null)
    try {
      await window.manta.dispatchWorker(
        current.name,
        effectiveDispatchWorker,
        effectiveDispatchProject,
        dispatchTask
      )
      setDispatchTask('')
      setShowDispatch(false)
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDiscardDispatch = async (dispatchId: string): Promise<void> => {
    if (!current) return
    try {
      await window.manta.discardDispatch(current.name, dispatchId)
    } catch {
      // The card keeps its last known state; the record is unchanged.
    }
  }

  const appendLocalSystem = (botName: string, text: string): void => {
    setMessages((prev) => ({
      ...prev,
      [botName]: appendSystem(prev[botName] ?? [], text)
    }))
  }

  /**
   * Run a host slash command (batch F, D4). Returns true when the
   * input was one; anything else starting with '/' is an agent
   * command and passes through as a normal message.
   */
  const runHostCommand = async (name: string, args: string): Promise<boolean> => {
    if (!current) return false
    const botName = current.name
    switch (name) {
      case 'plan': {
        const arg = args.trim()
        const on =
          arg === 'off' ? false : arg === 'on' ? true : !(currentCatalog?.planOn ?? false)
        const ok = await window.manta.setPlanMode(botName, on)
        if (ok) {
          appendLocalSystem(
            botName,
            on
              ? translate('プランモードをオンにしました。次のターンから計画モードで動きます。')
              : translate('プランモードをオフにしました。')
          )
          void loadCatalog(botName)
        } else {
          appendLocalSystem(botName, translate('この会話ではプランモードを使えません。'))
        }
        return true
      }
      case 'clear':
        await window.manta.clearConversation(botName)
        return true
      case 'compact':
        await window.manta.compactConversation(botName)
        return true
      case 'fork':
        await window.manta.forkConversation(botName)
        return true
      case 'side':
      case 'btw': {
        // Batch K (G10): a side conversation on the conversation
        // tree — its own journal and session beside the home chat.
        // The view switches to it; any text after the command is
        // its first message. Since batch AG the new chat starts as
        // a fork of the home conversation, Orca's shape (the main
        // process owns the fork; an agent with no fork refuses and
        // no chat opens).
        const firstText = args.trim()
        void (async () => {
          const chatId = await handleCreateChat(botName)
          if (!chatId) {
            appendLocalSystem(botName, translate('サイド会話を開けませんでした。'))
            return
          }
          openChat(botName, chatId)
          if (firstText) {
            try {
              await window.manta.sendChatMessage(botName, chatId, firstText)
            } catch {
              // The chat is open; the owner can retry from its composer.
            }
          }
        })()
        return true
      }
      case 'help': {
        const lines = hostSlashCommands().map((c) => `/${c.name} — ${c.description}`)
        appendLocalSystem(
          botName,
          translate("使えるコマンド:\n{value}\nこのほかに、スキルとエージェントのコマンドが「/」の候補に出ます。", { value: lines.join('\n') })
        )
        return true
      }
      default:
        return false
    }
  }

  const handleSend = async (): Promise<void> => {
    if (!current || !draft.trim()) return
    const botName = current.name
    const atts = currentAttachments
    // Host slash commands run locally; the draft and any picked
    // files are consumed by the command, not sent as a message.
    const slashMatch = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(draft.trim())
    const commandName = slashMatch?.[1]
    if (
      slashMatch &&
      (hostSlashCommands().some((c) => c.name === commandName) || commandName === 'btw')
    ) {
      setDraft('')
      recallRef.current = null
      await runHostCommand(commandName ?? '', slashMatch[2] ?? '')
      return
    }
    // A reply target quotes itself into the sent text (batch AM,
    // Orca's withReplyContext); commands above never carry it, and
    // the target is consumed by the send either way it lands.
    const text = withReplyContext(draft, currentReplyTarget)
    setReplyTargets((prev) => ({ ...prev, [botName]: null }))
    setDraft('')
    recallRef.current = null
    setPendingAttachments((prev) => ({ ...prev, [botName]: [] }))
    setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
    // Sending marks the conversation read (the 新着 divider retires)
    // and, while the scroll-to-latest toggle is on, re-attaches the
    // transcript follow so the owner's own message lands in view.
    lastReadRef.current[botName] = Number.POSITIVE_INFINITY
    if (chatBehavior.scrollToLatestOnSend) followRef.current = true
    // No optimistic bubble: the main process answers with a user_message
    // event when the message is actually dispatched, or a queue event
    // when it waits behind the running turn.
    try {
      await window.manta.sendMessage(botName, text, atts.length > 0 ? atts : undefined)
    } catch (err) {
      setMessages((prev) => ({
        ...prev,
        [botName]: appendSystem(
          prev[botName] ?? [],
          err instanceof Error ? err.message : String(err)
        )
      }))
    }
  }

  /** Steer the draft into the running turn (the alternate send, ⌘/Ctrl+Enter). */
  const handleSteerSend = async (): Promise<void> => {
    if (!current || !draft.trim() || !currentBusy) return
    const botName = current.name
    const text = withReplyContext(draft, currentReplyTarget)
    setReplyTargets((prev) => ({ ...prev, [botName]: null }))
    const atts = currentAttachments
    setDraft('')
    recallRef.current = null
    setPendingAttachments((prev) => ({ ...prev, [botName]: [] }))
    setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
    try {
      await window.manta.steerMessage(botName, text, atts.length > 0 ? atts : undefined)
    } catch (err) {
      appendLocalSystem(botName, err instanceof Error ? err.message : String(err))
    }
  }

  const handleStop = async (): Promise<void> => {
    if (!current) return
    await window.manta.stopTurn(current.name)
  }

  const handleRemoveQueued = async (id: string): Promise<void> => {
    if (!current) return
    await window.manta.removeQueued(current.name, id)
  }

  const handleSteerQueued = async (id: string): Promise<void> => {
    if (!current) return
    await window.manta.steerQueued(current.name, id)
  }

  const handleSaveQueuedEdit = async (): Promise<void> => {
    if (!current || !queueEdit) return
    await window.manta.editQueued(current.name, queueEdit.id, queueEdit.text)
    setQueueEdit(null)
  }

  const handleSendAllQueued = async (): Promise<void> => {
    if (!current) return
    await window.manta.sendAllQueued(current.name)
  }

  const handleReleaseQueue = async (): Promise<void> => {
    if (!current) return
    await window.manta.releaseQueue(current.name)
  }

  /** Append staged rows to a bot's pending attachments (one draft). */
  const appendAttachments = (botName: string, staged: SessionAttachment[]): void => {
    if (staged.length === 0) return
    setPendingAttachments((prev) => ({
      ...prev,
      [botName]: [...(prev[botName] ?? []), ...staged]
    }))
  }

  const handlePickAttachments = async (): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const picked = await window.manta.pickAttachments(botName)
      appendAttachments(botName, picked)
    } catch {
      // The picker is best-effort; nothing attaches on a failure.
    }
  }

  // The main conversation's file drop (batch Y): the whole chat
  // surface is the target, and dropped files stage through the
  // picker's intake into the same pending-attachments draft.
  const mainDrop = useFileDrop((files) => {
    const botName = selectedRef.current
    if (!botName) return
    const paths = droppedFilePaths(files)
    if (paths.length === 0) return
    void window.manta
      .stageAttachments(botName, paths)
      .then((staged) => appendAttachments(botName, staged))
      .catch(() => {
        // Best-effort, like the picker: nothing attaches on a failure.
      })
  })

  const handleRemoveAttachment = (path: string): void => {
    if (!current) return
    const botName = current.name
    setPendingAttachments((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((entry) => entry.path !== path)
    }))
  }

  const handleComposerModel = async (model: string): Promise<void> => {
    if (!current) return
    await window.manta.setSessionModel(current.name, model || null)
    void loadCatalog(current.name)
  }

  const handleComposerEffort = async (effort: string): Promise<void> => {
    if (!current) return
    await window.manta.setSessionEffort(current.name, effort || null)
    void loadCatalog(current.name)
  }

  // -----------------------------------------------------------------
  // Prompt history recall (batch F, D5): Up/Down step through this
  // bot's own sent prompts — derived from the visible conversation
  // the way Orca derives them (host-fired lines are not the owner's
  // prompts, consecutive duplicates collapse, recall starts only
  // from an empty input and editing the text ends it).
  // -----------------------------------------------------------------
  const recallRef = useRef<{
    prompts: string[]
    index: number
    stash: string
    recalled: string
  } | null>(null)

  // The derivation lives in lib/prompt-suggestion (batch AG) so
  // the recall and the composer's prompt suggestion read the same
  // history the same way.
  const sentPromptsFor = (botName: string): string[] =>
    sentPromptsFromItems(messages[botName] ?? [])

  /** Step the recall; returns true when the key was consumed. */
  const stepRecall = (direction: 'back' | 'forward'): boolean => {
    if (!current) return false
    let recall = recallRef.current
    if (direction === 'back') {
      if (!recall) {
        if (draft !== '') return false
        const prompts = sentPromptsFor(current.name)
        if (prompts.length === 0) return false
        recall = { prompts, index: prompts.length, stash: draft, recalled: '' }
        recallRef.current = recall
      }
      if (recall.index <= 0) return true
      recall.index--
      recall.recalled = recall.prompts[recall.index] ?? ''
      setDraft(recall.recalled)
      return true
    }
    if (!recall) return false
    if (recall.index >= recall.prompts.length - 1) {
      const stash = recall.stash
      recallRef.current = null
      setDraft(stash)
      return true
    }
    recall.index++
    recall.recalled = recall.prompts[recall.index] ?? ''
    setDraft(recall.recalled)
    return true
  }

  // -----------------------------------------------------------------
  // The slash picker (batch F, D4): while the draft is a lone first
  // token starting with '/', offer host commands, this bot's skills,
  // and the agent's commands — filtered by the typed prefix.
  // -----------------------------------------------------------------
  const slashQuery = /^\/(\S*)$/.exec(draft)
  const slashItems: SlashPickerItem[] = (() => {
    if (!current || !slashQuery) return []
    const query = (slashQuery[1] ?? '').toLowerCase()
    const items: SlashPickerItem[] = []
    for (const command of hostSlashCommands()) {
      if (command.name.startsWith(query)) {
        items.push({
          key: `host-${command.name}`,
          label: `/${command.name}`,
          description: command.description,
          section: translate('コマンド'),
          action: { kind: 'host', name: command.name }
        })
      }
    }
    for (const skill of currentCatalog?.skills ?? []) {
      if (skill.name.toLowerCase().includes(query)) {
        items.push({
          key: `skill-${skill.name}`,
          label: skill.invoke,
          description: skill.description,
          section: translate('スキル'),
          action: { kind: 'insert', text: `${skill.invoke} ` }
        })
      }
    }
    const agentCommands =
      currentCatalog && currentCatalog.commands.length > 0
        ? currentCatalog.commands
        : (AGENT_SLASH_COMMANDS[current.agent] ?? [])
    for (const command of agentCommands) {
      if (!command.name.toLowerCase().startsWith(query)) continue
      if (hostSlashCommands().some((c) => c.name === command.name)) continue
      items.push({
        key: `agent-${command.name}`,
        label: `/${command.name}`,
        description: command.description,
        section: translate('エージェント'),
        action: { kind: 'insert', text: `/${command.name} ` }
      })
    }
    return items
  })()
  /** The draft the owner dismissed the slash picker for (Escape). */
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null)
  const slashOpen =
    slashItems.length > 0 && !current?.paused && slashDismissed !== draft

  /** IME composition ownership for the composer (ported helper). */
  const ime = useImeEnterGestureOwnership()

  useEffect(() => {
    setSlashIndex(0)
  }, [draft])

  const pickSlashItem = (item: SlashPickerItem): void => {
    if (item.action.kind === 'host') {
      setDraft('')
      recallRef.current = null
      void runHostCommand(item.action.name, '')
    } else {
      setDraft(item.action.text)
    }
  }

  const toggleTool = (botName: string, id: string): void => {
    setMessages((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).map((item) =>
        item.kind === 'tool' && item.id === id ? { ...item, open: !item.open } : item
      )
    }))
  }

  /**
   * The sidebar row's avatar badge, most urgent first (batch G, G7:
   * Orca's bot-avatar-status-badge set — approval and question, then
   * the failed disc and the usage-limit gauge the row never showed,
   * sign-in, and the sleeping moon for a paused bot).
   */
  const botAttention = (bot: BotSummary): BotAttention => {
    if ((approvals[bot.name] ?? []).length > 0) return 'approval'
    if ((workerPrompts[bot.name] ?? []).some((prompt) => prompt.kind === 'approval')) {
      return 'approval'
    }
    if ((questions[bot.name] ?? []).length > 0) return 'question'
    if ((workerPrompts[bot.name] ?? []).some((prompt) => prompt.kind === 'question')) {
      return 'question'
    }
    const failure = failures[bot.name]
    if (failure) {
      return failure.failure?.kind === 'usage_limit' ? 'limit' : 'failed'
    }
    if (!bot.loginStatus.loggedIn) return 'auth'
    if (bot.paused) return 'sleeping'
    return null
  }

  /** The sidebar row's one-line state summary under the bot's name. */
  const botActivity = (bot: BotSummary): string => {
    if ((approvals[bot.name] ?? []).length > 0) return translate('承認待ちです')
    if ((workerPrompts[bot.name] ?? []).some((prompt) => prompt.kind === 'approval')) {
      return translate('ワーカーの承認待ちです')
    }
    if ((questions[bot.name] ?? []).length > 0) return translate('回答待ちです')
    if ((workerPrompts[bot.name] ?? []).some((prompt) => prompt.kind === 'question')) {
      return translate('ワーカーの回答待ちです')
    }
    if (busy[bot.name]) return translate('作業中…')
    if (bot.paused) return translate('一時停止中')
    if (!bot.loginStatus.loggedIn) return translate('未ログイン')
    // Orca's activity-line fallback is the bot's purpose (G7). What it
    // never is: the account's email or the agent · account slug pair —
    // the owner saw his work email beside the bot's name and asked for
    // it gone (batch W). A purposeless idle bot reads アイドル (Orca's
    // bots.row.idle label; batch AX), a real status, instead of
    // borrowed identity.
    return bot.purpose ?? translate('アイドル')
  }

  /**
   * Batch AK: the sidebar row's subtitle, Orca's bot-row line
   * priority — what needs the owner first (the same summaries
   * botActivity leads with), then the running turn's live activity
   * text, then the bot's own latest line (raw, markdown and all —
   * Orca does not strip it in the row), then the state fallbacks.
   * The returned `at` is the line's own time, the age the row shows
   * beside the name; state lines carry no age, as in Orca.
   */
  const botRowLine = (bot: BotSummary): { text: string; at: number | null } => {
    if (bot.paused) return { text: translate('一時停止中'), at: null }
    if ((approvals[bot.name] ?? []).length > 0) {
      return { text: translate('承認待ちです'), at: null }
    }
    if ((workerPrompts[bot.name] ?? []).some((prompt) => prompt.kind === 'approval')) {
      return { text: translate('ワーカーの承認待ちです'), at: null }
    }
    if ((questions[bot.name] ?? []).length > 0) {
      return { text: translate('回答待ちです'), at: null }
    }
    if ((workerPrompts[bot.name] ?? []).some((prompt) => prompt.kind === 'question')) {
      return { text: translate('ワーカーの回答待ちです'), at: null }
    }
    const activity = activities[bot.name]
    if (busy[bot.name] && activity) {
      const at = lastActivity[bot.name] ?? null
      if (activity.kind === 'working' && activity.text) {
        return { text: activity.text, at }
      }
      if (activity.kind === 'retrying') {
        return {
          text: activity.text
            ? translate('再試行中： {text}', { text: activity.text })
            : translate('再試行中…'),
          at
        }
      }
      if (activity.kind === 'thinking') {
        return { text: translate('考え中…'), at }
      }
    }
    const live = liveLines[bot.name]
    const stored = bot.latestLine
    const line = live && (!stored || live.at >= stored.at) ? live : stored
    if (line) return { text: line.text, at: line.at }
    if (busy[bot.name]) return { text: translate('作業中…'), at: null }
    if (!bot.loginStatus.loggedIn) return { text: translate('未ログイン'), at: null }
    return { text: bot.purpose ?? translate('アイドル'), at: null }
  }

  /**
   * Batch AK: the Bots list as the section shows it — Orca's
   * arrangement (the sidebar view's sort + hide filters over the
   * stored order) or, while the search field is open, the matches
   * (name or purpose, Orca's search fields). A bot counts as asleep
   * when it is paused or has never spoken and is not working — the
   * states in which Manta holds no live session for it.
   */
  const sidebarSignals = new Map<string, BotSidebarSignals>()
  bots.forEach((bot, index) => {
    const attention = botAttention(bot)
    const lineAt = Math.max(
      bot.latestLine?.at ?? 0,
      liveLines[bot.name]?.at ?? 0,
      lastActivity[bot.name] ?? 0
    )
    sidebarSignals.set(bot.name, {
      attention: attention !== null && attention !== 'sleeping',
      unread: unread[bot.name] ?? false,
      working: busy[bot.name] ?? false,
      asleep:
        bot.paused ||
        (!(busy[bot.name] ?? false) && !bot.latestLine && !liveLines[bot.name]),
      paused: bot.paused,
      open: bot.name === selected,
      lastActivityAt: lineAt,
      manualIndex: index
    })
  })
  const sidebarSearchText = sidebarQuery?.trim().toLowerCase() ?? ''
  const sidebarBots =
    sidebarQuery === null
      ? arrangeBotSidebarEntries(bots, sidebarSignals, sidebarView)
      : bots.filter(
          (bot) =>
            bot.name.toLowerCase().includes(sidebarSearchText) ||
            (bot.purpose ?? '').toLowerCase().includes(sidebarSearchText)
        )
  /** Collapse-all's direction: any open tree means the action folds all. */
  const anyBotTreeOpen = bots.some((bot) => !(chatTreeClosed[bot.name] ?? false))

  /** Every bot waiting on the owner, for the Needs you section (A4(b)). */
  const needEntries: NeedEntry[] = []
  for (const bot of bots) {
    const botApprovals = approvals[bot.name] ?? []
    if (botApprovals.length > 0) {
      needEntries.push({
        key: `${bot.name}:approval`,
        botName: bot.name,
        kind: 'approval',
        detail: translate('ツールの使用許可：{toolName}{value}', { toolName: botApprovals[0]!.toolName, value: botApprovals.length > 1 ? translate('（ほか {count} 件）', { count: botApprovals.length - 1 }) : '' }),
        approval: true
      })
    }
    const botQuestions = questions[bot.name] ?? []
    if (botQuestions.length > 0) {
      const first = botQuestions[0]!.questions[0]
      needEntries.push({
        key: `${bot.name}:question`,
        botName: bot.name,
        kind: 'question',
        detail: first ? first.question : translate('回答待ちです'),
        approval: false
      })
    }
    const botWorkerPrompts = workerPrompts[bot.name] ?? []
    const workerApproval = botWorkerPrompts.find((prompt) => prompt.kind === 'approval')
    if (workerApproval && workerApproval.kind === 'approval') {
      needEntries.push({
        key: `${bot.name}:worker-approval`,
        botName: bot.name,
        kind: 'approval',
        detail: translate('ワーカー「{workerName}」の承認待ち：{toolName}', { workerName: workerApproval.workerName, toolName: workerApproval.toolName }),
        approval: true
      })
    }
    const workerQuestion = botWorkerPrompts.find((prompt) => prompt.kind === 'question')
    if (workerQuestion && workerQuestion.kind === 'question') {
      const first = workerQuestion.questions[0]
      needEntries.push({
        key: `${bot.name}:worker-question`,
        botName: bot.name,
        kind: 'question',
        detail: first
          ? translate('ワーカー「{workerName}」からの質問：{question}', { workerName: workerQuestion.workerName, question: first.question })
          : translate('ワーカーの回答待ちです'),
        approval: false
      })
    }
    const botFailure = failures[bot.name]
    if (botFailure) {
      needEntries.push({
        key: `${bot.name}:failure`,
        botName: bot.name,
        kind: 'failure',
        detail:
          botFailure.failure?.kind === 'usage_limit'
            ? translate('利用上限に達しました{value}', { value: botFailure.failure.resetsAt
                  ? translate('（{at} にリセット）', { at: formatResetAt(botFailure.failure.resetsAt) })
                  : '' })
            : botFailure.failure?.kind === 'not_authenticated'
              ? translate('ログインが必要です')
              : (botFailure.message.split('\n')[0] ?? translate('ターンが失敗しました')),
        approval: false
      })
    }
    if (!bot.loginStatus.loggedIn) {
      needEntries.push({
        key: `${bot.name}:auth`,
        botName: bot.name,
        kind: 'auth',
        detail: translate('未ログイン — ログインすると Bot が使えるようになります'),
        approval: false
      })
    }
  }

  for (const proposal of proposals) {
    if (proposal.status !== 'pending') continue
    needEntries.push({
      key: `proposal:${proposal.id}`,
      botName: proposal.fromBotName,
      kind: 'proposal',
      detail: translate('新規ボットの提案：「{name}」{value}（{value2} · {value3}）', { name: proposal.name, value: proposal.purpose ? ` — ${proposal.purpose}` : '', value2: agentLabel(proposal.agent), value3: proposal.account ? translate('アカウント {account}', { account: accountLabel(proposal.agent, proposal.account) }) : translate('新規ログイン') }),
      approval: false,
      proposalId: proposal.id
    })
  }

  /**
   * Batch AR (SW-01): one bot's pending asks for the panel's Needs
   * you — every parked prompt of the bot's conversations (home, side
   * chats, its group threads, its workers), its failed turn, and its
   * sign-in stop. Orca's panel asks come from the bot's session needs
   * across its chats (BotActivityPanel's `now.needs`); the badge
   * count above (needEntries) stays the aggregate, these rows are
   * the per-prompt set the panel answers.
   */
  const panelAsksFor = (bot: BotSummary): PanelAsk[] => {
    const asks: PanelAsk[] = []
    const name = bot.name
    const approvalTitle = (toolName: string): string =>
      translate('ツールの使用許可：{toolName}{value}', { toolName, value: '' })
    for (const prompt of approvals[name] ?? []) {
      asks.push({
        key: `home:approval:${prompt.requestId}`,
        kind: 'approval',
        approval: true,
        title: approvalTitle(prompt.toolName),
        detail: translate('Home Chat'),
        surface: 'home',
        requestId: prompt.requestId,
        approvalPrompt: prompt
      })
    }
    for (const [key, list] of Object.entries(chatApprovals)) {
      const [botName, chatId] = key.split('\n')
      if (botName !== name) continue
      const title =
        (chats[name] ?? []).find((chat) => chat.id === chatId)?.title ??
        translate('サイド会話')
      for (const prompt of list) {
        asks.push({
          key: `chat:approval:${prompt.requestId}`,
          kind: 'approval',
          approval: true,
          title: approvalTitle(prompt.toolName),
          detail: title,
          surface: 'chat',
          requestId: prompt.requestId,
          approvalPrompt: prompt
        })
      }
    }
    for (const [groupId, list] of Object.entries(groupApprovals)) {
      const groupName =
        groups.find((group) => group.id === groupId)?.name ?? translate('グループ')
      for (const prompt of list) {
        if (prompt.botName !== name) continue
        asks.push({
          key: `group:approval:${prompt.requestId}`,
          kind: 'approval',
          approval: true,
          title: approvalTitle(prompt.toolName),
          detail: groupName,
          surface: 'group',
          requestId: prompt.requestId,
          approvalPrompt: prompt
        })
      }
    }
    for (const prompt of workerPrompts[name] ?? []) {
      if (prompt.kind !== 'approval') continue
      asks.push({
        key: `worker:approval:${prompt.requestId}`,
        kind: 'approval',
        approval: true,
        title: approvalTitle(prompt.toolName),
        detail: translate('ワーカー「{workerName}」', {
          workerName: prompt.workerName
        }),
        surface: 'worker',
        requestId: prompt.requestId,
        approvalPrompt: {
          requestId: prompt.requestId,
          toolName: prompt.toolName,
          summary: prompt.summary,
          detail: prompt.detail,
          ...(prompt.alwaysAllowLabel
            ? { alwaysAllowLabel: prompt.alwaysAllowLabel }
            : {})
        }
      })
    }
    for (const prompt of questions[name] ?? []) {
      asks.push({
        key: `home:question:${prompt.requestId}`,
        kind: 'question',
        approval: false,
        title: prompt.questions[0]?.question ?? translate('回答待ちです'),
        detail: translate('Home Chat'),
        surface: 'home',
        requestId: prompt.requestId,
        questionPrompt: prompt
      })
    }
    for (const [key, list] of Object.entries(chatQuestions)) {
      const [botName, chatId] = key.split('\n')
      if (botName !== name) continue
      const title =
        (chats[name] ?? []).find((chat) => chat.id === chatId)?.title ??
        translate('サイド会話')
      for (const prompt of list) {
        asks.push({
          key: `chat:question:${prompt.requestId}`,
          kind: 'question',
          approval: false,
          title: prompt.questions[0]?.question ?? translate('回答待ちです'),
          detail: title,
          surface: 'chat',
          requestId: prompt.requestId,
          questionPrompt: prompt
        })
      }
    }
    for (const [groupId, list] of Object.entries(groupQuestions)) {
      const groupName =
        groups.find((group) => group.id === groupId)?.name ?? translate('グループ')
      for (const prompt of list) {
        if (prompt.botName !== name) continue
        asks.push({
          key: `group:question:${prompt.requestId}`,
          kind: 'question',
          approval: false,
          title: prompt.questions[0]?.question ?? translate('回答待ちです'),
          detail: groupName,
          surface: 'group',
          requestId: prompt.requestId,
          questionPrompt: prompt
        })
      }
    }
    for (const prompt of workerPrompts[name] ?? []) {
      if (prompt.kind !== 'question') continue
      asks.push({
        key: `worker:question:${prompt.requestId}`,
        kind: 'question',
        approval: false,
        title: prompt.questions[0]?.question ?? translate('ワーカーの回答待ちです'),
        detail: translate('ワーカー「{workerName}」', {
          workerName: prompt.workerName
        }),
        surface: 'worker',
        requestId: prompt.requestId,
        questionPrompt: { requestId: prompt.requestId, questions: prompt.questions }
      })
    }
    const botFailure = failures[name]
    if (botFailure) {
      asks.push({
        key: `${name}:failure`,
        kind: 'failure',
        approval: false,
        title:
          botFailure.failure?.kind === 'usage_limit'
            ? translate('利用上限に達しました{value}', { value: botFailure.failure.resetsAt
                  ? translate('（{at} にリセット）', { at: formatResetAt(botFailure.failure.resetsAt) })
                  : '' })
            : botFailure.failure?.kind === 'not_authenticated'
              ? translate('ログインが必要です')
              : (botFailure.message.split('\n')[0] ?? translate('ターンが失敗しました'))
      })
    }
    if (!bot.loginStatus.loggedIn) {
      asks.push({
        key: `${name}:auth`,
        kind: 'auth',
        approval: false,
        title: translate('未ログイン — ログインすると Bot が使えるようになります')
      })
    }
    return asks
  }

  /**
   * The panel ask rows' actions: the SAME handlers the asking
   * surfaces use, picked by where the prompt was parked. There is no
   * panel-only resolution path (batch AR).
   */
  const panelAskActions: PanelAskActions = {
    onApproval: (ask, decision) => {
      if (!current || !ask.requestId) return
      // A group panel's asks belong to the room's members (batch
      // AU): the ask carries its bot, and resolution is the room's
      // own path — the scoped handlers the room view itself uses.
      if (ask.surface === 'group' && ask.botName)
        void handleScopedApproval(ask.botName, ask.requestId, decision)
      else if (ask.surface === 'home') void handleApproval(ask.requestId, decision)
      else if (ask.surface === 'worker')
        void handleWorkerApproval(current.name, ask.requestId, decision)
      else void handleScopedApproval(current.name, ask.requestId, decision)
    },
    onAnswer: (ask, answers) => {
      if (!current || !ask.requestId) return
      if (ask.surface === 'group' && ask.botName)
        void handleScopedAnswerQuestion(ask.botName, ask.requestId, answers)
      else if (ask.surface === 'home') void handleAnswerQuestion(ask.requestId, answers)
      else if (ask.surface === 'worker')
        void handleWorkerAnswerQuestion(current.name, ask.requestId, answers)
      else void handleScopedAnswerQuestion(current.name, ask.requestId, answers)
    },
    onDismiss: (ask) => {
      if (!current || !ask.requestId) return
      if (ask.surface === 'group' && ask.botName)
        void handleScopedDismissQuestion(ask.botName, ask.requestId)
      else if (ask.surface === 'home') void handleDismissQuestion(ask.requestId)
      else if (ask.surface === 'worker')
        void handleWorkerDismissQuestion(current.name, ask.requestId)
      else void handleScopedDismissQuestion(current.name, ask.requestId)
    },
    onLogin: () => void handleLogin()
  }

  /**
   * A group's delete (batch AU): one path for the room view, the
   * group panel's menu and the members dialog.
   */
  const handleDeleteGroup = (groupId: string): void => {
    void window.manta
      .deleteGroup(groupId)
      .then((list) => {
        setGroups(list)
        if (activeGroupId === groupId) setActiveGroupId(null)
        if (managingGroupId === groupId) setManagingGroupId(null)
      })
      .catch(() => {})
  }

  /**
   * The members dialog's save (batch AU, SW-12): ONE updateGroup
   * patch (name + members). A store refusal rejects, so the dialog
   * shows it on its error line and stays open.
   */
  const handleSaveGroupMembers = async (
    groupId: string,
    patch: { name: string; memberBotIds: string[] }
  ): Promise<void> => {
    setGroups(await window.manta.updateGroup(groupId, patch))
  }

  /** A member row's press (batch AU, SW-12): the member's home conversation. */
  const openMemberHome = (botId: string): void => {
    const bot = bots.find((entry) => entry.id === botId)
    if (!bot) return
    setSelected(bot.name)
    setActiveGroupId(null)
    openChat(bot.name, null)
  }

  const managingGroup = managingGroupId
    ? (groups.find((group) => group.id === managingGroupId) ?? null)
    : null

  /**
   * The group panel's asks (batch AU): the room's parked prompts
   * across ALL its members — panelAsksFor filters each bot's own
   * panel to that bot, but the room's panel is the members merged,
   * so each ask carries its bot (its detail line names it) and the
   * panel actions route by it.
   */
  const groupPanelAsks = (group: BotGroupSummary): PanelAsk[] => {
    const asks: PanelAsk[] = []
    for (const prompt of groupApprovals[group.id] ?? [])
      asks.push({
        key: `group:approval:${prompt.requestId}`,
        kind: 'approval',
        approval: true,
        title: translate('ツールの使用許可：{toolName}{value}', {
          toolName: prompt.toolName,
          value: ''
        }),
        detail: prompt.botName,
        surface: 'group',
        requestId: prompt.requestId,
        approvalPrompt: prompt,
        botName: prompt.botName
      })
    for (const prompt of groupQuestions[group.id] ?? [])
      asks.push({
        key: `group:question:${prompt.requestId}`,
        kind: 'question',
        approval: false,
        title: prompt.questions[0]?.question ?? translate('回答待ちです'),
        detail: prompt.botName,
        surface: 'group',
        requestId: prompt.requestId,
        questionPrompt: prompt,
        botName: prompt.botName
      })
    return asks
  }

  /** The owner's Create press on a bot proposal: the ordinary creation path, then the streamlined login when it named no account. */
  const handleCreateProposal = async (entry: NeedEntry): Promise<void> => {
    if (!entry.proposalId) return
    const proposal = proposals.find((entryProposal) => entryProposal.id === entry.proposalId)
    try {
      const bot = await window.manta.createProposalBot(entry.proposalId)
      // Select first, refresh second (batch W): refresh() is a full
      // reload whose per-bot loads take seconds, and its selection
      // keeper preserves a selection that exists in the fresh list —
      // waiting for it left the owner staring at the old bot (the
      // capture-batchI I-3 failure).
      setSelected(bot.name)
      await refresh()
      toast.success(translate('Bot「{name}」を作成しました', { name: bot.name }))
      if (proposal && proposal.account === null) {
        const target: LoginTarget = { provider: bot.agent, name: bot.account }
        beginLoginRun(target)
        try {
          await window.manta.startLogin(bot.name)
        } catch (err) {
          failLoginRun(target, err instanceof Error ? err.message : String(err))
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  /** The owner's dismiss on a bot proposal: record it; nothing is created. */
  const handleDismissProposal = async (entry: NeedEntry): Promise<void> => {
    if (!entry.proposalId) return
    try {
      await window.manta.dismissProposal(entry.proposalId)
      setProposals((prev) =>
        prev.map((proposal) =>
          proposal.id === entry.proposalId
            ? { ...proposal, status: 'dismissed' as const }
            : proposal
        )
      )
      toast.success(translate('Bot の提案を却下しました'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * A bot's settings in the host the click lives in (batch AD;
   * Orca's openBotSettings in bot-settings-open.ts): while the
   * settings view shows, the shell's per-bot page; anywhere else,
   * the bot's own panel place — selecting the bot and opening its
   * panel first when needed.
   */
  const openBotSettings = (botName: string, page?: BotSettingsPageId): void => {
    if (view === 'settings') {
      setSettingsPage(`bot:${botName}`)
      setShellSettingsPlace({ bot: botName, page: page ?? null })
      return
    }
    if (botName !== selected) setSelected(botName)
    setPanelOpen(botName, true)
    setPanelTab('activity')
    setPanelPlace('settings')
    setPanelSettingsPlace({ bot: botName, page: page ?? null })
  }

  /**
   * The memory rows' landings (batch AS): the receipt's open-memory
   * action goes to the settings memory page's facts tab; the tidy-up
   * review's open-history action goes to the same page's history tab.
   */
  const openMemoryFacts = (botName: string): void => {
    setMemoryTab('facts')
    openBotSettings(botName, 'memory')
  }

  const openMemoryHistory = (botName: string): void => {
    setMemoryTab('history')
    openBotSettings(botName, 'memory')
  }

  /** Leave the panel's settings place; focus returns to the gear (Orca's focusGearAfterClose). */
  const exitPanelSettings = (): void => {
    setPanelPlace('home')
    setPanelSettingsPlace((prev) => ({ bot: prev.bot, page: null }))
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-bot-panel-gear]')?.focus()
    })
  }

  /** Open or close a bot's right panel, remembered per bot (Orca's panel memory). */
  const setPanelOpen = (botName: string, open: boolean): void => {
    setPanelClosed((prev) => {
      const next = open
        ? prev.filter((name) => name !== botName)
        : prev.includes(botName)
          ? prev
          : [...prev, botName]
      try {
        window.localStorage.setItem('manta.bots.panelClosed', JSON.stringify(next))
      } catch {
        // The panel state is a convenience; the toggle still applies.
      }
      return next
    })
  }

  /** A panel worker row's jump: scroll its card in the transcript into view. */
  const handleOpenDispatch = (dispatchId: string): void => {
    // A dispatch with a persistent worker opens the worker's own
    // conversation (batch AF; Orca's primary entry). Legacy one-shot
    // dispatches have no worker to talk to — the card is the record,
    // so the row keeps the scroll-to-card behavior.
    const botName = selectedRef.current
    const dispatch = botName
      ? (dispatches[botName] ?? []).find((entry) => entry.id === dispatchId)
      : undefined
    if (botName && dispatch?.workerId) {
      openWorker(botName, dispatch.workerId)
      return
    }
    followRef.current = true
    setShowJump(false)
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-dispatch-id="${dispatchId}"]`)
        ?.scrollIntoView({ block: 'center' })
    })
  }

  const currentMemory = current ? memory[current.name] : undefined
  const currentUpkeep = current ? upkeep[current.name] : undefined

  const currentQuestion = currentQuestions[0] ?? null

  /** The current bot's parked worker prompts, split by kind. */
  const currentWorkerPrompts = current ? (workerPrompts[current.name] ?? []) : []
  const currentWorkerApprovals = currentWorkerPrompts.filter(
    (prompt) => prompt.kind === 'approval'
  )
  const currentWorkerQuestion = currentWorkerPrompts.find(
    (prompt) => prompt.kind === 'question'
  )
  /** The composer slot's question: the bot's own first, then a worker's. */
  const currentWorkerQuestionPending: PendingQuestion | null =
    currentWorkerQuestion && currentWorkerQuestion.kind === 'question'
      ? {
          requestId: currentWorkerQuestion.requestId,
          questions: currentWorkerQuestion.questions
        }
      : null
  /** The current conversation's permission choice (composer override, else the record). */
  const currentPermissionChoice: PermissionChoice = current
    ? (composerChoices[current.name] ?? current.permissionMode)
    : 'own'

  /** One settings-shell nav row (Orca's SettingsSidebar item anatomy). */
  const settingsNavItem = (
    page: string,
    icon: React.ReactNode,
    label: string,
    onNavigate?: () => void
  ): React.JSX.Element => {
    // The settings search (batch R): a row outside the query hides.
    const query = settingsQuery.trim()
    if (query && !label.toLowerCase().includes(query.toLowerCase())) {
      return <span key={page} className="hidden" />
    }
    return (
    <button
      key={page}
      type="button"
      onClick={() => {
        onNavigate?.()
        setSettingsPage(page)
      }}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px]',
        settingsPage === page
          ? 'bg-worktree-sidebar-accent font-medium text-foreground ring-1 ring-worktree-sidebar-ring/25'
          : 'text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground'
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
    )
  }

  /**
   * The fixed keybindings (batch R; Orca's §24 set): Cmd+, opens
   * Settings, Cmd+B toggles the left sidebar, `a` toggles the right
   * Bot panel, and Cmd+= / Cmd+- / Cmd+0 step the window zoom. The
   * bare `a` never fires while the owner is typing.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target?.isContentEditable ?? false)
      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key === 'Tab' &&
        view === 'chat'
      ) {
        // Conversation-tab cycling (batch AG, AE #10): Ctrl+Tab /
        // Ctrl+Shift+Tab walk the selected bot's strip in strip
        // order, wrapping at the ends — composer focus included,
        // so the key is claimed before anything else sees it.
        const botName = selectedRef.current
        if (!botName) return
        event.preventDefault()
        activateTab(
          botName,
          cycleConversationTab(
            openTabsRef.current[botName] ?? [],
            activeTabRef.current,
            event.shiftKey ? -1 : 1
          )
        )
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        setView('settings')
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault()
        setSidebarHidden((hidden) => !hidden)
        return
      }
      if ((event.metaKey || event.ctrlKey) && (event.key === '=' || event.key === '+')) {
        event.preventDefault()
        void window.manta.zoomIn()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key === '-') {
        event.preventDefault()
        void window.manta.zoomOut()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key === '0') {
        event.preventDefault()
        void window.manta.zoomReset()
        return
      }
      if (!typing && !event.metaKey && !event.ctrlKey && event.key === 'a' && current) {
        setPanelOpen(current.name, panelClosed.includes(current.name))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.name, panelClosed, view])

  /**
   * The transcript with tool runs folded (batch F): consecutive tool
   * rows of 3+ collapse into one ToolRun node; shorter runs stay
   * individual rows, the way Orca's transcript treats them.
   */
  type TranscriptItem = ChatItem | { kind: 'toolrun'; items: ToolItem[] }
  const transcriptItems: TranscriptItem[] = []
  {
    // The turn activity display (batch R): 'full' folds runs of 3+
    // as always; 'compact' folds every run into its one summary
    // line; 'hidden' leaves tool rows out of the transcript.
    const foldAt =
      chatBehavior.turnActivityDisplay === 'compact'
        ? 1
        : chatBehavior.turnActivityDisplay === 'hidden'
          ? Number.POSITIVE_INFINITY
          : 3
    let run: ToolItem[] = []
    const flushRun = (): void => {
      if (chatBehavior.turnActivityDisplay === 'hidden') {
        run = []
        return
      }
      if (run.length >= foldAt) {
        transcriptItems.push({ kind: 'toolrun', items: run })
      } else {
        for (const toolItem of run) transcriptItems.push(toolItem)
      }
      run = []
    }
    for (const item of currentMessages) {
      if (item.kind === 'tool') {
        run.push(item)
      } else {
        flushRun()
        transcriptItems.push(item)
      }
    }
    flushRun()
  }

  /**
   * Batch BB (AZ-F1): the usage-limit dock's trigger — the home
   * conversation's live failure record is a usage-limit stop. While
   * the dock shows, the transcript suppresses that stop's own notice
   * row (the last system row carrying the same failure), Orca's rule;
   * older stops keep their rows as history.
   */
  const limitDockEntry =
    current && activeTab === 'main'
      ? failures[current.name]
      : undefined
  const limitDockFailure =
    limitDockEntry?.failure?.kind === 'usage_limit'
      ? limitDockEntry
      : undefined
  let dockSuppressedIndex = -1
  if (limitDockFailure) {
    for (let i = transcriptItems.length - 1; i >= 0; i--) {
      const item = transcriptItems[i]
      if (
        item.kind === 'message' &&
        item.role === 'system' &&
        item.failure?.kind === 'usage_limit' &&
        item.text === limitDockFailure.message
      ) {
        dockSuppressedIndex = i
        break
      }
    }
  }

  /**
   * Batch BB (AZ-F2): the worker dock's data — the bot's workers as
   * dock views (a parked prompt makes a worker ask), grouped into
   * the open conversation's roster and the elsewhere rows.
   */
  const currentWorkerViews: WorkerDockWorkerView[] = current
    ? (workersByBot[current.name] ?? [])
        .filter((worker) => worker.status !== 'discarded')
        .map((worker) => {
          const prompts = (workerPrompts[current.name] ?? []).filter(
            (prompt) => prompt.workerId === worker.id
          )
          const first = prompts[0]
          return {
            id: worker.id,
            workerName: worker.workerName,
            projectName: worker.projectName,
            status: worker.status,
            chat: worker.chat,
            lastTaskStatus: worker.lastTask?.status,
            lastTaskText: worker.lastTask?.task,
            queuedBriefs: worker.queuedBriefs?.length ?? 0,
            ask: prompts.length > 0,
            askLabel: first
              ? first.kind === 'approval'
                ? first.summary
                : first.questions[0]?.question
              : undefined,
            updatedAt: worker.updatedAt
          }
        })
    : []
  const currentDockKey =
    activeTab === 'main'
      ? 'home'
      : activeTab.kind === 'chat'
        ? `chat:${activeTab.id}`
        : activeTab.kind === 'group'
          ? `group:${activeTab.id}`
          : `worker:${activeTab.id}`
  const currentDockGroups = current
    ? workerDockGroups(currentWorkerViews, currentDockKey, {
        chatIds: new Set((chats[current.name] ?? []).map((chat) => chat.id)),
        groupIds: new Set(
          groups
            .filter((group) => group.memberBotIds.includes(current.id))
            .map((group) => group.id)
        ),
        scheduleIds: new Set(
          (schedules[current.name] ?? []).map((schedule) => schedule.id)
        ),
        workerIds: new Set(
          (workersByBot[current.name] ?? []).map((worker) => worker.id)
        )
      })
    : { own: [], elsewhere: [] }
  const elsewhereDockRows = current
    ? currentDockGroups.elsewhere.map((group) => {
        if (group.key === 'home') {
          return { ...group, title: translate('ホーム会話'), openable: true }
        }
        if (group.key.startsWith('chat:')) {
          const chat = (chats[current.name] ?? []).find(
            (entry) => entry.id === group.key.slice('chat:'.length)
          )
          return {
            ...group,
            title: chat?.title ?? translate('無題のチャット'),
            openable: true
          }
        }
        if (group.key.startsWith('group:')) {
          const entry = groups.find(
            (candidate) => candidate.id === group.key.slice('group:'.length)
          )
          return { ...group, title: entry?.name ?? group.key, openable: !!entry }
        }
        if (group.key.startsWith('worker:')) {
          const worker = (workersByBot[current.name] ?? []).find(
            (entry) => entry.id === group.key.slice('worker:'.length)
          )
          return {
            ...group,
            title: worker
              ? `${translate('ワーカー「')}${worker.workerName}${translate('」')}`
              : group.key,
            openable: !!worker
          }
        }
        if (group.key.startsWith('schedule:')) {
          const schedule = (schedules[current.name] ?? []).find(
            (entry) => entry.id === group.key.slice('schedule:'.length)
          )
          return {
            ...group,
            title: schedule?.name ?? translate('スケジュール'),
            openable: false
          }
        }
        return { ...group, title: group.key, openable: false }
      })
    : []
  const openElsewhereDockRow = (key: string): void => {
    if (!current) return
    if (key === 'home') {
      openChat(current.name, null)
    } else if (key.startsWith('chat:')) {
      openChat(current.name, key.slice('chat:'.length))
    } else if (key.startsWith('group:')) {
      openGroup(key.slice('group:'.length))
    } else if (key.startsWith('worker:')) {
      openWorker(current.name, key.slice('worker:'.length))
    }
    setWorkerDockOpen((prev) => ({ ...prev, [current.name]: false }))
  }

  /**
   * Find in the main conversation (batch R): matches run over the
   * folded transcript's text, in row order; the hook is enabled only
   * while the main transcript is the frontmost surface (a side chat
   * or a group room answers Cmd+F with its own bar instead).
   */
  const mainFind = useFindInChat(
    transcriptItems.map((item) =>
      item.kind === 'toolrun'
        ? item.items.map((tool) => `${tool.tool} ${tool.summary}`).join('\n')
        : item.kind === 'tool'
          ? `${item.tool} ${item.summary}`
          : item.kind === 'worker'
            ? (dispatchById.get(item.dispatchId)?.task ?? '')
            : item.text
    ),
    view === 'chat' && !activeGroup && !currentChat
  )

  /**
   * The 新着 divider (batch R): the first transcript row past the
   * point the owner last saw this bot. The seen point is recorded
   * in transcript rows when the owner leaves the bot (the switch
   * effect below) and cleared while they read (sending marks the
   * conversation read). Session-local by design.
   */
  if (current) {
    transcriptLengthRef.current[current.name] = transcriptItems.length
  }
  const newDividerIndex = ((): number => {
    if (!chatBehavior.markNewMessages || !current) return -1
    const seen = lastReadRef.current[current.name]
    if (seen === undefined || seen <= 0 || seen >= transcriptItems.length) return -1
    return seen
  })()

  /**
   * The selected bot's settings, one implementation for two hosts
   * (batch AD; Orca's BotSettingsView in bot-settings-open.ts): the
   * settings shell's per-bot page and the right Bot panel's settings
   * place render this same content. The parameter is named
   * `current` so the body — written against the selected bot —
   * reads unchanged in both hosts.
   */
  /**
   * The bot settings view (batch AL) — Orca's BotSettingsView shape:
   * one drill-in view in two hosts (the panel's settings place and
   * the settings shell's bot page). The root is the bot card plus
   * inset groups of rows; a row with a chevron opens its subpage,
   * the crumb's back chevron returns (to the root, then out of the
   * panel place). Every setting the flat list hosted lives on one of
   * the pages or the root — see BENCHMARK §37 for the mapping.
   */
  const renderBotSettingsView = (
    current: BotSummary,
    host: 'panel' | 'page'
  ): React.JSX.Element => {
    const place = host === 'panel' ? panelSettingsPlace : shellSettingsPlace
    const page: BotSettingsPageId | null =
      place.bot === current.name ? place.page : null
    const setPlace = host === 'panel' ? setPanelSettingsPlace : setShellSettingsPlace
    const open = (next: BotSettingsPageId): void => {
      lastSettingsPageRef.current = next
      setPlace({ bot: current.name, page: next })
    }
    const goRoot = (): void => setPlace({ bot: current.name, page: null })
    const exit = (): void => {
      if (host === 'panel') exitPanelSettings()
    }
    const back = page ? goRoot : exit
    const applyUpdated = (updated: BotSummary): void =>
      setBots((prev) =>
        prev.map((entry) => (entry.name === updated.name ? updated : entry))
      )
    const scrollKey = `${host}:${current.name}`
    const blockPad = host === 'panel' ? 'px-3 py-1.5' : 'py-1.5'

    const agentPage = (
      <SettingsInsetGroup
        foot={translate('この Bot の名前、モデル、エフォート、アカウント、一時停止などの基本設定です。')}
      >
      <SettingsInsetRow
        title={translate('モデル')}
        detail={translate('次にエージェントを起動するときから適用されます（デフォルト＝エージェント標準）')}
        wrapDetail
        end={(<>
        <FormSelect
          className="w-44"
          value={settingsModel}
          onValueChange={setSettingsModel}
          options={[
            { value: '', label: translate('デフォルト（エージェント標準）') },
            ...(catalogs[current.name]?.models ?? []).map((model) => ({
              value: model.id,
              label: model.label
            })),
            ...(settingsModel &&
            !(catalogs[current.name]?.models ?? []).some(
              (model) => model.id === settingsModel
            )
              ? [{ value: settingsModel, label: settingsModel }]
              : [])
          ]}
        />
        <Button
          size="xs"
          variant="secondary"
          onClick={() => void handleSaveModel()}
          disabled={settingsModel.trim() === (current.model ?? '')}
        >
          {translate('保存')}</Button>
        </>)}
      />
      {catalogs[current.name]?.modelFallback && (
        <div className="mx-3 my-2 rounded-md bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive">
          {translate('保存されているモデル「')}{catalogs[current.name]?.modelFallback?.stored}
          {translate('」はこのアカウントでは使えません。実行時は既定のモデル')}{catalogs[current.name]?.modelFallback?.using
            ? translate('（{using}）', { using: catalogs[current.name]?.modelFallback?.using ?? '' })
            : ''}
          {translate('に自動で切り替わります。上のモデルを選び直すと解消します。')}</div>
      )}
      <SettingsInsetRow
        title={translate('エフォート')}
        detail={translate('推論の深さです。次にエージェントを起動するときから適用されます（デフォルト＝モデルの標準）')}
        wrapDetail
        end={(<>
        {(catalogs[current.name]?.efforts ?? []).length > 0 ||
        settingsEffort ? (
          <>
            <FormSelect
              className="w-44"
              value={settingsEffort}
              onValueChange={setSettingsEffort}
              options={[
                { value: '', label: translate('デフォルト（モデルの標準）') },
                ...(catalogs[current.name]?.efforts ?? []).map(
                  (effort) => ({
                    value: effort.value,
                    label: effort.label
                  })
                ),
                ...(settingsEffort &&
                !(catalogs[current.name]?.efforts ?? []).some(
                  (effort) => effort.value === settingsEffort
                )
                  ? [{ value: settingsEffort, label: settingsEffort }]
                  : [])
              ]}
            />
            <Button
              size="xs"
              variant="secondary"
              onClick={() => void handleSaveEffort()}
              disabled={settingsEffort === (current.effort ?? '')}
            >
              {translate('保存')}</Button>
          </>
        ) : (
          <span className="text-[13px] text-muted-foreground">
            {translate('このエージェントはエフォート設定を持ちません')}</span>
        )}
        </>)}
      />
      <SettingsInsetRow title={translate('アカウント')} detail={translate('この Bot が使うログイン')} end={(<>
        <FormSelect
          className="w-44"
          value={current.account}
          onValueChange={(value) => void handleSetAccount(value)}
          options={[
            ...currentAccounts.map((account) => ({
              value: account.name,
              label: account.displayName ?? account.name
            })),
            ...(currentAccounts.some((a) => a.name === current.account)
              ? []
              : [
                  {
                    value: current.account,
                    label: accountLabel(current.agent, current.account)
                  }
                ])
          ]}
        />
        </>)}
      />
      </SettingsInsetGroup>
    )

    const projectGroup = (
      <SettingsInsetGroup
        title={translate('Project')}
        foot={translate('ワーカーの作業先フォルダです。Bot 本体はプロジェクトには入らず、作業は常にワーカーが行います。')}
      >
        <div className={blockPad}>
      {current.projects.map((project) => (
        <Fragment key={project.path}>
          <SettingsRow
            label={project.name}
            description={`${project.kind === 'git' ? 'Git' : translate('フォルダ')} · ${project.path}${current.defaultProject === project.path ? translate(' · 既定') : ''}`}
          >
            {current.defaultProject !== project.path && (
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => void handleSetDefaultProject(project.path)}
              >
                {translate('既定にする')}</Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => void handleRemoveProject(project.path)}
            >
              {translate('削除')}</Button>
          </SettingsRow>
          <ProjectDisplayEditor
            project={project}
            onSave={(patch) =>
              void handleSaveProjectDisplay(project.path, patch)
            }
          />
          <ProjectEnvEditor
            project={project}
            onSave={(env, secrets) =>
              handleSaveProjectEnv(project.path, env, secrets)
            }
          />
        </Fragment>
      ))}
      <SettingsRow label={translate('追加')}>
        <Input
          className="w-64"
          value={projectPath}
          onChange={(e) => setProjectPath(e.target.value)}
          placeholder="/Users/you/src/project"
        />
        <Button
          size="xs"
          variant="secondary"
          onClick={() => void handleAddProject()}
          disabled={!projectPath.trim()}
        >
          {translate('プロジェクトを追加')}</Button>
      </SettingsRow>
        </div>
      </SettingsInsetGroup>
    )

    const workersPage = (
      <SettingsInsetGroup
        foot={translate('ワーカーは Bot と別のエージェント・アカウントで動けます。Git リポジトリでは常に新しいワークツリーで作業し、フォルダではそのまま作業します。Ask のワーカーは、承認や質問が必要になると所有者に届けて回答を待ちます（待ち時間はそのタスクの実行時間内まで）。Auto はエージェント側のレビューが判断します。')}
      >
        <div className={blockPad}>
      {current.workers.map((worker) => (
        <SettingsRow
          key={worker.name}
          label={worker.name}
          description={`${agentLabel(worker.agent)} · ${accountLabel(worker.agent, worker.account)} · ${PERMISSION_MODE_LABELS[worker.permissionMode]} · ${placementLabel(worker.placement)}${worker.model ? ` · ${workerModelLabel(worker)}` : ''}`}
        >
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => void handleRemoveWorker(worker.name)}
          >
            {translate('削除')}</Button>
        </SettingsRow>
      ))}
      <div data-settings-row="" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Input
            className="flex-1"
            value={workerName}
            onChange={(e) => setWorkerName(e.target.value)}
            placeholder={translate('ワーカー名')}
          />
          <FormSelect
            value={workerAgent}
            onValueChange={(value) => setWorkerAgent(value as AgentKind)}
            options={AGENT_KINDS.map((kind) => ({
              value: kind,
              label: agentLabel(kind)
            }))}
          />
          <FormSelect
            value={effectiveWorkerAccount}
            onValueChange={setWorkerAccount}
            options={workerAccounts.map((account) => ({
              value: account.name,
              label: account.name
            }))}
          />
        </div>
        <div className="flex items-center gap-2">
          <Input
            className="flex-1"
            value={workerModel}
            onChange={(e) => setWorkerModel(e.target.value)}
            placeholder={translate('モデル（任意）')}
          />
          <FormSelect
            value={workerPermission}
            onValueChange={(value) =>
              setWorkerPermission(value as PermissionMode)
            }
            options={supportedPermissionModes(workerAgent).map(
              (mode) => ({
                value: mode,
                label: PERMISSION_MODE_LABELS[mode]
              })
            )}
          />
          <FormSelect
            value={workerPlacement}
            onValueChange={(value) =>
              setWorkerPlacement(value as WorkerPlacement)
            }
            options={[
              { value: 'new-top-level', label: translate('ワークツリー（ホスト管理）') },
              { value: 'new-child', label: translate('ボットホーム配下にワークツリー') },
              { value: 'current', label: translate('そのフォルダで実行') }
            ]}
          />
          <Button
            size="xs"
            variant="secondary"
            onClick={() => void handleAddWorker()}
            disabled={!workerName.trim() || !effectiveWorkerAccount}
          >
            {translate('ワーカーを追加')}</Button>
        </div>
      </div>
        </div>
      </SettingsInsetGroup>
    )

    const schedulesPage = (
      <SettingsInsetGroup
        foot={translate('時刻になると、その Bot の専用スレッドでプロンプトが実行されます（チャット本体には入りません）。一時停止中の Bot では実行されずスキップが記録されます。アプリを閉じていた間に過ぎた分は、猶予（既定12時間）以内なら最新の1回だけ実行し、それより古い分はスキップとして記録されます。')}
      >
        <div className={blockPad}>
      {schedActionError && (
        <div className="px-3 pb-1 text-[13px] text-destructive">
          {schedActionError}
        </div>
      )}
      {currentSchedules.map((schedule) => (
        <div key={schedule.id} className="flex flex-col">
          <SettingsRow
            label={schedule.name}
            description={translate('{value}{value2}{value3} · 前回：{value4} · 次回：{value5} · {prompt}', { value: scheduleTriggerLabel(schedule.trigger), value2: schedule.timezone ? ` · ${schedule.timezone}` : '', value3: scheduleOriginLabel(schedule) ? ` · ${scheduleOriginLabel(schedule)}` : '', value4: schedule.lastRunAt ? `${formatDateTime(schedule.lastRunAt)}（${scheduleStatusLabel(schedule)}）` : translate('未実行'), value5: schedule.enabled && schedule.nextRunAt ? formatDateTime(schedule.nextRunAt) : '—', prompt: schedule.prompt })}
          >
            <Switch
              checked={schedule.enabled}
              onCheckedChange={() => void handleToggleSchedule(schedule.id)}
              aria-label={translate('スケジュールの有効・無効')}
            />
            {schedule.lastRunStatus === 'running' ? (
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => void handleCancelScheduleRun(schedule.id)}
              >
                {translate('実行を取り消し')}</Button>
            ) : (
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => void handleRunScheduleNow(schedule.id)}
              >
                {translate('今すぐ実行')}</Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => void handleToggleScheduleHistory(schedule.id)}
            >
              {translate('履歴')}</Button>
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => openScheduleEdit(schedule)}
            >
              {translate('編集')}</Button>
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => void handleRemoveSchedule(schedule.id)}
            >
              {translate('削除')}</Button>
          </SettingsRow>
          {schedHistoryFor === schedule.id && (
            <div className="flex flex-col gap-1 px-3 pb-2">
              {schedRuns.length === 0 && (
                <span className="text-[13px] text-muted-foreground">
                  {translate('まだ実行履歴がありません。')}</span>
              )}
              {schedRuns.map((run, index) => (
                <div key={index} className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-[13px] text-foreground">
                    {run.status === 'corrupt' ? (
                      <span className="text-muted-foreground">
                        {run.detail}
                      </span>
                    ) : (
                      <>
                        <span>{formatDateTime(run.firedAt)}</span>
                        <span className="text-muted-foreground">
                          {run.status === 'done'
                            ? translate('完了')
                            : run.status === 'failed'
                              ? translate('失敗')
                              : run.status === 'cancelled'
                                ? translate('取り消し')
                                : run.status === 'skipped-paused'
                                  ? translate('一時停止のためスキップ')
                                  : translate('アプリ停止中に経過')}
                        </span>
                      </>
                    )}
                    {run.threadId && (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() =>
                          void handleToggleThreadView(run.threadId as string)
                        }
                      >
                        {translate('会話を見る')}</Button>
                    )}
                    {run.status !== 'corrupt' && (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() =>
                          void handleRunScheduleNow(schedule.id)
                        }
                        title={translate('この自動実行をもう一度、いま実行します')}
                      >
                        {translate('再実行')}</Button>
                    )}
                  </div>
                  {run.threadId &&
                    threadView?.threadId === run.threadId && (
                      <div className="flex flex-col gap-2 rounded-md border border-border p-2">
                        {threadView.messages.map((message, mi) =>
                          message.role === 'assistant' ? (
                            <div key={mi} className="text-[13px]">
                              <MarkdownMessage text={message.text} />
                            </div>
                          ) : (
                            <div
                              key={mi}
                              className="text-[13px] text-muted-foreground"
                            >
                              {message.role === 'tool'
                                ? translate('ツール： {text}', { text: message.text })
                                : message.text}
                            </div>
                          )
                        )}
                        {threadView.messages.length === 0 && (
                          <span className="text-[13px] text-muted-foreground">
                            {translate('記録がありません。')}</span>
                        )}
                      </div>
                    )}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      <div data-settings-row="" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Input
            className="flex-1"
            value={schedName}
            onChange={(e) => setSchedName(e.target.value)}
            placeholder={translate('スケジュールの名前')}
          />
          <FormSelect
            value={schedKind}
            onValueChange={(value) =>
              setSchedKind(value as ScheduleTrigger['kind'])
            }
            options={[
              { value: 'interval', label: translate('間隔') },
              { value: 'daily', label: translate('毎日') },
              { value: 'weekdays', label: translate('平日') },
              { value: 'weekly', label: translate('毎週') },
              { value: 'once', label: translate('一回限り') },
              { value: 'custom', label: translate('式') }
            ]}
          />
          {schedKind === 'interval' && (
            <>
              <Input
                className="w-20"
                value={schedInterval}
                onChange={(e) => setSchedInterval(e.target.value)}
                placeholder={translate('分')}
                inputMode="numeric"
              />
              <span className="text-[13px] text-foreground">{translate('分ごと')}</span>
            </>
          )}
          {(schedKind === 'daily' ||
            schedKind === 'weekdays' ||
            schedKind === 'weekly') && (
            <Input
              className="w-28"
              type="time"
              value={schedTime}
              onChange={(e) => setSchedTime(e.target.value)}
            />
          )}
          {schedKind === 'custom' && (
            <Input
              className="w-64"
              value={schedExpression}
              onChange={(e) => setSchedExpression(e.target.value)}
              placeholder={translate('30 9 * * * または FREQ=DAILY;BYHOUR=9;BYMINUTE=30')}
            />
          )}
          {(schedKind === 'daily' ||
            schedKind === 'weekdays' ||
            schedKind === 'weekly' ||
            schedKind === 'custom') && (
            <Input
              className="w-40"
              value={schedTimezone}
              onChange={(e) => setSchedTimezone(e.target.value)}
              placeholder={translate('Asia/Tokyo（任意）')}
            />
          )}
          {schedKind === 'weekly' && (
            <FormSelect
              value={schedDay}
              onValueChange={setSchedDay}
              options={weekdayLabels().map((label, day) => ({
                value: String(day),
                label: translate('{label}曜', { label: label })
              }))}
            />
          )}
          {schedKind === 'once' && (
            <Input
              className="w-52"
              type="datetime-local"
              value={schedOnceAt}
              onChange={(e) => setSchedOnceAt(e.target.value)}
            />
          )}
        </div>
        <div className="flex items-center gap-2">
          <Input
            className="flex-1"
            value={schedPrompt}
            onChange={(e) => setSchedPrompt(e.target.value)}
            placeholder={translate('実行するプロンプト')}
          />
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => void handlePrecheckSchedule()}
            disabled={!schedName.trim() || !schedPrompt.trim()}
          >
            {translate('検証')}</Button>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => void handleAddSchedule()}
            disabled={!schedName.trim() || !schedPrompt.trim()}
          >
            {translate('スケジュールを追加')}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FormSelect
            size="sm"
            value={schedModel}
            onValueChange={setSchedModel}
            options={schedModelOptions}
            title={translate('このスケジュールの実行に使うモデル')}
          />
          <Input
            className="min-w-48 flex-1"
            value={schedExtraArgs}
            onChange={(e) => setSchedExtraArgs(e.target.value)}
            placeholder={translate('追加のエージェント引数（任意）')}
            aria-label={translate('追加のエージェント引数')}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-foreground">
            {translate('取りこぼしの猶予')}</span>
          <Input
            className="w-24"
            value={schedGrace}
            onChange={(e) => setSchedGrace(e.target.value)}
            placeholder="720"
            inputMode="numeric"
            aria-label={translate('取りこぼしの猶予（分）')}
          />
          <span className="text-[13px] text-muted-foreground">
            {translate('分（空欄 = 720 分）')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-foreground">
            {translate('結果の届け先')}</span>
          <FormSelect
            size="sm"
            value={schedResultsTo}
            onValueChange={(value) => setSchedResultsTo(value as 'chat' | 'none')}
            options={[
              { value: 'chat', label: translate('チャットに届ける') },
              { value: 'none', label: translate('届けない') }
            ]}
            title={translate('実行結果をこの Bot のメインチャットに届けるか')}
          />
        </div>
        {schedPrecheck && (
          <div className="text-[13px] text-muted-foreground">
            {schedPrecheck.ok
              ? translate('検証 OK：次回は {value}', { value: schedPrecheck.nextRunAt ? formatDateTime(schedPrecheck.nextRunAt) : translate('（なし）') })
              : translate('検証エラー：{error}', { error: schedPrecheck.error })}
          </div>
        )}
      </div>
      <Dialog
        open={schedEditingId !== null}
        onOpenChange={(open) => {
          if (!open) resetScheduleForm()
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{translate('スケジュールを編集')}</DialogTitle>
            <DialogDescription>
              {translate('実行中の状態や履歴はそのままに、定義だけを書き換えます。')}</DialogDescription>
          </DialogHeader>
          <ScheduleFormFields
            name={schedName}
            prompt={schedPrompt}
            kind={schedKind}
            interval={schedInterval}
            time={schedTime}
            day={schedDay}
            onceAt={schedOnceAt}
            expression={schedExpression}
            timezone={schedTimezone}
            model={schedModel}
            extraArgs={schedExtraArgs}
            grace={schedGrace}
            resultsTo={schedResultsTo}
            modelOptions={schedModelOptions}
            precheck={schedPrecheck}
            onName={setSchedName}
            onPrompt={setSchedPrompt}
            onKind={setSchedKind}
            onInterval={setSchedInterval}
            onTime={setSchedTime}
            onDay={setSchedDay}
            onOnceAt={setSchedOnceAt}
            onExpression={setSchedExpression}
            onTimezone={setSchedTimezone}
            onModel={setSchedModel}
            onExtraArgs={setSchedExtraArgs}
            onGrace={setSchedGrace}
            onResultsTo={setSchedResultsTo}
            onPrecheck={() => void handlePrecheckSchedule()}
            onSubmit={() => void handleSaveScheduleEdit()}
            submitLabel={translate('保存')}
          />
        </DialogContent>
      </Dialog>
        </div>
      </SettingsInsetGroup>
    )

    const permissionsPage = (
      <SettingsInsetGroup
        foot={translate('新しいセッションの開始時の権限です。それ以上の操作はセッション内で確認されます。変更は次のターンから反映されます（実行中のターンは開始時のモードのまま終わります）。コンポーザーでこの会話だけのモードを選んだ場合、その会話はここでの変更の影響を受けません。')}
      >
      {(['own', ...supportedPermissionModes(current.agent)] as PermissionChoice[]).map(
        (choice) => {
          const active = current.permissionMode === choice
          const Icon =
            choice === 'own'
              ? Settings
              : PERMISSION_MODE_ICONS[choice as PermissionMode]
          return (
            <SettingsInsetRow
              key={choice}
              title={
                choice === 'own'
                  ? translate('チャットの既定と同じ')
                  : PERMISSION_MODE_LABELS[choice as PermissionMode]
              }
              detail={
                choice === 'own'
                  ? translate('この Bot はチャットの既定（現在：{value}）に従います', { value: permissionChoiceLabel(chatPermission, current.agent) })
                  : permissionModeDescriptions()[choice as PermissionMode]
              }
              wrapDetail
              end={(<>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={
                  choice === 'own'
                    ? translate('チャットの既定と同じ')
                    : PERMISSION_MODE_LABELS[choice as PermissionMode]
                }
                onClick={() => void handleSetBotPermission(choice)}
                className={cn(
                  'flex size-7 items-center justify-center rounded-full border',
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:bg-foreground/5',
                  choice === 'full-access' &&
                    !active &&
                    'text-destructive'
                )}
              >
                <Icon className="size-3.5" />
              </button>
              </>)}
            />
          )
        }
      )}
      <SettingsInsetRow
        title={translate('チャットの既定')}
        detail={translate('アプリ全体の既定です。「チャットの既定と同じ」を選んだ Bot と会話に影響します')}
        wrapDetail
        end={(<>
        <FormSelect
          value={chatPermission}
          onValueChange={(value) =>
            void handleSetChatPermission(value as PermissionChoice)
          }
          options={[
            { value: 'own', label: translate('エージェント自身の設定') },
            ...PERMISSION_MODES.map((mode) => ({
              value: mode,
              label: PERMISSION_MODE_LABELS[mode]
            }))
          ]}
        />
        </>)}
      />
      {currentRules.map((rule, index) => (
        <SettingsInsetRow
          key={index}
          title={rule.toolName}
          detail={rule.ruleContent ?? translate('このツールのすべて')}
          end={(<>
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => void handleRevokeRule(index)}
          >
            {translate('取り消す')}</Button>
          </>)}
        />
      ))}
      {currentRules.length === 0 && (
        <SettingsInsetRow
          title={translate('常に許可')}
          detail={translate('まだありません。承認カードの「常に許可」で追加されます')}
          muted
        />
      )}
      </SettingsInsetGroup>
    )

    const notificationsGroup = (
      <SettingsInsetGroup
        title={translate('通知')}
        foot={translate('デスクトップ通知は Bot ごとに任意です（既定はすべてオフ）。オフでも、対応が必要な Bot はドックのバッジと Needs you に静かに表示されます。')}
      >
      {(
        [
          {
            key: 'needsPermission',
            label: translate('承認・回答が必要なとき'),
            description: translate('この Bot またはそのワーカーが承認や回答を待っているとき')
          },
          {
            key: 'taskComplete',
            label: translate('タスクが完了したとき'),
            description: translate('スレッド・スケジュール実行・ワーカーのタスクが終わったとき')
          },
          {
            key: 'couldNotFinish',
            label: translate('完了できなかったとき'),
            description: translate('スケジュール実行やワーカーのタスクが失敗したとき')
          }
        ] as const
      ).map((row) => (
        <SettingsInsetRow
          key={row.key}
          title={row.label}
          detail={row.description}
          wrapDetail
          end={(<>
          <BotSettingsSwitch
            checked={current.notifications[row.key]}
            onCheckedChange={(value) =>
              void handleToggleNotification(row.key, value)
            }
            aria-label={row.label}
          />
          </>)}
        />
      ))}
      </SettingsInsetGroup>
    )

    const memoryPage = (
      <div className="flex flex-col gap-4">
        <div
          className="flex items-center gap-1"
          role="tablist"
          aria-label={translate('メモリー')}
        >
          {(['facts', 'history'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={memoryTab === tab}
              data-memory-tab={tab}
              onClick={() => setMemoryTab(tab)}
              className={cn(
                'rounded-md px-2 py-1 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring',
                memoryTab === tab
                  ? 'bg-accent font-medium text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab === 'facts' ? translate('覚えていること') : translate('履歴')}
            </button>
          ))}
        </div>
        {memoryTab === 'facts' ? (
          <SettingsInsetGroup
            foot={translate('MEMORY.md にある事実です。「忘れる」で取り除いた事実は、保持の仕組みでも戻りません（所有者の操作として履歴に残ります）。「編集」は事実の言葉を書き換えます（日付と出典はそのまま残ります）。')}
          >
            <div className={blockPad}>
      <MemoryFactsList
        surface={currentMemory}
        onForget={(fact) => void handleMemoryForget(fact)}
        onEdit={(fact, newText) => void handleMemoryEdit(fact, newText)}
      />
            </div>
          </SettingsInsetGroup>
        ) : (
          <SettingsInsetGroup
            foot={translate('MEMORY.md の変更記録です（Bot のフォルダの外に保持されます）。「元に戻す」は、その変更で動いた事実のうち、後から触られていないものだけを対象にします。')}
          >
            <div className={blockPad}>
      {(currentMemory?.history ?? []).map((row) => {
        const firstLine = row.change.added[0] ?? row.change.removed[0]
        return (
          <SettingsRow
            key={row.id}
            label={firstLine ? memoryLineText(firstLine.line) : translate('（変更なし）')}
            description={translate('{value} · {value2} · 追加 {length} 件 / 削除 {length2} 件', { value: formatDateTime(new Date(row.at).toISOString()), value2: memoryAuthorLabel(row.by), length: row.change.added.length, length2: row.change.removed.length })}
          >
            {row.undone ? (
              <span className="text-[13px] text-muted-foreground">
                {translate('元に戻し済み')}</span>
            ) : row.undoable ? (
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => void handleMemoryUndo(row.id)}
              >
                {translate('元に戻す')}</Button>
            ) : (
              <span />
            )}
          </SettingsRow>
        )
      })}
      {(currentMemory?.history ?? []).length === 0 && (
        <SettingsRow label={translate('変更')} description={translate('まだありません')}>
          <span />
        </SettingsRow>
      )}
            </div>
          </SettingsInsetGroup>
        )}
      </div>
    )

    const tidyPage = (
      <SettingsInsetGroup
        foot={translate('夜の間（3時以降）に MEMORY.md を自動で整理します。重複した事実をまとめ、90日より前の日付の事実を memory/archive.md へ退避します。あわせて Bot 自身が会話を読み返し、詳細をトピックファイルへ振り分け、新しい事実に置き換わった古い事実を取り消し線付きで退避します。整理は履歴に1件として残り、「元に戻す」で戻せます。')}
      >
      <SettingsInsetRow
        title={translate('自動で整理する')}
        detail={
          currentUpkeep?.lastError
            ? translate('前回の整理でエラーがありました：{lastError}', { lastError: currentUpkeep.lastError })
            : currentUpkeep?.last
              ? currentUpkeep.last.learned !== undefined ||
                currentUpkeep.last.replaced !== undefined ||
                currentUpkeep.last.filed !== undefined
                ? translate('前回の整理：{value}（学習 {learned} 件 / 置き換え {replaced} 件 / 振り分け {filed} 件）', { value: formatDateTime(currentUpkeep.last.at), learned: currentUpkeep.last.learned ?? 0, replaced: currentUpkeep.last.replaced ?? 0, filed: (currentUpkeep.last.filed ?? []).reduce((sum, entry) => sum + entry.count, 0) })
                : translate('前回の整理：{value}（統合 {merged} 件 / 退避 {moved} 件）', { value: formatDateTime(currentUpkeep.last.at), merged: currentUpkeep.last.merged, moved: currentUpkeep.last.moved })
              : translate('まだ整理は走っていません')
        }
        wrapDetail
        end={(<>
        <BotSettingsSwitch
          checked={currentUpkeep?.setting.on ?? true}
          onCheckedChange={(value) => void handleSetUpkeep({ on: value })}
          aria-label={translate('自動で整理する')}
        />
        </>)}
      />
      <SettingsInsetRow title={translate('頻度')} detail={translate('毎晩、または週に一度')} end={(<>
        <FormSelect
          size="sm"
          value={currentUpkeep?.setting.every ?? 'night'}
          onValueChange={(value) =>
            void handleSetUpkeep({
              every: value === 'week' ? 'week' : 'night'
            })
          }
          options={[
            { value: 'night', label: translate('毎晩') },
            { value: 'week', label: translate('毎週') }
          ]}
        />
        </>)}
      />
      <SettingsInsetRow
        title={translate('今すぐ整理')}
        detail={translate('次回の夜を待たずに、いま整理を1回走らせます')}
        end={(<>
        <span className="flex items-center gap-1.5">
          {currentUpkeep?.last?.rowId && (
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() =>
                void handleMemoryUndo(currentUpkeep.last!.rowId!)
              }
            >
              {translate('前回の整理を元に戻す')}</Button>
          )}
          <Button size="xs" onClick={() => void handleTidyNow()}>
            {translate('整理する')}</Button>
        </span>
        </>)}
      />
      </SettingsInsetGroup>
    )

    const toolsPage = (
      <SettingsInsetGroup
        foot={translate('この Bot が使える MCP サーバーです。自分のサーバーは Bot のフォルダに保存され、セッション開始時にエージェントへ渡されます。変更は次のセッションから有効です（今のセッションは作り直されます）。')}
      >
      <SettingsInsetRow
        title={translate('ホストの MCP サーバーを使う')}
        detail={translate('設定の「MCP サーバー」に登録され、有効になっているものを一緒に渡します。オフにすると次回から渡されなくなります。')}
        wrapDetail
        end={(<>
        <BotSettingsSwitch
          checked={current.hostMcpServers ?? false}
          onCheckedChange={(checked) => {
            void window.manta
              .setBotHostMcpServers(current.name, checked)
              .then((updated) =>
                setBots((prev) =>
                  prev.map((bot) =>
                    bot.name === updated.name ? updated : bot
                  )
                )
              )
              .catch(() => {})
          }}
          aria-label={translate('ホストの MCP サーバーを使う')}
        />
        </>)}
      />
        <div className={blockPad}>
      <McpServersEditor
        servers={current.tools ?? []}
        onChange={(servers) => {
          void window.manta
            .setBotTools(current.name, servers)
            .then((updated) =>
              setBots((prev) =>
                prev.map((bot) =>
                  bot.name === updated.name ? updated : bot
                )
              )
            )
            .catch(() => {})
        }}
      />
        </div>
      </SettingsInsetGroup>
    )

    const skillsPage = (
      <SettingsInsetGroup
        foot={translate('この Bot が使えるスキルです。Bot のフォルダのスキルは無効にすると .disabled へ退避されます。アカウント側のスキルは消せないため、この Bot で使わない指定だけができます。')}
      >
      {(skillSurface[current.name] ?? []).map((row) => (
        <SettingsInsetRow
          key={`${row.source}:${row.name}`}
          title={row.name}
          detail={
            row.source === 'bot'
              ? translate('ボットのフォルダ · {folder}', { folder: row.folder })
              : translate('アカウント · {folder}', { folder: row.folder })
          }
          end={(<>
          <BotSettingsSwitch
            checked={row.enabled}
            onCheckedChange={(checked) => {
              if (row.source === 'bot') {
                void window.manta
                  .setSkillEnabled(current.name, row.name, checked)
                  .then((rows) =>
                    setSkillSurface((prev) => ({
                      ...prev,
                      [current.name]: rows
                    }))
                  )
                  .catch(() => {})
              } else {
                const disabled = new Set(
                  current.disabledSkills ?? []
                )
                if (checked) disabled.delete(row.name)
                else disabled.add(row.name)
                void window.manta
                  .setBotDisabledSkills(current.name, [...disabled])
                  .then((updated) => {
                    setBots((prev) =>
                      prev.map((bot) =>
                        bot.name === updated.name ? updated : bot
                      )
                    )
                    setSkillSurface((prev) => ({
                      ...prev,
                      [current.name]: (prev[current.name] ?? []).map(
                        (entry) =>
                          entry.source === 'account' &&
                          entry.name === row.name
                            ? { ...entry, enabled: checked }
                            : entry
                      )
                    }))
                  })
                  .catch(() => {})
              }
            }}
            aria-label={translate('{name} を使う', { name: row.name })}
          />
          </>)}
        />
      ))}
      {(skillSurface[current.name] ?? []).length === 0 && (
        <SettingsInsetRow
          title={translate('スキル')}
          detail={translate('まだありません')}
          muted
        />
      )}
      </SettingsInsetGroup>
    )
    const card = (
      <div className="rounded-[10px] bg-foreground/[0.035] p-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-bot-settings-picture=""
                aria-label={translate('ボットの画像')}
                title={translate('ボットの画像')}
                className="shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <BotAvatar
                  name={current.name}
                  avatar={current.avatar}
                  uploadSrc={avatarSrcFor(current)}
                  color={current.avatarColor}
                  className="size-8 rounded-lg"
                />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-3">
              <div className="flex flex-col gap-3">
                <BotPicturePicker
                  value={current.avatar}
                  uploadSrc={avatarSrcFor(current)}
                  onPick={(avatar) =>
                    void handleSetAvatar(current.name, avatar)
                  }
                  onUpload={() => void handleUploadAvatar(current.name)}
                  uploading={avatarUploading}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px]">{translate('マスコットの色')}</span>
                  <span className="flex items-center gap-1.5">
                    <input
                      type="color"
                      className="h-7 w-12 cursor-pointer rounded-md border border-input bg-transparent"
                      value={current.avatarColor ?? '#7c6cf0'}
                      onChange={(e) => {
                        void window.manta
                          .setBotAvatarColor(current.name, e.target.value)
                          .then(applyUpdated)
                          .catch(() => undefined)
                      }}
                      aria-label={translate('マスコットの色')}
                    />
                    {current.avatarColor && (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() => {
                          void window.manta
                            .setBotAvatarColor(current.name, null)
                            .then(applyUpdated)
                            .catch(() => undefined)
                        }}
                      >
                        {translate('色を消す')}</Button>
                    )}
                  </span>
                </div>
              </div>
            </PopoverContent>
          </Popover>
          <div className="min-w-0 flex-1">
            <BotSettingsNameEdit
              name={current.name}
              onRename={handleRename}
            />
          </div>
        </div>
      </div>
    )

    const computerPage = (
      <div className="flex flex-col gap-4">
        <SettingsInsetGroup
          foot={translate('この Bot のツールとファイルはこの Mac にあります。')}
        >
          <SettingsInsetRow
            icon={<Laptop />}
            title={translate('コンピュータ')}
            value={translate('この Mac')}
          />
          <SettingsInsetRow
            icon={<UserRound />}
            title={translate('アカウント')}
            detail={accountLabel(current.agent, current.account)}
            value={
              current.loginStatus.loggedIn
                ? translate('ログイン中')
                : translate('未ログイン')
            }
          />
          <SettingsInsetRow
            icon={<Folder />}
            title={translate('フォルダー')}
            detail={current.homePath}
            wrapDetail
            end={(<>
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(current.homePath)
                    .then(() => toast.success(translate('パスをコピーしました')))
                    .catch(() => undefined)
                }}
              >
                <Copy />
                {translate('コピー')}</Button>
            </>)}
          />
        </SettingsInsetGroup>
        <SettingsInsetGroup title={translate('セッション')}>
          <SettingsInsetRow
            title={translate('アイドル時の自動停止')}
            detail={translate('操作のないセッションを自動で止めるまでの時間です。状態は保存され、次のメッセージで再開できます')}
            wrapDetail
            end={(<>
            <FormSelect
              className="w-44"
              value={current.idleStopMinutes === undefined || current.idleStopMinutes === null ? 'host' : String(current.idleStopMinutes)}
              onValueChange={(value) => {
                void window.manta
                  .setBotIdleStop(current.name, value === 'host' ? null : Number(value))
                  .then(applyUpdated)
                  .catch(() => undefined)
              }}
              options={[
                { value: 'host', label: translate('ホストの既定') },
                { value: '0', label: translate('しない') },
                { value: '15', label: translate('15分') },
                { value: '30', label: translate('30分') },
                { value: '60', label: translate('1時間') },
                { value: '120', label: translate('2時間') },
                { value: '240', label: translate('4時間') }
              ]}
            />
            </>)}
          />
          <SettingsInsetRow
            title={translate('アイドル時にコンパクト')}
            detail={translate('プロンプトキャッシュが切れる前に、長く放置された会話を自動でコンパクトします（Claude と、対応するトランスポートのときだけ）')}
            wrapDetail
            end={(<>
            <BotSettingsSwitch
              checked={current.idleCompaction ?? true}
              onCheckedChange={(checked) => {
                void window.manta
                  .setBotIdleCompaction(current.name, checked)
                  .then(applyUpdated)
                  .catch(() => undefined)
              }}
              aria-label={translate('アイドル時にコンパクト')}
            />
            </>)}
          />
        </SettingsInsetGroup>
      </div>
    )

    const soulPage = <BotSoulSettingsPage bot={current} />

    const tidyValue = !(currentUpkeep?.setting.on ?? true)
      ? null
      : (currentUpkeep?.setting.every ?? 'night') === 'week'
        ? translate('毎週')
        : translate('毎晩')
    const toolsCount = (current.tools ?? []).length
    const skillsCount = (skillSurface[current.name] ?? []).length

    // Batch AX (SW-17): the setup-progress header — Orca's setup
    // guide progress line, counted from the same facts the first
    // screen's checklist derives from (shared/bot-setup-progress).
    // Like Orca's guide entry, it shows only while setup is
    // incomplete; a finished bot's root has no header.
    const setupFacts = botSetupFacts({
      cliInstalled: agentAvailability[current.agent]?.installed ?? null,
      signedIn: current.loginStatus.loggedIn,
      firstRun: current.firstRun
    })
    const setupProgress = botSetupProgress(setupFacts)
    const setupProgressHeader = setupProgress.complete ? null : (
      <div
        data-bot-settings-setup-progress=""
        className="flex items-center gap-2 text-[13px] text-muted-foreground"
      >
        <span
          className="relative flex size-5 shrink-0 items-center justify-center"
          role="img"
          aria-label={translate('{done}/{total} のセットアップ手順が完了しました', {
            done: setupProgress.done,
            total: setupProgress.total
          })}
        >
          <svg className="size-5 -rotate-90" viewBox="0 0 20 20" aria-hidden>
            <circle
              cx={10}
              cy={10}
              r={7}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              className="opacity-25"
            />
            <circle
              cx={10}
              cy={10}
              r={7}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={2 * Math.PI * 7}
              strokeDashoffset={
                2 * Math.PI * 7 * (1 - setupProgress.done / setupProgress.total)
              }
            />
          </svg>
        </span>
        <span>
          {translate('{done}/{total} のセットアップ手順が完了しました', {
            done: setupProgress.done,
            total: setupProgress.total
          })}
        </span>
      </div>
    )

    const root = (
      <div data-bot-settings-root="" className="flex flex-col gap-4">
        {card}
        {setupProgressHeader}
        <SettingsInsetGroup title={translate('Agent')}>
          <SettingsInsetRow
            icon={<Bot />}
            title={translate('Agent')}
            value={agentLabel(current.agent)}
            page="agent"
            onOpen={() => open('agent')}
          />
          <SettingsInsetRow
            icon={<Shield />}
            title={translate('権限')}
            value={permissionChoiceLabel(current.permissionMode, current.agent)}
            page="permissions"
            onOpen={() => open('permissions')}
          />
          <SettingsInsetRow
            icon={<Laptop />}
            title={translate('コンピュータ')}
            value={translate('この Mac')}
            page="computer"
            onOpen={() => open('computer')}
          />
          <SettingsInsetRow
            icon={<Activity />}
            title={translate('アクティブ')}
            end={(<>
              <BotSettingsSwitch
                checked={!current.paused}
                onCheckedChange={() => void handleTogglePaused()}
                aria-label={translate('アクティブ')}
              />
            </>)}
          />
        </SettingsInsetGroup>
        {projectGroup}
        <SettingsInsetGroup title={translate('スケジュール')}>
          <SettingsInsetRow
            icon={<CalendarClock />}
            title={translate('スケジュール')}
            value={
              currentSchedules.length > 0
                ? translate('{count} 件', { count: currentSchedules.length })
                : translate('なし')
            }
            page="schedules"
            onOpen={() => open('schedules')}
          />
          <SettingsInsetRow
            icon={<Brain />}
            title={translate('メモリーのメンテナンス')}
            value={tidyValue}
            page="tidy-up"
            onOpen={() => open('tidy-up')}
            end={(<>
              <BotSettingsSwitch
                checked={currentUpkeep?.setting.on ?? true}
                onCheckedChange={(value) => void handleSetUpkeep({ on: value })}
                aria-label={translate('メモリーのメンテナンス')}
              />
            </>)}
          />
        </SettingsInsetGroup>
        <SettingsInsetGroup title={translate('項目')}>
          <SettingsInsetRow
            icon={<Hourglass />}
            title={translate('停滞とみなすまで')}
            wrapEnd
            end={(<>
            <div className="flex items-center gap-2">
              <FormSelect
                size="sm"
                value={current.itemsStaleDays === 'never' ? 'never' : 'days'}
                onValueChange={(value) => {
                  const days = value === 'never' ? 'never' : 5
                  void window.manta
                    .setBotItemsStaleDays(current.name, days)
                    .then(applyUpdated)
                    .catch(() => undefined)
                }}
                options={[
                  { value: 'days', label: translate('日数で指定') },
                  { value: 'never', label: translate('無期限') }
                ]}
                title={translate('停滞とみなすまで')}
              />
              {current.itemsStaleDays !== 'never' && (
                <Input
                  type="number"
                  min={1}
                  max={90}
                  className="h-7 w-16 text-[13px]"
                  value={current.itemsStaleDays ?? 5}
                  aria-label={translate('停滞とみなすまで（日）')}
                  onChange={(e) => {
                    const value = Number(e.target.value)
                    if (Number.isInteger(value) && value >= 1 && value <= 90) {
                      void window.manta
                        .setBotItemsStaleDays(current.name, value)
                        .then(applyUpdated)
                        .catch(() => undefined)
                    }
                  }}
                />
              )}
            </div>
            </>)}
          />
        </SettingsInsetGroup>
        <SettingsInsetGroup title={translate('ソウルとメモリー')}>
          <SettingsInsetRow
            icon={<Smile />}
            title={translate('ソウル')}
            page="soul"
            onOpen={() => open('soul')}
          />
          <SettingsInsetRow
            icon={<BookOpen />}
            title={translate('メモリー')}
            value={translate('{count} ファイル', {
              count: (currentMemory?.topics.length ?? 0) + 1
            })}
            page="memory"
            onOpen={() => open('memory')}
          />
        </SettingsInsetGroup>
        <SettingsInsetGroup title={translate('アクセス')}>
          <SettingsInsetRow
            icon={<Wrench />}
            title={translate('ツール')}
            value={
              toolsCount > 0
                ? translate('{count} 件', { count: toolsCount })
                : translate('なし')
            }
            page="tools"
            onOpen={() => open('tools')}
          />
          <SettingsInsetRow
            icon={<Sparkles />}
            title={translate('スキル')}
            value={
              skillsCount > 0
                ? translate('{count} 件', { count: skillsCount })
                : translate('なし')
            }
            page="skills"
            onOpen={() => open('skills')}
          />
        </SettingsInsetGroup>
        <SettingsInsetGroup title={translate('ワーカー')}>
          <SettingsInsetRow
            icon={<Workflow />}
            title={translate('ワーカー')}
            value={
              current.workers.length > 0
                ? translate('{count} 件', { count: current.workers.length })
                : translate('なし')
            }
            page="workers"
            onOpen={() => open('workers')}
          />
        </SettingsInsetGroup>
        {notificationsGroup}
        <div>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setDeleteConfirm(true)}
          >
            {translate('ボットを削除…')}</Button>
        </div>
      </div>
    )

    const pageContent =
      page === 'agent'
        ? agentPage
        : page === 'permissions'
          ? permissionsPage
          : page === 'computer'
            ? computerPage
            : page === 'schedules'
              ? schedulesPage
              : page === 'tidy-up'
                ? tidyPage
                : page === 'soul'
                  ? soulPage
                  : page === 'memory'
                    ? memoryPage
                    : page === 'tools'
                      ? toolsPage
                      : page === 'skills'
                        ? skillsPage
                        : page === 'workers'
                          ? workersPage
                          : null

    return (
      <div
        className={cn(
          '@container/bot-settings-view flex flex-col',
          host === 'panel' && 'min-h-0 flex-1'
        )}
        data-bot-settings-view={host}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          if (
            (e.target as HTMLElement).closest(
              'input, textarea, select, [contenteditable="true"]'
            )
          )
            return
          e.preventDefault()
          back()
        }}
      >
        <div className="flex h-11 shrink-0 items-center gap-1 px-2">
          {host === 'panel' || page ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={
                page ? translate('設定に戻る') : translate('ホームに戻る')
              }
              title={
                page ? translate('設定に戻る') : translate('ホームに戻る')
              }
              data-bot-settings-back=""
              onClick={back}
            >
              <ChevronLeft />
            </Button>
          ) : null}
          <nav
            aria-label={translate('ボットの設定')}
            className="flex min-w-0 items-center gap-1 text-[13px]"
          >
            {host === 'page' && page ? (
              <>
                <BreadcrumbButton
                  data-bot-settings-crumb-root=""
                  onClick={goRoot}
                >
                  {current.name}
                </BreadcrumbButton>
                <span aria-hidden className="text-muted-foreground">
                  /
                </span>
              </>
            ) : null}
            {page ? (
              <>
                <BreadcrumbButton
                  data-bot-settings-crumb-settings=""
                  onClick={goRoot}
                >
                  {translate('設定')}
                </BreadcrumbButton>
                <span aria-hidden className="text-muted-foreground">
                  /
                </span>
                <span
                  aria-current="page"
                  className="min-w-0 truncate font-medium text-foreground"
                >
                  {botSettingsPageTitle(page)}
                </span>
              </>
            ) : (
              <>
                {host === 'panel' ? (
                  <BreadcrumbButton
                    data-bot-settings-crumb-root=""
                    onClick={exit}
                  >
                    {current.name}
                  </BreadcrumbButton>
                ) : (
                  <span className="min-w-0 truncate text-muted-foreground">
                    {current.name}
                  </span>
                )}
                <span aria-hidden className="text-muted-foreground">
                  /
                </span>
                <span
                  aria-current="page"
                  className="min-w-0 truncate font-medium text-foreground"
                >
                  {translate('設定')}
                </span>
              </>
            )}
          </nav>
        </div>
        <div
          key={page ?? 'root'}
          data-settings-screen={page ?? 'root'}
          className={cn(
            host === 'panel' &&
              'scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-5 pb-4',
            host === 'page' && 'flex flex-col'
          )}
          ref={(el) => {
            if (!el) return
            if (page === null) {
              if (host === 'panel') {
                const saved = botSettingsScrollRef.current.get(scrollKey)
                if (saved !== undefined) el.scrollTop = saved
              }
              const last = lastSettingsPageRef.current
              if (last) {
                lastSettingsPageRef.current = null
                el.querySelector<HTMLElement>(
                  `[data-settings-page="${last}"]`
                )?.focus({ preventScroll: true })
              }
            }
          }}
          onScroll={(e) => {
            if (host === 'panel' && page === null) {
              botSettingsScrollRef.current.set(
                scrollKey,
                e.currentTarget.scrollTop
              )
            }
          }}
        >
          {page ? pageContent : root}
          {settingsError && (
            <p className="form-error mt-3 text-xs text-destructive">
              {settingsError}
            </p>
          )}
        </div>
      </div>
    )
  }

  // Batch AP: the sidebar's surface treatment, shared by the aside
  // and the titlebar's left segment so the band reads as one piece
  // of the sidebar.
  const sidebarSurfaceStyle: React.CSSProperties =
    hostAppearance?.sidebarAppearance === 'tinted' && hostAppearance.sidebarTintColor
      ? {
          backgroundColor: `${hostAppearance.sidebarTintColor}${Math.round(
            (hostAppearance.sidebarTintOpacity / 100) * 255
          )
            .toString(16)
            .padStart(2, '0')}`
        }
      : hostAppearance?.sidebarAppearance === 'translucent'
        ? { backgroundColor: 'transparent' }
        : {}

  return (
    <ChatBehaviorContext.Provider value={chatBehavior}>
    <UsageDisplayContext.Provider
      value={{ display: usageDisplay, onChangeDisplay: handleUsageDisplayChange }}
    >
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
      {/* Batch AP: the window's own titlebar band (Orca's .titlebar).
          The tab strip lives in it; the Bot panel toggle sits at its
          right end only while the panel is closed. */}
      <AppTitlebar
        sidebarVisible={!sidebarHidden}
        sidebarWidth={sidebarWidth}
        surfaceStyle={view !== 'settings' ? sidebarSurfaceStyle : {}}
        showAppName={hostAppearance?.showTitlebarAppName ?? true}
        onHideAppName={() =>
          void handleHostAppearanceChange({ showTitlebarAppName: false })
        }
        onToggleSidebar={() => setSidebarHidden((hidden) => !hidden)}
        fullScreen={windowFullScreen}
        showPanelToggle={
          view === 'chat' && !!current && panelClosed.includes(current.name)
        }
        panelOpen={!!current && !panelClosed.includes(current.name)}
        onTogglePanel={() => {
          if (current) {
            setPanelOpen(current.name, panelClosed.includes(current.name))
          }
        }}
      >
        {view === 'chat' && current && (
          <ConversationTabs
            bot={current}
            botAvatarSrc={avatarSrcFor(current)}
            tabs={currentOpenTabs}
            chats={chats[current.name] ?? []}
            groups={groups}
            workers={workersByBot[current.name] ?? []}
            activeTab={activeTab}
            mainBusy={busy[current.name] ?? false}
            chatBusy={chatBusy}
            unread={tabUnread}
            attention={currentTabAttention}
            onActivate={(tab) => activateTab(current.name, tab)}
            onReorder={(ref, toIndex) => {
              setOpenTabs((prev) => ({
                ...prev,
                [current.name]: moveOpenTab(prev[current.name] ?? [], ref, toIndex)
              }))
            }}
            onClose={(ref) =>
              closeTab(
                current.name,
                ref,
                activeTab !== 'main' &&
                  activeTab.kind === ref.kind &&
                  activeTab.id === ref.id
              )
            }
            onNew={() => {
              void (async () => {
                const chatId = await handleCreateChat(current.name)
                if (chatId) openChat(current.name, chatId)
              })()
            }}
          />
        )}
      </AppTitlebar>
      <div className="flex min-h-0 flex-1 overflow-hidden">
      {view === 'settings' ? (
        <div className="settings-view-shell flex min-h-0 flex-1 overflow-hidden bg-background">
          <aside
            className={cn(
              'relative flex shrink-0 flex-col border-r border-worktree-sidebar-border bg-worktree-sidebar',
              sidebarHidden && 'hidden'
            )}
            style={{ width: sidebarWidth }}
          >
            <div className="box-border flex h-12 shrink-0 items-center px-3">
              <button
                type="button"
                onClick={() => setView('chat')}
                className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] font-medium text-foreground hover:bg-worktree-sidebar-accent"
              >
                <ArrowLeft className="size-4" />
                {translate('チャットに戻る')}</button>
            </div>
            <div className="shrink-0 px-3 pb-2">
              <Input
                value={settingsQuery}
                onChange={(e) => setSettingsQuery(e.target.value)}
                placeholder={translate('設定を検索')}
                aria-label={translate('設定を検索')}
                className="h-8 text-[13px]"
              />
            </div>
            <nav className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-4">
              <div className="space-y-5">
                <div className="space-y-2">
                  <p className="px-3 text-[11px] font-medium tracking-[0.18em] text-muted-foreground uppercase">
                    {translate('全般')}</p>
                  <div className="space-y-0.5">
                    {settingsNavItem('accounts', <KeyRound className="size-4 shrink-0" />, translate('アカウント'))}
                    {settingsNavItem('appearance', <Settings className="size-4 shrink-0" />, translate('外観'))}
                    {settingsNavItem('chat', <MessageSquare className="size-4 shrink-0" />, translate('チャット'))}
                    {settingsNavItem('notifications', <Bell className="size-4 shrink-0" />, translate('通知'))}
                    {settingsNavItem('mcp', <Plug className="size-4 shrink-0" />, translate('MCP サーバー'))}
                    {settingsNavItem('orchestration', <Workflow className="size-4 shrink-0" />, translate('ワーカー連携'))}
                    {settingsNavItem('host', <Gauge className="size-4 shrink-0" />, translate('この Mac'))}
                    {settingsNavItem('about', <Info className="size-4 shrink-0" />, translate('Manta について'))}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="px-3 text-[11px] font-medium tracking-[0.18em] text-muted-foreground uppercase">
                    Bots
                  </p>
                  <div className="space-y-0.5">
                    {bots.map((bot) =>
                      settingsNavItem(
                        `bot:${bot.name}`,
                        <BotAvatar
                          name={bot.name}
                          avatar={bot.avatar}
                          uploadSrc={avatarSrcFor(bot)}
                          color={bot.avatarColor}
                          className="size-4 rounded-[4px] text-3xs"
                        />,
                        bot.name,
                        () => setSelected(bot.name)
                      )
                    )}
                    {bots.length === 0 && (
                      <p className="px-3 text-xs text-muted-foreground">{translate('ボットはまだありません')}</p>
                    )}
                  </div>
                </div>
              </div>
            </nav>
            <SidebarResizeHandle
              width={sidebarWidth}
              onResize={setSidebarWidth}
              onCommit={commitSidebarWidth}
            />
          </aside>
          <div className="scrollbar-sleek min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[784px] flex-col gap-6 px-8 pt-6 pb-24">
              {settingsPage === 'accounts' && (
                <SettingsSection
                  title={translate('アカウント')}
                  description={translate('エージェント CLI のログインはアカウントごとに一度だけ。Bot は作成時に選んだアカウントを参照するので、ログイン状態はそのアカウントを使うすべての Bot で共有されます。「アクティブなアカウント」という概念はありません。')}
                >
                  {AGENT_KINDS.map((provider) => {
                    const providerAccounts = accounts.filter((a) => a.provider === provider)
                    return (
                      <section key={provider} className="space-y-3">
                        <div>
                          <h3 data-settings-group-heading="" className="text-base font-semibold">
                            {agentLabel(provider)}
                          </h3>
                          <p
                            data-settings-group-description=""
                            className="pt-0.5 text-xs leading-relaxed text-muted-foreground"
                          >
                            {agentLabel(provider)} {translate('のログインを保持するアカウントです。')}</p>
                        </div>
                        <div className="space-y-2">
                          {providerAccounts.map((account, accountIndex) => {
                            const target: LoginTarget = {
                              provider: account.provider,
                              name: account.name
                            }
                            const run = loginRuns[loginKeyOf(target)]
                            const moveAccount = (delta: number): void => {
                              const names = providerAccounts.map((a) => a.name)
                              const swap = accountIndex + delta
                              if (swap < 0 || swap >= names.length) return
                              ;[names[accountIndex], names[swap]] = [
                                names[swap],
                                names[accountIndex]
                              ]
                              void window.manta
                                .reorderAccounts(provider, names)
                                .then(() => refresh())
                                .catch(() => undefined)
                            }
                            return (
                              <div key={account.name}>
                                <AccountCard
                                  account={account}
                                  loginActive={run?.active ?? false}
                                  onLogin={(a) => void handleAccountLogin(a)}
                                  onDelete={setAccountDeleteTarget}
                                  onRename={(a, label) =>
                                    void handleRenameAccount(a, label)
                                  }
                                  onRefreshConfig={(a) =>
                                    void handleRefreshAccountConfig(a)
                                  }
                                  onMoveUp={
                                    accountIndex > 0 ? () => moveAccount(-1) : undefined
                                  }
                                  onMoveDown={
                                    accountIndex < providerAccounts.length - 1
                                      ? () => moveAccount(1)
                                      : undefined
                                  }
                                />
                                {run && (
                                  <div className="pt-2">
                                    <LoginPanel
                                      run={run}
                                      code={loginCode}
                                      onCodeChange={setLoginCode}
                                      onSend={(t) => void handleLoginInput(t)}
                                      onCancel={(t) => void handleLoginCancel(t)}
                                      onDismiss={dismissLogin}
                                    />
                                  </div>
                                )}
                              </div>
                            )
                          })}
                          {providerAccounts.length === 0 && (
                            <p className="text-xs text-muted-foreground">
                              {translate('アカウントはまだありません')}</p>
                          )}
                        </div>
                        {showAccountForm && accountProvider === provider ? (
                          <div className="space-y-2">
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {translate('名前は、複数のログインを見分けるためのラベルです。あとから区別できれば何でも構いません（英小文字・数字・ハイフン）。')}</p>
                            <div className="flex items-center gap-2">
                              <Input
                                className="flex-1"
                                value={accountName}
                                onChange={(e) => setAccountName(e.target.value)}
                                placeholder={translate('アカウント名')}
                                autoFocus
                              />
                              <Button
                                size="sm"
                                onClick={() => void handleCreateAccount()}
                                disabled={!accountName.trim()}
                              >
                                {translate('追加')}</Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setShowAccountForm(false)}
                              >
                                {translate('キャンセル')}</Button>
                            </div>
                          </div>
                        ) : (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setAccountProvider(provider)
                              setAccountName(
                                suggestedAccountName(
                                  provider,
                                  providerAccounts.map((a) => a.name)
                                )
                              )
                              setAccountError(null)
                              setShowAccountForm(true)
                            }}
                          >
                            <Plus />
                            {translate('アカウントを追加')}</Button>
                        )}
                      </section>
                    )
                  })}
                  {accountError && (
                    <p className="form-error text-xs text-destructive">{accountError}</p>
                  )}
                </SettingsSection>
              )}
              {settingsPage === 'appearance' && (
                <SettingsSection
                  title={translate('外観')}
                  description={translate('チャットの文字と読み幅です。すべての Bot の会話に適用されます。')}
                >
                  {appearance ? (
                    <SettingsGroup
                      title={translate('チャット')}
                      description={translate('チャット本文のフォント、文字サイズ、行間、読み幅、コントラストを調整します。')}
                    >
                      <SettingsRow
                        label={translate('フォント')}
                        description={translate('チャット本文のフォントファミリー')}
                      >
                        <FormSelect
                          className="w-44"
                          value={
                            appearance.fontFamily === null
                              ? 'default'
                              : [
                                    'system-ui, -apple-system, sans-serif',
                                    'Geist, sans-serif',
                                    'ui-monospace, SFMono-Regular, Menlo, monospace'
                                  ].includes(appearance.fontFamily)
                                ? appearance.fontFamily
                                : 'custom'
                          }
                          onValueChange={(value) => {
                            if (value === 'default') {
                              void handleAppearanceChange({ fontFamily: null })
                            } else if (value === 'custom') {
                              void handleAppearanceChange({
                                fontFamily: appearanceFontCustom.trim() || null
                              })
                            } else {
                              void handleAppearanceChange({ fontFamily: value })
                            }
                          }}
                          options={[
                            { value: 'default', label: translate('既定') },
                            {
                              value: 'system-ui, -apple-system, sans-serif',
                              label: translate('システム')
                            },
                            { value: 'Geist, sans-serif', label: 'Geist' },
                            {
                              value: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                              label: translate('等幅')
                            },
                            { value: 'custom', label: translate('カスタム') }
                          ]}
                        />
                      </SettingsRow>
                      <SettingsRow
                        label={translate('カスタムフォント')}
                        description={translate('フォントファミリー名をそのまま指定します')}
                      >
                        <Input
                          className="w-64"
                          value={appearanceFontCustom}
                          onChange={(e) => setAppearanceFontCustom(e.target.value)}
                          placeholder="font-family"
                        />
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() =>
                            void handleAppearanceChange({
                              fontFamily: appearanceFontCustom.trim() || null
                            })
                          }
                          disabled={
                            (appearanceFontCustom.trim() || null) ===
                            appearance.fontFamily
                          }
                        >
                          {translate('保存')}</Button>
                      </SettingsRow>
                      <SettingsRow label={translate('文字サイズ')} description={translate('12〜28 px')}>
                        <Input
                          className="w-24"
                          type="number"
                          min={12}
                          max={28}
                          value={appearance.fontSize}
                          onChange={(e) => {
                            const value = Number(e.target.value)
                            if (Number.isFinite(value)) {
                              void handleAppearanceChange({ fontSize: value })
                            }
                          }}
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('コードの文字サイズ')} description={translate('10〜24 px')}>
                        <Input
                          className="w-24"
                          type="number"
                          min={10}
                          max={24}
                          value={appearance.codeFontSize}
                          onChange={(e) => {
                            const value = Number(e.target.value)
                            if (Number.isFinite(value)) {
                              void handleAppearanceChange({ codeFontSize: value })
                            }
                          }}
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('行間')} description={translate('1.2〜2.2')}>
                        <Input
                          className="w-24"
                          type="number"
                          min={1.2}
                          max={2.2}
                          step={0.1}
                          value={appearance.lineHeight}
                          onChange={(e) => {
                            const value = Number(e.target.value)
                            if (Number.isFinite(value)) {
                              void handleAppearanceChange({ lineHeight: value })
                            }
                          }}
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('読み幅')} description={translate('会話カラムの最大幅')}>
                        <FormSelect
                          className="w-44"
                          value={appearance.width}
                          onValueChange={(value) =>
                            void handleAppearanceChange({
                              width: value as ChatAppearance['width']
                            })
                          }
                          options={[
                            { value: 'comfortable', label: translate('快適') },
                            { value: 'wide', label: translate('広い') },
                            { value: 'full', label: translate('全幅') }
                          ]}
                        />
                      </SettingsRow>
                      <SettingsRow
                        label={translate('コントラスト')}
                        description={translate('文字色の濃さ（50〜150、既定 100）')}
                      >
                        <Input
                          className="w-24"
                          type="number"
                          min={50}
                          max={150}
                          step={5}
                          value={appearance.contrast}
                          onChange={(e) => {
                            const value = Number(e.target.value)
                            if (Number.isFinite(value)) {
                              void handleAppearanceChange({ contrast: value })
                            }
                          }}
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('リセット')}>
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() =>
                            void handleAppearanceChange({
                              fontFamily: null,
                              fontSize: 13,
                              codeFontSize: 12,
                              lineHeight: 1.5,
                              width: 'comfortable',
                              contrast: 100
                            })
                          }
                        >
                          <RotateCcw />
                          {translate('既定に戻す')}</Button>
                      </SettingsRow>
                    </SettingsGroup>
                  ) : (
                    <p className="text-xs text-muted-foreground">{translate('読み込み中…')}</p>
                  )}
                  <SettingsGroup
                    title={translate('アプリ')}
                    description={translate('アプリ全体のテーマとウィンドウの見た目です。チャットの本文の見た目は上のグループで調整します。')}
                  >
                    <SettingsRow label={translate('テーマ')} description={translate('アプリ全体の明暗です')}>
                      <SettingsSegmentedControl
                        ariaLabel={translate('テーマ')}
                        value={hostAppearance?.theme ?? 'system'}
                        onChange={(value) =>
                          void handleHostAppearanceChange({
                            theme: value as HostAppearanceSettings['theme']
                          })
                        }
                        options={[
                          { value: 'system', label: translate('システム') },
                          { value: 'dark', label: translate('ダーク') },
                          { value: 'light', label: translate('ライト') }
                        ]}
                      />
                    </SettingsRow>
                    {/* Batch BA: Orca's per-mode app-theme slots
                        (AppearanceThemeSlotSelect). Orca's slot also
                        offers plugin themes, catalog themes and
                        "Match terminal"; Manta ships the built-in
                        palette only (owner decision 2026-12-09 —
                        BENCHMARK §55), so the select's single value
                        is 組み込み and choosing it changes nothing. */}
                    <SettingsRow label={translate('ライトテーマ')} description={translate('このモードのアプリの配色です')}>
                      <FormSelect
                        className="w-44"
                        value="built-in"
                        onValueChange={() => undefined}
                        options={[{ value: 'built-in', label: translate('組み込み') }]}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('ダークテーマ')} description={translate('このモードのアプリの配色です')}>
                      <FormSelect
                        className="w-44"
                        value="built-in"
                        onValueChange={() => undefined}
                        options={[{ value: 'built-in', label: translate('組み込み') }]}
                      />
                    </SettingsRow>
                    <SettingsRow
                      label={translate('言語')}
                      description={translate('画面と通知の言語です。システム設定に従うと、OS が日本語なら日本語、それ以外は英語になります。')}
                    >
                      <FormSelect
                        className="w-44"
                        value={languageSetting}
                        onValueChange={(value) =>
                          void handleLanguageChange(value as LanguageSetting)
                        }
                        options={[
                          { value: 'system', label: translate('システム設定に従う') },
                          { value: 'ja', label: translate('日本語') },
                          { value: 'en', label: translate('English') }
                        ]}
                      />
                    </SettingsRow>
                    <SettingsRow
                      label={translate('使用率')}
                      description={translate('プロバイダーの制限を使用済みまたは残りの割合で表示するかを選択します。')}
                    >
                      <FormSelect
                        className="w-44"
                        value={usageDisplay}
                        onValueChange={(value) =>
                          handleUsageDisplayChange(value as UsagePercentageDisplay)
                        }
                        options={[
                          { value: 'used', label: translate('使用済み') },
                          { value: 'remaining', label: translate('残り') }
                        ]}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('サイドバーの見た目')} description={translate('左サイドバーの背景の扱いです')}>
                      <FormSelect
                        className="w-44"
                        value={hostAppearance?.sidebarAppearance ?? 'default'}
                        onValueChange={(value) =>
                          void handleHostAppearanceChange({
                            sidebarAppearance:
                              value as HostAppearanceSettings['sidebarAppearance']
                          })
                        }
                        options={[
                          { value: 'default', label: translate('既定') },
                          { value: 'tinted', label: translate('色付き') },
                          { value: 'translucent', label: translate('半透明') }
                        ]}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('サイドバーの色')} description={translate('「色付き」のときの色です')}>
                      <input
                        type="color"
                        className="h-7 w-12 cursor-pointer rounded-md border border-input bg-transparent"
                        value={hostAppearance?.sidebarTintColor ?? '#7c6cf0'}
                        onChange={(e) =>
                          void handleHostAppearanceChange({ sidebarTintColor: e.target.value })
                        }
                        aria-label={translate('サイドバーの色')}
                      />
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        className="h-7 w-20 text-[13px]"
                        value={hostAppearance?.sidebarTintOpacity ?? 8}
                        aria-label={translate('サイドバーの色の濃さ')}
                        onChange={(e) => {
                          const value = Number(e.target.value)
                          if (Number.isInteger(value) && value >= 0 && value <= 100) {
                            void handleHostAppearanceChange({ sidebarTintOpacity: value })
                          }
                        }}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('アプリのフォント')} description={translate('UI 全体のフォントファミリー（空欄 = 既定）')}>
                      <Input
                        className="w-64"
                        value={hostAppearance?.appFontFamily ?? ''}
                        onChange={(e) =>
                          void handleHostAppearanceChange({
                            appFontFamily: e.target.value || null
                          })
                        }
                        placeholder={translate('既定')}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('ウィンドウのマテリアル')} description={translate('macOS のビブランシー素材です。下の「背景をぼかす」と合わせて効きます')}>
                      <FormSelect
                        className="w-44"
                        value={hostAppearance?.windowMaterial ?? 'under-window'}
                        onValueChange={(value) =>
                          void handleHostAppearanceChange({
                            windowMaterial: value as HostAppearanceSettings['windowMaterial']
                          })
                        }
                        options={[
                          { value: 'off', label: translate('なし') },
                          { value: 'under-window', label: translate('ウィンドウ下') },
                          { value: 'sidebar', label: translate('サイドバー') },
                          { value: 'menu', label: translate('メニュー') },
                          { value: 'popover', label: translate('ポップオーバー') }
                        ]}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('ウィンドウの背景をぼかす')} description={translate('マテリアルをウィンドウに適用します')}>
                      <Switch
                        checked={hostAppearance?.windowBackgroundBlur ?? false}
                        onCheckedChange={(checked) =>
                          void handleHostAppearanceChange({ windowBackgroundBlur: checked })
                        }
                        aria-label={translate('ウィンドウの背景をぼかす')}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('視覚効果を減らす')} description={translate('アニメーションとトランジションを止めます')}>
                      <Switch
                        checked={hostAppearance?.reduceVisualEffects ?? false}
                        onCheckedChange={(checked) =>
                          void handleHostAppearanceChange({ reduceVisualEffects: checked })
                        }
                        aria-label={translate('視覚効果を減らす')}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('タイトルバーにアプリ名')} description={translate('オフにすると、タイトルバーのアプリ名を隠します')}>
                      <Switch
                        checked={hostAppearance?.showTitlebarAppName ?? true}
                        onCheckedChange={(checked) =>
                          void handleHostAppearanceChange({ showTitlebarAppName: checked })
                        }
                        aria-label={translate('タイトルバーにアプリ名')}
                      />
                    </SettingsRow>
                  </SettingsGroup>
                </SettingsSection>
              )}
              {settingsPage === 'mcp' && (
                <HostMcpPage
                  servers={hostMcpServers}
                  onAdd={(config) => {
                    void window.manta
                      .addHostMcpServer(config)
                      .then(setHostMcpServers)
                      .catch(() => {})
                  }}
                  onSetEnabled={(id, enabled) => {
                    void window.manta
                      .setHostMcpServerEnabled(id, enabled)
                      .then(setHostMcpServers)
                      .catch(() => {})
                  }}
                  onRemove={(id) => {
                    void window.manta
                      .removeHostMcpServer(id)
                      .then(setHostMcpServers)
                      .catch(() => {})
                  }}
                />
              )}
              {settingsPage === 'orchestration' && orchestration && (
                <OrchestrationPage
                  settings={orchestration}
                  onChange={(next) => {
                    setOrchestration(next)
                    void window.manta
                      .setOrchestrationSettings(next)
                      .then(setOrchestration)
                      .catch(() => {})
                  }}
                />
              )}
              {settingsPage === 'chat' && (
                <ChatBehaviorPage
                  behavior={chatBehavior}
                  onChange={(patch) => void handleChatBehaviorChange(patch)}
                  promptCache={promptCache}
                  onPromptCacheChange={(patch) => void handlePromptCacheChange(patch)}
                />
              )}
              {settingsPage === 'notifications' && (
                <NotificationsPage
                  bots={bots}
                  onToggleMuted={(botName, muted) => {
                    const bot = bots.find((entry) => entry.name === botName)
                    if (bot && bot.notificationsMuted !== muted) void handleToggleMuted(bot)
                  }}
                />
              )}
              {settingsPage === 'host' && <HostIntegrationPage />}
              {settingsPage === 'about' && (
                <SettingsSection
                  title={translate('Manta について')}
                  description={translate('Manta は常駐 Bot のホストアプリです。Bot ごとにアカウントとエージェントを物理的に分け、頭脳は割り当てたエージェント CLI（Claude Code / Codex / Antigravity）が担います。Bot 自身は設定・記憶・窓口の束で、プロジェクトの作業はワーカーに委ねます。')}
                >
                  <SettingsGroup
                    title={translate('アプリ')}
                    description={translate('Manta のバージョンと、データの場所、開発リポジトリ、ライセンスの情報です。')}
                  >
                    <SettingsRow label={translate('バージョン')}>
                      <span className="text-[13px] text-muted-foreground">
                        {window.manta.version}
                      </span>
                    </SettingsRow>
                    <SettingsRow
                      label={translate('データの場所')}
                      description={translate('Bot・会話・設定はすべてこのフォルダの中です。アカウントは ~/.manta/accounts/<provider>/<name>/ に物理的に分かれていて、「アクティブなアカウント」という概念はありません')}
                    >
                      <span className="text-[13px] text-muted-foreground">~/.manta</span>
                    </SettingsRow>
                    <SettingsRow
                      label={translate('開発リポジトリ')}
                      description={translate('ソースコードと設計ドキュメント（DESIGN.md / BENCHMARK.md）の置き場所です')}
                    >
                      <a
                        className="text-[13px] text-primary underline underline-offset-2"
                        href="https://github.com/EkeMinusYou/manta"
                        target="_blank"
                        rel="noreferrer"
                      >
                        github.com/EkeMinusYou/manta
                      </a>
                    </SettingsRow>
                    <SettingsRow
                      label={translate('ライセンス')}
                      description={translate('Manta は Orca（MIT）をはじめとするオープンソースの実装を参考・一部転用しています。帰属表示はリポジトリの THIRD-PARTY-NOTICES.md にあります')}
                    >
                      <span className="text-[13px] text-muted-foreground">
                        THIRD-PARTY-NOTICES.md
                      </span>
                    </SettingsRow>
                  </SettingsGroup>
                  <AppUpdateSettingsGroup />
                  <SettingsGroup
                    title={translate('診断とプライバシー')}
                    description={translate('不具合の切り分けに使う診断情報の書き出しと、Manta が集める情報についてです。')}
                  >
                    <DiagnosticsExportRow />
                    <SettingsRow
                      label={translate('開発者ツール')}
                      description={translate('このウィンドウの DevTools を開きます')}
                    >
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => void window.manta.openDevTools()}
                      >
                        {translate('DevTools を開く')}</Button>
                    </SettingsRow>
                    <SettingsRow
                      label={translate('プライバシー')}
                      description={translate('Manta はテレメトリを集めません。利用状況や会話の内容が外部に送られることはなく、診断バンドルもあなたの手元にだけ書き出されます')}
                    >
                      <span className="text-[13px] text-muted-foreground">
                        {translate('テレメトリなし')}</span>
                    </SettingsRow>
                  </SettingsGroup>
                </SettingsSection>
              )}
              {settingsPage.startsWith('bot:') && current &&
                renderBotSettingsView(current, 'page')}
            </div>
          </div>
        </div>
      ) : (
        <>
      <aside
        className={cn(
          'sidebar relative flex shrink-0 flex-col border-r border-border bg-worktree-sidebar',
          sidebarHidden && 'hidden'
        )}
        style={{
          width: sidebarWidth,
          ...sidebarSurfaceStyle
        }}
      >
        {/* Batch AK: the app-level nav block. Orca's sidebar opens
            with a palette search field and Tasks/Automations rows;
            per use, the palette and the external-work-item Tasks
            page are ADE surfaces Manta does not carry (structural
            register #search, BENCHMARK §36), while Automations'
            bot-relevant destination exists — the top-level cross-bot
            Automations view (batch AV) — so its row stands here in
            Orca's anatomy. The duplicate in-sidebar "Manta" heading
            that used to sit above this is gone: the window title
            already names the app (owner screenshot, 2026-12-08). */}
        <div className="shrink-0 px-2 pt-2 pb-1">
          <button
            type="button"
            onClick={() => {
              setView('automations')
            }}
            aria-current={view === 'automations' ? 'page' : undefined}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium tracking-tight hover:bg-worktree-sidebar-foreground/8 hover:text-foreground',
              view === 'automations'
                ? 'bg-worktree-sidebar-foreground/8 text-foreground'
                : 'text-worktree-sidebar-foreground/60'
            )}
          >
            <CalendarClock className="size-4 shrink-0" strokeWidth={1.75} />
            {translate('自動化')}
          </button>
        </div>
        <div className="bot-sidebar-scrollbar min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          <div className="group/sidebar-header flex h-8 items-center px-2">
            <button
              type="button"
              aria-expanded={!botsSectionClosed}
              aria-label={
                botsSectionClosed
                  ? translate('ボットを展開')
                  : translate('ボットを折りたたむ')
              }
              onClick={() => setBotsSectionClosed((closed) => !closed)}
              className="flex flex-1 items-center text-left text-xs font-semibold text-muted-foreground/80 hover:text-foreground"
            >
              Bots
            </button>
            <button
              type="button"
              aria-label={
                anyBotTreeOpen
                  ? translate('すべてのボットを折りたたむ')
                  : translate('すべてのボットを展開')
              }
              title={
                anyBotTreeOpen
                  ? translate('すべてのボットを折りたたむ')
                  : translate('すべてのボットを展開')
              }
              className={cn(
                'flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground',
                SIDEBAR_HEADER_FOLD_REVEAL_CLASS
              )}
              onClick={() => {
                const closed = anyBotTreeOpen
                setChatTreeClosed(
                  Object.fromEntries(bots.map((bot) => [bot.name, closed]))
                )
              }}
            >
              {anyBotTreeOpen ? (
                <ChevronsDownUp className="size-3.5" />
              ) : (
                <ChevronsUpDown className="size-3.5" />
              )}
            </button>
            <div
              className={cn(
                'flex shrink-0 items-center',
                SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS,
                botsOptionsOpen && 'can-hover:opacity-100'
              )}
            >
            <DropdownMenu onOpenChange={setBotsOptionsOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={translate('ボットのオプション')}
                  title={translate('ボットのオプション')}
                  className="relative flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground"
                >
                  <SlidersHorizontal className="size-3.5" />
                  {countActiveBotSidebarFilters(sidebarView) > 0 && (
                    <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary" />
                  )}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel>{translate('並べ替え')}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={sidebarView.sortBy}
                  onValueChange={(value) =>
                    setSidebarView((view) =>
                      normalizeBotSidebarView({ ...view, sortBy: value })
                    )
                  }
                >
                  {BOT_SIDEBAR_SORT_CHOICES.map((choice) => (
                    <DropdownMenuRadioItem key={choice.value} value={choice.value}>
                      {translate(choice.labelKey)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  checked={sidebarView.hidePausedBots}
                  onCheckedChange={(checked) =>
                    setSidebarView((view) => ({ ...view, hidePausedBots: checked }))
                  }
                >
                  {translate('一時停止中のボットを隠す')}
                </DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem
                  checked={sidebarView.hideSleepingBots}
                  onCheckedChange={(checked) =>
                    setSidebarView((view) => ({ ...view, hideSleepingBots: checked }))
                  }
                >
                  {translate('スリープ中のボットを隠す')}
                </DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem
                  checked={sidebarView.hideSleepingWorkers}
                  onCheckedChange={(checked) =>
                    setSidebarView((view) => ({
                      ...view,
                      hideSleepingWorkers: checked
                    }))
                  }
                >
                  {translate('スリープ中のワーカーを隠す')}
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            </div>
            <button
              type="button"
              aria-label={translate('ボットを検索')}
              title={translate('ボットを検索')}
              className="flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground"
              onClick={() => setSidebarQuery((query) => (query === null ? '' : null))}
            >
              <Search className="size-3.5" />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={translate('新規ボットまたはグループ')}
                  title={translate('新規ボットまたはグループ')}
                  className="flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground"
                >
                  <Plus className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onSelect={() => openNewBotDialog(false)}>
                  <Bot className="size-3.5" />
                  {translate('新規ボット')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openNewBotDialog(true)}>
                  <Download className="size-3.5" />
                  {translate('他のアプリからインポート…')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={bots.length < 2}
                  onSelect={() => {
                    setGroupName('')
                    setGroupMembers([])
                    setGroupError(null)
                    setGroupDialogOpen(true)
                  }}
                >
                  <Users className="size-3.5" />
                  {translate('新規グループ')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {sidebarQuery !== null && (
            <div className="flex h-8 items-center gap-1 px-1">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                autoFocus
                value={sidebarQuery}
                onChange={(e) => setSidebarQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSidebarQuery(null)
                }}
                placeholder={translate('ボットを検索')}
                aria-label={translate('ボットを検索')}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
              />
              <button
                type="button"
                aria-label={translate('検索を閉じる')}
                className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground"
                onClick={() => setSidebarQuery(null)}
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}
          {!botsLoaded && (
            <div className="flex flex-col gap-1 px-1 pt-1" aria-hidden>
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="flex animate-pulse items-center gap-2 rounded-lg px-1.5 py-2"
                >
                  <span className="size-8 shrink-0 rounded-md bg-muted" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="h-3 w-2/3 rounded bg-muted" />
                    <span className="h-2.5 w-1/2 rounded bg-muted" />
                  </span>
                </div>
              ))}
            </div>
          )}
          {!botsSectionClosed &&
            sidebarBots.map((bot) => {
              const line = botRowLine(bot)
              const attention = botAttention(bot)
              return (
            <Fragment key={bot.name}>
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <BotRow
                  bot={bot}
                  selected={bot.name === selected}
                  unread={unread[bot.name] ?? false}
                  busy={busy[bot.name] ?? false}
                  attention={attention}
                  activity={line.text}
                  age={line.at !== null ? shortAge(line.at) : ''}
                  fold={
                    bot.name === selected && sidebarQuery === null
                      ? {
                          closed: chatTreeClosed[bot.name] ?? false,
                          onToggle: () =>
                            setChatTreeClosed((prev) => ({
                              ...prev,
                              [bot.name]: !(prev[bot.name] ?? false)
                            })),
                          mark:
                            attention === 'approval' || attention === 'question'
                              ? ('attention' as const)
                              : (busy[bot.name] ?? false)
                                ? ('working' as const)
                                : attention === 'failed'
                                  ? ('failed' as const)
                                  : null
                        }
                      : null
                  }
                  avatarSrc={avatarSrcFor(bot)}
                  onSelect={() => {
                    // Picking a bot leaves any open group room: the
                    // room is not this bot's conversation (batch K).
                    // It also leaves the Automations view (batch AV):
                    // the row's destination is the bot's chat.
                    setActiveGroupId(null)
                    setSelected(bot.name)
                    setView('chat')
                  }}
                  onHover={handleRowHover}
                  onHoverEnd={handleRowHoverEnd}
                  dragProps={
                    // Orca's rule: rows drag only in the manual sort —
                    // any other order is computed, not stored.
                    sidebarView.sortBy === 'manual' && sidebarQuery === null
                      ? {
                    draggable: true,
                    onDragStart: (e) => {
                      setDragBotName(bot.name)
                      e.dataTransfer.effectAllowed = 'move'
                    },
                    onDragOver: (e) => {
                      e.preventDefault()
                      if (dragBotName && dragBotName !== bot.name) {
                        setDropTargetName(bot.name)
                      }
                    },
                    onDragLeave: () => {
                      setDropTargetName((target) =>
                        target === bot.name ? null : target
                      )
                    },
                    onDrop: (e) => {
                      e.preventDefault()
                      if (dragBotName && dragBotName !== bot.name) {
                        const names = bots.map((entry) => entry.name)
                        const from = names.indexOf(dragBotName)
                        const to = names.indexOf(bot.name)
                        if (from >= 0 && to >= 0) {
                          names.splice(from, 1)
                          names.splice(to, 0, dragBotName)
                          void handleReorderBots(names)
                        }
                      }
                      setDragBotName(null)
                      setDropTargetName(null)
                    },
                    onDragEnd: () => {
                      setDragBotName(null)
                      setDropTargetName(null)
                    },
                    style: {
                      opacity: dragBotName === bot.name ? 0.5 : undefined,
                      boxShadow:
                        dropTargetName === bot.name
                          ? 'inset 0 2px 0 0 var(--primary)'
                          : undefined
                    }
                        }
                      : undefined
                  }
                />
              </ContextMenuTrigger>
              <ContextMenuContent className="w-52">
                <ContextMenuItem
                  onSelect={() => {
                    setSelected(bot.name)
                    setSettingsPage(`bot:${bot.name}`)
                    setView('settings')
                  }}
                >
                  <Pencil className="size-3.5" />
                  {translate('名前を変更')}</ContextMenuItem>
                <ContextMenuItem
                  onSelect={() =>
                    setUnread((prev) => ({ ...prev, [bot.name]: !prev[bot.name] }))
                  }
                >
                  {unread[bot.name] ? (
                    <BellOff className="size-3.5" />
                  ) : (
                    <Bell className="size-3.5" />
                  )}
                  {unread[bot.name] ? translate('既読にする') : translate('未読にする')}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => void handleToggleMuted(bot)}>
                  {bot.notificationsMuted ? (
                    <Bell className="size-3.5" />
                  ) : (
                    <BellOff className="size-3.5" />
                  )}
                  {bot.notificationsMuted ? translate('通知のミュートを解除') : translate('通知をミュート')}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onSelect={() => {
                    setSelected(bot.name)
                    setSettingsPage(`bot:${bot.name}`)
                    setView('settings')
                  }}
                >
                  <Settings className="size-3.5" />
                  {translate('ボットの設定…')}</ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => {
                    setSelected(bot.name)
                    void handleTogglePausedFor(bot.name)
                  }}
                >
                  {bot.paused ? (
                    <Play className="size-3.5" />
                  ) : (
                    <Pause className="size-3.5" />
                  )}
                  {bot.paused ? translate('ボットを再開') : translate('ボットを一時停止')}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => void handleCopyBotPath(bot)}>
                  <Copy className="size-3.5" />
                  {translate('パスをコピー')}</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  variant="destructive"
                  onSelect={() => {
                    setSelected(bot.name)
                    setDeleteConfirm(true)
                  }}
                >
                  <Trash2 className="size-3.5" />
                  {translate('ボットを削除')}</ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
            {sidebarQuery === null &&
              bot.name === selected &&
              current &&
              !(chatTreeClosed[bot.name] ?? false) && (
              <BotSidebarTree
                bot={bot}
                chats={chats[bot.name] ?? []}
                workers={workersByBot[bot.name] ?? []}
                groups={groups}
                activeTab={activeTab}
                activeGroupId={activeGroupId}
                mainBusy={busy[bot.name] ?? false}
                chatBusy={chatBusy}
                unread={tabUnread}
                homeAt={Math.max(
                  bot.latestLine?.at ?? 0,
                  liveLines[bot.name]?.at ?? 0,
                  lastActivity[bot.name] ?? 0
                ) || null}
                workerAsking={Object.fromEntries(
                  (workerPrompts[bot.name] ?? []).map((prompt) => [
                    prompt.workerId,
                    true
                  ])
                )}
                hideSleepingWorkers={sidebarView.hideSleepingWorkers}
                olderShown={olderChatsShown[bot.name] ?? false}
                onToggleOlder={() =>
                  setOlderChatsShown((prev) => ({
                    ...prev,
                    [bot.name]: !(prev[bot.name] ?? false)
                  }))
                }
                schedules={schedules[bot.name] ?? []}
                workerExtras={treeWorkerCounts[bot.name] ?? {}}
                onShowMoreWorkers={(parentKey) =>
                  setTreeWorkerCounts((prev) => ({
                    ...prev,
                    [bot.name]: {
                      ...(prev[bot.name] ?? {}),
                      [parentKey]: ((prev[bot.name] ?? {})[parentKey] ?? 0) + 1
                    }
                  }))
                }
                onShowFewerWorkers={(parentKey) =>
                  setTreeWorkerCounts((prev) => ({
                    ...prev,
                    [bot.name]: { ...(prev[bot.name] ?? {}), [parentKey]: 0 }
                  }))
                }
                onActivate={(tab) => {
                  setView('chat')
                  activateTab(bot.name, tab)
                }}
                onOpenGroup={(groupId) => {
                  setView('chat')
                  openGroup(groupId)
                }}
                onDeleteChat={(chat) =>
                  requestDeleteChat(bot.name, chat.id, chat.title)
                }
                onDeleteGroup={(groupId) => handleDeleteGroup(groupId)}
                onStopWorker={(workerId) => handleStopWorker(bot.name, workerId)}
              />
            )}
            </Fragment>
              )
            })}
          {botsLoaded && bots.length === 0 && !botsSectionClosed && (
            <>
              <div className="bot-list-empty px-2 py-2 text-xs leading-relaxed text-muted-foreground">
                {translate('ボットはまだありません。下のボタンから最初のボットを作成できます。')}</div>
              <Button
                variant="ghost"
                size="sm"
                className="new-bot-button mt-1 w-full justify-start text-muted-foreground"
                onClick={() => openNewBotDialog(false)}
              >
                <Plus className="size-4" />
                {translate('新規ボット')}</Button>
            </>
          )}
          {sidebarQuery !== null && bots.length > 0 && sidebarBots.length === 0 && (
            <div className="flex flex-col items-start gap-1 px-2 py-2">
              <p className="text-xs text-muted-foreground">
                {translate('一致する Bot はありません')}</p>
              <button
                type="button"
                onClick={() => setSidebarQuery(null)}
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                {translate('検索をクリア')}
              </button>
            </div>
          )}
          {/* Group rooms live in each member bot's chats tree
              (batch AG, AE #2); creation moved to the Bots header's
              + menu (batch AK) — Orca has no separate section. */}
        </div>
        <div className="shrink-0 border-t border-border p-2">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start text-muted-foreground"
            onClick={() => {
              setSettingsPage('accounts')
              setView('settings')
            }}
          >
            <Settings className="size-4" />
            {translate('設定')}</Button>
        </div>
        <SidebarResizeHandle
          width={sidebarWidth}
          onResize={setSidebarWidth}
          onCommit={commitSidebarWidth}
        />
      </aside>
      {hoverCard &&
        (() => {
          const bot = bots.find((entry) => entry.name === hoverCard.name)
          if (!bot) return null
          const needs = needEntries.filter((entry) => entry.botName === bot.name)
          return (
            <div
              className="bot-hover-card pointer-events-none fixed z-50 w-72 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
              style={{
                left: sidebarWidth + 8,
                top: Math.max(
                  8,
                  Math.min(hoverCard.top, window.innerHeight - 220)
                )
              }}
            >
              <div className="flex items-center gap-2.5">
                <BotAvatar
                  name={bot.name}
                  avatar={bot.avatar}
                  uploadSrc={avatarSrcFor(bot)}
                  color={bot.avatarColor}
                  className="size-10 rounded-lg"
                />
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-semibold text-foreground">
                    {bot.name}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {agentLabel(bot.agent)} · {accountLabel(bot.agent, bot.account)}
                    {bot.loginStatus.loggedIn ? translate(' · ログイン済み') : translate(' · 未ログイン')}
                  </span>
                </div>
              </div>
              {bot.purpose && (
                <p className="pt-2 text-[13px] leading-relaxed text-foreground/90">
                  {bot.purpose}
                </p>
              )}
              <p className="pt-1.5 text-xs text-muted-foreground">
                {botActivity(bot)}
              </p>
              {needs.length > 0 && (
                <div className="flex flex-col gap-1 pt-2">
                  {needs.slice(0, 3).map((need) => (
                    <div
                      key={need.key}
                      className="flex items-center gap-1.5 text-xs text-foreground/90"
                    >
                      <NeedGlyph kind={need.kind} />
                      <span className="min-w-0 truncate">{need.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })()}
      <div className="flex min-w-0 flex-1 flex-col">
      {/* Batch AP: the tab strip moved into the AppTitlebar band
          above; this column is the chat pane alone now. */}
      <main className="flex min-h-0 min-w-0 flex-1 bg-chat-canvas">
        {view === 'automations' ? (
          <AutomationsView
            bots={bots}
            modelOptionsFor={(botName) => [
              { value: '', label: translate('ボットのモデル') },
              ...(catalogs[botName]?.models ?? []).map((model) => ({
                value: model.id,
                label: model.label
              }))
            ]}
          />
        ) : activeGroup ? (
          <div
            className="chat-appearance flex min-w-0 flex-1 flex-col"
            style={chatAppearanceStyle}
          >
            <GroupView
              group={activeGroup}
              bots={bots}
              draft={draftFor(groupDraftKey(activeGroup.id))}
              onDraftChange={(value) => setDraftFor(groupDraftKey(activeGroup.id), value)}
              lines={groupLines[activeGroup.id] ?? []}
              approvals={groupApprovals[activeGroup.id] ?? []}
              questions={groupQuestions[activeGroup.id] ?? []}
              catalogs={Object.fromEntries(
                bots.map((bot) => [
                  bot.name,
                  groupCatalogs[`${activeGroup.id}\n${bot.name}`] ?? null
                ])
              )}
              onMemberModel={(botName, model) => {
                void window.manta
                  .setSessionModel(botName, model || null, {
                    groupId: activeGroup.id
                  })
                  .then(() => loadGroupCatalog(activeGroup.id, botName))
                  .catch(() => {})
              }}
              onMemberEffort={(botName, effort) => {
                void window.manta
                  .setSessionEffort(botName, effort || null, {
                    groupId: activeGroup.id
                  })
                  .then(() => loadGroupCatalog(activeGroup.id, botName))
                  .catch(() => {})
              }}
              onSend={(text, sourcePaths) => {
                void window.manta
                  .sendGroupMessage(
                    activeGroup.id,
                    text,
                    sourcePaths.length > 0 ? sourcePaths : undefined
                  )
                  .catch((err) =>
                    toast.error(err instanceof Error ? err.message : String(err))
                  )
              }}
              onApproval={(botName, requestId, decision) => {
                void handleScopedApproval(botName, requestId, decision)
              }}
              onAnswerQuestion={(botName, requestId, answers) => {
                void handleScopedAnswerQuestion(botName, requestId, answers)
              }}
              onDismissQuestion={(botName, requestId) => {
                void handleScopedDismissQuestion(botName, requestId)
              }}
              onReplyMode={(mode) => {
                void window.manta
                  .updateGroup(activeGroup.id, { replyMode: mode })
                  .then(setGroups)
                  .catch(() => {})
              }}
              onDelete={() => handleDeleteGroup(activeGroup.id)}
              onOpenMemory={(botName) => openMemoryFacts(botName)}
              onManageMembers={() => setManagingGroupId(activeGroup.id)}
              onOpenMemberHome={openMemberHome}
              avatarSrcFor={(bot) => avatarSrcFor(bot)}
            />
          </div>
        ) : current && currentWorkerId ? (
          <div
            className="chat-appearance flex min-w-0 flex-1 flex-col"
            style={chatAppearanceStyle}
          >
            <WorkerView
              bot={current}
              draft={draftFor(botDraftKey(current.name, { kind: 'worker', id: currentWorkerId }))}
              onDraftChange={(value) =>
                setDraftFor(
                  botDraftKey(current.name, { kind: 'worker', id: currentWorkerId }),
                  value
                )
              }
              worker={currentWorker}
              read={workerReads[currentWorkerKey] ?? null}
              readError={workerReadErrors[currentWorkerKey] ?? false}
              accountLabel={(() => {
                const summary =
                  currentWorker ?? workerReads[currentWorkerKey]?.worker ?? null
                return summary ? accountLabel(summary.agent, summary.account) : ''
              })()}
              prompts={(workerPrompts[current.name] ?? []).filter(
                (prompt) => prompt.workerId === currentWorkerId
              )}
              workerNameOf={(workerId) =>
                (workersByBot[current.name] ?? []).find(
                  (worker) => worker.id === workerId
                )?.workerName
              }
              onBack={() => openWorker(current.name, null)}
              onSend={async (text) => {
                try {
                  const result = await window.manta.sendWorkerMessage(
                    current.name,
                    currentWorkerId,
                    text
                  )
                  // A queued brief emits no task event (nothing
                  // started), so refresh the read and the worker
                  // list here; a started task refreshes again via
                  // its own events.
                  const key = currentWorkerKey
                  void window.manta
                    .readWorker(current.name, currentWorkerId)
                    .then((read) =>
                      setWorkerReads((prev) => ({ ...prev, [key]: read }))
                    )
                    .catch(() => {})
                  void window.manta
                    .listWorkers(current.name)
                    .then((list) =>
                      setWorkersByBot((prev) => ({
                        ...prev,
                        [current.name]: list
                      }))
                    )
                    .catch(() => {})
                  return result.queued ? 'queued' : 'sent'
                } catch (err) {
                  return err instanceof Error ? err.message : String(err)
                }
              }}
              onStop={() => {
                void window.manta
                  .stopWorker(current.name, currentWorkerId)
                  .catch(() => {})
              }}
              onApproval={(requestId, decision) => {
                void handleWorkerApproval(current.name, requestId, decision)
              }}
              onAnswerQuestion={(requestId, answers) => {
                void handleWorkerAnswerQuestion(current.name, requestId, answers)
              }}
              onDismissQuestion={(requestId) => {
                void handleWorkerDismissQuestion(current.name, requestId)
              }}
            />
          </div>
        ) : current && currentChat ? (
          <div
            className="chat-appearance flex min-w-0 flex-1 flex-col"
            style={chatAppearanceStyle}
          >
            <SideChatView
              bot={current}
              chat={currentChat}
              draft={draftFor(botDraftKey(current.name, { kind: 'chat', id: currentChat.id }))}
              onDraftChange={(value) =>
                setDraftFor(
                  botDraftKey(current.name, { kind: 'chat', id: currentChat.id }),
                  value
                )
              }
              items={chatMessages[currentChatKey] ?? []}
              busy={chatBusy[currentChatKey] ?? false}
              approvals={chatApprovals[currentChatKey] ?? []}
              questions={chatQuestions[currentChatKey] ?? []}
              catalog={chatCatalogs[currentChatKey] ?? null}
              onModel={(model) => {
                void window.manta
                  .setSessionModel(current.name, model || null, {
                    chatId: currentChat.id
                  })
                  .then(() => loadChatCatalog(current.name, currentChat.id))
                  .catch(() => {})
              }}
              onEffort={(effort) => {
                void window.manta
                  .setSessionEffort(current.name, effort || null, {
                    chatId: currentChat.id
                  })
                  .then(() => loadChatCatalog(current.name, currentChat.id))
                  .catch(() => {})
              }}
              onBack={() => openChat(current.name, null)}
              onSend={(text, attachments) => {
                void window.manta
                  .sendChatMessage(
                    current.name,
                    currentChat.id,
                    text,
                    attachments.length > 0 ? attachments : undefined
                  )
                  .catch(() => {})
              }}
              onStop={() => {
                void window.manta.stopChatTurn(current.name, currentChat.id).catch(() => {})
              }}
              onRename={(title) => {
                void window.manta
                  .renameChat(current.name, currentChat.id, title)
                  .then((list) =>
                    setChats((prev) => ({ ...prev, [current.name]: list }))
                  )
                  .catch(() => {})
              }}
              onDelete={() => {
                requestDeleteChat(current.name, currentChat.id, currentChat.title)
              }}
              onApproval={(requestId, decision) => {
                void handleScopedApproval(current.name, requestId, decision)
              }}
              onAnswerQuestion={(requestId, answers) => {
                void handleScopedAnswerQuestion(current.name, requestId, answers)
              }}
              onDismissQuestion={(requestId) => {
                void handleScopedDismissQuestion(current.name, requestId)
              }}
              onToggleTool={(id) => {
                setChatMessages((prev) => ({
                  ...prev,
                  [currentChatKey]: (prev[currentChatKey] ?? []).map((item) =>
                    item.kind === 'tool' && item.id === id
                      ? { ...item, open: !item.open }
                      : item
                  )
                }))
              }}
              onOpenMemory={() => openMemoryFacts(current.name)}
              onOpenTidyReview={() => setTidyReviewBot(current.name)}
              dock={
                currentDockGroups.own.length > 0 ||
                currentDockGroups.elsewhere.length > 0
                  ? {
                      own: currentDockGroups.own,
                      elsewhere: elsewhereDockRows,
                      open: workerDockOpen[current.name] ?? false,
                      onToggle: () =>
                        setWorkerDockOpen((prev) => ({
                          ...prev,
                          [current.name]: !(prev[current.name] ?? false)
                        })),
                      onClose: () =>
                        setWorkerDockOpen((prev) => ({
                          ...prev,
                          [current.name]: false
                        })),
                      onOpenWorker: (workerId) => {
                        openWorker(current.name, workerId)
                        setWorkerDockOpen((prev) => ({
                          ...prev,
                          [current.name]: false
                        }))
                      },
                      onStopWorker: (worker) =>
                        handleStopWorker(current.name, worker.id),
                      onOpenElsewhere: openElsewhereDockRow
                    }
                  : null
              }
            />
          </div>
        ) : current ? (
          <>
          <div
            className="chat-appearance relative flex min-w-0 flex-1 flex-col @container"
            style={chatAppearanceStyle}
            {...mainDrop.dropProps}
          >
            {mainDrop.dragActive && <DropAttachOverlay />}
            <div className="chat-header pointer-events-none absolute inset-x-0 top-0 z-20 flex h-12 items-center gap-1.5 px-3">
              {/* Identity chip: Orca's BotHomeBanner pill (avatar + name +
                  status note), centered over the pane as an overlaid
                  title bar (batch AG, AE #16 — the bar form this
                  replaced was AE's recorded deviation). The strip is
                  transparent and click-through except its controls;
                  the transcript insets below it. Opening the pill
                  opens the bot's panel on Activity, as Orca's does.
                  Batch AP: the pill's surface is Orca's exactly —
                  --notice-surface with the --bot-home-banner-shadow
                  token (the ring-1/shadow-md approximation is gone),
                  a 24px avatar, and the pill sits 8px below the pane
                  top (the 48px strip centers it there), hiding when
                  the pane narrows to Orca's 264px cutoff. The strip
                  no longer carries a settings gear or a panel toggle:
                  Orca's pane header has neither — bot settings open
                  from the panel's own header gear, and the panel
                  toggle lives in the titlebar (BENCHMARK §41). */}
              <button
                type="button"
                className="bot-home-chip pointer-events-auto absolute top-1/2 left-1/2 flex h-8 max-w-[55%] min-w-0 -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-(--notice-surface) pr-3 pl-1 shadow-(--bot-home-banner-shadow) @max-[264px]:hidden focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                aria-label={translate('{name} のパネルを開く', { name: current.name })}
                onClick={() => {
                  setPanelTab('activity')
                  setPanelOpen(current.name, true)
                }}
              >
                <span className="relative shrink-0">
                  <BotAvatar
                    name={current.name}
                    avatar={current.avatar}
                    uploadSrc={avatarSrcFor(current)}
                    color={current.avatarColor}
                    className="size-6 rounded-full"
                  />
                  {(botAttention(current) || failures[current.name]) && (
                    <span
                      className={cn(
                        'absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-background',
                        botAttention(current) === 'approval' ||
                          botAttention(current) === 'question'
                          ? 'bg-agent-question'
                          : 'bg-destructive'
                      )}
                    />
                  )}
                </span>
                {/* Orca's banner carries avatar + name only (batch AM,
                    F8): its note slot is shared-home attribution, so
                    the live activity text this pill used to show is
                    gone — activity lives in the sidebar card and the
                    panel, as Orca's does. The avatar's attention dot
                    stays: the header rebuild's recorded design. The
                    name is a fixed 14px/20px (batch AZ): Orca's banner
                    CSS sets it in px, while text-sm here would ride
                    the chat appearance scope's --text-sm (13px). */}
                <span className="max-w-[200px] truncate text-[14px] leading-5 font-medium text-foreground">
                  {current.name}
                </span>
              </button>
              {promptCache?.timerEnabled && current.agent === 'claude-code' && (
                <span className="pointer-events-auto">
                  <PromptCacheCountdown
                    botName={current.name}
                    ttlMs={promptCache.ttlMs}
                  />
                </span>
              )}
              <span className="flex-1" />
              {/* The account menu: the bot's account, its identity and
                  sign-in state, account switching, and the login actions.
                  ログインする/ログインし直す and 再確認 live here and
                  nowhere else they can be lost — always reachable, the
                  auth-fix invariant — replacing the old account dropdown,
                  the inline login text, and the text-button row. */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="account-menu-trigger pointer-events-auto shrink-0 text-muted-foreground"
                    aria-label={translate('アカウント')}
                    title={translate('アカウント')}
                  >
                    {/* Name + chevron only (batch W): the shield-check
                        that used to ride here read as decoration —
                        the owner couldn't tell what it meant. Login
                        state lives inside the menu (label + usage)
                        and in Settings → Accounts. */}
                    <span className="max-w-32 truncate">
                      {accountLabel(current.agent, current.account)}
                    </span>
                    <ChevronDown className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-60">
                  <DropdownMenuLabel>
                    {current.identity?.email ?? accountLabel(current.agent, current.account)}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {agentLabel(current.agent)} ·{' '}
                      {current.loginStatus.loggedIn ? translate('ログイン済み') : translate('未ログイン')}
                    </span>
                    {current.loginStatus.loggedIn && (
                      <span className="block text-xs font-normal">
                        <UsageBlock
                          provider={current.agent}
                          account={current.account}
                          compact
                        />
                      </span>
                    )}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {currentAccounts.map((account) => (
                    <DropdownMenuItem
                      key={account.name}
                      onSelect={() => void handleSetAccount(account.name)}
                    >
                      {account.name === current.account ? (
                        <Check />
                      ) : (
                        <span className="size-4 shrink-0" />
                      )}
                      <span className="truncate">
                        {accountLabel(account.provider, account.name)}
                      </span>
                      {!account.loginStatus.loggedIn && (
                        <span className="text-muted-foreground">{translate('（未ログイン）')}</span>
                      )}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => void handleLogin()}
                    disabled={currentLogin?.active ?? false}
                  >
                    <KeyRound />
                    {currentLogin?.active
                      ? translate('ログイン中…')
                      : current.loginStatus.loggedIn
                        ? translate('ログインし直す')
                        : translate('ログインする')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void refresh()}>
                    <RefreshCw />
                    {translate('ログイン状態を再確認')}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setSettingsPage('accounts')
                      setView('settings')
                    }}
                  >
                    <Settings />
                    {translate('アカウント管理…')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {/* Batch AP: no settings gear and no panel toggle in
                  this strip (see the pill's note above). The account
                  menu above stays — it is the one place the login
                  actions always live (the auth-fix invariant), a
                  recorded Manta-side need Orca meets elsewhere;
                  BENCHMARK §41. */}
            </div>
            <div className="relative min-h-0 flex-1">
              {mainFind.open && <FindBar find={mainFind} />}
              <SelectionQuotePopover
                containerRef={scrollRef}
                onAdd={(text) => {
                  setDraft(appendSelectionQuote(draft, formatSelectionQuote(text)))
                  mainTextareaRef.current?.focus()
                }}
              />
              <div
                ref={scrollRef}
                onScroll={handleScroll}
                onWheel={(e) => {
                  if (e.deltaY < 0) scrollUpGestureRef.current = true
                }}
                onTouchMove={() => {
                  scrollUpGestureRef.current = true
                }}
                className="scrollbar-sleek h-full overflow-y-auto"
              >
                <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5 px-[5px] pt-12 pb-6">
                  {showFirstScreen ? (
                    <BotFirstScreen
                      bot={current}
                      agentLabel={agentLabel(current.agent)}
                      availability={currentAvailability}
                      installing={installingAgent === current.agent}
                      installError={
                        installingAgent === null ? installError : null
                      }
                      onInstall={() => void handleInstallAgent(current.agent)}
                      onLogin={() => void handleLogin()}
                      loginActive={currentLogin?.active ?? false}
                      busy={currentBusy}
                      failure={failures[current.name] ?? null}
                      onRetry={() => void handleRetryKickoff(current.name)}
                    />
                  ) : (
                    currentMessages.length === 0 && (
                      <div className="chat-empty flex flex-col items-center gap-1 py-16 text-center">
                        <p className="text-sm text-chat-foreground">
                          {current.name} {translate('に話しかけてみましょう。')}</p>
                        <p className="text-[13px] text-chat-foreground-faint">
                          {translate('エージェントはこの Bot 専用のフォルダで、割り当てられたアカウントを使って動きます。')}</p>
                      </div>
                    )
                  )}
                  {transcriptItems.map((item, index) => {
                    // Batch BB: while the limit dock shows, the stop's
                    // own transcript notice is suppressed (Orca's rule).
                    if (index === dockSuppressedIndex) return null
                    const row =
                      item.kind === 'toolrun' ? (
                      <ToolRun
                        key={`run-${item.items[0]?.id ?? index}`}
                        items={item.items}
                        open={
                          toolRunOpen[item.items[0]?.id ?? ''] ??
                          item.items.some((entry) => entry.state === 'running')
                        }
                        onToggleRun={() => {
                          const firstId = item.items[0]?.id
                          if (!firstId) return
                          setToolRunOpen((prev) => ({
                            ...prev,
                            [firstId]:
                              !(prev[firstId] ??
                                item.items.some((entry) => entry.state === 'running'))
                          }))
                        }}
                        onToggleItem={(id) => current && toggleTool(current.name, id)}
                      />
                    ) : item.kind === 'tool' ? (
                      <ToolRow
                        key={item.id}
                        item={item}
                        onToggle={() => current && toggleTool(current.name, item.id)}
                      />
                    ) : item.kind === 'worker' ? (
                      dispatchById.get(item.dispatchId) ? (
                        <WorkerCard
                          key={`worker-${item.dispatchId}`}
                          dispatch={dispatchById.get(item.dispatchId)!}
                          accountLabel={accountLabel(
                            dispatchById.get(item.dispatchId)!.agent,
                            dispatchById.get(item.dispatchId)!.account
                          )}
                          onDiscard={(dispatchId) =>
                            void handleDiscardDispatch(dispatchId)
                          }
                          onOpenWorker={(workerId) =>
                            current && openWorker(current.name, workerId)
                          }
                        />
                      ) : (
                        <div
                          key={`worker-${item.dispatchId}`}
                          className="worker-card flex min-h-6 items-center gap-1.5 font-sans text-sm text-chat-foreground-faint"
                        >
                          {translate('ワーカーの記録を読み込んでいます…')}</div>
                      )
                    ) : item.memoryUpdated ? (
                      <MemoryUpdatedRow
                        key={index}
                        note={item.memoryUpdated}
                        onOpenMemory={() => current && openMemoryFacts(current.name)}
                      />
                    ) : item.tidyUp ? (
                      <TidyUpLine
                        key={index}
                        note={item.tidyUp}
                        onOpenReview={() => current && setTidyReviewBot(current.name)}
                      />
                    ) : item.hostTurn ? (
                      <div key={index} data-host-turn={item.hostTurn}>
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
                    ) : item.role === 'user' ? (
                      <div key={index} className="group flex w-full flex-col items-end">
                        <div className="min-w-0 max-w-[80%] rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground-strong">
                          {item.scheduleName && (
                            <div className="message-schedule mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
                              <Clock className="size-3" />
                              {translate('スケジュール「')}{item.scheduleName}{translate('」')}</div>
                          )}
                          {item.workerWakeName && (
                            <div className="message-worker-wake mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
                              <Bot className="size-3" />
                              {translate('ワーカー「')}{item.workerWakeName}{translate('」')}</div>
                          )}
                          {item.itemWakeNumber !== undefined && (
                            <div className="message-item-wake mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
                              <ListTodo className="size-3" />
                              {translate('項目「#')}{item.itemWakeNumber}
                              {item.itemWakeTitle ? ` ${item.itemWakeTitle}` : ''}{translate('」')}</div>
                          )}
                          {item.autoContinue && (
                            <div className="message-auto-continue mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
                              <Clock className="size-3" />
                              {translate('使用量制限のリセット後に自動再開')}</div>
                          )}
                          {item.steered && (
                            <div className="message-steered mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
                              <ArrowUp className="size-3" />
                              {translate('実行中のターンへ割り込み')}</div>
                          )}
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
                          onReply={() => beginReply(item)}
                        />
                      </div>
                    ) : item.role === 'assistant' ? (
                      <div
                        key={index}
                        data-quote-source
                        className="group relative max-w-full text-sm leading-relaxed text-chat-foreground select-text"
                      >
                        {item.scheduleResult && item.scheduleName && (
                          <div className="message-schedule-result mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
                            <Clock className="size-3" />
                            {translate('スケジュール「')}{item.scheduleName}{translate('」の結果')}</div>
                        )}
                        {item.text ? (
                          <>
                            <MarkdownMessage text={item.text} />
                            <MessageActions
                              text={item.text}
                              at={item.at}
                              onReply={() => beginReply(item)}
                            />
                          </>
                        ) : currentBusy ? (
                          <span className="text-chat-foreground-faint">…</span>
                        ) : null}
                      </div>
                    ) : (
                      <SystemRow
                        key={index}
                        item={item}
                        failureGuidance={
                          item.failure && current ? (
                            <FailureGuidance
                              failure={item.failure}
                              agent={current.agent}
                              account={current.account}
                              accountLabel={accountLabel(current.agent, current.account)}
                              loginActive={currentLogin?.active ?? false}
                              onLogin={() => void handleLogin()}
                            />
                          ) : null
                        }
                      />
                    )
                    const isFindCurrent = mainFind.currentRow === index
                    return (
                      <Fragment
                        key={
                          item.kind === 'tool'
                            ? item.id
                            : item.kind === 'worker'
                              ? `worker-${item.dispatchId}`
                              : item.kind === 'toolrun'
                                ? `run-${item.items[0]?.id ?? index}`
                                : index
                        }
                      >
                        {index === newDividerIndex && (
                          <div className="new-messages-divider flex items-center gap-2 text-[11px] font-medium text-primary">
                            <span className="h-px flex-1 bg-primary/40" />
                            {translate('ここから新しいメッセージ')}<span className="h-px flex-1 bg-primary/40" />
                          </div>
                        )}
                        <div
                          data-find-current={isFindCurrent || undefined}
                          className={findRowClass(isFindCurrent)}
                        >
                          {row}
                        </div>
                      </Fragment>
                    )
                  })}
                  {currentApprovals.map((approval, approvalIndex) => (
                    <SecuritySurface key={approval.requestId}>
                      <div
                        className="approval-panel rounded-lg border border-border bg-card dark:border-foreground/10 dark:bg-[color-mix(in_srgb,var(--foreground)_4.5%,var(--card))]"
                        onKeyDown={(e) => {
                          // Enter allows, Esc denies (Orca's approval
                          // card keys) — never while typing: the
                          // feedback field keeps its keys, an IME
                          // composition is left alone, and Esc in the
                          // field clears the typed reason first
                          // (Orca's reply-footer shape).
                          if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
                          if (e.nativeEvent.isComposing) return
                          if (e.key === 'Enter') {
                            if (isEditableTarget(e.target)) return
                            e.preventDefault()
                            void handleApproval(approval.requestId, 'allow')
                          } else if (e.key === 'Escape') {
                            if (isEditableTarget(e.target)) {
                              if ((approvalFeedback[approval.requestId] ?? '') !== '') {
                                e.preventDefault()
                                setApprovalFeedback((prev) => ({
                                  ...prev,
                                  [approval.requestId]: ''
                                }))
                              }
                              return
                            }
                            e.preventDefault()
                            void handleApproval(
                              approval.requestId,
                              'deny',
                              approvalFeedback[approval.requestId]
                            )
                          }
                        }}
                      >
                        <div className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-2">
                          <div className="flex items-start gap-1.5">
                            <ShieldQuestion className="mt-[5px] size-3.5 shrink-0 text-chat-foreground-faint" />
                            <span className="min-w-0 flex-1 text-sm leading-relaxed font-medium text-chat-foreground">
                              {translate('ツールの使用許可：')}{approval.toolName}
                            </span>
                          </div>
                          <div className="pl-5 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-chat-foreground">
                            {approval.summary}
                          </div>
                          {approval.alwaysAllowLabel && (
                            <div className="pl-5 text-xs text-chat-foreground-faint">
                              {translate('常に許可の範囲：')}{approval.alwaysAllowLabel}
                            </div>
                          )}
                          {approval.detail && approval.detail !== '{}' && (
                            <div className="pl-5">
                              <button
                                type="button"
                                className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-chat-foreground-faint hover:bg-chat-foreground/5"
                                onClick={() =>
                                  setApprovalDetailsOpen((prev) => ({
                                    ...prev,
                                    [approval.requestId]: !prev[approval.requestId]
                                  }))
                                }
                              >
                                {translate('詳細')}<ChevronDown
                                  className={cn(
                                    'size-3.5 transition-transform',
                                    approvalDetailsOpen[approval.requestId] &&
                                      '-rotate-180'
                                  )}
                                />
                              </button>
                              {approvalDetailsOpen[approval.requestId] && (
                                <pre className="scrollbar-sleek mt-1 max-h-64 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code break-words whitespace-pre-wrap text-chat-foreground">
                                  {approval.detail}
                                </pre>
                              )}
                            </div>
                          )}
                          <div className="pl-5">
                            <Input
                              className="h-7 text-[13px]"
                              value={approvalFeedback[approval.requestId] ?? ''}
                              onChange={(e) =>
                                setApprovalFeedback((prev) => ({
                                  ...prev,
                                  [approval.requestId]: e.target.value
                                }))
                              }
                              placeholder={translate('拒否の理由（任意）— Claude では Bot にそのまま伝わります')}
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-5">
                            <Button
                              size="xs"
                              autoFocus={approvalIndex === 0}
                              title="Enter"
                              onClick={() =>
                                void handleApproval(approval.requestId, 'allow')
                              }
                            >
                              {translate('許可')}<ButtonKeyHint />
                            </Button>
                            {approval.alwaysAllowLabel && (
                              <Button
                                size="xs"
                                className="bg-chat-foreground/5 text-foreground shadow-none hover:bg-chat-foreground/10"
                                onClick={() =>
                                  void handleApproval(approval.requestId, 'allow_always')
                                }
                              >
                                {translate('常に許可')}</Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              className="text-muted-foreground"
                              title="Esc"
                              onClick={() =>
                                void handleApproval(
                                  approval.requestId,
                                  'deny',
                                  approvalFeedback[approval.requestId]
                                )
                              }
                            >
                              {translate('拒否')}</Button>
                          </div>
                        </div>
                      </div>
                    </SecuritySurface>
                  ))}
                  {currentWorkerApprovals.map(
                    (prompt, promptIndex) =>
                      prompt.kind === 'approval' && (
                        <SecuritySurface key={prompt.requestId}>
                          <div
                            className="approval-panel rounded-lg border border-border bg-card dark:border-foreground/10 dark:bg-[color-mix(in_srgb,var(--foreground)_4.5%,var(--card))]"
                            onKeyDown={(e) => {
                              // The same card keys as a bot approval:
                              // Enter allows, Esc denies, never while
                              // typing or composing.
                              if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
                              if (e.nativeEvent.isComposing) return
                              if (isEditableTarget(e.target)) return
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                void handleWorkerApproval(
                                  current.name,
                                  prompt.requestId,
                                  'allow'
                                )
                              } else if (e.key === 'Escape') {
                                e.preventDefault()
                                void handleWorkerApproval(
                                  current.name,
                                  prompt.requestId,
                                  'deny'
                                )
                              }
                            }}
                          >
                            <div className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-2">
                              <div className="flex items-start gap-1.5">
                                <Workflow className="mt-[5px] size-3.5 shrink-0 text-chat-foreground-faint" />
                                <span className="min-w-0 flex-1 text-sm leading-relaxed font-medium text-chat-foreground">
                                  {translate('ワーカー「')}{prompt.workerName}{translate('」の承認待ち：')}{prompt.toolName}
                                </span>
                              </div>
                              <div className="pl-5 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-chat-foreground">
                                {prompt.summary}
                              </div>
                              {prompt.alwaysAllowLabel && (
                                <div className="pl-5 text-xs text-chat-foreground-faint">
                                  {translate('常に許可の範囲：')}{prompt.alwaysAllowLabel}
                                </div>
                              )}
                              {prompt.detail && prompt.detail !== '{}' && (
                                <div className="pl-5">
                                  <button
                                    type="button"
                                    className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-chat-foreground-faint hover:bg-chat-foreground/5"
                                    onClick={() =>
                                      setApprovalDetailsOpen((prev) => ({
                                        ...prev,
                                        [prompt.requestId]: !prev[prompt.requestId]
                                      }))
                                    }
                                  >
                                    {translate('詳細')}<ChevronDown
                                      className={cn(
                                        'size-3.5 transition-transform',
                                        approvalDetailsOpen[prompt.requestId] &&
                                          '-rotate-180'
                                      )}
                                    />
                                  </button>
                                  {approvalDetailsOpen[prompt.requestId] && (
                                    <pre className="scrollbar-sleek mt-1 max-h-64 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code break-words whitespace-pre-wrap text-chat-foreground">
                                      {prompt.detail}
                                    </pre>
                                  )}
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-5">
                                <Button
                                  size="xs"
                                  autoFocus={promptIndex === 0 && currentApprovals.length === 0}
                                  title="Enter"
                                  onClick={() =>
                                    void handleWorkerApproval(
                                      current.name,
                                      prompt.requestId,
                                      'allow'
                                    )
                                  }
                                >
                                  {translate('許可')}<ButtonKeyHint />
                                </Button>
                                {prompt.alwaysAllowLabel && (
                                  <Button
                                    size="xs"
                                    className="bg-chat-foreground/5 text-foreground shadow-none hover:bg-chat-foreground/10"
                                    onClick={() =>
                                      void handleWorkerApproval(
                                        current.name,
                                        prompt.requestId,
                                        'allow_always'
                                      )
                                    }
                                  >
                                    {translate('常に許可')}</Button>
                                )}
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  className="text-muted-foreground"
                                  title="Esc"
                                  onClick={() =>
                                    void handleWorkerApproval(
                                      current.name,
                                      prompt.requestId,
                                      'deny'
                                    )
                                  }
                                >
                                  {translate('拒否')}</Button>
                              </div>
                            </div>
                          </div>
                        </SecuritySurface>
                      )
                  )}
                  {currentBusy && (
                    <TurnStatusLine
                      activity={currentActivity}
                      waiting={
                        currentApprovals.length > 0 ||
                        currentWorkerApprovals.length > 0 ||
                        !!currentQuestion ||
                        !!currentWorkerQuestionPending
                      }
                      elapsedSeconds={
                        currentTurnStartedAt
                          ? Math.max(
                              0,
                              Math.floor((tickNow - currentTurnStartedAt) / 1000)
                            )
                          : 0
                      }
                    />
                  )}
                </div>
              </div>
              {showJump && (
                <button
                  type="button"
                  aria-label={translate('最新のメッセージへ')}
                  title={translate('最新のメッセージへ')}
                  onClick={() => {
                    const el = scrollRef.current
                    if (el) {
                      followRef.current = true
                      el.scrollTop = el.scrollHeight
                      setShowJump(false)
                    }
                  }}
                  className="absolute right-4 bottom-3 flex size-8 items-center justify-center rounded-full border border-border bg-popover/80 text-popover-foreground shadow-md backdrop-blur hover:bg-popover"
                >
                  <ArrowDown className="size-4" />
                </button>
              )}
            </div>
            <div className="shrink-0 pb-3">
              <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2 px-[5px]">
                {current &&
                  (currentDockGroups.own.length > 0 ||
                    currentDockGroups.elsewhere.length > 0) && (
                    <WorkerDock
                      own={currentDockGroups.own}
                      elsewhere={elsewhereDockRows}
                      open={workerDockOpen[current.name] ?? false}
                      onToggle={() =>
                        setWorkerDockOpen((prev) => ({
                          ...prev,
                          [current.name]: !(prev[current.name] ?? false)
                        }))
                      }
                      onClose={() =>
                        setWorkerDockOpen((prev) => ({
                          ...prev,
                          [current.name]: false
                        }))
                      }
                      onOpenWorker={(workerId) => {
                        openWorker(current.name, workerId)
                        setWorkerDockOpen((prev) => ({
                          ...prev,
                          [current.name]: false
                        }))
                      }}
                      onStopWorker={(worker) =>
                        handleStopWorker(current.name, worker.id)
                      }
                      onOpenElsewhere={openElsewhereDockRow}
                    />
                  )}
                {runningDispatches.length > 0 && (
                  <div className="background-strip flex flex-col gap-0.5 rounded-xl border border-border bg-card p-1.5">
                    {runningDispatches.map((dispatch) => (
                      <div
                        key={dispatch.id}
                        className="flex items-center gap-2 rounded-lg px-2 py-1 text-[13px]"
                      >
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {translate('ワーカー「')}{dispatch.workerName}{translate('」')}</span>
                        <span className="min-w-0 flex-1 truncate text-foreground">
                          {dispatch.task}
                        </span>
                        <button
                          type="button"
                          className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                          title={translate('ワーカーを破棄')}
                          onClick={() => void handleDiscardDispatch(dispatch.id)}
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {currentPlan.length > 0 && (
                  <PlanPanel
                    entries={currentPlan}
                    open={!(planCollapsed[current.name] ?? false)}
                    onToggle={() =>
                      setPlanCollapsed((prev) => ({
                        ...prev,
                        [current.name]: !(prev[current.name] ?? false)
                      }))
                    }
                  />
                )}
                {currentQueue.items.length > 0 && (
                  <div className="queued-bar flex flex-col gap-0.5 rounded-xl border border-border bg-card p-1.5">
                    {currentQueue.items.length >= 2 && (
                      <div className="flex items-center gap-2 px-2 py-0.5">
                        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                          {currentQueue.held
                            ? translate('保留中のキュー')
                            : translate('送信待ちのキュー')}
                        </span>
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => void handleSendAllQueued()}
                        >
                          {translate('すべてまとめて送信')}</Button>
                      </div>
                    )}
                    {currentQueue.items.map((item) => (
                      <div
                        key={item.id}
                        className="queued-row flex items-start gap-1.5 rounded-lg px-1.5 py-1 text-[13px]"
                        draggable={queueEdit?.id !== item.id}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', item.id)
                          e.dataTransfer.effectAllowed = 'move'
                        }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault()
                          const draggedId = e.dataTransfer.getData('text/plain')
                          if (!draggedId || draggedId === item.id) return
                          const ids = currentQueue.items.map((entry) => entry.id)
                          const from = ids.indexOf(draggedId)
                          const to = ids.indexOf(item.id)
                          if (from < 0 || to < 0) return
                          ids.splice(from, 1)
                          ids.splice(to, 0, draggedId)
                          void window.manta.reorderQueued(current.name, ids)
                        }}
                      >
                        <GripVertical className="mt-0.5 size-3.5 shrink-0 cursor-grab text-muted-foreground" />
                        <span className="mt-0.5 shrink-0 text-xs text-muted-foreground">
                          {currentQueue.held ? translate('保留中') : translate('送信待ち')}
                        </span>
                        {queueEdit?.id === item.id ? (
                          <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <textarea
                              className="queued-edit w-full resize-none rounded-md border border-border bg-background px-2 py-1 text-[13px] text-foreground outline-none"
                              rows={2}
                              value={queueEdit.text}
                              onChange={(e) =>
                                setQueueEdit({ id: item.id, text: e.target.value })
                              }
                              autoFocus
                            />
                            <span className="flex gap-1">
                              <Button
                                size="xs"
                                onClick={() => void handleSaveQueuedEdit()}
                                disabled={!queueEdit.text.trim()}
                              >
                                {translate('保存')}</Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                className="text-muted-foreground"
                                onClick={() => setQueueEdit(null)}
                              >
                                {translate('キャンセル')}</Button>
                            </span>
                          </span>
                        ) : (
                          <>
                            <span className="queued-text min-w-0 flex-1 break-words whitespace-pre-wrap text-foreground">
                              {(() => {
                                // A queued reply shows its chip, not
                                // the raw quote block (batch AM, as
                                // Orca's queued cards do).
                                const quote = replyQuoteOf(item.text)
                                if (!quote) return item.text
                                return (
                                  <>
                                    <span className="mb-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                      <Reply className="size-3 shrink-0" />
                                      {quote.author === 'agent' && quote.label
                                        ? translate('{name} への返信', {
                                            name: quote.label
                                          })
                                        : translate('自分のメッセージへの返信')}
                                    </span>
                                    {quote.rest}
                                  </>
                                )
                              })()}
                            </span>
                            {item.attachments && item.attachments.length > 0 && (
                              <span className="mt-0.5 flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
                                <Paperclip className="size-3" />
                                {item.attachments.length}
                              </span>
                            )}
                            {currentBusy && !currentQueue.held && (
                              <button
                                type="button"
                                className="queued-steer shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                                title={translate('実行中のターンへ割り込ませる')}
                                onClick={() => void handleSteerQueued(item.id)}
                              >
                                {translate('今すぐ送信')}</button>
                            )}
                            <button
                              type="button"
                              className="queued-edit-button flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                              title={translate('キューの内容を編集')}
                              onClick={() =>
                                setQueueEdit({ id: item.id, text: item.text })
                              }
                            >
                              <Pencil className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              className="queued-remove flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                              title={translate('キューから取り除く')}
                              onClick={() => void handleRemoveQueued(item.id)}
                            >
                              <X className="size-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                    {currentQueue.held && (
                      <div className="flex justify-end px-1 pt-0.5">
                        <Button size="xs" onClick={() => void handleReleaseQueue()}>
                          {translate('キューを送信')}</Button>
                      </div>
                    )}
                  </div>
                )}
                {current.paused && (
                  <div className="paused-banner flex items-center gap-2 rounded-xl border border-chat-warning/40 bg-chat-warning/10 px-3 py-2 text-[13px] text-foreground">
                    <span className="min-w-0 flex-1">
                      {translate('この Bot は一時停止中です。送信は拒否されます。')}</span>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleTogglePaused()}
                    >
                      {translate('再開する')}</Button>
                  </div>
                )}
                {currentLogin && currentTarget && (
                  <LoginPanel
                    run={currentLogin}
                    code={loginCode}
                    onCodeChange={setLoginCode}
                    onSend={(target) => void handleLoginInput(target)}
                    onCancel={(target) => void handleLoginCancel(target)}
                    onDismiss={dismissLogin}
                  />
                )}
                {showDispatch && (
                  <div className="dispatch-panel rounded-xl border border-border bg-card p-3">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 text-sm font-medium text-card-foreground">
                        {translate('ワーカーに作業を依頼')}</span>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => setShowDispatch(false)}
                      >
                        {translate('閉じる')}</Button>
                    </div>
                    {current.workers.length === 0 || current.projects.length === 0 ? (
                      <div className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        {translate("依頼にはワーカーとプロジェクトが必要です。「設定」から\n                        プロジェクトとワーカーを追加してください。")}</div>
                    ) : (
                      <>
                        <div className="mt-2.5 flex gap-2">
                          <FormSelect
                            className="flex-1"
                            value={effectiveDispatchWorker}
                            onValueChange={setDispatchWorker}
                            options={current.workers.map((worker) => ({
                              value: worker.name,
                              label: translate('{name}（{value} · {account}）', { name: worker.name, value: agentLabel(worker.agent), account: accountLabel(worker.agent, worker.account) })
                            }))}
                          />
                          <FormSelect
                            className="flex-1"
                            value={effectiveDispatchProject}
                            onValueChange={setDispatchProject}
                            options={current.projects.map((project) => ({
                              value: project.path,
                              label: translate('{name}（{value}）', { name: project.name, value: project.kind === 'git' ? 'Git' : translate('フォルダ') })
                            }))}
                          />
                        </div>
                        <Textarea
                          className="mt-2 w-full resize-none"
                          value={dispatchTask}
                          onChange={(e) => setDispatchTask(e.target.value)}
                          placeholder={translate('ワーカーへの作業内容（例： README の誤字を直して）')}
                          rows={3}
                          autoFocus
                        />
                        {dispatchError && (
                          <div className="form-error mt-2 text-xs text-destructive">
                            {dispatchError}
                          </div>
                        )}
                        <div className="mt-2 flex items-center gap-2">
                          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                            {translate("Git リポジトリでは新しいワークツリーで作業します。結果は\n                            このチャットに戻ります。")}</span>
                          <Button
                            size="sm"
                            onClick={() => void handleDispatch()}
                            disabled={!dispatchTask.trim()}
                          >
                            {translate('依頼する')}</Button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                {current && limitDockFailure?.failure && (
                  <UsageLimitDockCard
                    failure={limitDockFailure.failure}
                    agent={current.agent}
                    message={limitDockFailure.message}
                    pendingContinue={
                      queues[current.name]?.pendingContinue ?? null
                    }
                    continueCancelled={
                      continueCancelledFor[current.name] ===
                      limitDockFailure.message
                    }
                    onCancelAutoContinue={() =>
                      handleCancelAutoContinue(current.name)
                    }
                    onResumeAutoContinue={() =>
                      handleResumeAutoContinue(current.name)
                    }
                    onContinueNow={() =>
                      handleContinueAfterLimit(current.name)
                    }
                  />
                )}
                {currentQuestion ? (
                  <QuestionPanel
                    key={currentQuestion.requestId}
                    pending={currentQuestion}
                    joinedTop={!!limitDockFailure}
                    onAnswer={(requestId, answers) =>
                      void handleAnswerQuestion(requestId, answers)
                    }
                    onDismiss={(requestId) => void handleDismissQuestion(requestId)}
                  />
                ) : currentWorkerQuestionPending ? (
                  <QuestionPanel
                    key={currentWorkerQuestionPending.requestId}
                    pending={currentWorkerQuestionPending}
                    joinedTop={!!limitDockFailure}
                    onAnswer={(requestId, answers) =>
                      void handleWorkerAnswerQuestion(current.name, requestId, answers)
                    }
                    onDismiss={(requestId) =>
                      void handleWorkerDismissQuestion(current.name, requestId)
                    }
                  />
                ) : (
                  <div
                    className={cn(
                      'composer relative rounded-xl border border-chat-composer-border bg-chat-composer-surface p-1.5 shadow-xs',
                      limitDockFailure && 'rounded-t-none'
                    )}
                  >
                    {slashOpen && (
                      <div className="slash-picker scrollbar-sleek absolute inset-x-0 bottom-full z-10 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-md">
                        {slashItems.map((item, itemIndex) => (
                          <button
                            key={item.key}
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
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {item.section}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    <AttachmentChips
                      attachments={currentAttachments}
                      onRemove={handleRemoveAttachment}
                    />
                    {currentReplyTarget && (
                      <ReplyQuoteChip
                        author={currentReplyTarget.author}
                        label={currentReplyTarget.label}
                        excerpt={currentReplyTarget.excerpt}
                        onClear={() =>
                          setReplyTargets((prev) => ({
                            ...prev,
                            [current.name]: null
                          }))
                        }
                      />
                    )}
                    <div className="relative">
                      {chatBehavior.composerMarkdown && (
                        <ComposerBackdrop
                          text={draft}
                          metricsClassName="px-2 pt-1.5 text-sm"
                          barLeft={-5}
                          innerRef={composerBackdropInnerRef}
                          className={mainComposing ? 'invisible' : undefined}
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
                            onAttachments: (staged) =>
                              setPendingAttachments((prev) => ({
                                ...prev,
                                [current.name]: [
                                  ...(prev[current.name] ?? []),
                                  ...staged
                                ]
                              }))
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
                      }}
                      onCompositionStart={() => {
                        ime.setComposing(true)
                        setMainComposing(true)
                      }}
                      onCompositionEnd={() => {
                        ime.setComposing(false)
                        setMainComposing(false)
                      }}
                      onKeyDown={(e) => {
                        // IME: an Enter that belongs to a composition
                        // (confirming a conversion) must never send,
                        // and no composer shortcut fires mid-composition.
                        if (ime.ownsKeyDown(e)) return
                        if (ime.isComposing()) return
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
                        if (slashOpen) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault()
                            setSlashIndex((index) =>
                              Math.min(index + 1, slashItems.length - 1)
                            )
                            return
                          }
                          if (e.key === 'ArrowUp') {
                            e.preventDefault()
                            setSlashIndex((index) => Math.max(index - 1, 0))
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
                            setSlashDismissed(draft)
                            return
                          }
                        }
                        if (
                          chatBehavior.composerMarkdown &&
                          applyComposerMarkdownKey(e, draft, setDraft)
                        ) {
                          return
                        }
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          // The alternate send while a turn runs:
                          // ⌘/Ctrl+Enter steers into the running turn
                          // instead of queueing (Orca's follow-up split).
                          if ((e.metaKey || e.ctrlKey) && currentBusy) {
                            void handleSteerSend()
                          } else {
                            void handleSend()
                          }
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
                            stepRecall('back')
                          ) {
                            e.preventDefault()
                          }
                          if (
                            e.key === 'ArrowDown' &&
                            onLastLine &&
                            stepRecall('forward')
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
                              ? translate('応答中… Enter でキュー、⌘Enter で割り込み')
                              : translate('{name} へのメッセージ', { name: current.name })
                      }
                      rows={2}
                      disabled={current.paused}
                      style={
                        chatBehavior.composerMarkdown && !mainComposing
                          ? {
                              color: 'transparent',
                              caretColor: 'var(--chat-foreground-strong)'
                            }
                          : undefined
                      }
                      className="scrollbar-sleek max-h-[8lh] min-h-12 w-full resize-none bg-transparent px-2 pt-1.5 text-sm text-chat-foreground-strong outline-none placeholder:text-chat-foreground-faint disabled:opacity-60"
                      />
                      {promptSuggestion && (
                        <PromptSuggestionGhost
                          suggestion={promptSuggestion}
                          metricsClassName="px-2 pt-1.5 text-sm"
                          onAccept={() => setDraft(promptSuggestion)}
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 px-0.5 pt-0.5">
                      <button
                        type="button"
                        className={cn(
                          'dispatch-toggle flex size-8 shrink-0 items-center justify-center rounded-full focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
                          showDispatch
                            ? 'bg-foreground/5 text-foreground'
                            : 'text-muted-foreground hover:bg-foreground/5'
                        )}
                        aria-label={translate('ワーカーに依頼')}
                        aria-pressed={showDispatch}
                        title={translate('ワーカーに依頼')}
                        onClick={() => setShowDispatch((v) => !v)}
                      >
                        <Workflow className="size-4" />
                      </button>
                      <button
                        type="button"
                        className="attach-button flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/5 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                        aria-label={translate('ファイルを添付')}
                        title={translate('ファイルを添付')}
                        disabled={current.paused}
                        onClick={() => void handlePickAttachments()}
                      >
                        <Paperclip className="size-4" />
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={translate('この会話の権限モード')}
                            title={translate('この会話の権限モード')}
                            className={cn(
                              'permission-chip flex shrink-0 items-center gap-1 rounded-full bg-foreground/5 px-2 py-0.5 text-2xs font-medium hover:bg-foreground/10 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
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
                              return <Icon className="size-3" />
                            })()}
                            {permissionChoiceLabel(currentPermissionChoice, current.agent)}
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="w-72">
                          <DropdownMenuLabel>{translate('この会話の権限')}</DropdownMenuLabel>
                          {composerChoices[current.name] !== undefined && (
                            <>
                              <DropdownMenuItem onSelect={() => void handleComposerReset()}>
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
                              void handleComposerPermission(value as PermissionChoice)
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
                                        {permissionModeDescriptions()[mode]}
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
                            'plan-chip flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
                            currentCatalog.planOn
                              ? 'bg-foreground/10 text-foreground'
                              : 'bg-foreground/5 text-muted-foreground hover:bg-foreground/10'
                          )}
                          aria-pressed={currentCatalog.planOn}
                          aria-label={translate('プランモードのオン / オフ')}
                          title={translate('プランモードのオン / オフ')}
                          onClick={() => void runHostCommand('plan', '')}
                        >
                          <ListTodo className="size-3" />
                          {translate('プラン')}
                        </button>
                      )}
                      <ModelEffortChips
                        catalog={currentCatalog ?? null}
                        botModel={current.model}
                        botEffort={current.effort}
                        subject={translate('この会話')}
                        onModel={(value) => void handleComposerModel(value)}
                        onEffort={(value) => void handleComposerEffort(value)}
                      />
                      <span className="flex-1" />
                      {currentBusy && (
                        <Button
                          size="icon-round"
                          variant="secondary"
                          aria-label={translate('停止')}
                          title={translate('停止')}
                          onClick={() => void handleStop()}
                        >
                          <Square className="size-3.5 fill-current" />
                        </Button>
                      )}
                      <Button
                        size="icon-round"
                        variant={currentBusy ? 'secondary' : 'default'}
                        aria-label={translate('送信')}
                        title={translate('送信')}
                        onClick={() => void handleSend()}
                        disabled={!draft.trim() || current.paused}
                      >
                        <ArrowUp className="size-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-sm text-chat-foreground">{translate('作成した Bot はここに表示されます。')}</p>
            <p className="text-[13px] text-chat-foreground-faint">
              {translate('Bot ごとに専用のフォルダと記憶、そして使えるアカウントを持ちます。')}</p>
            <Button
              size="sm"
              className="mt-2"
              onClick={() => {
                setAccountChoice(NEW_ACCOUNT)
                setNewAvatar(null)
                setShowForm(true)
              }}
            >
              <Plus />
              {translate('新規ボット')}</Button>
          </div>
        )}
      </main>
      </div>
        </>
      )}
      </div>
      </div>
        {/* Batch AP: the Bot panel is a full-height sibling of the
            content column now (Orca's RightSidebar), so its top
            strip lines up with the titlebar band. Batch AU (SW-06):
            the panel FOLLOWS the focused surface, the main column's
            own precedence — a group room shows the group's panel, a
            worker conversation its dispatched workers, and home /
            side chats keep the bot panel. */}
        {view === 'chat' && current && !panelClosed.includes(current.name) && (
          activeGroup ? (
            <GroupPanel
              key={`group:${activeGroup.id}`}
              group={activeGroup}
              members={bots.filter((bot) =>
                activeGroup.memberBotIds.includes(bot.id)
              )}
              allBots={bots}
              surfaces={items}
              onItemsSurface={(botName, surface) =>
                setItems((prev) => ({ ...prev, [botName]: surface }))
              }
              asks={groupPanelAsks(activeGroup)}
              askActions={panelAskActions}
              workingCount={
                bots.filter(
                  (bot) =>
                    activeGroup.memberBotIds.includes(bot.id) && busy[bot.name]
                ).length
              }
              onOpenMemberHome={openMemberHome}
              onManageMembers={() => setManagingGroupId(activeGroup.id)}
              onDeleteGroup={() => handleDeleteGroup(activeGroup.id)}
              avatarSrcFor={(bot) => avatarSrcFor(bot)}
              width={panelWidth}
              onResizePanel={setPanelWidth}
              onCommitPanelWidth={commitPanelWidth}
              onClosePanel={() => setPanelOpen(current.name, false)}
            />
          ) : currentWorkerId && currentWorker ? (
            <WorkerActivityPanel
              key={`worker:${currentWorkerId}`}
              bot={current}
              worker={currentWorker}
              workers={workersByBot[current.name] ?? []}
              onOpenWorker={(workerId) => openWorker(current.name, workerId)}
              onStopWorker={(workerId) => handleStopWorker(current.name, workerId)}
              width={panelWidth}
              onResizePanel={setPanelWidth}
              onCommitPanelWidth={commitPanelWidth}
              onClosePanel={() => setPanelOpen(current.name, false)}
            />
          ) : (
          <BotPanel
            bot={current}
            width={panelWidth}
            onResizePanel={setPanelWidth}
            onCommitPanelWidth={commitPanelWidth}
            onClosePanel={() => setPanelOpen(current.name, false)}
            avatarSrc={avatarSrcFor(current)}
            tab={panelTab}
            onTabChange={(tab) => {
              setPanelPlace('home')
              setPanelSettingsPlace({ bot: current.name, page: null })
              setPanelTab(tab)
            }}
            place={panelPlace}
            onOpenSettings={() => openBotSettings(current.name)}
            onExitSettings={exitPanelSettings}
            settingsNode={
              panelPlace === 'settings'
                ? renderBotSettingsView(current, 'panel')
                : null
            }
            activity={botActivity(current)}
            attention={botAttention(current)}
            busy={busy[current.name] ?? false}
            failed={!!failures[current.name]}
            needCount={
              needEntries.filter(
                (entry) => entry.botName === current.name && !entry.proposalId
              ).length
            }
            proposalEntries={needEntries.filter(
              (entry) => entry.botName === current.name && !!entry.proposalId
            )}
            onCreateProposal={(entry) => void handleCreateProposal(entry)}
            onDismissProposal={(entry) => void handleDismissProposal(entry)}
            dispatches={dispatches[current.name] ?? []}
            onOpenDispatch={handleOpenDispatch}
            schedules={schedules[current.name] ?? []}
            asks={panelAsksFor(current)}
            askActions={panelAskActions}
            upkeep={upkeep[current.name]}
            onToggleSchedule={(schedule, enabled) =>
              handlePanelToggleSchedule(current.name, schedule, enabled)
            }
            onRunSchedule={(schedule) => void handleRunScheduleNow(schedule.id)}
            onDeleteSchedule={(schedule) =>
              handlePanelDeleteSchedule(current.name, schedule)
            }
            onToggleUpkeep={(on) => handlePanelToggleUpkeep(current.name, on)}
            onOpenSettingsPage={(page) => openBotSettings(current.name, page)}
            onOpenAllAutomations={() => {
              setView('automations')
            }}
            itemsSurface={items[current.name]}
            allBots={bots}
            onItemsSurface={(botName, surface) =>
              setItems((prev) => ({ ...prev, [botName]: surface }))
            }
            onTogglePaused={() => void handleTogglePaused()}
            onCopyPath={() => void handleCopyBotPath(current)}
            chats={chats[current.name] ?? []}
            workers={workersByBot[current.name] ?? []}
            groups={groups}
            onOpenWorker={(workerId) => openWorker(current.name, workerId)}
            activeChatId={activeChatId[current.name] ?? null}
            onOpenChat={(chatId) => openChat(current.name, chatId)}
            onCreateChat={() => {
              void (async () => {
                const chatId = await handleCreateChat(current.name)
                if (chatId) openChat(current.name, chatId)
              })()
            }}
            onRenameChat={(chatId, title) => {
              void window.manta
                .renameChat(current.name, chatId, title)
                .then((list) =>
                  setChats((prev) => ({ ...prev, [current.name]: list }))
                )
                .catch(() => {})
            }}
            onDeleteChat={(chatId) => {
              const chat = (chats[current.name] ?? []).find((row) => row.id === chatId)
              requestDeleteChat(current.name, chatId, chat?.title ?? translate('サイド会話'))
            }}
            gates={gates[current.name] ?? []}
            onResolveGate={(gateId, resolution) => {
              void window.manta
                .resolveGate(current.name, gateId, resolution)
                .then((gate) =>
                  setGates((prev) => ({
                    ...prev,
                    [current.name]: (prev[current.name] ?? []).map((entry) =>
                      entry.id === gate.id ? gate : entry
                    )
                  }))
                )
                .catch(() => {})
            }}
          />
          )
        )}
      </div>
      {view === 'chat' && current && (
        <UsageStrip
          bot={current}
          accountLabel={accountLabel(current.agent, current.account)}
          onOpenUsage={() => {
            setSettingsPage('accounts')
            setView('settings')
          }}
          onOpenHost={() => {
            setSettingsPage('host')
            setView('settings')
          }}
          onSignInAccount={(account) => {
            setSettingsPage('accounts')
            setView('settings')
            void handleAccountLogin(account)
          }}
        />
      )}
      {managingGroup && (
        <GroupMembersDialog
          group={managingGroup}
          bots={bots}
          avatarSrcFor={(bot) => avatarSrcFor(bot)}
          onClose={() => setManagingGroupId(null)}
          onSave={(patch) => handleSaveGroupMembers(managingGroup.id, patch)}
          onDelete={() => handleDeleteGroup(managingGroup.id)}
        />
      )}
      <Dialog open={groupDialogOpen} onOpenChange={setGroupDialogOpen}>
        <DialogContent className="group-dialog">
          <DialogHeader>
            <DialogTitle>{translate('グループを作成')}</DialogTitle>
            <DialogDescription>
              {translate('メンバー全員が同じ部屋で話します。各 Bot は自分のセッションとアカウントで応答します。')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="group-name">{translate('名前')}</Label>
              <Input
                id="group-name"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder={translate('例：相談部屋')}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{translate('メンバー（2つ以上）')}</Label>
              {bots.map((bot) => (
                <div
                  key={bot.id}
                  className="flex items-center gap-2 text-sm text-foreground"
                >
                  <Switch
                    checked={groupMembers.includes(bot.id)}
                    onCheckedChange={(checked) =>
                      setGroupMembers((prev) =>
                        checked
                          ? [...prev, bot.id]
                          : prev.filter((id) => id !== bot.id)
                      )
                    }
                    aria-label={translate('{name} をメンバーにする', { name: bot.name })}
                  />
                  <BotAvatar
                    name={bot.name}
                    avatar={bot.avatar}
                    uploadSrc={avatarSrcFor(bot)}
                    color={bot.avatarColor}
                    className="size-5 rounded-md text-2xs"
                  />
                  {bot.name}
                </div>
              ))}
            </div>
            {groupError && (
              <p className="text-[13px] text-destructive">{groupError}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setGroupDialogOpen(false)}>
              {translate('キャンセル')}</Button>
            <Button
              disabled={!groupName.trim() || groupMembers.length < 2}
              onClick={() => {
                void (async () => {
                  try {
                    const list = await window.manta.createGroup({
                      name: groupName.trim(),
                      memberBotIds: groupMembers,
                      replyMode: { kind: 'all' }
                    } satisfies CreateGroupInput)
                    setGroups(list)
                    setGroupDialogOpen(false)
                    const created = list[list.length - 1]
                    if (created) openGroup(created.id)
                  } catch (error) {
                    setGroupError(
                      error instanceof Error ? error.message : String(error)
                    )
                  }
                })()
              }}
            >
              {translate('作成')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={showForm}
        onOpenChange={(open) => {
          setShowForm(open)
          if (!open) {
            setCreateMode('create')
            setImportError(null)
          }
        }}
      >
        <DialogContent size="form">
          <div className="flex h-[84px] items-end rounded-lg bg-gradient-to-r from-foreground/15 via-foreground/5 to-transparent p-3">
            {newAvatar || name.trim() ? (
              <BotAvatar
                name={name.trim() || 'Bot'}
                avatar={newAvatar}
                className="size-10 rounded-lg text-base"
              />
            ) : (
              <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-base font-semibold text-foreground/70">
                <Bot className="size-5" />
              </span>
            )}
          </div>
          <BotPicturePicker value={newAvatar} onPick={setNewAvatar} />
          {createMode === 'create' ? (
            <Button
              variant="ghost"
              size="sm"
              className="self-start text-muted-foreground"
              onClick={enterImportMode}
            >
              <Download />
              {translate('他のアプリからインポート…')}</Button>
          ) : (
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-foreground">
                  {translate('他のアプリからインポート')}</span>
                <Button
                  variant="ghost"
                  size="xs"
                  className="text-muted-foreground"
                  onClick={() => setCreateMode('create')}
                >
                  {translate('通常の作成に戻る')}</Button>
              </div>
              {importSourcesLoading && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {translate('インポートできる Bot を探しています…')}</p>
              )}
              {importSourcesLoaded && importSources.length === 0 && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {translate("このコンピューターに OpenClaw、Hermes、OpenBot の Bot\n                  は見つかりませんでした。")}</p>
              )}
              {importSources.map((source) => (
                <div key={source.app} className="flex flex-col gap-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    {BOT_IMPORT_APP_LABELS[source.app]}{translate('（')}{source.home}{translate('）')}</div>
                  {source.bots.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      {translate('Bot は見つかりませんでした。')}</p>
                  )}
                  {source.bots.map((candidate) => {
                    const key = importCandidateKey(source, candidate)
                    const selectedCandidate = selectedImportKey === key
                    return (
                      <div
                        key={key}
                        className={cn(
                          'flex items-center gap-2 rounded-md border px-2 py-1.5',
                          selectedCandidate
                            ? 'border-foreground/40 bg-accent'
                            : 'border-border'
                        )}
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 cursor-pointer text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                          onClick={() => selectImportCandidate(source, candidate)}
                        >
                          <span className="block truncate text-[13px] text-foreground">
                            {candidate.name}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            agent: {candidate.agent} · {candidate.path}
                            {candidate.importedAs
                              ? translate(' · インポート済み：{name}', { name: candidate.importedAs.name })
                              : ''}
                          </span>
                        </button>
                        {candidate.importedAs && (
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() =>
                              void handleRequestImportUpdate(candidate.importedAs!.name)
                            }
                          >
                            {translate('更新')}</Button>
                        )}
                      </div>
                    )
                  })}
                </div>
              ))}
              <p className="text-xs leading-relaxed text-muted-foreground">
                {translate("作成された Bot が旧 Bot\n                のファイルを自分で読み、変更する前に計画を表示します。自動化は一時停止した状態で取り込まれます。")}</p>
              {importError && (
                <div className="form-error text-xs text-destructive">{importError}</div>
              )}
            </div>
          )}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              // Tab takes the name suggestion (Orca's
              // takeSuggestionOnTab) instead of moving focus.
              if (
                e.key === 'Tab' &&
                !e.shiftKey &&
                createMode === 'create' &&
                !name.trim() &&
                appliedTemplate
              ) {
                e.preventDefault()
                setName(appliedTemplate.name)
              }
            }}
            placeholder={translate('名前')}
            aria-label={translate('ボット名')}
            className="w-full bg-transparent text-xl font-semibold outline-none placeholder:text-muted-foreground/60"
          />
          <div className="flex h-4 items-center">
            {createMode === 'create' && !name.trim() && appliedTemplate && (
              <button
                type="button"
                className="cursor-pointer truncate text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setName(appliedTemplate.name)}
                title={translate('クリックまたは Tab で使う')}
              >
                {translate('候補：')}{appliedTemplate.name}
              </button>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-foreground">{translate('目的')}</span>
            <Textarea
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder={translate('この Bot が何をするか一文で（SOUL.md の種になります）')}
              rows={3}
              className="resize-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-foreground">{translate('エージェント')}</span>
              <FormSelect
                className="w-full"
                value={agent}
                onValueChange={(value) => {
                  const next = value as AgentKind
                  setAgent(next)
                  setAccountChoice(NEW_ACCOUNT)
                  // A mode the new agent does not offer falls back to
                  // the inherit choice rather than a hidden fallback.
                  if (
                    permissionMode !== 'own' &&
                    !supportedPermissionModes(next).includes(
                      permissionMode as PermissionMode
                    )
                  ) {
                    setPermissionMode('own')
                  }
                }}
                options={AGENT_KINDS.filter(
                  (kind) => !disabledAgents.includes(kind)
                ).map((kind) => ({
                  value: kind,
                  label: agentLabel(kind)
                }))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-foreground">{translate('権限')}</span>
              <FormSelect
                className="w-full"
                value={permissionMode}
                onValueChange={(value) => setPermissionMode(value as PermissionChoice)}
                options={[
                  { value: 'own', label: translate('チャットの既定と同じ') },
                  ...supportedPermissionModes(agent).map((mode) => ({
                    value: mode,
                    label: PERMISSION_MODE_LABELS[mode]
                  }))
                ]}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-foreground">{translate('モデル')}</span>
            <FormSelect
              className="w-full"
              value={createModel}
              onValueChange={setCreateModel}
              options={createModelOptions}
            />
          </div>
          {createEffortOptions.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-foreground">{translate('エフォート')}</span>
              <FormSelect
                className="w-full"
                value={createEffort}
                onValueChange={setCreateEffort}
                options={[
                  { value: '', label: translate('既定のエフォート') },
                  ...createEffortOptions.map((option) => ({
                    value: option.value,
                    label: option.label
                  }))
                ]}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                {translate('推論の深さです。あとから Bot の設定や会話のチップでも変えられます。')}</p>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-foreground">{translate('アカウント')}</span>
            <FormSelect
              className="w-full"
              value={effectiveAccountChoice}
              onValueChange={setAccountChoice}
              options={[
                ...agentAccounts.map((account) => ({
                  value: account.name,
                  label: `${account.displayName ?? account.name}${account.loginStatus.loggedIn ? translate('（ログイン済み）') : translate('（未ログイン）')}`
                })),
                { value: NEW_ACCOUNT, label: translate('新規ログイン') }
              ]}
            />
            {effectiveAccountChoice === NEW_ACCOUNT && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {translate('新しいアカウントを作り、作成後そのままログインに進みます。アカウント名はアプリが自動で付けます。')}</p>
            )}
          </div>
          {error && <div className="form-error text-xs text-destructive">{error}</div>}
          <DialogFooter>
            {createMode === 'create' && (
              <Button
                variant="ghost"
                size="sm"
                className="mr-auto text-muted-foreground"
                onClick={() => setTemplateDialogOpen(true)}
              >
                {translate('テンプレート')}</Button>
            )}
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}</Button>
            </DialogClose>
            <Button
              size="sm"
              onClick={() => void handleCreate()}
              disabled={
                !name.trim() ||
                (createMode === 'import' &&
                  (!selectedImport || Boolean(selectedImport.candidate.importedAs)))
              }
            >
              {translate('作成')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent size="form">
          <DialogHeader>
            <DialogTitle>{translate('テンプレート')}</DialogTitle>
            <DialogDescription>
              {translate("役割とスケジュールの種をまとめて取り込みます。Orca\n              のテンプレートのうち、コネクタを必要としないものだけがここにあります。")}</DialogDescription>
          </DialogHeader>
          {botTemplates().map((template) => (
            <button
              key={template.id}
              type="button"
              className="flex flex-col gap-1 rounded-lg border border-border p-3 text-left hover:bg-accent"
              onClick={() => {
                setAppliedTemplate(template)
                setPurpose(template.purpose)
                setNewAvatar(template.mascot)
                setTemplateDialogOpen(false)
              }}
            >
              <span className="text-sm font-medium text-foreground">{template.name}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                {template.line}
              </span>
              <span className="text-xs text-muted-foreground">
                {translate('スケジュール：平日 9:00（式')}{template.schedule.expression}{translate('）')}</span>
            </button>
          ))}
          {appliedTemplate && (
            <Button
              variant="ghost"
              size="sm"
              className="self-start text-muted-foreground"
              onClick={() => {
                setAppliedTemplate(null)
                setTemplateDialogOpen(false)
              }}
            >
              {translate('テンプレートを外す')}</Button>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={accountDeleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setAccountDeleteTarget(null)
        }}
      >
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>
              {translate('アカウント「')}{accountDeleteTarget?.name}{translate('」を削除しますか？')}</DialogTitle>
            <DialogDescription>
              {translate("ログイン情報のフォルダが削除されます。このアカウントを使っている Bot\n              がある場合は削除できません。")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (!accountDeleteTarget) return
                const target = accountDeleteTarget
                setAccountDeleteTarget(null)
                void handleDeleteAccount(target)
              }}
            >
              {translate('削除する')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleteConfirm} onOpenChange={setDeleteConfirm}>
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>{translate('「')}{current?.name}{translate('」を削除しますか？')}</DialogTitle>
            <DialogDescription>
              {translate("フォルダは Manta の trash\n              へ移動し、一覧から消えます。アカウントは削除されません。")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => void handleDeleteBot()}
            >
              {translate('削除する')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={closeConfirmOpen} onOpenChange={setCloseConfirmOpen}>
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>{translate('実行中の会話があります')}</DialogTitle>
            <DialogDescription>
              {translate('Bot の会話がまだ実行中です。このまま終了すると、実行中のターンは中断されます。')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setCloseConfirmOpen(false)
                void window.manta.confirmClose()
              }}
            >
              {translate('終了する')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={chatDeleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setChatDeleteTarget(null)
        }}
      >
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>{translate('「')}{chatDeleteTarget?.title}{translate('」を削除しますか？')}</DialogTitle>
            <DialogDescription>
              {translate('サイド会話とその履歴が削除されます。元には戻せません。')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {translate('キャンセル')}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (!chatDeleteTarget) return
                const { botName, chatId } = chatDeleteTarget
                setChatDeleteTarget(null)
                doDeleteChat(botName, chatId)
              }}
            >
              {translate('削除する')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AppUpdateCard />
      <TidyUpReviewDialog
        botName={tidyReviewBot}
        onClose={() => setTidyReviewBot(null)}
        onOpenHistory={(botName) => openMemoryHistory(botName)}
        onUndoApplied={(botName, surface) =>
          setMemory((prev) => ({ ...prev, [botName]: surface }))
        }
      />
      <Toaster position="bottom-right" />
    </div>
    </UsageDisplayContext.Provider>
    </ChatBehaviorContext.Provider>
  )
}
