import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Send,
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
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  Eye,
  Folder,
  Gauge,
  GripVertical,
  Hourglass,
  Info,
  KeyRound,
  Keyboard,
  Laptop,
  Loader2,
  MessageSquare,
  Minus,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Plug,
  Plus,
  Reply,
  RotateCcw,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Trash2,
  UserRound,
  Users,
  Workflow,
  Wrench,
  X
} from 'lucide-react'
import { toast, Toaster } from 'sonner'
import { BotAvatar, parseBotAvatar } from '@renderer/components/bot-avatar'
import { BotFirstScreen } from '@renderer/components/BotFirstScreen'
import { BotPicturePicker } from '@renderer/components/BotPicturePicker'
import { FontAutocomplete } from '@renderer/components/FontAutocomplete'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import {
  isImeCompositionKeyDown
} from '@renderer/lib/text-input/ime/ime-composition-keyboard-event'
import { applyDocumentTheme } from '@renderer/lib/document-theme'
import {
  appendSelectionQuote,
  formatSelectionQuote,
  replyExcerpt,
  replyQuoteOf,
  withReplyContext,
  type ReplyTarget
} from '@shared/reply-quote'
import { botMemoryUpdatedSummary, botTidyUpNoteText } from '@shared/memory-notes'
import { formatTurnDuration } from '@shared/turns'
import {
  arrangeBotSidebarEntries,
  countActiveBotSidebarFilters,
  normalizeBotSidebarView,
  BOT_SIDEBAR_SORT_CHOICES,
  type BotSidebarSignals,
  type BotSidebarView
} from '@shared/bot-sidebar-view'
import { type ContextUsageSummary } from '@shared/context-usage'
import { workerDockGroups, type WorkerDockWorkerView } from '@shared/worker-dock'
import { type UsagePercentageDisplay } from '@shared/usage-display'
import {
  buildAppFontFamily,
  DEFAULT_APP_FONT_FAMILY,
  getFallbackTerminalFonts,
  mergeFontSuggestions
} from '@shared/app-font'
import { chatFoldKey } from '@shared/chat-fold'
import { validModelId } from '@shared/model-id'
import { GO_CREATE, GO_SYSTEM } from '@shared/opencode-account'
import { resolveNewBotAgent } from '@shared/bot-agent-default'
import { resolveBotDefaultPermission } from '@shared/bot-permission-default'
import { workerLimitBounds, type WorkerLimit } from '@shared/worker-limits'
import { selectedWorker } from '@shared/worker-default'
import {
  moveWorkerBy,
  moveWorkerToInsertIndex,
  workerInsertIndexAt,
  workerNameTaken
} from '@shared/worker-list'
import { isExpressionPrecheckError } from '@shared/schedule-expression'
import {
  BOT_GROUP_FILTER_FROM,
  BOT_GROUP_NAME_MAX_LENGTH,
  botGroupNameSuggestion
} from '@shared/group-pick'
import { botSetupFacts, botSetupProgress } from '@shared/bot-setup-progress'
import { lookAroundSupported, type LookAroundEvery } from '@shared/look-around'
import {
  SIDEBAR_HEADER_FOLD_REVEAL_CLASS,
  SIDEBAR_HEADER_REVEAL_ON_HOVER_CLASS
} from '@shared/sidebar-header-reveal'
import { panelWorkerLabel } from '@shared/panel-chat-search'
import { Button } from '@renderer/components/ui/button'
import { pinScreenScrollToBottom, useScreenScroll } from '@renderer/use-screen-scroll'
import { textFieldClaimsCtrlChord } from '@renderer/lib/keyboard/text-input-shortcut-policy'
import {
  isShortcutRecordingActive,
  useKeybindingOverrides
} from '@renderer/lib/keyboard/keybindings-store'
import {
  ModifierDoubleTapDetector,
  formatKeybindingList,
  getEffectiveKeybindings,
  hasDoubleTapBinding,
  matchDoubleTapAction,
  matchKeybindingAction,
  toModifierDoubleTapEvent,
  type KeybindingActionId
} from '@shared/keybindings'
import { ShortcutsPage } from '@renderer/components/ShortcutsPage'
import { ProjectImportDialog } from '@renderer/components/ProjectImportDialog'
import { BotProjectPicker } from '@renderer/components/BotProjectPicker'
import {
  LinkedSkillsNote,
  SkillProjectLinkRow,
  SkillProjectLinkedBlock
} from '@renderer/components/BotSkillProjects'
import type { BotSkillProjectView } from '@shared/bot-skill-projects'
import { ImeInput } from '@renderer/lib/text-input/ime/ime-text-field'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { NumberField } from '@renderer/components/ui/number-field'
import { DebouncedSettingsTextInput } from '@renderer/components/ui/debounced-settings-text-input'
import { zoomLevelToPercent } from '@shared/ui-zoom'
import { Textarea } from '@renderer/components/ui/textarea'
import { Switch } from '@renderer/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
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
import { setLocale, t as translate, useLocale } from '@renderer/lib/i18n'
import {
  addOpenTab,
  cycleConversationTab,
  moveOpenTab,
  neighborAfterClose,
  parseOpenTabsRecord,
  pruneOpenTabs,
  removeOpenTab,
  tabIdKey,
  tabUnreadKey,
  type ConversationTabId,
  type ConversationTabRef
} from '@renderer/lib/conversation-tabs'
import {
  COMPOSER_DRAFTS_STORAGE_KEY,
  botDraftKey,
  createComposerDraftPersister,
  createComposerDraftStore,
  groupDraftKey,
  parseComposerDrafts,
  type ComposerDraftStore
} from '@renderer/lib/composer-drafts'
import { useComposerDraftPresence } from '@renderer/lib/use-composer-draft'
import {
  computeNarrowLayout,
  overlayPanelWidth,
  wouldOpenIntoNarrow
} from '@renderer/lib/narrow-layout'
import {
  createStreamTextCoalescer,
  documentInputPending
} from '@renderer/lib/stream-text-coalescer'
import {
  createKeyedReadCoalescer,
  dispatchSummariesEqual,
  workerReadResultsEqual,
  workerSummaryListsEqual,
  type KeyedReadCoalescer
} from '@renderer/lib/worker-refresh-coalescer'
import { appendDelivery, journalToChatItems, workerEventPlan } from '@renderer/lib/home-delivery'
import {
  foldTranscriptToolRuns,
  mainConversationToolRunScope,
  toolRunEffectiveOpen,
  withToolRunOpen
} from '@renderer/lib/tool-run-fold'
import { sentPromptsFromItems } from '@renderer/lib/prompt-suggestion'
import type {
  AccountSummary,
  AgentAvailability,
  AgentKind,
  ApprovalDecision,
  BotImportCandidate,
  BotImportSource,
  BotItemsSurface,
  BotMemoryFactView,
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
  MemoryUpkeepView,
  LookAroundView,
  ModelOption,
  OrchestrationSettings,
  PermissionChoice,
  PermissionMode,
  PermissionRule,
  PlanEntry,
  ProjectRef,
  ProjectSecretDeclaration,
  ProjectSummary,
  QuestionAnswers,
  QueuedItemView,
  ScheduleInput,
  ScheduleRunRecord,
  ScheduleSummary,
  ScheduleTrigger,
  SessionAttachment,
  SkillSurfaceRow,
  TurnActivity,
  WorkerDefinitionInput,
  WorkerPlacement,
  GoReviewProvider,
  WorkerPrompt,
  WorkerReadResult,
  WorkerSummary,
  ChatBehaviorSettings,
  HostAppearanceSettings,
  PromptCacheSettings,
  LanguageSetting
} from '@renderer/types'
import { RegisteredProjects } from '@renderer/components/RegisteredProjects'
import {
  WorkerListGenerations,
  mergeWorkerRow,
  mergeWorkers
} from './lib/worker-list'
import { dockFailures, FAILURE_PREFIX } from '@renderer/lib/worker-failures'
import {
  mergeDispatches,
  reconcileProgress,
  recoveredDispatches
} from '@renderer/lib/worker-progress'
import { dispatchLineageStates } from '@renderer/lib/worker-lineage'
import type { BotTemplateSeed } from '@renderer/lib/bot-template'
import { botTemplates, BOT_IMPORT_APP_LABELS, botNameSuggestion } from '@renderer/lib/bot-template'
import type { ChatItem, ToolItem, TurnGroup, PendingApproval, PendingQuestion } from '@renderer/lib/chat-item'
import {
  isToolChatItem,
  isEmptyAssistantChatItem,
  appendSystem,
  closeRunningTools,
  groupTurnRows
} from '@renderer/lib/chat-item'
import { formatDateTime, formatResetAt, shortAge } from '@renderer/lib/format-datetime'
import { hostSlashCommands } from '@renderer/lib/host-slash-commands'
import {
  scheduleTriggerLabel,
  scheduleStatusLabel,
  scheduleOriginLabel,
  scheduleToInput
} from '@renderer/lib/schedule-labels'
import { FailureGuidance, UsageLimitDockCard } from '@renderer/components/chat/FailureNotices'
import {
  WorkerResumeContext,
  WorkerDock,
  WorkerReorderHandle
} from '@renderer/components/worker/WorkerDock'
import {
  TurnHeader,
  MarkdownMessage,
  HomeMessageRow,
  hostTurnNoticeText,
  DeliveryNoticeRow,
  SystemRow,
  KickoffRow,
  MemoryUpdatedRow,
  TidyUpLine,
  TidyUpReviewDialog
} from '@renderer/components/chat/ChatRows'
import type { LoginRun } from '@renderer/lib/login-run'
import { NEW_ACCOUNT, loginKeyOf } from '@renderer/lib/login-run'
import {
  SIDEBAR_WIDTH_DEFAULT,
  clampSidebarWidth,
  SidebarResizeHandle,
  PANEL_WIDTH_DEFAULT,
  clampPanelWidth
} from '@renderer/components/layout/ResizeHandles'
import {
  agentLabel,
  AGENT_KINDS,
  PERMISSION_MODES,
  supportedPermissionModes,
  PERMISSION_MODE_LABELS,
  goFullWarning,
  goWorkerOptions,
  goWorkerPermission,
  permissionModeDescriptions,
  PERMISSION_MODE_ICONS,
  botPermissionRowValue,
  botPermissionDefaultDetail,
  suggestedAccountName
} from '@renderer/lib/agent-permissions'
import { GoAccess, LoginPanel, AccountCard } from '@renderer/components/settings/AccountSettings'
import {
  ProjectEnvEditor,
  ProjectBaseDetails,
  ProjectDisplayEditor,
  ProjectAccessEditor
} from '@renderer/components/settings/ProjectSettings'
import {
  DEFAULT_CHAT_BEHAVIOR,
  ChatBehaviorContext,
  ChatBehaviorChangeContext,
  UsageDisplayContext
} from '@renderer/lib/app-contexts'
import { useFindInChat, findRowClass } from '@renderer/lib/find-in-chat'
import { FindBar } from '@renderer/components/chat/FindBar'
import {
  SelectionQuotePopover,
  DropAttachOverlay
} from '@renderer/components/composer/ComposerParts'
import { QuestionPanel, ApprovalCard } from '@renderer/components/chat/Gates'
import { ScheduleFormFields } from '@renderer/components/schedule/ScheduleForm'
import { ToolRow, ToolRun, TurnStatusLine, PlanPanel } from '@renderer/components/chat/ToolRows'
import {
  placementLabel,
  WorkerCard,
  WorkerView,
  PromptCacheCountdown,
  QueuedEditForm,
  DispatchPanel
} from '@renderer/components/worker/WorkerView'
import type { BotAttention } from '@renderer/components/sidebar/BotSidebarTree'
import { BotRow, BotSidebarTree } from '@renderer/components/sidebar/BotSidebarTree'
import type { NeedEntry, PanelAsk, PanelAskActions, PanelTab } from '@renderer/components/panel/PanelPrimitives'
import { NeedGlyph } from '@renderer/components/panel/PanelPrimitives'
import { BotPanel, GroupPanel, WorkerActivityPanel } from '@renderer/components/panel/BotPanel'
import type { BotSettingsPageId } from '@renderer/lib/bot-settings-page'
import {
  memoryAuthorLabel,
  memoryLineText,
  MemoryFactsList,
  lookAroundEveryShortLabel,
  botSettingsPageTitle,
  BotLookAroundSettingsPage,
  BotSoulSettingsPage,
  BotSettingsNameEdit
} from '@renderer/components/settings/BotSettingsPages'
import type { WorkerModelChoice } from '@renderer/components/settings/SettingsPrimitives'
import {
  WorkerModelField,
  FormSelect,
  SettingsSegmentedControl,
  ChatContrastSlider,
  SettingsSection,
  SettingsGroup,
  SettingsRow,
  SettingsInsetGroup,
  INSET_ROW,
  InsetRowText,
  SettingsInsetRow,
  BotSettingsSwitch
} from '@renderer/components/settings/SettingsPrimitives'
import { UsageStrip } from '@renderer/components/usage/UsageStrip'
import { AppTitlebar, ConversationTabs } from '@renderer/components/sidebar/SidebarChrome'
import { SideChatView } from '@renderer/components/sidechat/SideChatView'
import { CreateAgentLaunchPicker } from '@renderer/components/composer/ComposerPickers'
import { useFileDrop, droppedFilePaths } from '@renderer/lib/use-file-drop'
import { GroupFaces, GroupMembersDialog, GroupView } from '@renderer/components/groups/GroupView'
import {
  AppUpdateCard,
  AppUpdateSettingsGroup,
  HostIntegrationPage,
  McpServersEditor,
  HostMcpPage,
  OrchestrationPage,
  DiagnosticsExportRow,
  NotificationsPage,
  ChatBehaviorPage
} from '@renderer/components/settings/HostSettingsPages'
import { AutomationsView } from '@renderer/components/schedule/AutomationsView'
import { HomeComposer } from '@renderer/components/composer/HomeComposer'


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


export default function App(): React.JSX.Element {
  /**
   * Batch S (i18n): subscribing the root re-renders the whole tree
   * when the locale changes, so every `t()` call below re-evaluates.
   */
  useLocale()
  const [bots, setBots] = useState<BotSummary[]>([])
  const [accounts, setAccounts] = useState<AccountSummary[]>([])
  const [hostProjects, setHostProjects] = useState<ProjectSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  // The creation dialog's submit grammar (batch BN-3, Orca's
  // NewBotDialog): an empty name is submitted into an invalid
  // alert that focuses the field, not a silently disabled button;
  // a create in flight shows its spinner on the button.
  const [nameInvalid, setNameInvalid] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createProjectPath, setCreateProjectPath] = useState('')
  /** The creation dialog's registry pick (batch BT): a slug from the
   * host project registry, or '' for none. A typed path below it
   * registers a NEW project instead — the two are alternatives, and
   * the path wins when both are given (it is the more specific act). */
  const [createProjectRef, setCreateProjectRef] = useState('')
  const createNameRef = useRef<HTMLInputElement | null>(null)
  const createPurposeRef = useRef<HTMLTextAreaElement | null>(null)
  /**
   * The create dialog starts on the owner's default agent (docs-full
   * G5 sharpening): the agent of the last bot they created, kept in
   * localStorage — Orca starts on the owner's configured default;
   * Manta has no such setting, so the last choice is the default.
   * The mount effect re-resolves this through resolveNewBotAgent
   * (batch BD): an uninstalled default loses to an installed agent.
   */
  const [agent, setAgent] = useState<AgentKind>(() => {
    try {
      const stored = window.localStorage.getItem('manta.bots.lastAgent')
      return stored === 'codex' || stored === 'antigravity' || stored === 'opencode-go' ? stored : 'claude-code'
    } catch {
      return 'claude-code'
    }
  })
  const [permissionMode, setPermissionMode] = useState<PermissionChoice>('own')
  // Never reuse another agent's Full access selection for a new Go bot.
  const [createGoMode, setCreateGoMode] = useState<PermissionChoice>('ask')
  const creationPermission = agent === 'opencode-go' ? createGoMode : permissionMode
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
    // Batch BD (Orca dc751cf7d): a default that is not installed loses
    // to an installed agent — a host with only Antigravity installed
    // must not open New bot on uninstalled Claude. With nothing
    // installed the order above stays, so the install-first offer
    // survives. Availability is also cached for the first screen's
    // setup steps, which otherwise only check the kinds bots use.
    void Promise.all([
      window.manta.getDefaultAgent().catch(() => null),
      ...AGENT_KINDS.map((kind) =>
        window.manta
          .getAgentAvailability(kind)
          .then((value) => ({ kind, value }))
          .catch(() => null)
      )
    ])
      .then(([hostDefault, ...avail]) => {
        const installed = new Set(
          avail.flatMap((row) =>
            row !== null && row.value.installed ? [row.kind] : []
          )
        )
        setAgentAvailability((prev) => {
          const next = { ...prev }
          for (const row of avail) {
            if (row !== null) next[row.kind] = row.value
          }
          return next
        })
        setAgent((current) =>
          resolveNewBotAgent({
            installed,
            hostDefault: hostDefault ?? undefined,
            lastAgent: current
          })
        )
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
  /**
   * The agent the creation dialog opened with (batch BO): the
   * launch picker's チャット既定 choice returns the form to exactly
   * this agent with no model/effort/permission overrides. Captured
   * when the dialog opens, because the agent state itself is what
   * the picker edits.
   */
  const [createDefaultAgent, setCreateDefaultAgent] =
    useState<AgentKind>('claude-code')
  useEffect(() => {
    if (showForm) setCreateDefaultAgent(agent)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showForm])
  /** The creation dialog's model choice (G14); '' is the agent default. */
  const [createModel, setCreateModel] = useState('')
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
        uncertainId?: string
        compacting?: boolean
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
  /**
   * Each conversation's latest context usage (batch BN-6), keyed
   * like the chat surfaces: the bot name for the main conversation,
   * `bot\nchatId` for a side chat. Absent = the session has reported
   * none and the composer ring hides.
   */
  const [contextUsages, setContextUsages] = useState<
    Record<string, ContextUsageSummary>
  >({})
  /**
   * Each conversation's latest generated prompt suggestion (batch
   * BP), keyed like the context usages. Absent = no guess stands:
   * the agent generates one after a reply (never the history — the
   * ↑ recall is the history's only consumer now), and a new turn
   * clears it.
   */
  const [generatedSuggestions, setGeneratedSuggestions] = useState<
    Record<string, { id: string; text: string }>
  >({})
  /** The main composer backdrop's inner box (batch AM): scroll sync
   *  is imperative, no re-render per scroll frame. */
  const mainTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  // #127: only the edited row's id lives here; its text is local
  // to QueuedEditForm, so editing never re-renders the shell.
  const [queueEdit, setQueueEdit] = useState<{ id: string } | null>(null)
  /**
   * Issue #128: the refs shared between the Home question card and
   * the HomeComposer below it — the card's root (focus hand-off and
   * owner classification) and the held-key set a press begun on the
   * card records into. The focus snapshot, inert hold and restore
   * themselves live in HomeComposer (#127), which receives these.
   */
  const homeQuestionHeldKeysRef = useRef<Set<string>>(new Set())
  const homeQuestionCardRef = useRef<HTMLDivElement | null>(null)
  /** Grouped tool runs the owner toggled, by conversation-scoped first item id (#124). */
  const [toolRunOpen, setToolRunOpen] = useState<Record<string, boolean>>({})
  /**
   * Settled turns the owner opened (batch BJ): turn ids whose detail
   * rows show. Absence is the default — a settled turn starts
   * collapsed under its completion header.
   */
  const [expandedTurns, setExpandedTurns] = useState<Set<string>>(new Set())
  /**
   * The rewind awaiting its confirmation (batch BJ): the bot, the
   * turn, and the side chat when the ask came from one.
   */
  const [rewindConfirm, setRewindConfirm] = useState<{
    botName: string
    turnId: string
    chatId?: string
  } | null>(null)
  /** A one-second tick while a turn runs, for the status line's clock. */
  const [tickNow, setTickNow] = useState(() => Date.now())
  const [loginRuns, setLoginRuns] = useState<Record<string, LoginRun>>({})
  // Login runs started only to copy their sign-in link (batch
  // BN-3): their URL event goes to the clipboard, not the browser.
  const linkCopyTargetsRef = useRef<Set<string>>(new Set())
  // Per-provider account search + drag reorder (batch BN-3).
  const [accountQuery, setAccountQuery] = useState<Record<string, string>>({})
  const [accountDrag, setAccountDrag] = useState<{
    provider: AgentKind
    name: string
  } | null>(null)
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
  /**
   * Per-chat worker folds in the sidebar tree (batch BR; Orca's
   * botChatFolds): only explicit OPEN choices are stored, keyed
   * chatFoldKey(bot, parentKey) — an absent key is a folded chat,
   * Orca's default. Persisted like the tree's own fold above.
   */
  const [chatFolds, setChatFolds] = useState<Record<string, boolean>>(() => {
    try {
      const parsed: unknown = JSON.parse(
        window.localStorage.getItem('manta.sidebar.chatFolds') ?? '{}'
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
  })
  useEffect(() => {
    try {
      window.localStorage.setItem('manta.sidebar.chatFolds', JSON.stringify(chatFolds))
    } catch {
      // A full or unavailable store: folds live for the run only.
    }
  }, [chatFolds])
  const toggleChatFold = (botName: string, parentKey: string): void => {
    const key = chatFoldKey(botName, parentKey)
    setChatFolds((prev) => ({ ...prev, [key]: !(prev[key] ?? false) }))
  }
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
  const [sideAttachments, setSideAttachments] = useState<Record<string, SessionAttachment[]>>({})
  const chatListVersion = useRef(new Map<string, number>())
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
  const [groupQuery, setGroupQuery] = useState('')
  const [groupFilterUsed, setGroupFilterUsed] = useState(false)
  const [groupCreating, setGroupCreating] = useState(false)
  /** Decision gates per bot (batch K, F2), for the panel's cards. */
  const [gates, setGates] = useState<Record<string, DecisionGate[]>>({})
  /** The host MCP registry (settings page) and the bot page's skill surface. */
  const [hostMcpServers, setHostMcpServers] = useState<HostMcpServer[]>([])
  const [skillSurface, setSkillSurface] = useState<
    Record<string, SkillSurfaceRow[]>
  >({})
  /** Linked skill-project views per bot (batch BN-4), keyed by project path. */
  const [skillProjectViews, setSkillProjectViews] = useState<
    Record<string, Record<string, BotSkillProjectView>>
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
  const [activeCodexModes, setActiveCodexModes] = useState<Record<string, PermissionMode | undefined>>({})
  /** The host chat permission default (the record choice 'own' resolves through it). */
  const [chatPermission, setChatPermission] = useState<PermissionChoice>('ask')
  /**
   * Whether the host chat default above has answered (batch BD): the
   * bot settings' resolved permission must not render from the 'ask'
   * placeholder before the real default lands.
   */
  const [chatPermissionLoaded, setChatPermissionLoaded] = useState(false)
  /** Stored always-allow rules per bot, for the settings Permissions page. */
  const [rules, setRules] = useState<Record<string, PermissionRule[]>>({})
  /** The latest unresolved turn failure per bot, for the Needs you section. */
  const [failures, setFailures] = useState<
    Record<string, { message: string; failure?: FailureInfo }>
  >({})
  /** The memory surface (facts + history) per bot, for the settings 記憶 groups. */
  const [memory, setMemory] = useState<Record<string, BotMemorySurface>>({})
  const [upkeep, setUpkeep] = useState<Record<string, MemoryUpkeepView>>({})
  const [lookAround, setLookAround] = useState<Record<string, LookAroundView>>({})
  /** Worker dispatch records per bot, for the chat's worker cards. */
  const [dispatches, setDispatches] = useState<Record<string, DispatchSummary[]>>({})
  /** Persistent worker instances per bot (batch AF): the dock strip,
   * the worker tabs and the worker conversation read from these. */
  const [workersByBot, setWorkersByBot] = useState<Record<string, WorkerSummary[]>>({})
  /**
   * Worker-list generations (lib/worker-list, after Orca's
   * worker-dock-feed generation): every refreshWorkersByBot call
   * for a bot takes the bot's next generation, and a read's
   * response is applied only while its generation is still
   * latest. A slow read sampled before a completion or deletion
   * but delivered after the fresher read it triggered is
   * discarded whole, so a settled worker never rolls back to
   * running. Applied rows still merge per row (newer updatedAt /
   * same-task settlement wins), which also protects a row written
   * directly (stopWorker) while a read is in flight.
   *
   * #155: the reads themselves run through the coalescer
   * (lib/worker-refresh-coalescer, Orca's session-workers feed
   * shape): one list read per bot in flight, notifications and
   * progress checks landing mid-read collapse into one trailing
   * re-read, and an unchanged result keeps the previous list
   * reference. This stays the single list-fetch site and the
   * async contract callers await: the returned promise resolves
   * (never rejects) once the key is idle — after the trailing
   * re-read, not on the pre-trailing snapshot.
   */
  const workersGenerationsRef = useRef<WorkerListGenerations | null>(null)
  if (!workersGenerationsRef.current) {
    workersGenerationsRef.current = new WorkerListGenerations()
  }
  const applyWorkersList = useCallback((botName: string, list: WorkerSummary[]): void => {
    setWorkersByBot((prev) => {
      const merged = mergeWorkers(prev[botName] ?? [], list)
      if (merged === prev[botName]) return prev
      // Fresh IPC rows are new references even when nothing
      // changed; one structural check against the latest state
      // keeps the previous reference in that case.
      if (prev[botName] && workerSummaryListsEqual(prev[botName], merged)) return prev
      return { ...prev, [botName]: merged }
    })
  }, [])
  const [workerListRefresh] = useState<KeyedReadCoalescer<string>>(() =>
    createKeyedReadCoalescer<string, WorkerSummary[]>({
      load: (botName) => window.manta.listWorkers(botName),
      apply: (botName, list) => applyWorkersList(botName, list),
      inputPending: documentInputPending
    })
  )
  const refreshWorkersByBot = useCallback(async (botName: string): Promise<void> => {
    const generations = workersGenerationsRef.current!
    const generation = generations.begin(botName)
    await workerListRefresh.refresh(botName, {
      isCurrent: () => generations.isCurrent(botName, generation)
    })
  }, [workerListRefresh])
  const applyWorkerRow = useCallback((botName: string, row: WorkerSummary): void => {
    setWorkersByBot((prev) => {
      const list = prev[botName] ?? []
      const index = list.findIndex((entry) => entry.id === row.id)
      if (index < 0) return { ...prev, [botName]: [...list, row] }
      const merged = mergeWorkerRow(list[index], row)
      if (merged === list[index]) return prev
      const next = [...list]
      next[index] = merged
      return { ...prev, [botName]: next }
    })
  }, [])
  /** Worker conversation reads (worker + its tasks), keyed `bot\nworkerId`. */
  const [workerReads, setWorkerReads] = useState<Record<string, WorkerReadResult>>({})
  /** Worker reads that failed (unknown or corrupt record): the view's unavailable state. */
  const [workerReadErrors, setWorkerReadErrors] = useState<Record<string, boolean>>({})
  /** The worker conversation open in the main column, per bot (batch AF). */
  const [activeWorkerId, setActiveWorkerId] = useState<Record<string, string | null>>({})
  /**
   * Per-worker selection counters (keyed `bot\nworkerId`): bumped by
   * every openWorker so re-selecting the already-open worker still
   * reveals its tail (#88 reopened; Orca resets following on a
   * transcript-key swap, and a same-key re-select needs the bump).
   */
  const [workerRevealNonce, setWorkerRevealNonce] = useState<Record<string, number>>({})
  /** Which worker reads have been requested (live events refresh only those). */
  const workerReadLoadedRef = useRef<Set<string>>(new Set())
  /** Worker reads that have applied at least once (the error gate below). */
  const workerReadDataKeysRef = useRef<Set<string>>(new Set())
  /**
   * One apply path for every worker-detail read (#155 final):
   * the initial openWorker read, the post-send refresh, and the
   * coalescer's event follow-ups all land here, merging against
   * the latest state — structurally unchanged reads keep the
   * previous reference, and a slow read landing after a fresher
   * update cannot roll the worker row or its tasks back
   * (mergeWorkerRow / mergeDispatches, the list's defenses). A
   * success also clears any earlier read error for the key and
   * marks the worker loaded-with-data.
   */
  const applyWorkerRead = useCallback((key: string, read: WorkerReadResult): void => {
    workerReadLoadedRef.current.add(key)
    workerReadDataKeysRef.current.add(key)
    setWorkerReadErrors((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
    setWorkerReads((prev) => {
      const current = prev[key]
      if (!current) return { ...prev, [key]: read }
      if (workerReadResultsEqual(current, read)) return prev
      const worker = mergeWorkerRow(current.worker, read.worker)
      const tasks = mergeDispatches(current.tasks, read.tasks)
      if (worker === current.worker && dispatchSummariesEqual(current.tasks, tasks)) {
        return prev
      }
      return { ...prev, [key]: { worker, tasks } }
    })
  }, [])
  /**
   * Worker-detail refresh (#155): every detail read — first open,
   * post-send, live events — runs through this one queue keyed
   * per worker, applying through applyWorkerRead above. A failed
   * read surfaces the unavailable state only while nothing has
   * ever loaded for the worker; with data cached the last good
   * read stays, and the failed first read drops its loaded mark
   * so re-selecting the worker retries instead of staying gated.
   */
  const [workerReadRefresh] = useState<KeyedReadCoalescer<string>>(() =>
    createKeyedReadCoalescer<string, WorkerReadResult>({
      load: (key) => {
        const sep = key.lastIndexOf('\n')
        return window.manta.readWorker(key.slice(0, sep), key.slice(sep + 1))
      },
      apply: (key, read) => applyWorkerRead(key, read),
      onError: (key) => {
        if (workerReadDataKeysRef.current.has(key)) return
        workerReadLoadedRef.current.delete(key)
        setWorkerReadErrors((prev) =>
          prev[key] ? prev : { ...prev, [key]: true }
        )
      },
      inputPending: documentInputPending
    })
  )
  useEffect(() => {
    // React.StrictMode (main.tsx) runs setup→cleanup→setup in
    // dev: suspend bars settles from before the cleanup without
    // permanently closing the coalescers held in state, and
    // resume re-enables them for the re-setup. A real unmount
    // runs only the cleanup, barring outstanding settles before
    // the instances are dropped.
    workerListRefresh.resume()
    workerReadRefresh.resume()
    return () => {
      workerListRefresh.suspend()
      workerReadRefresh.suspend()
    }
  }, [workerListRefresh, workerReadRefresh])
  /** Bot item boards per bot, for the panel's item board. */
  const [items, setItems] = useState<Record<string, BotItemsSurface>>({})
  const [requestedItem, setRequestedItem] = useState<{ bot: string; uid: string } | null>(null)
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
  // #127: the dispatch text is local to DispatchPanel; this ref
  // only stashes it across close/reopen (a ref, never a render).
  const dispatchTaskStashRef = useRef('')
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
  /** The host Projects page's create form (batch BT). */
  const [hostProjectPath, setHostProjectPath] = useState('')
  const [hostProjectName, setHostProjectName] = useState('')
  const [projectImportOpen, setProjectImportOpen] = useState(false)
  const [workerName, setWorkerName] = useState('')
  const [workerAgent, setWorkerAgent] = useState<AgentKind>('claude-code')
  const [workerAccount, setWorkerAccount] = useState('')
  const [workerModel, setWorkerModel] = useState<WorkerModelChoice | null>(null)
  const [workerPermission, setWorkerPermission] = useState<PermissionMode>('ask')
  const [workerPlacement, setWorkerPlacement] = useState<WorkerPlacement>('new-top-level')
  /**
   * The optional AI reviewer for an OpenCode Go Ask worker (issue
   * #167): provider/account/model plus the consent identity the
   * owner checked the risk box for. Consent is valid only for the
   * exact reviewer it was given to — changing provider, account,
   * or model invalidates it and saving stays blocked until the
   * owner consents again. Off by default; a fresh add always
   * starts off and unconsented.
   */
  const [workerReviewOn, setWorkerReviewOn] = useState(false)
  const [workerReviewProvider, setWorkerReviewProvider] = useState<GoReviewProvider>('codex')
  const [workerReviewAccount, setWorkerReviewAccount] = useState('')
  const [workerReviewModel, setWorkerReviewModel] = useState<WorkerModelChoice | null>(null)
  const [workerReviewConsentKey, setWorkerReviewConsentKey] = useState<string | null>(null)
  /** The shared worker form's mode: null adds a definition, a name edits that one. */
  const [editingWorkerName, setEditingWorkerName] = useState<string | null>(null)
  const [editingWorkerWasDefault, setEditingWorkerWasDefault] = useState(false)
  const [workerFormError, setWorkerFormError] = useState<string | null>(null)
  const [workerSaving, setWorkerSaving] = useState(false)
  const [workerReordering, setWorkerReordering] = useState(false)
  const [dragWorkerName, setDragWorkerName] = useState<string | null>(null)
  const [workerDropIndex, setWorkerDropIndex] = useState<number | null>(null)
  // Synchronous mirror of dragWorkerName for the dragover/drop
  // handlers: the first dragover of a fast drag can fire before
  // React flushes the dragstart state update, and gating
  // preventDefault on the state alone would swallow the drop.
  const dragWorkerNameRef = useRef<string | null>(null)
  const workerFormRef = useRef<HTMLDivElement>(null)

  /**
   * Return the shared worker form to its add state. A successful save
   * keeps the just-used agent/account/placement (the add flow's
   * retention, so adding a second definition starts from the same
   * choices); a cancel or a bot switch starts clean, so a discarded
   * edit can never be resubmitted as an add.
   */
  const resetWorkerForm = (keepChoices: boolean): void => {
    if (!keepChoices) {
      setWorkerAgent('claude-code')
      setWorkerAccount('')
      setWorkerPlacement('new-top-level')
    }
    setEditingWorkerName(null)
    setEditingWorkerWasDefault(false)
    setWorkerName('')
    setWorkerModel(null)
    setWorkerPermission('ask')
    setWorkerFormError(null)
    // A new draft never inherits a prior draft's reviewer or consent.
    setWorkerReviewOn(false)
    setWorkerReviewProvider('codex')
    setWorkerReviewAccount('')
    setWorkerReviewModel(null)
    setWorkerReviewConsentKey(null)
  }
  /**
   * Composer drafts, per CONVERSATION (batch F scoped them per bot;
   * batch AG, AE #6, scopes them the way Orca does — to the
   * conversation surface itself): the main conversation, each side
   * chat, each worker conversation and each group room owns its
   * draft, keyed by lib/composer-drafts, and drafts persist across
   * restarts in localStorage. The pre-AG per-bot store migrates
   * destructively on load (a bare bot-name key was the main
   * composer's draft — the only composer there was).
   *
   * #127: the record lives in the scoped external store now, not
   * in App state — a keystroke notifies only the composer
   * subscribed to that conversation's key. The shell subscribes
   * to the presence signature only (a draft becoming empty or
   * non-empty keeps a side chat reachable in the tree), so
   * typing, caret moves and IME conversion never re-render App,
   * the history or the sidebar. Imperative readers (send,
   * recall, tree protection) read the store's latest value
   * synchronously at call time.
   */
  const draftStoreRef = useRef<ComposerDraftStore | null>(null)
  if (draftStoreRef.current === null) {
    let initial: Record<string, string> = {}
    try {
      initial = parseComposerDrafts(
        JSON.parse(window.localStorage.getItem(COMPOSER_DRAFTS_STORAGE_KEY) ?? '{}')
      )
    } catch {
      initial = {}
    }
    draftStoreRef.current = createComposerDraftStore(
      initial,
      createComposerDraftPersister(window.localStorage)
    )
  }
  const draftStore = draftStoreRef.current
  /**
   * Draft persistence flushes (the persister's Orca 250ms
   * coalescing, above): window close (pagehide/beforeunload/
   * hidden) flushes the coalesced write; a clear flushes
   * immediately inside the store so sent text cannot resurrect
   * from a crash inside the window.
   */
  useEffect(() => {
    const flush = (): void => draftStore.flush()
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      // No dispose here (#127): the store is the window-lifetime
      // draft home, and StrictMode's simulated unmount in dev
      // would dispose it permanently (every later set a no-op)
      // while the same ref store remounts. The persister still
      // flushes on pagehide/beforeunload above.
    }
  }, [draftStore])
  // The one shell-level draft subscription: presence transitions
  // only (see the store note above).
  useComposerDraftPresence(draftStore)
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
  /**
   * Streaming-text pacing (#125): provider text deltas coalesce per
   * conversation before they touch display state, so a long reply
   * costs one transcript append (and one last-bubble Markdown parse)
   * per flush window instead of per delta. Display-only — the
   * journal, event order and turn boundaries are unchanged; the
   * session-event handler flushes ahead of every boundary event.
   */
  const [streamCoalescer] = useState(() => createStreamTextCoalescer())
  useEffect(() => () => streamCoalescer.dispose(), [streamCoalescer])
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
   * A pending Up-next reveal (batch BR; Orca's revealBotUpNext):
   * the sidebar lamp badge's click asks the bot's panel to unfold
   * its 提案 section and scroll it into view. A nonce, not a flag,
   * so a second click while already looking re-reveals.
   */
  const [upNextReveal, setUpNextReveal] = useState<{ bot: string; nonce: number } | null>(
    null
  )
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
  // An explicit choice follows its worker tab without changing Home's preference.
  const [workerPanels, setWorkerPanels] = useState<Record<string, boolean>>({})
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
   * The CSS viewport width (#141): `window.innerWidth` already
   * reflects UI zoom, and the resize listener re-derives the
   * narrow layout from the *actual* open panel widths at render
   * (see narrow-layout.ts). Only positioning changes while
   * narrow — `sidebarHidden`, `panelClosed` and both saved widths
   * stay exactly as the owner left them.
   */
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const onResize = (): void => setViewportWidth(window.innerWidth)
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  /**
   * #141 (PR #43 review): the panel sheet shown over the main
   * column while narrow — at most one side at a time, opened only
   * by an explicit toggle and closed by ×, the backdrop, Esc or
   * the same toggle. Purely transient: it never writes the saved
   * open/closed choices, so widening restores them verbatim.
   */
  const [narrowSheet, setNarrowSheet] = useState<'sidebar' | 'panel' | null>(null)
  useEffect(() => {
    if (!narrowSheet) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      // A menu/dialog open inside the sheet owns this Escape first.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return
      setNarrowSheet(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [narrowSheet])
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
  /** The appearance as the window key handler reads it (batch BO):
   *  the zoom chords step the chat text size in chat context, and
   *  the handler's effect does not re-register on appearance
   *  changes. */
  const appearanceRef = useRef(appearance)
  appearanceRef.current = appearance
  /** The app-wide appearance rows (batch R): theme, sidebar, window material. */
  const [hostAppearance, setHostAppearance] = useState<HostAppearanceSettings | null>(
    null
  )
  /**
   * The app font control's suggestions (batch BL, Orca's settings
   * controller shape): seeded with Geist + the platform's curated
   * fonts, then merged with the installed families the first time
   * the control asks. An unreadable list latches `appFontsUnavailable`
   * and is not re-requested on every focus.
   */
  const [appFontSuggestions, setAppFontSuggestions] = useState<string[]>(() =>
    mergeFontSuggestions(
      [],
      getFallbackTerminalFonts(
        (navigator as Navigator & { userAgentData?: { platform?: string } })
          .userAgentData?.platform ??
          navigator.platform ??
          ''
      )
    )
  )
  const [appFontsUnavailable, setAppFontsUnavailable] = useState(false)
  /**
   * The UI zoom level (batch BN-2; Orca's UIZoomControl state):
   * the preload bridge owns the level (batch R) and every call
   * returns the level it landed on, so the settings row and the
   * ⌘= / ⌘- / ⌘0 keys share this mirror. The bridge clamps to
   * [-3, 3]; Orca's constants allow [-3, 5] (§67).
   */
  const [uiZoomLevel, setUiZoomLevel] = useState(0)
  const stepUiZoom = (direction: 'in' | 'out' | 'reset'): void => {
    const call =
      direction === 'in'
        ? window.manta.zoomIn()
        : direction === 'out'
          ? window.manta.zoomOut()
          : window.manta.zoomReset()
    void call.then(setUiZoomLevel)
  }
  const appFontsLoadRef = useRef<Promise<void> | null>(null)
  const appFontsLoadedRef = useRef(false)
  /** The stored language setting (batch S): 'system' follows the OS. */
  const [languageSetting, setLanguageSetting] = useState<LanguageSetting>('system')
  /**
   * The usage percentage display mode (batch AQ): every usage
   * surface renders through this host setting, via
   * UsageDisplayContext.
   */
  const [usageDisplay, setUsageDisplay] = useState<UsagePercentageDisplay>('used')
  /**
   * Whether the bottom usage strip shows Antigravity's Claude/GPT
   * pool beside Gemini (owner request, 2026-12-12). Strip-only:
   * the popover/details listings keep every pool. Default shown.
   */
  const [showAntigravityClaudeGptPool, setShowAntigravityClaudeGptPool] =
    useState(true)
  /** The chat behaviour toggles (batch R), shared through context. */
  const [chatBehavior, setChatBehaviorState] =
    useState<ChatBehaviorSettings>(DEFAULT_CHAT_BEHAVIOR)
  /**
   * The keybinding overrides (batch BN-7): every dispatch site reads
   * the same store value, so a rebind on the shortcuts page takes
   * effect without a restart. The ref feeds the window handler; the
   * detector is the double-tap half of the same engine.
   */
  const keybindingOverrides = useKeybindingOverrides()
  const keybindingOverridesRef = useRef(keybindingOverrides)
  keybindingOverridesRef.current = keybindingOverrides
  const keybindingDoubleTapRef = useRef<ModifierDoubleTapDetector | null>(null)
  if (!keybindingDoubleTapRef.current) {
    keybindingDoubleTapRef.current = new ModifierDoubleTapDetector()
  }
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
  const selectedRef = useRef<string | null>(null)
  const botsRef = useRef<BotSummary[]>([])
  /** Bots whose persisted history has already been loaded into memory. */
  const historyLoadedRef = useRef<Set<string>>(new Set())
  /**
   * Bots whose history load has SETTLED — applied, empty, or failed
   * (batch BF). The creation kickoff waits for this: fired earlier,
   * its live first line lands in memory before the journal load,
   * and the loader (which never replaces a non-empty list) then
   * discards the bot's whole journal from view until a reload.
   * `historyEpoch` ticks on every settle so the kickoff effect
   * re-runs as gates open.
   */
  const historyAppliedRef = useRef<Set<string>>(new Set())
  const [historyEpoch, setHistoryEpoch] = useState(0)

  const refresh = useCallback(async () => {
    const [botList, accountList, proposalList, projectList] = await Promise.all([
      window.manta.listBots(),
      window.manta.listAccounts(),
      window.manta.listProposals(),
      window.manta.listProjects()
    ])
    botsRef.current = botList
    setBots(botList)
    setAccounts(accountList)
    setProposals(proposalList)
    setHostProjects(projectList)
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
      try {
        const view = await window.manta.getLookAround(bot.name)
        setLookAround((prev) => ({ ...prev, [bot.name]: view }))
      } catch {
        // Same: the patrol's record lives in main.
      }
    }
    // The bot's worker dispatch records, for the worker cards. Loaded
    // on every refresh (records change outside session events too —
    // e.g. a stale run settled at startup); live updates arrive as
    // worker events between refreshes.
    for (const bot of botList) {
      try {
        const list = await window.manta.listDispatches(bot.name)
        setDispatches((prev) => ({
          ...prev,
          [bot.name]: mergeDispatches(prev[bot.name] ?? [], list)
        }))
      } catch {
        // Cards are a convenience display; the records are in main.
      }
      // The persistent workers behind the dispatches (batch AF):
      // the dock strip and the worker tabs read from these. Routed
      // through the generation guard so this reload's read cannot
      // land after — and roll back — a fresher event read.
      await refreshWorkersByBot(bot.name)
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
      setChatPermissionLoaded(true)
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
            // Coalesced stream text not yet flushed (#125) counts as
            // live messages: replacing with the journal here would
            // merge the in-flight segment into the journal's last
            // row when its flush lands.
            if ((prev[bot.name] ?? []).length > 0 || streamCoalescer.hasPending(bot.name)) return prev
            const items = journalToChatItems(history)
            return { ...prev, [bot.name]: items }
          })
        }
      } catch {
        // History is a convenience; a failed load just starts the chat empty.
        historyLoadedRef.current.delete(bot.name)
      }
      // Settled either way (batch BF): the kickoff gate opens — on a
      // failed load the chat starts empty by design, so the kickoff
      // may proceed against that empty history.
      historyAppliedRef.current.add(bot.name)
      setHistoryEpoch((epoch) => epoch + 1)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  /** The last-selected bot is remembered across restarts (G16). */
  useEffect(() => {
    setDispatchWorker('')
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
      .getShowAntigravityClaudeGptPool()
      .then(setShowAntigravityClaudeGptPool)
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

  /** The Claude/GPT pool visibility handler: optimistic + persisted. */
  const handleShowAntigravityClaudeGptPoolChange = (show: boolean): void => {
    setShowAntigravityClaudeGptPool(show)
    void window.manta
      .setShowAntigravityClaudeGptPool(show)
      .then(setShowAntigravityClaudeGptPool)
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
    // Batch BL: the applied value is Orca's built list (the named
    // families plus the fallbacks they do not name, Geist first) —
    // for a blank setting that is exactly the stylesheet's default
    // stack, so the document never renders unstyled while loading.
    document.body.style.fontFamily = buildAppFontFamily(hostAppearance.appFontFamily)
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

  /** Batch BL: load the installed font families once, on first ask. */
  const requestAppFontSuggestions = useCallback((): void => {
    if (appFontsLoadedRef.current || appFontsLoadRef.current) {
      return
    }
    appFontsLoadRef.current = window.manta
      .listFonts()
      .then((fonts) => {
        // Latch empty results too so an unreadable font list is not re-requested on every focus.
        appFontsLoadedRef.current = true
        setAppFontsUnavailable(fonts.length === 0)
        if (fonts.length > 0) {
          setAppFontSuggestions((prev) => mergeFontSuggestions(fonts, prev))
        }
      })
      .catch(() => setAppFontsUnavailable(true))
      .finally(() => {
        appFontsLoadRef.current = null
      })
  }, [])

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
      // A notification burst collapses in the coalescers below to
      // one read per bot (per opened worker for details) plus one
      // queued re-read (#155); the event's own state changes still
      // land here in full, every time — only the reads coalesce.
      const stamp = Date.now()
      setLastActivity((prev) =>
        prev[botName] === stamp ? prev : { ...prev, [botName]: stamp }
      )
      if (botName !== selectedRef.current) {
        setUnread((prev) =>
          prev[botName] ? prev : { ...prev, [botName]: true }
        )
      }
      setDispatches((prev) => {
        const merged = mergeDispatches(prev[botName] ?? [], [dispatch])
        // An unchanged merge keeps the previous list reference, so
        // the progress-poll effect is not restarted by a duplicate
        // notification.
        return dispatchSummariesEqual(prev[botName], merged)
          ? prev
          : { ...prev, [botName]: merged }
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
      // Both go through their coalescers (#155), so a burst is one
      // read in flight plus at most one queued re-read, and the
      // last state always lands.
      void refreshWorkersByBot(botName)
      if (dispatch.workerId) {
        const key = `${botName}\n${dispatch.workerId}`
        if (workerReadLoadedRef.current.has(key)) {
          workerReadRefresh.request(key)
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
    const off = window.manta.onLookEvent(({ botName }) => {
      void window.manta
        .getLookAround(botName)
        .then((view) => setLookAround((prev) => ({ ...prev, [botName]: view })))
        .catch(() => {
          // The next refresh reloads the view; the record is in main.
        })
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
      // Text deltas set last-activity from their coalesced flush
      // (#125); every other event keeps the per-event stamp.
      if (event.type !== 'text') {
        setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
      }
      // A settled turn's context usage (batch BN-6): stored per
      // conversation for the composer ring; nothing renders from
      // the event itself.
      if (event.type === 'context_usage') {
        const key = event.chatId ? `${botName}\n${event.chatId}` : botName
        setContextUsages((prev) => ({ ...prev, [key]: event.usage }))
        return
      }
      // A generated prompt suggestion (batch BP): kept per
      // conversation for the composer's ghost text; a null clears
      // the standing guess (a new turn started). Nothing renders
      // from the event itself.
      if (event.type === 'prompt_suggestion') {
        const key = event.chatId ? `${botName}\n${event.chatId}` : botName
        setGeneratedSuggestions((prev) => {
          if (event.suggestion === null) {
            if (!(key in prev)) return prev
            const next = { ...prev }
            delete next[key]
            return next
          }
          if (prev[key]?.id === event.suggestion.id) return prev
          return { ...prev, [key]: event.suggestion }
        })
        return
      }
      // Streaming-text pacing for side chats (#125): deltas coalesce
      // per chat into one display append per flush window; every
      // non-text event for the chat flushes pending text first, so
      // event order and turn boundaries are unchanged.
      if (event.chatId) {
        const streamKey = `${botName}\n${event.chatId}`
        if (event.type === 'text') {
          streamCoalescer.push(streamKey, event.text, (_key, text) => {
            setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
            setChatMessages((prev) => {
              const list = [...(prev[streamKey] ?? [])]
              const last = list[list.length - 1]
              if (last && last.kind === 'message' && last.role === 'assistant') {
                list[list.length - 1] = { ...last, text: last.text + text }
              } else {
                list.push({ kind: 'message', role: 'assistant', text })
              }
              return { ...prev, [streamKey]: list }
            })
          })
          return
        }
        streamCoalescer.flush(streamKey)
      }
      // Batch K routing: an event tagged with a side chat or a group
      // thread belongs to that conversation's surface, never the
      // bot's home transcript.
      if (event.chatId) {
        const key = `${botName}\n${event.chatId}`
        if (event.type === 'user_message') {
          streamCoalescer.reset(key)
          setChatMessages((prev) => ({
            ...prev,
            [key]: [
              ...(prev[key] ?? []),
              {
                kind: 'message',
                role: 'user',
                text: event.text,
                at: new Date().toISOString(),
                ...(event.turnId ? { turnId: event.turnId } : {}),
                ...(event.hostTurn ? { hostTurn: event.hostTurn } : {}),
                ...(event.attachments ? { attachments: event.attachments } : {})
              }
            ]
          }))
          setChatBusy((prev) => ({ ...prev, [key]: true }))
        } else if (event.type === 'turn_record') {
          // A settled turn's record (batch BJ): appended as a record
          // item; the transcript folds it into its turn group and
          // renders the completion header from it.
          setChatMessages((prev) => ({
            ...prev,
            [key]: [
              ...(prev[key] ?? []),
              {
                kind: 'message',
                role: 'system',
                text: '',
                at: event.record.completedAt,
                turnRecord: event.record
              }
            ]
          }))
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
          streamCoalescer.reset(key)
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
          streamCoalescer.reset(key)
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
      // Streaming-text pacing for the home transcript (#125): deltas
      // coalesce per bot (the finished-turn line buffer and sidebar
      // stamps move into the flush); every boundary event below —
      // turn record/end, tool rows, notices, errors — first applies
      // the pending text, and a cleared conversation drops it so
      // cleared text cannot resurrect after the reset.
      if (event.type === 'text') {
        streamCoalescer.push(botName, event.text, (_key, text) => {
          // The sidebar row's live line buffer (batch AK): the finished
          // turn's text becomes the bot's latest line at turn_end.
          streamTextRef.current[botName] =
            (streamTextRef.current[botName] ?? '') + text
          setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
          if (botName !== selectedRef.current) {
            setUnread((prev) => (prev[botName] ? prev : { ...prev, [botName]: true }))
          }
          setMessages((prev) => {
            const list = [...(prev[botName] ?? [])]
            const last = list[list.length - 1]
            if (last && last.kind === 'message' && last.role === 'assistant') {
              list[list.length - 1] = { ...last, text: last.text + text }
            } else {
              list.push({ kind: 'message', role: 'assistant', text, at: new Date().toISOString() })
            }
            return { ...prev, [botName]: list }
          })
        })
        return
      }
      if (event.type === 'conversation_cleared') streamCoalescer.drop(botName)
      else streamCoalescer.flush(botName)
      // ('text' is handled by the coalescing flush above, unread included.)
      const notable =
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
        streamCoalescer.reset(botName)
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
        setMessages((prev) => {
          const rows = [...(prev[botName] ?? [])]
          appendDelivery(rows, event)
          return { ...prev, [botName]: rows }
        })
        // A steer receipt can arrive after turn_end. Only new turns start the clock.
        if (event.steered) return
        setBusy((prev) => ({ ...prev, [botName]: true }))
        setTurnStartedAt((prev) =>
          prev[botName] ? prev : { ...prev, [botName]: Date.now() }
        )
      } else if (event.type === 'turn_record') {
        // A settled turn's record (batch BJ): appended as a record
        // item; the transcript folds it into its turn group and
        // renders the completion header from it.
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...(prev[botName] ?? []),
            {
              kind: 'message',
              role: 'system',
              text: '',
              at: event.record.completedAt,
              turnRecord: event.record
            }
          ]
        }))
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
        // Reopening a live home misses its original user_message event.
        const busyNow = event.busy
        if (busyNow !== undefined) setBusy(prev => ({ ...prev, [botName]: busyNow }))
        setQueues((prev) => ({
          ...prev,
          [botName]: {
            items: event.items,
            held: event.held,
            uncertainId: event.uncertainId,
            compacting: event.compacting,
            pendingContinue: event.pendingContinue
          }
        }))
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
        if (botsRef.current.some(bot => bot.name === botName && bot.agent === 'opencode-go')) void refresh()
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
        streamCoalescer.reset(botName)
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
          [botName]: event.kickoff
            ? [
                ...(prev[botName] ?? []),
                {
                  kind: 'message',
                  role: 'system',
                  text: event.message,
                  at: new Date().toISOString(),
                  kickoff: true
                } as ChatItem
              ]
            : appendSystem(prev[botName] ?? [], event.message)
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
        streamCoalescer.reset(botName)
        setActiveCodexModes(prev => ({ ...prev, [botName]: undefined }))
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
        streamCoalescer.reset(botName)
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
    const off = window.manta.onLoginEvent(({ account, event }) => {
      const key = loginKeyOf(account)
      if (event.type === 'userCode') {
        setLoginRuns((prev) => {
          const run = prev[key]
          if (!run) return prev
          return { ...prev, [key]: { ...run, userCode: event.code } }
        })
      } else if (event.type === 'url') {
        // A link-copy run (batch BN-3) harvests its URL for the
        // clipboard instead of opening the browser (main suppressed
        // the open); the key leaves the set on either event.
        if (linkCopyTargetsRef.current.has(key)) {
          linkCopyTargetsRef.current.delete(key)
          void navigator.clipboard
            .writeText(event.url)
            .then(() => toast.success(translate('リンクをコピーしました')))
            .catch(() => toast.error(translate('コピーできませんでした')))
        }
        setLoginRuns((prev) => {
          const run =
            prev[key] ??
            {
              target: account,
              active: true,
              url: null,
              message: null,
              ok: null,
              startedByBot: null
            }
          return { ...prev, [key]: { ...run, url: event.url } }
        })
      } else if (event.type === 'done') {
        linkCopyTargetsRef.current.delete(key)
        setLoginRuns((prev) => {
          if (account.provider === 'opencode-go' && event.ok) {
            const next = { ...prev }
            delete next[key]
            return next
          }
          const run =
            prev[key] ??
            {
              target: account,
              active: false,
              url: null,
              message: null,
              ok: null,
              startedByBot: null
            }
          return {
            ...prev,
            [key]: { ...run, active: false, message: event.message, ok: event.ok, goCredential: event.status?.goCredential }
          }
        })
        // The result message goes to every bot that uses this account.
        const users = botsRef.current.filter(
          (bot) => bot.agent === account.provider && bot.account === account.name
        )
        if (users.length > 0 && account.provider !== 'opencode-go') {
          setMessages((prev) => {
            const next = { ...prev }
            for (const bot of users) {
              next[bot.name] = appendSystem(next[bot.name] ?? [], event.message)
            }
            return next
          })
        }
        if (event.ok || account.provider === 'opencode-go') void refresh()
        if (account.provider === 'opencode-go') {
          if (event.ok) toast.success(translate('OpenCode Go を利用できます'))
          for (const bot of users) void loadCatalog(bot.name)
          setWorkerModelCatalogs((prev) => {
            const next = { ...prev }
            delete next[`${account.provider}\n${account.name}`]
            return next
          })
        }
      }
    })
    return off
  }, [refresh, loadCatalog])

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
      const version = chatListVersion.current.get(botName)
      const [chatList, gateList] = await Promise.all([
        window.manta.listChats(botName),
        window.manta.listGates(botName)
      ])
      if (version === chatListVersion.current.get(botName)) {
        setChats((prev) => ({ ...prev, [botName]: chatList }))
      }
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
            // Same coalesced-text guard as the home history load (#125).
            (prev[key] ?? []).length > 0 || streamCoalescer.hasPending(key)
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
  /**
   * Fork a conversation at a settled turn (batch BJ): the manager
   * cuts the provider session and creates the branch chat; here the
   * chat list refreshes and the branch opens. A refusal already
   * landed as a notice in the conversation the ask came from.
   */
  const handleForkAtTurn = useCallback((botName: string, turnId: string, chatId?: string): void => {
    void window.manta
      .forkConversationAt(botName, turnId, chatId)
      .then(async (result) => {
        if (!result.ok) return
        await loadChatsAndGates(botName)
        openChat(botName, result.chat.id)
      })
      .catch(() => {})
  }, [loadChatsAndGates, openChat])

  /** Ask for a rewind's confirmation (batch BJ; Orca's dialog gate). */
  const handleRewindRequest = useCallback((botName: string, turnId: string, chatId?: string): void => {
    setRewindConfirm({ botName, turnId, ...(chatId ? { chatId } : {}) })
  }, [])

  /**
   * Run the confirmed rewind (batch BJ): on success the conversation
   * reloads from its truncated journal and the rewound message's
   * text returns to that conversation's composer draft, ready to
   * edit and resend. A refusal already landed as a notice.
   */
  const handleRewindConfirmed = (): void => {
    const ask = rewindConfirm
    if (!ask) return
    setRewindConfirm(null)
    void window.manta
      .rewindConversation(ask.botName, ask.turnId, ask.chatId)
      .then(async (result) => {
        if (!result.ok) return
        if (ask.chatId) {
          const key = `${ask.botName}\n${ask.chatId}`
          const history = await window.manta.getThreadHistory(ask.botName, ask.chatId)
          // The reload replaces the transcript with the truncated
          // journal: discard coalesced text so a flush landing after
          // the replace cannot resurrect pre-rewind deltas (#125).
          streamCoalescer.drop(key)
          setChatMessages((prev) => ({ ...prev, [key]: journalToChatItems(history) }))
          draftStore.set(botDraftKey(ask.botName, { kind: 'chat', id: ask.chatId }), result.text)
        } else {
          const history = await window.manta.getHistory(ask.botName)
          streamCoalescer.drop(ask.botName)
          setMessages((prev) => ({ ...prev, [ask.botName]: journalToChatItems(history) }))
          draftStore.set(botDraftKey(ask.botName, 'main'), result.text)
        }
      })
      .catch(() => {})
  }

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
      .then((stopped) => applyWorkerRow(botName, stopped))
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
      // Selecting (or re-selecting) a worker from the sidebar lands
      // at its latest message (#88 reopened): pin the saved screen
      // position for the remount a switch causes, and bump the
      // reveal nonce for the already-open case that never remounts.
      // The pin is read once at attach; a later manual scroll up
      // detaches again, so new arrivals never pull the reader back.
      pinScreenScrollToBottom(`worker:${key}`)
      setWorkerRevealNonce((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }))
      if (workerReadLoadedRef.current.has(key)) return
      workerReadLoadedRef.current.add(key)
      // Through the detail queue, like every other detail read:
      // a slow first read can no longer cross an event update
      // (single flight + one trailing re-read), its failure
      // surfaces via the queue's onError (and drops the loaded
      // mark so re-selecting retries), and a bot deletion
      // invalidates it like any queued read.
      void workerReadRefresh.refresh(key)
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
      if (ref.kind === 'worker') {
        setWorkerPanels(prev => {
          const next = { ...prev }
          delete next[`${botName}\n${ref.id}`]
          return next
        })
      }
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

  const hasSideDraft = (botName: string, id: string): boolean =>
    draftStore.hasDraft(botDraftKey(botName, { kind: 'chat', id })) ||
    !!sideAttachments[`${botName}\n${id}`]?.length

  // Orca hides empty, untabbed sessions from the tree. Keep drafts reachable.
  const treeChats = (botName: string): BotChatSummary[] =>
    (chats[botName] ?? []).filter((chat) =>
      !chat.unused || chat.busy || hasSideDraft(botName, chat.id) ||
      chatMessages[`${botName}\n${chat.id}`]?.length ||
      openTabs[botName]?.some((tab) => tab.kind === 'chat' && tab.id === chat.id)
    )

  const handleCreateChat = async (botName: string, blank = true): Promise<string | null> => {
    try {
      // Protect drafts even while the initial chat list is still loading.
      // Only ids cross IPC. A slash command with text always creates its own thread.
      const prefix = botDraftKey(botName, { kind: 'chat', id: '' })
      const protectedIds = blank ? [
        ...draftStore.draftKeysWithPrefix(prefix)
          .map((key) => key.slice(prefix.length)),
        ...Object.keys(sideAttachments).filter((key) =>
          key.startsWith(`${botName}\n`) && sideAttachments[key].length
        ).map((key) => key.slice(botName.length + 1))
      ] : undefined
      const { chatId, chats: list } = await window.manta.createChat(botName, undefined, protectedIds)
      chatListVersion.current.set(botName, (chatListVersion.current.get(botName) ?? 0) + 1)
      setChats((prev) => ({ ...prev, [botName]: list }))
      chatLoadedRef.current.add(`${botName}\n${chatId}`)
      return chatId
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

  /** The settings bot page's linked skill-project views, loaded with its bot. */
  const settingsBotForViews = settingsBotName
    ? bots.find((entry) => entry.name === settingsBotName)
    : undefined
  const skillViewsKey = settingsBotForViews
    ? JSON.stringify([
        settingsBotForViews.boundProject?.path ?? null,
        settingsBotForViews.skillProjects ?? []
      ])
    : null
  useEffect(() => {
    if (view !== 'settings' || !settingsBotName || !settingsBotForViews) return
    const botName = settingsBotName
    void window.manta
      .getSkillProjectViews(
        botName,
        settingsBotForViews.boundProject
          ? [settingsBotForViews.boundProject.path]
          : []
      )
      .then((views) =>
        setSkillProjectViews((prev) => ({
          ...prev,
          [botName]: Object.fromEntries(views.map((entry) => [entry.path, entry]))
        }))
      )
      .catch(() => {})
    // skillViewsKey carries the project/link changes; the bot object itself is read fresh above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, settingsBotName, skillViewsKey])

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
  const { attach, scrollRef, followRef, showJump, setShowJump } =
    useScreenScroll(`home:${current?.id}`, true)
  const panelScroll = useScreenScroll(
    `panel:${current?.id}:${panelSettingsPlace.bot === current?.name ? panelSettingsPlace.page : null}`
  )
  const shellScroll = useScreenScroll(
    settingsPage.startsWith('bot:')
      ? `settings:${current?.id}:${shellSettingsPlace.bot === current?.name ? shellSettingsPlace.page : null}`
      : `settings:${settingsPage}`
  )
  // #127: the main draft is no longer read here — HomeComposer
  // subscribes to its key, and send/recall read the store
  // imperatively. The prompt suggestion's empty/settled gating
  // likewise lives in HomeComposer now.
  const currentMessages = current ? (messages[current.name] ?? []) : []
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
  const workerPanelKey = !activeGroup && view === 'chat' ? currentWorkerKey : ''
  const nestedWorkers = current && workerPanelKey
    ? (workersByBot[current.name] ?? []).filter(
        worker => worker.chat?.kind === 'worker' && worker.chat.workerId === currentWorkerId
      )
    : []
  const homePanelOpen = !!current && !panelClosed.includes(current.name)
  const panelOpen = workerPanelKey
    ? workerPanels[workerPanelKey] ?? (homePanelOpen && nestedWorkers.length > 0)
    : homePanelOpen
  /**
   * #141: narrow from the *actual* saved-open widths. While
   * narrow the main column is the foreground (full viewport) and
   * both panels leave the flow; a panel returns only as the one
   * explicit sheet (`narrowSheet`). The settings shell has no
   * right panel, so only the sidebar can sheet there.
   */
  const narrowLayout = computeNarrowLayout({
    viewportWidth,
    sidebarWidth,
    sidebarVisible: !sidebarHidden,
    panelWidth,
    panelOpen: view === 'chat' && !!current && panelOpen
  })
  const narrow = narrowLayout.narrow
  const sidebarSheetShown = narrow && narrowSheet === 'sidebar'
  const panelSheetShown = narrow && narrowSheet === 'panel'
  const sidebarEffectiveVisible = narrow ? sidebarSheetShown : !sidebarHidden
  const panelEffectiveVisible = narrow ? panelSheetShown : panelOpen
  const renderedSidebarWidth = sidebarSheetShown
    ? overlayPanelWidth(sidebarWidth, viewportWidth)
    : sidebarWidth
  const renderedPanelOverlayWidth = panelSheetShown
    ? overlayPanelWidth(panelWidth, viewportWidth)
    : undefined
  // A sheet exists only while narrow and in its view; widening (or
  // leaving chat for the panel) drops it without touching saved state.
  useEffect(() => {
    if (narrowSheet && (!narrow || (narrowSheet === 'panel' && view !== 'chat'))) {
      setNarrowSheet(null)
    }
  }, [narrowSheet, narrow, view])
  const currentChatKey = current && currentChat ? `${current.name}\n${currentChat.id}` : ''
  /**
   * Prompt-suggestion reader interest (batch BP): declared for the
   * conversation on screen — the selected bot's home chat, or its
   * open side chat — while the chat view is up and the host setting
   * is on; withdrawn from the conversation it leaves. Generation in
   * the main process is gated on this declaration, as Orca's is on
   * a subscriber showing suggestions.
   */
  const suggestionScopeKey =
    current && view === 'chat' && !activeGroup && !currentWorker
      ? currentChat
        ? `${current.name}\n${currentChat.id}`
        : current.name
      : null
  const suggestionScopeRef = useRef<string | null>(null)
  useEffect(() => {
    const prev = suggestionScopeRef.current
    if (prev && prev !== suggestionScopeKey) {
      const [botName, chatId] = prev.split('\n')
      void window.manta
        .setPromptSuggestionInterest(botName, false, chatId ? { chatId } : undefined)
        .catch(() => {})
    }
    suggestionScopeRef.current = suggestionScopeKey
    if (current && suggestionScopeKey) {
      void window.manta
        .setPromptSuggestionInterest(
          current.name,
          chatBehavior.promptSuggestions,
          currentChat ? { chatId: currentChat.id } : undefined
        )
        .catch(() => {})
    }
  }, [suggestionScopeKey, chatBehavior.promptSuggestions])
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
          ? // Orca's native-chat appearance style builds the stack
            // with the app font fallbacks (BN-2); the raw family was
            // applied as-is before.
            { '--chat-font-family': buildAppFontFamily(appearance.fontFamily) }
          : {}),
        '--chat-font-size': `${appearance.fontSize}px`,
        '--chat-code-font-size': `${appearance.codeFontSize}px`,
        '--chat-line-height': String(appearance.lineHeight),
        // Wide follows Orca's 60rem bucket (was 64rem, #139); the
        // prose measure cap in styles.css keeps long Japanese text
        // readable at wide/full as well.
        '--chat-content-max-width':
          appearance.width === 'wide'
            ? '60rem'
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
  // The chat-docked login panel belongs to the bot that started the
  // run (batch BF, BE §K3-2): a run keyed to the shared account but
  // begun by another bot — or from the Accounts page — never docks
  // here. The Accounts page reads loginRuns directly and is unscoped.
  const currentLoginRun = currentTarget
    ? (loginRuns[loginKeyOf(currentTarget)] ?? null)
    : null
  const currentLogin =
    current?.agent === 'opencode-go' && current.loginStatus.loggedIn && !currentLoginRun?.active ? null :
    current && currentLoginRun && currentLoginRun.startedByBot === current.name
      ? currentLoginRun
      : null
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
   * custom choice, never the raw id. */
  const workerModelLabel = (worker: BotSummary['workers'][number]): string => {
    const models = workerModelCatalogs[`${worker.agent}\n${worker.account}`] ?? []
    return models.find(row => row.id === worker.model || row.resolvedModel === worker.model)?.label ?? translate('カスタム')
  }
  const currentAttachments = current ? (pendingAttachments[current.name] ?? []) : []
  /** The main composer's reply target for the open bot (batch AM). */
  const currentReplyTarget = current ? (replyTargets[current.name] ?? null) : null
  /** Set a transcript message as the open bot's reply target and
   *  bring the composer into reach (batch AM). */
  const beginReply = useCallback((item: ChatItem): void => {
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
  }, [current])
  const currentTurnStartedAt = current ? turnStartedAt[current.name] : undefined
  const [goProbe, setGoProbe] = useState<Awaited<ReturnType<typeof window.manta.checkDefaultOpenCode>> | null>(null)
  const showGoSettings = view === 'settings' && settingsPage === 'accounts'
  useEffect(() => {
    if (!showGoSettings) {
      setGoProbe(null)
      return
    }
    if (goProbe) return
    let live = true
    void window.manta.checkDefaultOpenCode().then((result) => {
      if (!live) return
      setGoProbe(result)
      // Reflect an external CLI login only in bots bound to this store.
      setBots((prev) => prev.map((bot) =>
        bot.agent === 'opencode-go' && bot.account === GO_SYSTEM
          ? { ...bot, loginStatus: result.status } : bot
      ))
      if (result.status.loggedIn) {
        setLoginRuns((prev) => {
          const next = { ...prev }
          delete next[loginKeyOf({ provider: 'opencode-go', name: GO_SYSTEM })]
          return next
        })
      }
    }).catch(() => {
      if (live) setGoProbe({ status: { loggedIn: false }, message: translate('認証を確認できませんでした') })
    })
    return () => { live = false }
  }, [showGoSettings, goProbe])
  // Recheck a cached missing CLI after an external install. Both the
  // settings check and the bot's login flow can discover it.
  const verifiedGo = goProbe?.status.loggedIn || bots.some(
    (bot) => bot.agent === 'opencode-go' && bot.loginStatus.loggedIn
  )
  const goInstalled = agentAvailability['opencode-go']?.installed
  useEffect(() => {
    if (!verifiedGo || goInstalled !== false) return
    let live = true
    void window.manta.getAgentAvailability('opencode-go').then((availability) => {
      if (live) setAgentAvailability((prev) => ({ ...prev, 'opencode-go': availability }))
    }).catch(() => undefined)
    return () => { live = false }
  }, [verifiedGo, goInstalled])
  const systemGoBots = bots.filter((bot) => bot.agent === 'opencode-go' && bot.account === GO_SYSTEM)
  const systemGoOption = { value: GO_SYSTEM, label: translate('通常の OpenCode') }
  const currentAccounts = current ? accounts.filter((a) => a.provider === current.agent) : []
  /**
   * The owner's name for an account (batch W): its display label when
   * one is set, else the slug. Render-only — storage, env paths and
   * every reference keep using the slug.
   */
  const accountLabel = (provider: AgentKind, name: string): string =>
    provider === 'opencode-go' && name === GO_SYSTEM ? systemGoOption.label :
    accounts.find((a) => a.provider === provider && a.name === name)?.displayName ?? name
  const currentDispatches = current ? (dispatches[current.name] ?? []) : []
  /** Dispatches still running for the background-task strip (batch F). */
  const checkProgress = useCallback(async (botName: string, id: string) => {
    try {
      const result = await window.manta.dispatchProgress(botName, id, 'check')
      if (result?.status === 'running') return
      setDispatches((prev) => {
        const tasks = prev[botName]
        if (!tasks) return prev
        const next = reconcileProgress(tasks, id, result)
        return next === tasks ? prev : { ...prev, [botName]: next }
      })
      // A missed completion also leaves the dock stale.
      void refreshWorkersByBot(botName)
    } catch {
      // Retry on the next poll.
    }
  }, [])
  // Reconcile missed completion events while there are live dispatches.
  const progressBot = current?.name
  useEffect(() => {
    if (!progressBot) return
    const active = currentDispatches.filter((task) => task.status === 'running')
    if (!active.length) return
    const check = (): void => {
      for (const task of active) void checkProgress(progressBot, task.id)
    }
    check()
    const timer = setInterval(check, 5000)
    return () => clearInterval(timer)
  }, [progressBot, currentDispatches, checkProgress])
  const recovered = useMemo(() => recoveredDispatches(currentDispatches), [currentDispatches])
  const lineage = useMemo(() => dispatchLineageStates(currentDispatches), [currentDispatches])
  const dispatchById = new Map(currentDispatches.map((entry) => [entry.id, entry]))
  const currentSchedules = current ? (schedules[current.name] ?? []) : []
  const schedModelOptions = [
    { value: '', label: translate('ボットのモデル') },
    ...(current ? (catalogs[current.name]?.models ?? []) : []).map((model) => ({
      value: model.id,
      label: model.label
    }))
  ]
  const defaultName = current ? selectedWorker(current) : null
  // Radix reserves the empty value. @ cannot occur in a definition name.
  const effectiveDispatchWorker =
    current?.workers.some(worker => worker.name === dispatchWorker)
      ? dispatchWorker
      : defaultName ?? '@bot'
  /** Accounts the worker form's agent can use, and its effective choice. */
  const workerAccounts = [
    ...(workerAgent === 'opencode-go' ? [{ name: GO_SYSTEM }] : []),
    ...accounts.filter((account) => account.provider === workerAgent)
  ]
  const effectiveWorkerAccount = workerAccounts.some(
    (account) => account.name === workerAccount
  )
    ? workerAccount
    : (workerAccounts[0]?.name ?? '')

  const workerModelKey = JSON.stringify([current?.id, workerAgent, effectiveWorkerAccount])
  // Switching bots abandons any in-flight worker edit: the form's
  // original name belongs to the previous bot's definitions. Agent
  // and account changes reset the model (and a Go account change the
  // permission) in their own select handlers, so populating the form
  // for an edit never wipes the stored model or permission.
  const workerFormBotRef = useRef(current?.id)
  useEffect(() => {
    if (workerFormBotRef.current === current?.id) return
    workerFormBotRef.current = current?.id
    resetWorkerForm(false)
  }, [current?.id])
  const workerModelId = workerModel
    ? ('custom' in workerModel ? workerModel.custom.trim() : workerModel.id)
    : null
  const invalidWorkerModel = workerModelId !== null && !validModelId(workerModelId)
  /** The AI reviewer's accounts and effective choice (issue #167), the worker account picker's shape. */
  const workerReviewAccounts = accounts.filter(
    (account) => account.provider === workerReviewProvider
  )
  const effectiveWorkerReviewAccount = workerReviewAccounts.some(
    (account) => account.name === workerReviewAccount
  )
    ? workerReviewAccount
    : (workerReviewAccounts[0]?.name ?? '')
  const workerReviewModelId = workerReviewModel
    ? ('custom' in workerReviewModel ? workerReviewModel.custom.trim() : workerReviewModel.id)
    : null
  const invalidWorkerReviewModel =
    workerReviewModelId !== null && !validModelId(workerReviewModelId)
  /**
   * The consent identity: provider + account + model + consent
   * scope version (v2 — the expanded context sending scope; keep
   * in step with GO_REVIEW_CONSENT_VERSION in main/opencode-review).
   * Any change needs fresh consent under the current explanation.
   */
  const workerReviewIdentity = `${workerReviewProvider}\n${effectiveWorkerReviewAccount}\n${workerReviewModelId ?? ''}\nv2`
  const workerReviewConsentValid =
    workerReviewConsentKey !== null && workerReviewConsentKey === workerReviewIdentity
  /** The reviewer section exists only for an OpenCode Go worker in Ask mode. */
  const showWorkerReview = workerAgent === 'opencode-go' && workerPermission === 'ask'
  const workerReviewReady =
    !showWorkerReview ||
    !workerReviewOn ||
    (workerReviewConsentValid && !!effectiveWorkerReviewAccount && !invalidWorkerReviewModel)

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
  //
  // Batch BF: it also waits for the bot's journal history to settle
  // (historyAppliedRef) — see that ref for the orphaning race.
  const selectedFirstRun = (current?.firstRun ?? false) && (current?.agent !== 'opencode-go' || (view === 'chat' && !showForm))
  const selectedName = current?.name ?? null
  const selectedAgentReady =
    current != null && agentAvailability[current.agent]?.installed === true
  const selectedLoggedIn = current?.loginStatus.loggedIn ?? false
  useEffect(() => {
    if (
      selectedName &&
      selectedFirstRun &&
      selectedAgentReady &&
      selectedLoggedIn &&
      // The bot's journal history must be settled first (batch BF):
      // the kickoff's live line may not beat the history load.
      historyAppliedRef.current.has(selectedName)
    ) {
      void window.manta.kickoffBot(selectedName)
    }
  }, [
    selectedName,
    selectedFirstRun,
    selectedAgentReady,
    selectedLoggedIn,
    historyEpoch
  ])

  // The settings shell edits the selected bot; switching bots re-seeds
  // its fields, so a half-typed rename never leaks across bots. (The
  // shell itself stays open across a switch — its bot page follows the
  // nav, and the nav selects the bot it opens.)
  useEffect(() => {
    setDeleteConfirm(false)
    setSettingsError(null)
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
    agent === 'opencode-go' && !agentAccounts.some((a) => a.name === accountChoice)
      ? accountChoice === GO_CREATE ? GO_CREATE : GO_SYSTEM
      : accountChoice === NEW_ACCOUNT || agentAccounts.some((a) => a.name === accountChoice)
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
    effectiveAccountChoice === NEW_ACCOUNT || effectiveAccountChoice === GO_CREATE ? null : effectiveAccountChoice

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
  // the live list from the first turn on. Go requires explicit ACP
  // confirmation and must not silently replace the selected model.
  useEffect(() => {
    if (!showForm) return
    let live = true
    window.manta
      .getModelCatalog(agent, createAccountName)
      .then(({ models, efforts }) => {
        if (live) {
          setCreateModelRows(models)
          setCreateEffortLadder(efforts)
          // Preserve explicit Go choices across transient listing failures.
          setCreateModel((previous) =>
            previous && agent !== 'opencode-go' && !models.some((model) => model.id === previous) ? '' : previous
          )
        }
      })
      .catch(() => {
        if (live) {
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
    // An empty name submits into the invalid state and focuses the
    // field (batch BN-3) — in import mode the candidate supplies
    // the name, so the check is create-mode only.
    if (createMode === 'create' && !name.trim()) {
      setNameInvalid(true)
      createNameRef.current?.focus()
      return
    }
    setNameInvalid(false)
    setError(null)
    setImportError(null)
    setCreating(true)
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
        permissionMode: creationPermission,
        ...(agent === 'opencode-go' && createGoMode === 'workspace' ? { goWorkspaceAccess: true } : {}),
        ...(agent === 'opencode-go' && createGoMode === 'full-access' ? { goFullAccess: true } : {}),
        ...(createModel ? { model: createModel } : {}),
        ...(createEffort ? { effort: createEffort } : {}),
        ...(createAccountName ? { account: createAccountName } : agent === 'opencode-go' ? { account: GO_CREATE } : {}),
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
      const freshLogin = createAccountName === null ||
        (bot.account === GO_SYSTEM && !bot.loginStatus?.loggedIn)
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
      if (createMode === 'create' && (createProjectPath.trim() || createProjectRef)) {
        // The dialog's project field (batch BN-3, registry model in
        // batch BT) lands the same way the template's schedule does:
        // after creation, as the bot's bound project (batch BX). A
        // typed path registers a NEW host project (or the entry that
        // already holds the folder); the select picks an existing
        // registry project.
        try {
          let ref = createProjectRef
          if (createProjectPath.trim()) {
            const path = createProjectPath.trim()
            const registry = await window.manta.listProjects()
            const existing = registry.find((project) => project.path === path)
            const entry =
              existing ?? (await window.manta.createProject({ path }))
            ref = entry.name
          }
          if (ref) {
            await window.manta.setBotBoundProject(bot.name, ref)
          }
        } catch {
          // Creation itself already succeeded; the project can be
          // bound from settings.
        }
      }
      setName('')
      setPurpose('')
      setCreateProjectPath('')
      setCreateProjectRef('')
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
        beginLoginRun(target, bot.name)
        try {
          await window.manta.startLogin(bot.name)
        } catch (err) {
          failLoginRun(target, err instanceof Error ? err.message : String(err))
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreating(false)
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
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * Step the chat text size (batch BO; Orca's
   * writeNativeChatFontSize over chatFontSizeForAction): ±1,
   * reset returns to the 13px default, and the store's 12–28
   * clamp applies on write. The zoom chords reach this in chat
   * context; the header gear's menu items call it too.
   */
  const stepChatFontSize = (action: 'increase' | 'decrease' | 'reset'): void => {
    const currentSize = appearanceRef.current?.fontSize ?? 13
    void handleAppearanceChange({
      fontSize:
        action === 'reset' ? 13 : currentSize + (action === 'increase' ? 1 : -1)
    })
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
    setCreateGoMode('ask')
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

  const beginLoginRun = (target: LoginTarget, startedByBot: string | null): void => {
    setLoginRuns((prev) => ({
      ...prev,
      [loginKeyOf(target)]: {
        target,
        active: true,
        url: null,
        message: null,
        ok: null,
        startedByBot,
        userCode: null
      }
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
    // instead of silently doing nothing (batch AA). A run another
    // surface started is adopted first — the owner is here now, so
    // the live card docks into this bot's chat (batch BF).
    const liveRun = loginRuns[loginKeyOf(currentTarget)]
    if (liveRun?.active) {
      if (liveRun.startedByBot !== current.name) {
        setLoginRuns((prev) => ({
          ...prev,
          [loginKeyOf(currentTarget)]: { ...liveRun, startedByBot: current.name }
        }))
      }
      focusLoginPanel(currentTarget)
      return
    }
    beginLoginRun(currentTarget, current.name)
    focusLoginPanel(currentTarget)
    try {
      await window.manta.startLogin(current.name)
    } catch (err) {
      failLoginRun(currentTarget, err instanceof Error ? err.message : String(err))
    }
  }

  const handleAccountLogin = async (account: LoginTarget): Promise<void> => {
    const target: LoginTarget = { provider: account.provider, name: account.name }
    if (loginRuns[loginKeyOf(target)]?.active) {
      focusLoginPanel(target)
      return
    }
    beginLoginRun(target, null)
    focusLoginPanel(target)
    try {
      await window.manta.startAccountLogin(target)
    } catch (err) {
      failLoginRun(target, err instanceof Error ? err.message : String(err))
    }
  }

  /**
   * Copy a sign-in link (batch BN-3, Orca's ClaudeSignInLinkMenu):
   * start the account's login in link-only mode — main publishes
   * the URL without opening the browser, and the login-event
   * handler copies it (see linkCopyTargetsRef).
   */
  const handleCopySignInLink = async (account: AccountSummary): Promise<void> => {
    const target: LoginTarget = { provider: account.provider, name: account.name }
    if (loginRuns[loginKeyOf(target)]?.active) {
      focusLoginPanel(target)
      return
    }
    linkCopyTargetsRef.current.add(loginKeyOf(target))
    beginLoginRun(target, null)
    focusLoginPanel(target)
    try {
      await window.manta.startAccountLogin(target, { linkOnly: true })
    } catch (err) {
      linkCopyTargetsRef.current.delete(loginKeyOf(target))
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

  const handleLoginInput = async (target: LoginTarget, code: string): Promise<void> => {
    if (!code.trim()) return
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
      void loadCatalog(botName)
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
      historyAppliedRef.current.delete(newName)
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

  // Model and effort commit on pick (batch BN-3, Orca's
  // BotAgentSettings): the select's pick IS the save — no Save
  // button trails the control.
  const handleSaveModel = async (value: string): Promise<void> => {
    if (!current) return
    setSettingsModel(value)
    setSettingsError(null)
    try {
      await window.manta.setBotModel(current.name, value.trim() || null)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleSaveEffort = async (value: string): Promise<void> => {
    if (!current) return
    setSettingsEffort(value)
    setSettingsError(null)
    try {
      await window.manta.setBotEffort(current.name, value || null)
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
      historyAppliedRef.current.delete(botName)
      // A coalesced list/detail read still in flight for the
      // deleted bot must never land afterwards (#155): bump its
      // generation and invalidate its keys. A later same-name bot
      // requests fresh generations and applies normally.
      workersGenerationsRef.current?.begin(botName)
      workerListRefresh.invalidate(botName)
      workerReadRefresh.invalidateWhere((key) => key.startsWith(`${botName}\n`))
      // Forget which of its workers were ever opened and drop
      // their cached reads/errors: a same-name recreation must
      // take the first-read path again instead of skipping it on
      // a loaded key or showing a deleted bot's cached result.
      for (const key of [...workerReadLoadedRef.current]) {
        if (key.startsWith(`${botName}\n`)) workerReadLoadedRef.current.delete(key)
      }
      for (const key of [...workerReadDataKeysRef.current]) {
        if (key.startsWith(`${botName}\n`)) workerReadDataKeysRef.current.delete(key)
      }
      setWorkerReads((prev) => {
        let changed = false
        const next = { ...prev }
        for (const key of Object.keys(next)) {
          if (key.startsWith(`${botName}\n`)) {
            delete next[key]
            changed = true
          }
        }
        return changed ? next : prev
      })
      setWorkerReadErrors((prev) => {
        let changed = false
        const next = { ...prev }
        for (const key of Object.keys(next)) {
          if (key.startsWith(`${botName}\n`)) {
            delete next[key]
            changed = true
          }
        }
        return changed ? next : prev
      })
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

  const refreshApprovalModes = async (botName: string, active?: PermissionMode): Promise<void> => {
    setActiveCodexModes(prev => ({ ...prev, [botName]: active }))
    await refreshWorkersByBot(botName)
  }

  /** The composer picker: this conversation's own permission choice. */
  const handleComposerPermission = async (choice: PermissionChoice): Promise<void> => {
    if (!current) return
    const botName = current.name
    if (current.agent === 'opencode-go') {
      await window.manta.setSessionPermissionMode(botName, choice)
      return refresh()
    }
    setComposerChoices((prev) => ({ ...prev, [botName]: choice }))
    await refreshApprovalModes(botName, await window.manta.setSessionPermissionMode(botName, choice))
  }

  /** The composer picker: return this conversation to the bot record's choice. */
  const handleComposerReset = async (): Promise<void> => {
    if (!current) return
    const botName = current.name
    if (current.agent === 'opencode-go') {
      await window.manta.clearSessionPermissionMode(botName)
      return refresh()
    }
    setComposerChoices((prev) => {
      const next = { ...prev }
      delete next[botName]
      return next
    })
    await refreshApprovalModes(botName, await window.manta.clearSessionPermissionMode(botName))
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

  const handleSetLookAround = async (patch: {
    on?: boolean
    every?: LookAroundEvery
    weekdaysOnly?: boolean
    focus?: string
  }): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const view = await window.manta.setLookAround(botName, patch)
      setLookAround((prev) => ({ ...prev, [botName]: view }))
    } catch {
      // The group keeps showing the last known view; the record is unchanged.
    }
  }

  const handleLookNow = async (botName: string): Promise<void> => {
    try {
      const view = await window.manta.lookNow(botName)
      setLookAround((prev) => ({ ...prev, [botName]: view }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const handleStartSuggestion = async (
    botName: string,
    suggestionId: string
  ): Promise<void> => {
    try {
      const { ask } = await window.manta.startSuggestion(botName, suggestionId)
      // Start puts the ask in the bot's message box, unsent (Orca's
      // rule): the home draft, which the composer shows as-is.
      draftStore.set(botDraftKey(botName, 'main'), ask)
      const view = await window.manta.getLookAround(botName)
      setLookAround((prev) => ({ ...prev, [botName]: view }))
    } catch {
      // The section keeps showing the last known view.
    }
  }

  const handleDismissSuggestion = async (
    botName: string,
    suggestionId: string
  ): Promise<void> => {
    try {
      const view = await window.manta.dismissSuggestion(botName, suggestionId)
      setLookAround((prev) => ({ ...prev, [botName]: view }))
    } catch {
      // The section keeps showing the last known view.
    }
  }

  const handleMarkUpNextSeen = async (botName: string): Promise<void> => {
    try {
      const view = await window.manta.markUpNextSeen(botName)
      setLookAround((prev) => ({ ...prev, [botName]: view }))
    } catch {
      // The dots stay until the next successful mark.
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

  /** The memory page's quick-add (batch BN-3): an owner change on the record. */
  const handleMemoryAdd = async (text: string): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const surface = await window.manta.addBotMemoryFact(botName, text)
      setMemory((prev) => ({ ...prev, [botName]: surface }))
    } catch {
      // The list keeps showing the last known surface.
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

  /** A registry project dressed as the resolved shape the editors take. */
  const projectRefShape = (project: ProjectSummary): ProjectRef => ({
    ref: project.name,
    path: project.path,
    name: project.displayName ?? project.name,
    kind: project.kind,
    ...(project.env ? { env: project.env } : {}),
    ...(project.secrets ? { secrets: project.secrets } : {}),
    ...(project.icon ? { icon: project.icon } : {}),
    ...(project.color ? { color: project.color } : {}),
    ...(project.worktreeBaseRef
      ? { worktreeBaseRef: project.worktreeBaseRef }
      : {}),
    ...(project.setupCommand ? { setupCommand: project.setupCommand } : {}),
    ...(project.repoSetupTrust
      ? { approvedRepoSetupHash: project.repoSetupTrust.contentHash }
      : {}),
    ...(project.externalReadDirs
      ? { externalReadDirs: project.externalReadDirs }
      : {}),
    ...(project.externalDirs ? { externalDirs: project.externalDirs } : {}),
    ...(project.externalDirIssues
      ? { externalDirIssues: project.externalDirIssues }
      : {})
  })

  /**
   * Bind a registry project to this bot, or unbind it (batch BX):
   * the bot's one project setting. Main drops the bot's live
   * sessions — the bound env and the skills listing are launch-time
   * facts — so the next turn runs under the new binding.
   */
  const handleBindProject = async (ref: string | null): Promise<void> => {
    if (!current || ref === current.boundProjectRef) return
    setSettingsError(null)
    await window.manta.setBotBoundProject(current.name, ref)
    await refresh()
  }

  /** Replace this bot's bound-project secret grants (batch BX). */
  const handleSaveBoundProjectGrants = async (
    grants: string[]
  ): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotBoundProjectGrants(current.name, grants)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /**
   * Save one registry project's display fields (batch R's editor,
   * batch BT's store): the name field is the display LABEL — the
   * slug, the folder and every reference stay put. The edit lands on
   * the registry, so every referencing bot sees it.
   */
  const handleSaveProjectDisplay = async (
    ref: string,
    patch: { name?: string; icon?: string; color?: string; worktreeBaseRef?: string }
  ): Promise<void> => {
    setSettingsError(null)
    try {
      await window.manta.updateProject(ref, {
        ...(patch.name !== undefined ? { displayName: patch.name } : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        ...(patch.color !== undefined ? { color: patch.color } : {}),
        ...(patch.worktreeBaseRef !== undefined
          ? { worktreeBaseRef: patch.worktreeBaseRef }
          : {})
      })
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Save one registry project's setup command / external dirs (#70, #99). */
  const handleSaveProjectAccess = async (
    ref: string,
    patch: {
      setupCommand?: string
      externalReadDirs?: string[]
      externalDirs?: string[]
    }
  ): Promise<void> => {
    setSettingsError(null)
    try {
      await window.manta.updateProject(ref, patch)
      await refresh()
    } catch (err) {
      settingsFail(err)
      throw err
    }
  }

  /** Save one registry project's env/secret declarations (batch L, F8). */
  const handleSaveProjectEnv = async (
    ref: string,
    env: Record<string, string>,
    secrets: ProjectSecretDeclaration[]
  ): Promise<void> => {
    setSettingsError(null)
    try {
      await window.manta.updateProject(ref, { env, secrets })
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Create a registry project from the host Projects page. */
  const handleCreateHostProject = async (
    path: string,
    displayName: string
  ): Promise<void> => {
    setSettingsError(null)
    try {
      await window.manta.createProject({
        path: path.trim(),
        ...(displayName.trim() ? { displayName: displayName.trim() } : {})
      })
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Delete a registry project (main refuses while a bot references it). */
  const handleDeleteHostProject = async (ref: string): Promise<void> => {
    setSettingsError(null)
    try {
      await window.manta.deleteProject(ref)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Bulk imports only update the host registry. */
  const handleProjectsImported = async (_names: string[]): Promise<void> => {
    setSettingsError(null)
    try {
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /**
   * Open the shared worker form for editing one definition: the same
   * fields the add form uses, populated from the stored row (name,
   * agent, account, model, permission, placement), scrolled into
   * view with the name selected. Saving writes the edited entry back
   * at the definition's existing position.
   */
  const openWorkerEdit = (worker: BotSummary['workers'][number]): void => {
    setSettingsError(null)
    setEditingWorkerName(worker.name)
    setEditingWorkerWasDefault(worker.name === defaultName)
    setWorkerName(worker.name)
    setWorkerAgent(worker.agent)
    setWorkerAccount(worker.account)
    setWorkerModel(
      worker.model ? { id: worker.model, label: workerModelLabel(worker) } : null
    )
    setWorkerPermission(worker.permissionMode)
    setWorkerPlacement(worker.placement)
    // The stored AI reviewer (issue #167): the switch and reviewer
    // come back as saved, and the earlier consent counts only for
    // exactly that reviewer — touching any reviewer field below
    // changes the identity and demands fresh consent.
    setWorkerReviewOn(!!worker.aiReview)
    setWorkerReviewProvider(worker.aiReview?.provider ?? 'codex')
    setWorkerReviewAccount(worker.aiReview?.account ?? '')
    setWorkerReviewModel(
      worker.aiReview?.model ? { id: worker.aiReview.model, label: worker.aiReview.model } : null
    )
    setWorkerReviewConsentKey(
      worker.aiReview
        ? `${worker.aiReview.provider}\n${worker.aiReview.account}\n${worker.aiReview.model ?? ''}\nv2`
        : null
    )
    setWorkerFormError(null)
    requestAnimationFrame(() => {
      const root = workerFormRef.current
      root?.scrollIntoView({ block: 'center' })
      const input = root?.querySelector<HTMLInputElement>('input')
      input?.focus()
      input?.select()
    })
  }

  /** Discard the edit in flight and return the shared form to a clean add. */
  const cancelWorkerEdit = (): void => {
    setSettingsError(null)
    resetWorkerForm(false)
  }

  /**
   * Save the shared worker form (add or edit). Every failure keeps
   * the form open with its input intact: the name-clash check runs
   * before the IPC call, and a rejected save (main's validation, a
   * stale account) surfaces inside the form instead of clearing it.
   * When a renamed row was the default, the designation follows the
   * new name — main clears `defaultWorker` when the old name
   * vanishes, which would otherwise silently fall back to Bot
   * inheritance. Existing sessions and dispatches keep the worker
   * identity they started with; only later launches resolve the
   * definition again.
   */
  const handleSaveWorker = async (): Promise<void> => {
    if (!current || workerSaving) return
    const name = workerName.trim()
    if (!name) {
      setWorkerFormError(translate('ワーカー名を入力してください。'))
      return
    }
    if (workerNameTaken(current.workers, name, editingWorkerName)) {
      setWorkerFormError(translate('同じ名前のワーカーがすでにあります。別の名前を指定してください。'))
      return
    }
    if (invalidWorkerModel) {
      setWorkerFormError(translate('モデル ID が無効です。空白や制御文字を含まない200文字以内の ID を入力してください。'))
      return
    }
    if (!effectiveWorkerAccount) {
      setWorkerFormError(translate('ワーカーに使うアカウントがありません。先にアカウントを作成してください。'))
      return
    }
    if (showWorkerReview && workerReviewOn && !workerReviewReady) {
      setWorkerFormError(translate('有効化するには、リスクの説明を確認して同意にチェックを入れてください。'))
      return
    }
    const entry: WorkerDefinitionInput = {
      name,
      agent: workerAgent,
      account: effectiveWorkerAccount,
      model: workerModelId,
      ...(workerAgent === 'opencode-go'
        ? goWorkerPermission(workerPermission)
        : { permissionMode: workerPermission }),
      // The AI reviewer rides along only when switched on with
      // consent for exactly this reviewer (issue #167); main
      // re-validates the same rule before storing anything.
      ...(showWorkerReview && workerReviewOn && workerReviewConsentValid &&
      effectiveWorkerReviewAccount && !invalidWorkerReviewModel
        ? {
            aiReview: {
              provider: workerReviewProvider,
              account: effectiveWorkerReviewAccount,
              model: workerReviewModelId,
              consented: true,
              // The exact consent scope this checkbox covers (v2);
              // main validates it and never upgrades older consent.
              consentVersion: 2
            }
          }
        : {}),
      placement: workerPlacement
    }
    const nextWorkers = editingWorkerName
      ? current.workers.some(
          (worker) => worker.name === editingWorkerName || worker.name === name
        )
        ? current.workers.map((worker) =>
            worker.name === editingWorkerName || worker.name === name
              ? entry
              : worker
          )
        : [...current.workers, entry]
      : [...current.workers, entry]
    setWorkerSaving(true)
    setWorkerFormError(null)
    setSettingsError(null)
    let workersSaved = false
    try {
      await window.manta.setBotWorkers(current.name, nextWorkers)
      workersSaved = true
      if (
        editingWorkerName &&
        editingWorkerWasDefault &&
        defaultName !== name
      ) {
        await window.manta.setBotDefaultWorker(current.id, name)
      }
      if (editingWorkerName && dispatchWorker === editingWorkerName) {
        setDispatchWorker('')
      }
      await refresh()
      resetWorkerForm(true)
    } catch (err) {
      // The definitions already landed (only the default follow-up
      // failed): re-point the edit at the landed name so a retry
      // rewrites that row instead of reading it as a name clash.
      if (workersSaved && editingWorkerName) setEditingWorkerName(name)
      setWorkerFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorkerSaving(false)
    }
  }

  /**
   * Persist a new definition order (the grip's keyboard menu /
   * arrow-key steps and drag-and-drop share this path): the array
   * order is the stored
   * order, so saving the reordered list through setBotWorkers is
   * what the settings list, the owner's dispatch picker and the
   * bot's delegation prompt all read back. Names are untouched, so
   * the default designation and existing dispatches keep resolving.
   */
  const persistWorkerOrder = async (
    nextWorkers: BotSummary['workers']
  ): Promise<void> => {
    if (!current || workerSaving || workerReordering) return
    setWorkerReordering(true)
    setSettingsError(null)
    try {
      await window.manta.setBotWorkers(current.name, nextWorkers)
      await refresh()
    } catch (err) {
      settingsFail(err)
    } finally {
      setWorkerReordering(false)
    }
  }

  const moveWorker = (name: string, delta: -1 | 1): void => {
    if (!current) return
    void persistWorkerOrder(moveWorkerBy(current.workers, name, delta))
  }

  const chooseDefaultWorker = async (name: string | null): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotDefaultWorker(current.id, name)
      setDispatchWorker('')
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleRemoveWorker = async (workerName: string): Promise<void> => {
    if (!current || workerSaving || workerReordering) return
    setSettingsError(null)
    try {
      await window.manta.setBotWorkers(
        current.name,
        current.workers.filter((worker) => worker.name !== workerName)
      )
      if (editingWorkerName === workerName) resetWorkerForm(false)
      if (dispatchWorker === workerName) setDispatchWorker('')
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

  // A previous next-run time no longer describes a changed definition.
  useEffect(() => {
    setSchedPrecheck(null)
  }, [
    schedName, schedPrompt, schedKind, schedInterval, schedTime, schedDay, schedOnceAt,
    schedExpression, schedTimezone, schedModel, schedExtraArgs, schedGrace, schedResultsTo
  ])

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

  // The custom expression's live status (batch BN-3): while the
  // inline form carries a custom expression, a debounced precheck
  // keeps the status line current. Only expression-shaped verdicts
  // and successes land here — the 検証 button still owns the full
  // form's errors. Guarded to the settings view's lifetime by the
  // form state itself (the form unmounts with the page).
  const schedExpressionRef = useRef(schedExpression)
  schedExpressionRef.current = schedExpression
  useEffect(() => {
    if (schedKind !== 'custom') return
    if (!current || !schedName.trim() || !schedPrompt.trim()) return
    const botName = current.name
    const timer = setTimeout(() => {
      const input = buildScheduleFormInput()
      if (!input) return
      void window.manta
        .precheckSchedule(botName, input)
        .then((result) => {
          if (schedExpressionRef.current !== schedExpression) return
          if (result.ok || isExpressionPrecheckError(result.error)) {
            setSchedPrecheck(result)
          }
        })
        .catch(() => {
          // A failed live check stays silent; the button reports.
        })
    }, 500)
    return () => clearTimeout(timer)
    // buildScheduleFormInput reads the whole form state; the
    // expression and kind are the live-status triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedExpression, schedKind, schedName, schedPrompt, current?.name])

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

  const handleDispatch = async (task: string): Promise<void> => {
    if (!current || !effectiveDispatchWorker || !current.boundProject) return
    if (!task.trim()) return
    setDispatchError(null)
    try {
      await window.manta.dispatchWorker(
        current.name,
        effectiveDispatchWorker === '@bot' ? '' : effectiveDispatchWorker,
        task
      )
      dispatchTaskStashRef.current = ''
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
  const runHostCommand = async (
    name: string,
    args: string,
    attachments?: SessionAttachment[]
  ): Promise<boolean> => {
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
        // its first message in the empty conversation.
        // #106: files staged in the home composer travel with the
        // command — with the first message when there is text, or
        // staged in the side composer when there is none — instead
        // of being left behind in the home draft when the view
        // switches.
        const firstText = args.trim()
        const handoff = attachments ?? []
        const stageSide = (chatId: string, staged: SessionAttachment[]): void => {
          if (staged.length === 0) return
          const key = `${botName}\n${chatId}`
          setSideAttachments((prev) => ({
            ...prev,
            [key]: [...(prev[key] ?? []), ...staged]
          }))
        }
        void (async () => {
          const chatId = await handleCreateChat(botName, !firstText)
          if (!chatId) {
            // The home staging is untouched, so nothing is lost.
            appendLocalSystem(botName, translate('サイド会話を開けませんでした。'))
            return
          }
          // The hand-off owns the staged files from here on; clear
          // only the handed-over rows so anything staged in the
          // home composer meanwhile stays put.
          if (handoff.length > 0) {
            const paths = new Set(handoff.map((entry) => entry.path))
            setPendingAttachments((prev) => ({
              ...prev,
              [botName]: (prev[botName] ?? []).filter((entry) => !paths.has(entry.path))
            }))
          }
          openChat(botName, chatId)
          if (firstText) {
            try {
              await window.manta.sendChatMessage(
                botName, chatId, firstText,
                handoff.length > 0 ? handoff : undefined
              )
            } catch {
              // The chat is open; keep the question and its files
              // in its composer so the owner can send them again
              // instead of losing the staged images.
              draftStore.set(botDraftKey(botName, { kind: 'chat', id: chatId }), firstText)
              stageSide(chatId, handoff)
            }
          } else {
            stageSide(chatId, handoff)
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

  const nativeFollowUp = currentBusy && !currentQueue.compacting &&
    current?.agent !== 'antigravity' && current?.agent !== 'opencode-go' && !currentQueue.held
  const handleSend = async (alternate = false): Promise<void> => {
    if (!current || current.paused) return
    const queue = !(alternate && nativeFollowUp)
    const botName = current.name
    const atts = currentAttachments
    // #127: the latest draft is read from the store at send time —
    // never a render-time snapshot — so Enter sends exactly what
    // is on screen, mid-composition Enter aside (IME gate above).
    const draftKey = botDraftKey(botName, 'main')
    const draft = draftStore.get(draftKey)
    if (!draft.trim() && atts.length === 0) return
    // Host slash commands run locally; the draft is consumed by the
    // command, not sent as a message. Staged files stay with the
    // home draft for the other commands, while /side and /btw hand
    // theirs to the side chat (#106).
    const slashMatch = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(draft.trim())
    const commandName = slashMatch?.[1]
    if (
      slashMatch &&
      (hostSlashCommands().some((c) => c.name === commandName) || commandName === 'btw')
    ) {
      draftStore.set(draftKey, '')
      recallRef.current = null
      await runHostCommand(
        commandName ?? '', slashMatch[2] ?? '',
        commandName === 'side' || commandName === 'btw' ? atts : undefined
      )
      return
    }
    // A reply target quotes itself into the sent text (batch AM,
    // Orca's withReplyContext); commands above never carry it, and
    // the target is consumed by the send either way it lands.
    const text = withReplyContext(draft, currentReplyTarget)
    setReplyTargets((prev) => ({ ...prev, [botName]: null }))
    draftStore.set(draftKey, '')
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
      await window.manta.sendMessage(botName, text, atts.length > 0 ? atts : undefined, queue)
    } catch (err) {
      // An uncertain transport failure must not automatically send twice.
      // Preserve the input alongside anything typed while waiting for the reply.
      draftStore.set(
        draftKey,
        [text, draftStore.get(draftKey)].filter(Boolean).join('\n')
      )
      appendAttachments(botName, atts)
      setMessages((prev) => ({
        ...prev,
        [botName]: appendSystem(
          prev[botName] ?? [],
          err instanceof Error ? err.message : String(err)
        )
      }))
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

  const handleSaveQueuedEdit = async (text: string): Promise<void> => {
    if (!current || !queueEdit) return
    await window.manta.editQueued(current.name, queueEdit.id, text)
    setQueueEdit(null)
  }

  const [sendingQueues, setSendingQueues] = useState<Record<string, boolean>>({})
  const sendingQueue = !!current && !!sendingQueues[current.name]
  const editingQueue = currentQueue.items.some((entry) => entry.id === queueEdit?.id)
  const [foldedQueue, setFoldedQueue] = useState<string | null>(null)
  const folded = foldedQueue === current?.name && !editingQueue
  const handleSteerQueued = async (id?: string): Promise<void> => {
    if (!current || sendingQueue || editingQueue) return
    const name = current.name
    setSendingQueues((prev) => ({ ...prev, [name]: true }))
    try {
      if (id) await window.manta.steerQueued(name, id)
      else await window.manta.sendAllQueued(name, currentQueue.items.map((entry) => entry.id))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSendingQueues((prev) => ({ ...prev, [name]: false }))
    }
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

  const handleComposerMode = async (choice: string | null): Promise<void> => {
    if (!current) return
    await window.manta.setSessionMode(current.name, choice)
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
    // #127: recall reads/writes the store's latest value — the
    // composer subscribed to this key follows immediately.
    const draftKey = botDraftKey(current.name, 'main')
    const draft = draftStore.get(draftKey)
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
      draftStore.set(draftKey, recall.recalled)
      return true
    }
    if (!recall) return false
    if (recall.index >= recall.prompts.length - 1) {
      const stash = recall.stash
      recallRef.current = null
      draftStore.set(draftKey, stash)
      return true
    }
    recall.index++
    recall.recalled = recall.prompts[recall.index] ?? ''
    draftStore.set(draftKey, recall.recalled)
    return true
  }

  // -----------------------------------------------------------------
  // The slash picker (batch F, D4; triggers, ranking and grouping
  // batch BN-6, Orca's grammar): a leading '/' token (the whole
  // draft, caret at the end) offers host commands, the agent's
  // commands and this bot's skills — a pick there dispatches or
  // replaces the draft, as before. A mid-prompt '/' token after
  // whitespace offers the same rows insert-only: the pick replaces
  // the token at the caret and dispatches nothing. Rows rank across
  // all sections at once (exact < prefix < includes < subsequence <
  // description), and the highlight starts at the best rank.
  // -----------------------------------------------------------------
  // -----------------------------------------------------------------
  // The steer chord (batch BN-6): while Cmd/Ctrl is held alone, the
  // Send button previews what Cmd/Ctrl+Enter would do — queue or
  // steer the draft, or, on an empty composer, steer the
  // head queued card in now. Clicking the button while the preview
  // shows runs the preview instead of the plain send.
  // -----------------------------------------------------------------
  const steerHeadItem = !nativeFollowUp || sendingQueue || editingQueue ? undefined : currentQueue.items[0]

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
      if (activity.kind === 'working') return { text: translate('作業中…'), at }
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
  // Memoized (input-responsiveness): these scans ran on every App
  // render, including every composer keystroke, though typing
  // changes none of their inputs. Keyed on exactly the state they
  // read; `botAttention`'s translated text is discarded here (only
  // its kind matters), so no locale key is needed.
  const sidebarSignals = useMemo(() => {
    const signals = new Map<string, BotSidebarSignals>()
    bots.forEach((bot, index) => {
      const attention = botAttention(bot)
      const lineAt = Math.max(
        bot.latestLine?.at ?? 0,
        liveLines[bot.name]?.at ?? 0,
        lastActivity[bot.name] ?? 0
      )
      signals.set(bot.name, {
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
    return signals
  }, [bots, liveLines, lastActivity, unread, busy, selected])
  const sidebarSearchText = sidebarQuery?.trim().toLowerCase() ?? ''
  const sidebarBots = useMemo(
    () =>
      sidebarQuery === null
        ? arrangeBotSidebarEntries(bots, sidebarSignals, sidebarView)
        : bots.filter(
            (bot) =>
              bot.name.toLowerCase().includes(sidebarSearchText) ||
              (bot.purpose ?? '').toLowerCase().includes(sidebarSearchText)
          ),
    [sidebarQuery, bots, sidebarSignals, sidebarView, sidebarSearchText]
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
        workerId: prompt.workerId,
        taskId: prompt.taskId,
        workerName: prompt.workerName,
        approvalPrompt: {
          requestId: prompt.requestId,
          toolName: prompt.toolName,
          summary: prompt.summary,
          detail: prompt.detail,
          ...(prompt.alwaysAllowLabel
            ? { alwaysAllowLabel: prompt.alwaysAllowLabel }
            : {}),
          ...(prompt.reviewNote ? { reviewNote: prompt.reviewNote } : {})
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
        return handleScopedApproval(ask.botName, ask.requestId, decision)
      else if (ask.surface === 'home') return handleApproval(ask.requestId, decision)
      else if (ask.surface === 'worker')
        return handleWorkerApproval(ask.botName ?? current.name, ask.requestId, decision)
      else return handleScopedApproval(current.name, ask.requestId, decision)
    },
    onAnswer: (ask, answers) => {
      if (!current || !ask.requestId) return
      if (ask.surface === 'group' && ask.botName)
        void handleScopedAnswerQuestion(ask.botName, ask.requestId, answers)
      else if (ask.surface === 'home') void handleAnswerQuestion(ask.requestId, answers)
      else if (ask.surface === 'worker')
        void handleWorkerAnswerQuestion(ask.botName ?? current.name, ask.requestId, answers)
      else void handleScopedAnswerQuestion(current.name, ask.requestId, answers)
    },
    onDismiss: (ask) => {
      if (!current || !ask.requestId) return
      if (ask.surface === 'group' && ask.botName)
        void handleScopedDismissQuestion(ask.botName, ask.requestId)
      else if (ask.surface === 'home') void handleDismissQuestion(ask.requestId)
      else if (ask.surface === 'worker')
        void handleWorkerDismissQuestion(ask.botName ?? current.name, ask.requestId)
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
    // #61: the members' parked worker approvals lead the merged board
    // the same way (the room's own panel asks above stay group-thread
    // prompts). Each carries its owning bot, and the shared actions
    // route by it; unlinked approvals still list here.
    for (const member of bots.filter((bot) => group.memberBotIds.includes(bot.id))) {
      for (const prompt of workerPrompts[member.name] ?? []) {
        if (prompt.kind !== 'approval') continue
        asks.push({
          key: `worker:approval:${prompt.requestId}`,
          kind: 'approval',
          approval: true,
          title: translate('ツールの使用許可：{toolName}{value}', {
            toolName: prompt.toolName,
            value: ''
          }),
          detail: translate('ワーカー「{workerName}」', {
            workerName: prompt.workerName
          }),
          surface: 'worker',
          requestId: prompt.requestId,
          workerId: prompt.workerId,
          taskId: prompt.taskId,
          workerName: prompt.workerName,
          approvalPrompt: {
            requestId: prompt.requestId,
            toolName: prompt.toolName,
            summary: prompt.summary,
            detail: prompt.detail,
            ...(prompt.alwaysAllowLabel
              ? { alwaysAllowLabel: prompt.alwaysAllowLabel }
              : {}),
            ...(prompt.reviewNote ? { reviewNote: prompt.reviewNote } : {})
          },
          botName: member.name
        })
      }
    }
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
        beginLoginRun(target, bot.name)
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
   * The sidebar lamp badge's landing (batch BR; Orca's
   * openBotFromSidebar + revealBotUpNext): select the bot, open
   * its panel on the activity home, and let the panel unfold and
   * scroll to its 提案 section.
   */
  const revealUpNext = (botName: string): void => {
    setActiveGroupId(null)
    if (botName !== selected) setSelected(botName)
    setView('chat')
    setPanelOpen(botName, true)
    setPanelTab('activity')
    setPanelPlace('home')
    setUpNextReveal({ bot: botName, nonce: Date.now() })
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

  const toggleCurrentPanel = (): void => {
    if (workerPanelKey) {
      setWorkerPanels(prev => ({ ...prev, [workerPanelKey]: !panelOpen }))
    } else if (current) {
      setPanelOpen(current.name, !panelOpen)
    }
  }

  /**
   * #141 narrow toggles: while narrow they flip only the transient
   * sheet (one side at a time), leaving the saved choices alone;
   * wide, they keep their original meaning. The sheets' close
   * buttons follow the same rule, so × in narrow never rewrites
   * the saved panel state either.
   */
  /**
   * The saved-open layout after a toggle flip, for the sheet
   * decision below: opening a side can itself cross into narrow
   * (both closed at 520px; the 260px sidebar alone at 640px plus
   * the right panel), and then it must appear as its sheet in the
   * same click instead of flipping the saved choice into hiding.
   */
  const opensIntoNarrow = (sidebarVisible: boolean, open: boolean): boolean =>
    wouldOpenIntoNarrow({
      viewportWidth,
      sidebarWidth,
      sidebarVisible,
      panelWidth,
      panelOpen: view === 'chat' && !!current ? open : false
    })
  const toggleSidebar = (): void => {
    if (narrow) {
      setNarrowSheet((sheet) => (sheet === 'sidebar' ? null : 'sidebar'))
    } else {
      const willShow = sidebarHidden
      setSidebarHidden((hidden) => !hidden)
      if (willShow && opensIntoNarrow(true, panelOpen)) {
        setNarrowSheet('sidebar')
      }
    }
  }
  const togglePanel = (): void => {
    if (narrow) {
      if (view === 'chat' && current) {
        setNarrowSheet((sheet) => (sheet === 'panel' ? null : 'panel'))
      }
    } else {
      const willOpen = !panelOpen
      toggleCurrentPanel()
      if (
        willOpen &&
        view === 'chat' &&
        current &&
        opensIntoNarrow(!sidebarHidden, true)
      ) {
        setNarrowSheet('panel')
      }
    }
  }
  const closePanel = (): void => {
    // Wide, closing follows each surface's own saved choice (the
    // worker surface flips its workerPanels entry, not Home's).
    if (narrow) setNarrowSheet(null)
    else toggleCurrentPanel()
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
  const currentLook = current ? lookAround[current.name] : undefined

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
  /**
   * Issue #128: the Home composer slot's standing question (the bot's
   * own first, then a worker's — the same precedence the slot had).
   * The card stands above the composer, which stays mounted: the
   * focus/selection snapshot, inert hold and restore live in
   * HomeComposer (#127); only the card root and the held-key set
   * are shared between the two here.
   */
  const homeQuestionPending = currentQuestion ?? currentWorkerQuestionPending
  const homeQuestionRequestId = homeQuestionPending?.requestId ?? null
  const homeComposerScopeKey = current
    ? `${current.name}\n${tabIdKey(activeTab)}`
    : ''


  /** The current conversation's permission choice (composer override, else the record). */
  const conversationMode = current?.agent === 'opencode-go'
    ? current.goHomeOverride : current && composerChoices[current.name]
  const currentPermissionChoice: PermissionChoice = conversationMode ?? current?.permissionMode ?? 'own'

  const nextHomeMode = current && current.agent === 'codex'
    ? resolveBotDefaultPermission(supportedPermissionModes(current.agent), currentPermissionChoice, chatPermission).choice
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
        // #141: choosing a page in the narrow sheet returns the
        // settings body to the foreground instead of leaving the
        // sheet over it.
        setNarrowSheet(null)
      }}
      // Orca's SettingsSidebar navItemClassName (MIT), current form:
      // the worktree-sidebar foreground steps and the 3px sidebar-ring
      // focus ring the earlier port had trimmed away (#137).
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50',
        settingsPage === page
          ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground ring-1 ring-worktree-sidebar-ring/25'
          : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground'
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
    )
  }

  /**
   * The window keybindings (batch R's fixed set, batch BN-7's
   * engine): the chords live in the shared catalog
   * (src/shared/keybindings.ts) and the owner rebinds them on the
   * shortcuts settings page; this handler only dispatches. The
   * defaults are the batch R set — Mod+, opens Settings, Mod+B
   * toggles the left sidebar, bare `a` toggles the right Bot panel,
   * Mod+= / Mod+- / Mod+0 step the window zoom (in chat context
   * they step the chat text size instead — Orca's routing, batch
   * BO), and Ctrl+Tab /
   * Ctrl+Shift+Tab cycle the conversation tabs. Bare bindings never
   * fire while the owner is typing, and nothing fires while the
   * shortcuts page is recording a chord.
   */
  useEffect(() => {
    const TAB_ACTIONS: readonly KeybindingActionId[] = ['tab.cycleNext', 'tab.cyclePrevious']
    const WINDOW_ACTIONS: readonly KeybindingActionId[] = [
      'app.settings',
      'sidebar.left.toggle',
      'sidebar.right.toggle',
      'zoom.in',
      'zoom.out',
      'zoom.reset'
    ]
    const runAction = (action: KeybindingActionId, event: KeyboardEvent): void => {
      switch (action) {
        case 'tab.cycleNext':
        case 'tab.cyclePrevious': {
          // Conversation-tab cycling (batch AG, AE #10): walk the
          // selected bot's strip in strip order, wrapping at the ends.
          if (view !== 'chat') return
          const botName = selectedRef.current
          if (!botName) return
          event.preventDefault()
          activateTab(
            botName,
            cycleConversationTab(
              openTabsRef.current[botName] ?? [],
              activeTabRef.current,
              action === 'tab.cycleNext' ? 1 : -1
            )
          )
          return
        }
        case 'app.settings':
          event.preventDefault()
          setView('settings')
          return
        case 'sidebar.left.toggle':
          event.preventDefault()
          toggleSidebar()
          return
        case 'zoom.in':
        case 'zoom.out':
        case 'zoom.reset': {
          event.preventDefault()
          // Orca's routing (batch BO): the zoom chords are the
          // chat text size's chords too — inside a chat column
          // they step the text size (chatFontSizeActionForEvent
          // matches the same zoom.* bindings); anywhere else
          // they step the window zoom, as batch BN-7 wired them.
          const target = event.target as HTMLElement | null
          const inChatColumn =
            view === 'chat' &&
            target instanceof HTMLElement &&
            target.closest('.chat-appearance') !== null
          if (inChatColumn) {
            stepChatFontSize(
              action === 'zoom.in'
                ? 'increase'
                : action === 'zoom.out'
                  ? 'decrease'
                  : 'reset'
            )
          } else {
            stepUiZoom(
              action === 'zoom.in' ? 'in' : action === 'zoom.out' ? 'out' : 'reset'
            )
          }
          return
        }
        case 'sidebar.right.toggle':
          togglePanel()
          return
      }
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || textFieldClaimsCtrlChord(event) || isShortcutRecordingActive()) return
      const target = event.target as HTMLElement | null
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target?.isContentEditable ?? false)
      const overridesNow = keybindingOverridesRef.current
      // Tab cycling first (batch AG): composer focus included, so
      // the chord is claimed before anything else sees it — in the
      // chat view only, as before.
      const tabAction = matchKeybindingAction(event, TAB_ACTIONS, overridesNow, true)
      if (tabAction && view === 'chat' && selectedRef.current) {
        runAction(tabAction, event)
        return
      }
      const action = matchKeybindingAction(event, WINDOW_ACTIONS, overridesNow, !typing)
      if (action) {
        runAction(action, event)
      }
    }
    // The double-tap half: fed only while some effective binding for
    // these actions is a double-tap (the detector idles otherwise).
    const detector = keybindingDoubleTapRef.current
    const onTapKey =
      (type: 'keyDown' | 'keyUp') =>
      (event: KeyboardEvent): void => {
        if (!detector) return
        if (isShortcutRecordingActive()) {
          detector.reset()
          return
        }
        const overridesNow = keybindingOverridesRef.current
        const actions = [...TAB_ACTIONS, ...WINDOW_ACTIONS]
        if (!hasDoubleTapBinding(actions, overridesNow)) {
          detector.reset()
          return
        }
        const detected = detector.process(toModifierDoubleTapEvent(type, event), Date.now())
        if (detected) {
          const action = matchDoubleTapAction(detected, actions, overridesNow)
          if (action) {
            runAction(action, event)
          }
        }
      }
    const onKeyDownTap = onTapKey('keyDown')
    const onKeyUpTap = onTapKey('keyUp')
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onKeyDownTap)
    window.addEventListener('keyup', onKeyUpTap)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onKeyDownTap)
      window.removeEventListener('keyup', onKeyUpTap)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.name, panelOpen, workerPanelKey, view, narrow, viewportWidth, sidebarWidth, panelWidth, sidebarHidden])

  /**
   * The transcript with tool runs folded (batch F; threshold #124):
   * consecutive tool rows of 2+ collapse into one ToolRun node;
   * a single call stays an individual row. The turn activity
   * display still governs the extremes: 'compact' folds every run
   * into its one summary line, 'hidden' leaves tool rows out.
   */
  type TranscriptItem = ChatItem | { kind: 'toolrun'; items: ToolItem[] }
  // Memoized (input-responsiveness): the fold below, the turn
  // grouping, the worker-event plan and the find texts are pure
  // functions of the message list (and the dispatch list), but
  // they re-ran on every App render — every composer keystroke
  // included — scanning the whole history each time. Keying them
  // on their inputs keeps the long-history cost in the message
  // updates themselves, where it belongs.
  const transcriptItems: TranscriptItem[] = useMemo(
    () =>
      foldTranscriptToolRuns(
        currentMessages,
        chatBehavior.turnActivityDisplay,
        isToolChatItem,
        isEmptyAssistantChatItem
      ),
    [currentMessages, chatBehavior.turnActivityDisplay]
  )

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
   * Batch BJ: the transcript's turn grouping — which rows belong to
   * which settled turn, which rows its collapse hides, and where
   * each turn's completion header lands. A group only collapses
   * once it has a record (a live turn keeps the current in-progress
   * presentation); find opens every group, Orca's unfoldedForFind.
   */
  const turnGrouping = useMemo(
    () => groupTurnRows(transcriptItems),
    [transcriptItems]
  )
  const workerEvents = useMemo(
    () =>
      workerEventPlan(
        transcriptItems,
        new Map(currentDispatches.map((entry) => [entry.id, entry]))
      ),
    [transcriptItems, currentDispatches]
  )
  const liveGroup = turnGrouping.groupByRow.get(transcriptItems.length - 1)
  const clockIndex = liveGroup && !liveGroup.record ? liveGroup.openerIndex : -1
  const turnClock = currentBusy && currentTurnStartedAt && (
    // #138: the clock says only how long the turn has taken
    // ("38s 経過", mirroring the settled bar's "{value} で完了");
    // what it is doing now — working, thinking, retrying, or
    // waiting on the owner — belongs to the tail status line, so
    // the two lines never repeat "作業中" at once.
    <div data-turn-clock="" className="flex min-h-6 items-center gap-1.5 text-sm text-chat-foreground-faint tabular-nums">
      {translate('{value} 経過', {
        value: formatTurnDuration((tickNow - currentTurnStartedAt) / 1000)
      })}
    </div>
  )
  const turnGroupExpanded = (group: TurnGroup): boolean =>
    mainFind.open || expandedTurns.has(group.turnId)
  const toggleTurn = useCallback((turnId: string): void => {
    setExpandedTurns((prev) => {
      const next = new Set(prev)
      if (next.has(turnId)) next.delete(turnId)
      else next.add(turnId)
      return next
    })
  }, [])

  /**
   * Batch BB (AZ-F2): the worker dock's data — the bot's workers as
   * dock views (a parked prompt makes a worker ask), grouped into
   * the open conversation's roster and the elsewhere rows.
   */
  const [failureRevision, setFailureRevision] = useState(0)
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(FAILURE_PREFIX)) setFailureRevision(value => value + 1)
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [])
  const clearFailures = (keys: string[]): void => {
    try {
      for (const key of keys) window.localStorage.setItem(key, '1')
    } catch {
      toast.error(translate('失敗の確認状態を保存できませんでした'))
    } finally {
      setFailureRevision(value => value + 1)
    }
  }
  const dockWorkers = current && workersByBot[current.name]
  // #133: failures of completed/canceled items leave the dock once
  // the item ledger proves them closed; an unloaded or corrupt
  // ledger (null) keeps every failure instead of guessing.
  const dockItemSurface = current ? items[current.name] : undefined
  const failuresByWorker = useMemo(() => dockFailures(current?.id ?? '', dockWorkers ?? [], currentDispatches, key => {
    try { return window.localStorage.getItem(key) === '1' } catch { return false }
  }, Date.now(), dockItemSurface && dockItemSurface.corruptCount === 0 ? dockItemSurface.items : null),
  [current?.id, dockWorkers, currentDispatches, failureRevision, dockItemSurface])
  // Memoized with the other dock derivations (input-responsiveness):
  // per-worker prompt/gate scans ran on every App render, typing
  // included. Dependencies are the whole records these read, so a
  // worker, prompt, gate or failure update still recomputes them.
  const currentWorkerViews: WorkerDockWorkerView[] = useMemo(
    () =>
      current
        ? (workersByBot[current.name] ?? [])
            .filter((worker) => worker.status !== 'discarded')
            .flatMap((worker) => {
              const prompts = (workerPrompts[current.name] ?? []).filter(
                (prompt) => prompt.workerId === worker.id
              )
              const first = prompts[0]
              const gate = gates[current.name]?.find(entry =>
                entry.workerId === worker.id && entry.status === 'pending')
              const live: WorkerDockWorkerView = {
                id: worker.id,
                workerName: worker.workerName,
                projectName: worker.projectName,
                status: worker.status,
                chat: worker.chat,
                approvalMode: worker.approvalMode,
                lastTaskText: worker.lastTask?.task,
                queuedBriefs: worker.queuedBriefs?.length ?? 0,
                ask: prompts.length > 0 || !!gate,
                askLabel: first
                  ? first.kind === 'approval'
                    ? first.summary
                    : first.questions[0]?.question
                  : gate?.question,
                updatedAt: worker.updatedAt
              }
              // Owner requests take priority. A previous failure is never
              // the target of Clear while this worker asks for a decision.
              return live.ask ? [live] : [live, ...(failuresByWorker.get(worker.id) ?? [])]
            })
        : [],
    [current, workersByBot, workerPrompts, gates, failuresByWorker]
  )
  const currentDockKey =
    activeTab === 'main'
      ? 'home'
      : activeTab.kind === 'chat'
        ? `chat:${activeTab.id}`
        : activeTab.kind === 'group'
          ? `group:${activeTab.id}`
          : `worker:${activeTab.id}`
  const currentDockGroups = useMemo(
    () =>
      current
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
        : { own: [], elsewhere: [] },
    [current, currentWorkerViews, currentDockKey, chats, groups, schedules, workersByBot]
  )
  const nextExpiry = currentDockGroups.own.reduce(
    (at, view) => Math.min(at, view.failure?.expiresAt ?? Infinity), Infinity
  )
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    // No worker event is emitted when a failure ages out.
    const refreshExpired = () => setFailureRevision(value => value + 1)
    const timer = window.setTimeout(refreshExpired, Math.max(1, nextExpiry - Date.now()))
    window.addEventListener('focus', refreshExpired)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refreshExpired)
    }
  }, [nextExpiry, failureRevision])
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
  const mainFindTexts = useMemo(() => {
    const byId = new Map(currentDispatches.map((entry) => [entry.id, entry]))
    return transcriptItems.map((item) =>
      item.kind === 'toolrun'
        ? item.items.map((tool) => `${tool.tool} ${tool.summary}`).join('\n')
        : item.kind === 'tool'
          ? `${item.tool} ${item.summary}`
          : item.kind === 'worker'
            ? (byId.get(item.dispatchId)?.task ?? '')
            : item.text
    )
  }, [transcriptItems, currentDispatches])
  const mainFind = useFindInChat(
    mainFindTexts,
    view === 'chat' && !activeGroup && !currentChat
  )

  /**
   * The main find's scope (batch BF, BE §K3-1): the hook is a single
   * App-level instance, so without a reset an open bar — focused by
   * the FindBar's autoFocus, carrying its old query — followed the
   * owner into the next bot's first conversation. Orca keeps find
   * state per chat surface, closed by default; the single hook gets
   * the same scoping by resetting whenever the surface it serves
   * changes: another bot, a side chat opening or closing, a group
   * opening or closing.
   */
  const mainFindScope = `${selectedName ?? ''}\n${currentChatId ?? ''}\n${activeGroupId ?? ''}`
  const mainFindScopeRef = useRef(mainFindScope)
  useEffect(() => {
    if (mainFindScopeRef.current === mainFindScope) return
    mainFindScopeRef.current = mainFindScope
    mainFind.setOpen(false)
    mainFind.setQuery('')
    // The reset is keyed on the scope alone; the hook's setters are
    // re-created every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainFindScope])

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
   * The conversation's first kickoff row (batch BF): it renders as a
   * bare timestamp, later kickoffs as labeled dividers (KickoffRow).
   * -1 while the journal holds no kickoff line.
   */
  const firstKickoffIndex = useMemo(
    () =>
      transcriptItems.findIndex(
        (item) => item.kind === 'message' && item.kickoff === true
      ),
    [transcriptItems]
  )

  /** Batch BI: the latest assistant response keeps its message
   * controls in flow (Orca's NativeChatAgentControls rule). */
  const lastAssistantIndex = useMemo(
    () =>
      transcriptItems.reduce(
        (acc, item, index) =>
          item.kind === 'message' && item.role === 'assistant' && item.text ? index : acc,
        -1
      ),
    [transcriptItems]
  )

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
      setPlace({ bot: current.name, page: next })
    }
    const goRoot = (): void => {
      setPlace({ bot: current.name, page: null })
      if (!page) return
      requestAnimationFrame(() => {
        const container = host === 'panel' ? panelScroll : shellScroll
        container.scrollRef.current?.querySelector<HTMLElement>(
          `[data-settings-page="${page}"]`
        )?.focus({ preventScroll: true })
      })
    }
    const exit = (): void => {
      if (host === 'panel') exitPanelSettings()
    }
    const back = page ? goRoot : exit
    const applyUpdated = (updated: BotSummary): void =>
      setBots((prev) =>
        prev.map((entry) => (entry.name === updated.name ? updated : entry))
      )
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
          onValueChange={(value) => void handleSaveModel(value)}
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
              onValueChange={(value) => void handleSaveEffort(value)}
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
          </>
        ) : (
          <span className="text-[13px] text-muted-foreground">
            {translate('このエージェントはエフォート設定を持ちません')}</span>
        )}
        </>)}
      />
      <SettingsInsetRow title={translate('アカウント')} detail={translate('この Bot が使うログイン。変更すると実行中のセッションは破棄されます')} wrapDetail end={(<>
        <FormSelect
          className="w-44"
          value={current.account}
          onValueChange={(value) => void handleSetAccount(value)}
          options={[
            ...(current.agent === 'opencode-go' ? [systemGoOption] : []),
            ...currentAccounts.map((account) => ({
              value: account.name,
              label: account.displayName ?? account.name
            })),
            ...(current.account === GO_SYSTEM || currentAccounts.some((a) => a.name === current.account)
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

    const boundProject = current.boundProject
    const projectGroup = (
      <SettingsInsetGroup title={translate('プロジェクト')}>
        <BotProjectPicker
          key={current.id}
          value={boundProject}
          valueRef={current.boundProjectRef}
          onChange={handleBindProject}
        />
        {boundProject && (
          <Fragment key={boundProject.ref}>
            <ProjectEnvEditor
              project={boundProject}
              compact
              onSave={(env, secrets) =>
                handleSaveProjectEnv(boundProject.ref, env, secrets)
              }
            />
            {(boundProject.secrets ?? []).map((secret) => (
              <SettingsInsetRow
                key={secret.name}
                title={secret.name}
                detail={translate('この秘密情報を Bot 自身のセッションに渡します')}
                wrapDetail
                end={
                  <BotSettingsSwitch
                    checked={current.boundProjectSecretGrants.includes(
                      secret.name
                    )}
                    onCheckedChange={(checked) =>
                      void handleSaveBoundProjectGrants(
                        checked
                          ? [
                              ...current.boundProjectSecretGrants,
                              secret.name
                            ]
                          : current.boundProjectSecretGrants.filter(
                              (name) => name !== secret.name
                            )
                      )
                    }
                    aria-label={translate('{name} を Bot に渡す', {
                      name: secret.name
                    })}
                  />
                }
              />
            ))}
            {boundProject.kind === 'git' && (
              <ProjectBaseDetails
                project={boundProject}
                onSave={(worktreeBaseRef) =>
                  handleSaveProjectDisplay(boundProject.ref, { worktreeBaseRef })
                }
              />
            )}
          </Fragment>
        )}
      </SettingsInsetGroup>
    )

    const saveLimit = async (key: WorkerLimit, value: number | null): Promise<void> => {
      setSettingsError(null)
      try {
        await window.manta.setBotWorkerLimit(current.id, key, value)
        const patch = (bot: BotSummary): BotSummary =>
          bot.id === current.id ? { ...bot, [key]: value ?? undefined } : bot
        botsRef.current = botsRef.current.map(patch)
        setBots(prev => prev.map(patch))
      } catch (err) {
        settingsFail(err)
      }
    }
    const limitRow = (key: WorkerLimit, title: string, detail: string, inherited: number | undefined) => (
      <SettingsInsetRow
        title={title}
        detail={detail}
        wrapDetail
        end={
          <NumberField
            key={`${current.id}:${key}:${settingsError ?? ''}`}
            aria-label={title}
            value={current[key]}
            placeholder={String(inherited ?? '…')}
            min={workerLimitBounds[key].min}
            max={workerLimitBounds[key].max}
            integer
            className="h-7 w-14 text-[13px]"
            onChange={value => void saveLimit(key, value)}
            onClear={() => void saveLimit(key, null)}
          />
        }
      />
    )
    const workerSelectClass = 'w-full min-w-0 data-[size=sm]:h-7 text-[13px]'
    // Every registered row shares one anatomy: the name (with the
    // default badge when selected), a one-line summary that
    // truncates instead of wrapping beside the controls, and the
    // same operations — drag or keyboard reorder, edit in the shared
    // form below, default designation, delete. Permission choices
    // and their explanations live only in that form, for every agent.
    const workerDefinitions = (
      <SettingsInsetGroup title={translate('登録済みのワーカー')}>
        {!defaultName && (
          <p data-inset-row="" className="px-3 py-2 text-[13px] leading-relaxed text-muted-foreground">
            {current.agent === 'opencode-go' ? translate('デフォルト未設定。OpenCode Go の派生ワーカーは Ask で動きます。') : translate('デフォルト未設定。指定がない場合は Bot のエージェント、アカウント、モデル、権限を継承します。')}
          </p>
        )}
        {current.workers.map((worker, workerIndex) => {
          const detail = `${agentLabel(worker.agent)} · ${accountLabel(worker.agent, worker.account)} · ${PERMISSION_MODE_LABELS[worker.permissionMode]} · ${placementLabel(worker.placement)}${worker.model ? ` · ${workerModelLabel(worker)}` : ''}${worker.aiReview ? ` · ${translate('AI審査（{provider}）', { provider: agentLabel(worker.aiReview.provider) })}` : ''}`
          const busy = workerSaving || workerReordering
          const dragIndex = dragWorkerName
            ? current.workers.findIndex((entry) => entry.name === dragWorkerName)
            : -1
          const insertionChangesOrder =
            dragIndex >= 0 &&
            workerDropIndex !== null &&
            (workerDropIndex > dragIndex ? workerDropIndex - 1 : workerDropIndex) !==
              dragIndex
          const showInsertionBefore =
            insertionChangesOrder && workerDropIndex === workerIndex
          const showInsertionAfterEnd =
            insertionChangesOrder &&
            workerDropIndex === current.workers.length &&
            workerIndex === current.workers.length - 1
          const insertIndexAt = (event: React.DragEvent<HTMLDivElement>): number => {
            const rect = event.currentTarget.getBoundingClientRect()
            return workerInsertIndexAt(workerIndex, event.clientY, rect.top, rect.height)
          }
          return (
            <div
              key={worker.name}
              data-inset-row=""
              data-worker-row={worker.name}
              onDragOver={(event) => {
                if (!dragWorkerNameRef.current && !dragWorkerName) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setWorkerDropIndex(insertIndexAt(event))
              }}
              onDragLeave={(event) => {
                if (
                  event.relatedTarget instanceof Node &&
                  event.currentTarget.contains(event.relatedTarget)
                ) {
                  return
                }
                setWorkerDropIndex(null)
              }}
              onDrop={(event) => {
                event.preventDefault()
                const dragged =
                  dragWorkerNameRef.current ||
                  dragWorkerName ||
                  event.dataTransfer.getData('text/plain')
                const insertIndex = insertIndexAt(event)
                dragWorkerNameRef.current = null
                setDragWorkerName(null)
                setWorkerDropIndex(null)
                if (!dragged) return
                const nextWorkers = moveWorkerToInsertIndex(
                  current.workers,
                  dragged,
                  insertIndex
                )
                if (
                  nextWorkers.every(
                    (entry, index) => entry.name === current.workers[index].name
                  )
                ) {
                  return
                }
                void persistWorkerOrder(nextWorkers)
              }}
              // Hit-testing stays on the row itself (buttons aside):
              // a fast flick can release before dragover reaches a
              // deep child element, which would swallow the drop.
              className="group/worker-row relative [&_*]:pointer-events-none [&_button]:pointer-events-auto"
            >
              {(showInsertionBefore || showInsertionAfterEnd) && (
                <div
                  aria-hidden="true"
                  data-worker-drop-indicator=""
                  className={cn(
                    'pointer-events-none absolute inset-x-3 z-10 flex h-3 items-center',
                    showInsertionBefore
                      ? 'top-0 -translate-y-[calc(50%-2px)]'
                      : 'bottom-0 translate-y-[calc(50%-2px)]'
                  )}
                >
                  <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                  <span className="h-0.5 flex-1 rounded-full bg-primary" />
                  <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                </div>
              )}
              <SettingsInsetRow
                title={
                  <span className="flex items-center gap-2">
                    <span className="truncate" title={worker.name}>{worker.name}</span>
                    {worker.name === defaultName && (
                      <span className="shrink-0 rounded-full bg-primary/10 px-2 text-xs text-primary">
                        {translate('デフォルト')}
                      </span>
                    )}
                  </span>
                }
                wrapEnd
                detail={<span title={detail}>{detail}</span>}
                end={
                  <div className="flex max-w-full flex-wrap items-center gap-1.5">
                    <WorkerReorderHandle
                      name={worker.name}
                      disabled={busy}
                      moveUp={workerIndex > 0}
                      moveDown={workerIndex < current.workers.length - 1}
                      onMove={(delta) => moveWorker(worker.name, delta)}
                      onDragStart={(event) => {
                        dragWorkerNameRef.current = worker.name
                        setDragWorkerName(worker.name)
                        event.dataTransfer.setData('text/plain', worker.name)
                        event.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragEnd={() => {
                        dragWorkerNameRef.current = null
                        setDragWorkerName(null)
                        setWorkerDropIndex(null)
                      }}
                    />
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => openWorkerEdit(worker)}
                    >
                      {translate('編集')}
                    </Button>
                    <Button size="xs" variant="secondary" disabled={busy}
                      onClick={() => void chooseDefaultWorker(worker.name === defaultName ? null : worker.name)}
                    >
                      {worker.name === defaultName ? translate('Bot 継承に戻す') : translate('デフォルトに設定')}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      className="text-muted-foreground"
                      disabled={busy}
                      onClick={() => void handleRemoveWorker(worker.name)}
                    >
                      {translate('削除')}
                    </Button>
                  </div>
                }
              />
            </div>
          )
        })}
      </SettingsInsetGroup>
    )
    // The one worker form: adding and editing share every field.
    // Editing opens it populated (see openWorkerEdit); its title,
    // save label and cancel button follow the mode.
    const workerFormNameTaken = workerNameTaken(
      current.workers,
      workerName.trim(),
      editingWorkerName
    )
    const workerForm = (
      <SettingsInsetGroup
        title={editingWorkerName ? translate('ワーカーを編集') : translate('ワーカーの新規追加')}
        foot={translate('ワーカーは Bot と別のエージェント・アカウントで動けます。Git リポジトリでは常に新しいワークツリーで作業し、フォルダではそのまま作業します。Ask のワーカーは、承認や質問が必要になると所有者に届けて回答を待ちます（待ち時間はそのタスクの実行時間内まで）。Auto はエージェント側のレビューが判断します。')}
      >
        <div
          ref={workerFormRef}
          data-inset-row=""
          data-worker-form=""
          data-worker-form-mode={editingWorkerName ? 'edit' : 'add'}
          className="scroll-mt-3 @container space-y-3 p-3"
        >
          <div className="grid grid-cols-1 gap-3 @min-[29rem]:grid-cols-2 @min-[42rem]:grid-cols-3">
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">{translate('ワーカー名')}</span>
              <Input
                className="h-7 text-[13px] md:text-[13px]"
                value={workerName}
                onChange={(e) => setWorkerName(e.target.value)}
                maxLength={64}
              />
              {workerFormNameTaken && (
                <span role="alert" className="text-xs leading-relaxed text-destructive">
                  {translate('同じ名前のワーカーがすでにあります。')}
                </span>
              )}
            </label>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">{translate('エージェント')}</span>
              <FormSelect
                className={workerSelectClass}
                value={workerAgent}
                onValueChange={(value) => {
                  setWorkerAgent(value as AgentKind)
                  setWorkerAccount('')
                  setWorkerModel(null)
                  setWorkerPermission('ask')
                  setWorkerReviewOn(false)
                  setWorkerReviewConsentKey(null)
                }}
                options={AGENT_KINDS.map((kind) => ({
                  value: kind,
                  label: agentLabel(kind)
                }))}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">{translate('アカウント')}</span>
              <FormSelect
                className={workerSelectClass}
                value={effectiveWorkerAccount}
                onValueChange={(value) => {
                  setWorkerAccount(value)
                  setWorkerModel(null)
                  if (workerAgent === 'opencode-go') setWorkerPermission('ask')
                }}
                disabled={workerAccounts.length === 0}
                placeholder={
                  workerAccounts.length === 0
                    ? translate('アカウントなし')
                    : translate('アカウント')
                }
                options={workerAccounts.map((account) => ({
                  value: account.name,
                  label: accountLabel(workerAgent, account.name)
                }))}
              />
            </label>
            <WorkerModelField
              key={workerModelKey}
              agent={workerAgent}
              account={effectiveWorkerAccount}
              choice={workerModel}
              onChange={setWorkerModel}
              className={workerSelectClass}
            />
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">{translate('権限')}</span>
              <FormSelect
                className={workerSelectClass}
                value={workerPermission}
                onValueChange={(value) =>
                  setWorkerPermission(value as typeof workerPermission)
                }
                options={workerAgent === 'opencode-go' ? goWorkerOptions() : supportedPermissionModes(workerAgent).map(
                  (mode) => ({
                    value: mode,
                    label: PERMISSION_MODE_LABELS[mode]
                  })
                )}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-xs text-muted-foreground">{translate('作業場所')}</span>
              <FormSelect
                className={workerSelectClass}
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
            </label>
          </div>
          {workerAgent === 'opencode-go' && workerPermission === 'full-access' ? (
            <p role="alert" className="text-xs leading-relaxed text-destructive">{goFullWarning()}</p>
          ) : (
            <p className="text-xs leading-relaxed">{permissionModeDescriptions()[workerPermission]}</p>
          )}
          {showWorkerReview && (
            <div
              data-worker-review=""
              className="space-y-2 rounded-lg border border-border px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium">{translate('AI審査（任意）')}</span>
                <Switch
                  checked={workerReviewOn}
                  onCheckedChange={(value) => {
                    setWorkerReviewOn(value)
                    if (!value) setWorkerReviewConsentKey(null)
                  }}
                  aria-label={translate('AI審査を有効にする')}
                />
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {translate('Ask の承認リクエストを、選んだ審査用アカウントのモデルが審査します。既定はオフで、「許可」と判断された操作だけが確認なしで実行されます。')}
              </p>
              {workerReviewOn && (
                <>
                  <p className="text-xs leading-relaxed">
                    {translate('AI審査を有効にすると、Ask の承認リクエストのうち通常の操作（読み取り、編集、コマンドなど）は審査先「{provider}」のアカウント「{account}」で審査されます。「許可」と判断された操作は、あなたに確認せずその1回だけ実行されます。判断を誤れば、意図しない実行やデータの損失につながるおそれがあります。', {
                      provider: agentLabel(workerReviewProvider),
                      account: effectiveWorkerReviewAccount
                        ? accountLabel(workerReviewProvider, effectiveWorkerReviewAccount)
                        : '—'
                    })}
                  </p>
                  <p className="text-xs leading-relaxed">
                    {translate('審査先には、操作の対象（パス・コマンドなど）に加え、ホストの記録から作る文脈（最大600字までの抜粋）だけが送られます。文脈には、所有者本人の依頼かBotの要約かを示す出所ラベル付きでタスクの依頼文、案件の完了条件と説明、許可された作業先の範囲、同じタスクで直近に行われた操作（種類・対象・結果）が含まれます。別案件・別タスクの内容、ファイルの中身や出力本文、秘密らしい情報は送られません。文脈が欠けている・途中で切れている・出所が曖昧な場合は審査せず手動確認になります。審査を行うたびに審査先アカウントの利用量を消費します（上限や料金はそのアカウントの契約によります）。この拡大した送信範囲についての同意が必要です。以前の説明への同意では有効化されません。')}
                  </p>
                  <p className="text-xs leading-relaxed">
                    {translate('機密情報らしい内容、高リスクな操作、判断が難しい場合は審査先に送らず、従来どおりあなたが確認します。許可はその操作1回限りで、恒久的な許可にはなりません。いつでも切ることで無効化できます。')}
                  </p>
                  <div className="grid grid-cols-1 gap-3 @min-[29rem]:grid-cols-2 @min-[42rem]:grid-cols-3">
                    <label data-worker-review-provider="" className="flex min-w-0 flex-col gap-1">
                      <span className="text-xs text-muted-foreground">{translate('審査先')}</span>
                      <FormSelect
                        className={workerSelectClass}
                        value={workerReviewProvider}
                        onValueChange={(value) => {
                          setWorkerReviewProvider(value as GoReviewProvider)
                          setWorkerReviewAccount('')
                          setWorkerReviewModel(null)
                        }}
                        options={[
                          { value: 'codex', label: agentLabel('codex') },
                          { value: 'claude-code', label: agentLabel('claude-code') }
                        ]}
                      />
                    </label>
                    <label data-worker-review-account="" className="flex min-w-0 flex-col gap-1">
                      <span className="text-xs text-muted-foreground">{translate('審査用アカウント')}</span>
                      <FormSelect
                        className={workerSelectClass}
                        value={effectiveWorkerReviewAccount}
                        onValueChange={(value) => {
                          setWorkerReviewAccount(value)
                          setWorkerReviewModel(null)
                        }}
                        disabled={workerReviewAccounts.length === 0}
                        placeholder={
                          workerReviewAccounts.length === 0
                            ? translate('アカウントなし')
                            : translate('アカウント')
                        }
                        options={workerReviewAccounts.map((account) => ({
                          value: account.name,
                          label: accountLabel(workerReviewProvider, account.name)
                        }))}
                      />
                    </label>
                    <WorkerModelField
                      key={`review-${workerReviewProvider}-${effectiveWorkerReviewAccount}`}
                      agent={workerReviewProvider}
                      account={effectiveWorkerReviewAccount}
                      choice={workerReviewModel}
                      onChange={setWorkerReviewModel}
                      className={workerSelectClass}
                    />
                  </div>
                  {workerReviewAccounts.length === 0 && (
                    <p role="alert" className="text-xs leading-relaxed text-destructive">
                      {translate('審査用アカウントがありません。先に「設定」の「アカウント」で作成してください。')}
                    </p>
                  )}
                  <label className="flex items-center gap-2 text-[13px]">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={workerReviewConsentValid}
                      onChange={(event) =>
                        setWorkerReviewConsentKey(
                          event.target.checked ? workerReviewIdentity : null
                        )
                      }
                    />
                    {translate('上記の説明を理解し、このワーカーでAI審査を有効化します。')}
                  </label>
                  {workerReviewConsentKey !== null && !workerReviewConsentValid && (
                    <p role="alert" className="text-xs leading-relaxed text-destructive">
                      {translate('審査先が変更されたため、再同意が必要です。')}
                    </p>
                  )}
                  {!workerReviewConsentValid && !workerReviewConsentKey && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {translate('有効化するには、リスクの説明を確認して同意にチェックを入れてください。')}
                    </p>
                  )}
                  <p role="status" className="text-xs leading-relaxed text-muted-foreground">
                    {workerReviewReady && effectiveWorkerReviewAccount
                      ? translate('AI審査は有効です。保存するとこのワーカーで有効化されます。')
                      : translate('AI審査はまだ有効化されていません。')}
                  </p>
                </>
              )}
            </div>
          )}
          {workerFormError && (
            <p role="alert" className="text-xs leading-relaxed text-destructive">{workerFormError}</p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {!effectiveWorkerAccount && (
              <p role="status" className="min-w-0 grow basis-56 text-xs text-muted-foreground">
                {translate('設定の「アカウント」で {agent} を追加するか、別のエージェントを選んでください。', {
                  agent: agentLabel(workerAgent)
                })}
              </p>
            )}
            {editingWorkerName && (
              <Button
                size="sm"
                variant="ghost"
                disabled={workerSaving}
                onClick={cancelWorkerEdit}
              >
                {translate('キャンセル')}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleSaveWorker()}
              disabled={!workerName.trim() || !effectiveWorkerAccount || invalidWorkerModel || workerFormNameTaken || workerSaving || !workerReviewReady}
            >
              {editingWorkerName ? translate('保存') : translate('ワーカーを追加')}
            </Button>
          </div>
        </div>
      </SettingsInsetGroup>
    )
    const workersPage = (
      <div className="flex flex-col gap-4">
        <SettingsInsetGroup
          title={translate('この Bot の実行上限')}
          foot={translate('空欄に戻すと既定値を使います。変更は次の開始から適用され、実行中の作業は続きます。')}
        >
          {limitRow('maxConcurrentWorkers', translate('最大同時実行数'),
            translate('1〜16件（既定4件）。ヘルパーと承認待ちを含む、この Bot 全体の実行数です。'),
            workerLimitBounds.maxConcurrentWorkers.fallback)}
          {limitRow('maxWorkerDepth', translate('ワーカーの最大の深さ'),
            translate('1〜8段（ホストの既定 {depth}）。Bot 直下を1、ヘルパーを2と数えます。1なら再委任できません。', {
              depth: orchestration?.maxWorkerDepth ?? '…'
            }), orchestration?.maxWorkerDepth)}
        </SettingsInsetGroup>
        {workerDefinitions}
        {workerForm}
      </div>
    )

    const scheduleForm = (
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
        onSubmit={() => void (schedEditingId ? handleSaveScheduleEdit() : handleAddSchedule())}
        submitLabel={schedEditingId ? translate('保存') : translate('スケジュールを追加')}
      />
    )
    const schedulesPage = (
      <SettingsInsetGroup
        foot={translate('プロンプトは Bot の専用スレッドで実行します。Bot が一時停止中の場合はスキップとして記録します。')}
      >
        <div className="px-3 py-1.5">
      {schedActionError && (
        <div className="px-3 pb-1 text-[13px] text-destructive">
          {schedActionError}
        </div>
      )}
      {currentSchedules.map((schedule) => (
        <div key={schedule.id} className="flex flex-col">
          <SettingsRow
            wrapActions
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
                        {run.restartContinuation && (
                          <span className="text-muted-foreground">
                            {translate('再起動後の継続')}
                          </span>
                        )}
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
      <div data-settings-row="" className="py-2">{scheduleForm}</div>
      <Dialog
        open={schedEditingId !== null}
        onOpenChange={(open) => {
          if (!open) resetScheduleForm()
        }}
      >
        <DialogContent scrollable className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{translate('スケジュールを編集')}</DialogTitle>
            <DialogDescription>
              {translate('実行中の状態や履歴はそのままに、定義だけを書き換えます。')}</DialogDescription>
          </DialogHeader>
          {scheduleForm}
          {settingsError && <p role="alert" className="text-xs text-destructive">{settingsError}</p>}
        </DialogContent>
      </Dialog>
        </div>
      </SettingsInsetGroup>
    )

    const permissionsPage = (
      <SettingsInsetGroup
        foot={translate('新しいセッションの開始時の権限です。それ以上の操作はセッション内で確認されます。変更は次のターンから反映されます（実行中のターンは開始時のモードのまま終わります）。コンポーザーでこの会話だけのモードを選んだ場合、その会話はここでの変更の影響を受けません。')}
      >
      {current.agent === 'opencode-go' && <p className="p-3 text-xs text-muted-foreground">{translate('OpenCode Go の設定はホームだけに適用されます。派生ワーカー、別会話、定期実行は Ask です。')}</p>}
      {([...(current.agent === 'opencode-go' ? [] : ['own']), ...supportedPermissionModes(current.agent)] as PermissionChoice[]).map(
        (choice) => {
          const active = current.permissionMode === choice
          const Icon =
            choice === 'own'
              ? Settings
              : PERMISSION_MODE_ICONS[choice as PermissionMode]
          // The whole row is the radio (batch BN-3, Orca's
          // BotGeneralSettings radiogroup): roving tabindex, the
          // arrow keys move focus AND select, and the active row
          // carries a check mark. The rows stay direct children of
          // the inset group so its hairlines keep working.
          return (
            <button
              key={choice}
              type="button"
              role="radio"
              aria-checked={active}
              data-inset-row=""
              data-row-icon=""
              data-permission-choice={choice}
              tabIndex={active ? 0 : -1}
              onClick={() => void handleSetBotPermission(choice)}
              onKeyDown={(event) => {
                const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']
                if (!keys.includes(event.key)) return
                event.preventDefault()
                const radios = Array.from(
                  event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
                    '[data-permission-choice]'
                  ) ?? []
                )
                const index = radios.indexOf(event.currentTarget)
                if (index === -1 || radios.length === 0) return
                const delta =
                  event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
                const next = radios[(index + delta + radios.length) % radios.length]
                next?.focus()
                next?.click()
              }}
              className={cn(
                INSET_ROW,
                'transition-colors hover:bg-accent/60 focus-visible:bg-accent/60'
              )}
            >
              <InsetRowText
                icon={
                  <span
                    className={cn(
                      choice === 'full-access' && !active && 'text-destructive'
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                }
                title={
                  choice === 'own'
                    ? translate('チャットの既定と同じ')
                    : PERMISSION_MODE_LABELS[choice as PermissionMode]
                }
                detail={
                  choice === 'own'
                    ? botPermissionDefaultDetail(current.agent, chatPermission, chatPermissionLoaded)
                    : current.agent === 'opencode-go' && choice === 'full-access'
                      ? goFullWarning() : permissionModeDescriptions()[choice as PermissionMode]
                }
                wrapDetail
              />
              {active && <Check className="size-4 shrink-0" />}
            </button>
          )
        }
      )}
      {current.agent !== 'opencode-go' && <SettingsInsetRow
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
      />}
      {current.agent !== 'opencode-go' && currentRules.map((rule, index) => (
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
      {current.agent !== 'opencode-go' && currentRules.length === 0 && (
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
        {/* The mute switch sits on the settings root too (batch
            BN-3, Orca's BotSettingsRoot): one switch silences every
            kind at once, through the same write the row menu uses. */}
        <SettingsInsetRow
          title={translate('通知をミュート')}
          detail={translate('すべての通知を止めます')}
          wrapDetail
          end={(<>
          <BotSettingsSwitch
            checked={current.notificationsMuted}
            onCheckedChange={() => void handleToggleMuted(current)}
            aria-label={translate('通知をミュート')}
          />
          </>)}
        />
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
              {tab === 'facts' && (currentMemory?.facts.length ?? 0) > 0 && (
                <span className="ml-1.5 rounded-full bg-foreground/10 px-1.5 text-[11px] tabular-nums text-muted-foreground">
                  {currentMemory?.facts.length}
                </span>
              )}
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
        onAdd={(text) => void handleMemoryAdd(text)}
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
          currentUpkeep?.autoOff
            ? translate('失敗が {value} 回続いたため、自動でオフになりました', { value: currentUpkeep.consecutiveFailures })
            : currentUpkeep?.lastError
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

    const lookAroundPage = (
      <BotLookAroundSettingsPage
        bot={current}
        view={currentLook}
        onSet={(patch) => void handleSetLookAround(patch)}
        onLookNow={() => void handleLookNow(current.name)}
      />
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
        botName={current.name}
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
        foot={translate('この Bot が使えるスキルです。Bot のフォルダのスキルは無効にすると .disabled へ退避されます。アカウント側のスキルは消せないため、この Bot で使わない指定だけができます。プロジェクトをリンクすると、そのプロジェクトのスキルが指示の中の一覧として渡されます。')}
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
      {(() => {
        // Batch BN-4: linked skill projects (Orca's BotSkillsSection
        // project rows + LinkProjectRow), below the bot's own skills.
        const linkedPaths = current.skillProjects ?? []
        const viewsByPath = skillProjectViews[current.name] ?? {}
        const linkedViews = linkedPaths
          .map((path) => viewsByPath[path])
          .filter((view): view is BotSkillProjectView => Boolean(view))
        const anyLinkedSkills = linkedViews.some((view) => view.skills.length > 0)
        const setLinked = (next: string[]): void => {
          void window.manta
            .setBotSkillProjects(current.name, next)
            .then((updated) =>
              setBots((prev) =>
                prev.map((bot) => (bot.name === updated.name ? updated : bot))
              )
            )
            .catch(() => {})
        }
        return (
          <>
            {anyLinkedSkills ? (
              <LinkedSkillsNote agentLabel={agentLabel(current.agent)} botName={current.name} />
            ) : null}
            {linkedViews.map((view) => (
              <SkillProjectLinkedBlock
                key={view.path}
                view={view}
                onRemove={() => setLinked(linkedPaths.filter((path) => path !== view.path))}
              />
            ))}
            <SkillProjectLinkRow
              candidates={hostProjects.map((project) => ({
                path: project.path,
                name: project.displayName ?? project.name
              }))}
              linked={linkedPaths}
              views={viewsByPath}
              onChange={setLinked}
            />
          </>
        )
      })()}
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
    const lookValue = !(currentLook?.setting.on ?? true)
      ? null
      : lookAroundEveryShortLabel(currentLook?.setting.every ?? 'every-4h')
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
            value={botPermissionRowValue(current, chatPermission, chatPermissionLoaded)}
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
          {lookAroundSupported(current.agent) && (
            <SettingsInsetRow
              icon={<Eye />}
              title={translate('見回り')}
              value={lookValue}
              page="look-around"
              onOpen={() => open('look-around')}
              end={(<>
                <BotSettingsSwitch
                  checked={currentLook?.setting.on ?? true}
                  onCheckedChange={(value) => void handleSetLookAround({ on: value })}
                  aria-label={translate('見回り')}
                />
              </>)}
            />
          )}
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
                <NumberField
                  value={current.itemsStaleDays ?? 5}
                  min={1}
                  max={90}
                  integer
                  className="h-7 w-16 text-[13px]"
                  aria-label={translate('停滞とみなすまで（日）')}
                  onChange={(value) => {
                    void window.manta
                      .setBotItemsStaleDays(current.name, value)
                      .then(applyUpdated)
                      .catch(() => undefined)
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
                : page === 'look-around'
                  ? lookAroundPage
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
          ref={host === 'panel' ? panelScroll.attach : undefined}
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
    <WorkerResumeContext.Provider value={new Map(
      (workersByBot[current?.name ?? ''] ?? [])
        .filter(worker => worker.resumableTaskId && worker.lastTask?.status === 'failed' &&
          worker.lastTask.id === worker.resumableTaskId && !worker.lastTask.discarded &&
          (worker.status === 'closed' || worker.status === 'idle'))
        .map(worker => [worker.id, worker])
    )}>
    <ChatBehaviorContext.Provider value={chatBehavior}>
    <ChatBehaviorChangeContext.Provider
      value={(patch) => void handleChatBehaviorChange(patch)}
    >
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
        sidebarVisible={sidebarEffectiveVisible}
        sidebarWidth={sidebarWidth}
        sidebarOverlay={narrow}
        surfaceStyle={view !== 'settings' ? sidebarSurfaceStyle : {}}
        showAppName={hostAppearance?.showTitlebarAppName ?? true}
        onHideAppName={() =>
          void handleHostAppearanceChange({ showTitlebarAppName: false })
        }
        onToggleSidebar={toggleSidebar}
        fullScreen={windowFullScreen}
        showPanelToggle={view === 'chat' && !!current && !panelEffectiveVisible}
        panelLabel={workerPanelKey ? translate('子ワーカー') : translate('ボットパネル')}
        panelOpen={panelEffectiveVisible}
        onTogglePanel={togglePanel}
      >
        {view === 'chat' && current && (
          <ConversationTabs
            key={current.name}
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
            onActivate={(tab) => {
              activateTab(current.name, tab)
              setNarrowSheet(null)
            }}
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
            onSettings={() => {
              setSettingsPage('host')
              setView('settings')
              setNarrowSheet(null)
            }}
            onNewHome={async () => {
              if (!await window.manta.clearConversation(current.name, true)) return false
              openChat(current.name, null)
              return true
            }}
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
              // Effective visibility only: a saved-hidden sidebar
              // shown as the narrow sheet must not stay hidden.
              (narrow ? !sidebarSheetShown : sidebarHidden) && 'hidden'
            )}
            inert={narrow && !sidebarSheetShown}
            data-narrow-overlay={sidebarSheetShown ? 'sidebar' : undefined}
            style={{ width: renderedSidebarWidth }}
          >
            <div className="box-border flex h-12 shrink-0 items-center px-3">
              <button
                type="button"
                onClick={() => {
                  setView('chat')
                  setNarrowSheet(null)
                }}
                // Orca's SettingsSidebar back row (#137): full-width
                // h-8 rail geometry with the sidebar-ring focus ring.
                className="flex h-8 w-full items-center gap-2 rounded-lg px-3 text-left text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50"
              >
                <ArrowLeft className="size-4 shrink-0" />
                <span className="truncate">{translate('チャットに戻る')}</span></button>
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
                    {settingsNavItem('projects', <Folder className="size-4 shrink-0" />, translate('プロジェクト'))}
                    {settingsNavItem('appearance', <Settings className="size-4 shrink-0" />, translate('外観'))}
                    {settingsNavItem('chat', <MessageSquare className="size-4 shrink-0" />, translate('チャット'))}
                    {settingsNavItem('shortcuts', <Keyboard className="size-4 shrink-0" />, translate('キーボードショートカット'))}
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
          <div ref={shellScroll.attach} data-settings-scroll={settingsPage} className="scrollbar-sleek min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[784px] flex-col gap-6 px-8 pt-6 pb-24">
              {settingsPage === 'accounts' && (
                <SettingsSection
                  title={translate('アカウント')}
                  description={translate('エージェント CLI のログインはアカウントごとに一度だけ。Bot は作成時に選んだアカウントを参照するので、ログイン状態はそのアカウントを使うすべての Bot で共有されます。「アクティブなアカウント」という概念はありません。')}
                >
                  {AGENT_KINDS.map((provider) => {
                    const providerAccounts = accounts.filter((a) => a.provider === provider)
                    // The per-group search (batch BN-3, Orca's
                    // provider-account-list): filters this group's
                    // cards by name/identity as typed; while a query
                    // is active the reorder affordances step aside.
                    const query = (accountQuery[provider] ?? '').trim().toLowerCase()
                    const shownAccounts = query
                      ? providerAccounts.filter(
                          (a) =>
                            a.name.toLowerCase().includes(query) ||
                            (a.displayName ?? '').toLowerCase().includes(query) ||
                            (a.identity?.email ?? '').toLowerCase().includes(query)
                        )
                      : providerAccounts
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
                            {provider === 'opencode-go'
                              ? translate('通常の OpenCode は端末の既存ログインを共有します。専用アカウントは別の保存先を使います。')
                              : <>{agentLabel(provider)} {translate('のログインを保持するアカウントです。')}</>}</p>
                        </div>
                        {provider === 'opencode-go' && <>
                          <div data-default-opencode="" className="space-y-2 rounded-md border p-3">
                            <h4 className="text-sm font-medium">{systemGoOption.label}</h4>
                            <GoAccess active={!goProbe} ready={!!goProbe?.status.loggedIn}
                              credential={goProbe?.status.goCredential} message={goProbe?.message}
                              onCheck={() => setGoProbe(null)}>
                              <p>{translate('このログインでボットを使えます。専用アカウントの追加は不要です。')}</p>
                              <div className="flex flex-wrap gap-2">
                                {systemGoBots.map((bot) => (
                                  <Button key={bot.id} size="xs" variant="outline" onClick={() => {
                                    openMemberHome(bot.id)
                                    setView('chat')
                                    void loadCatalog(bot.name)
                                  }}>{translate('「{name}」を開く', { name: bot.name })}</Button>
                                ))}
                                <Button size="xs" disabled={disabledAgents.includes('opencode-go')} onClick={() => {
                                  setActiveGroupId(null)
                                  setView('chat')
                                  setCreateGoMode('ask')
                                  setAgent('opencode-go')
                                  setCreateModel('')
                                  setCreateEffort('')
                                  setPermissionMode('ask')
                                  openNewBotDialog(false)
                                }}>{translate('OpenCode Go でボットを作成')}</Button>
                              </div>
                            </GoAccess>
                          </div>
                          <h4 className="text-sm font-medium">{translate('専用アカウント')}</h4>
                        </>}
                        {providerAccounts.length > 1 && (
                          <div className="flex items-center gap-2">
                            <Input
                              className="h-8 max-w-64 flex-1"
                              value={accountQuery[provider] ?? ''}
                              onChange={(e) =>
                                setAccountQuery((prev) => ({
                                  ...prev,
                                  [provider]: e.target.value
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setAccountQuery((prev) => ({ ...prev, [provider]: '' }))
                                }
                              }}
                              placeholder={translate('アカウントを検索')}
                              aria-label={translate('アカウントを検索')}
                            />
                            {query && (
                              <span className="text-xs tabular-nums text-muted-foreground">
                                {translate('{value} 件中 {value2} 件', { value: providerAccounts.length, value2: shownAccounts.length })}
                              </span>
                            )}
                          </div>
                        )}
                        <div className="space-y-2">
                          {shownAccounts.map((account) => {
                            const target: LoginTarget = {
                              provider: account.provider,
                              name: account.name
                            }
                            const run = loginRuns[loginKeyOf(target)]
                            const fullIndex = providerAccounts.findIndex(
                              (a) => a.name === account.name
                            )
                            const moveAccount = (delta: number): void => {
                              const names = providerAccounts.map((a) => a.name)
                              const swap = fullIndex + delta
                              if (swap < 0 || swap >= names.length) return
                              ;[names[fullIndex], names[swap]] = [
                                names[swap],
                                names[fullIndex]
                              ]
                              void window.manta
                                .reorderAccounts(provider, names)
                                .then(() => refresh())
                                .catch(() => undefined)
                            }
                            const dropAccount = (): void => {
                              // Drag reorder (batch BN-3): the drop
                              // target takes the dragged account's
                              // place in the provider's stored order.
                              if (!accountDrag || accountDrag.provider !== provider) return
                              if (accountDrag.name === account.name) return
                              const names = providerAccounts.map((a) => a.name)
                              const from = names.indexOf(accountDrag.name)
                              const to = names.indexOf(account.name)
                              if (from === -1 || to === -1) return
                              names.splice(from, 1)
                              names.splice(to, 0, accountDrag.name)
                              void window.manta
                                .reorderAccounts(provider, names)
                                .then(() => refresh())
                                .catch(() => undefined)
                            }
                            return (
                              <div
                                key={account.name}
                                draggable={!query}
                                onDragStart={(e) => {
                                  setAccountDrag({ provider, name: account.name })
                                  e.dataTransfer.effectAllowed = 'move'
                                }}
                                onDragEnd={() => setAccountDrag(null)}
                                onDragOver={(e) => {
                                  if (accountDrag && accountDrag.provider === provider) {
                                    e.preventDefault()
                                    e.dataTransfer.dropEffect = 'move'
                                  }
                                }}
                                onDrop={(e) => {
                                  e.preventDefault()
                                  dropAccount()
                                  setAccountDrag(null)
                                }}
                              >
                                <AccountCard
                                  account={account}
                                  loginActive={run?.active ?? false}
                                  onLogin={(a) => void handleAccountLogin(a)}
                                  onCopyLink={(a) => void handleCopySignInLink(a)}
                                  onDelete={setAccountDeleteTarget}
                                  onRename={(a, label) =>
                                    void handleRenameAccount(a, label)
                                  }
                                  onRefreshConfig={(a) =>
                                    void handleRefreshAccountConfig(a)
                                  }
                                  onMoveUp={
                                    !query && fullIndex > 0
                                      ? () => moveAccount(-1)
                                      : undefined
                                  }
                                  onMoveDown={
                                    !query && fullIndex < providerAccounts.length - 1
                                      ? () => moveAccount(1)
                                      : undefined
                                  }
                                />
                                {run && (provider !== 'opencode-go' || run.active || !account.loginStatus.loggedIn) && (
                                  <div className="pt-2">
                                    <LoginPanel
                                      onCheck={() => void handleAccountLogin(run.target)}
                                      run={run}
                                      onSend={(t, code) => void handleLoginInput(t, code)}
                                      onCancel={(t) => void handleLoginCancel(t)}
                                      onDismiss={dismissLogin}
                                    />
                                  </div>
                                )}
                              </div>
                            )
                          })}
                          {provider !== 'opencode-go' && providerAccounts.length === 0 && (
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
                            {provider === 'opencode-go' ? translate('専用アカウントを追加') : translate('アカウントを追加')}</Button>
                        )}
                      </section>
                    )
                  })}
                  {accountError && (
                    <p className="form-error text-xs text-destructive">{accountError}</p>
                  )}
                </SettingsSection>
              )}
              {settingsPage === 'projects' && (
                <SettingsSection
                  title={translate('プロジェクト')}
                  description={translate('プロジェクトはホストに一度だけ登録し、Bot は使うものを参照します。「アクティブなプロジェクト」という概念はありません。ここでの変更は、参照しているすべての Bot に効きます。')}
                >
                  <SettingsGroup
                    title={translate('登録済みのプロジェクト')}
                    description={translate('ワーカーの作業先フォルダの一覧です。Bot が参照しているプロジェクトは削除できません。')}
                  >
                    <RegisteredProjects projects={hostProjects}>
                      {(project) => {
                        const shape = projectRefShape(project)
                        return (
                          <>
                            <SettingsRow
                              label={project.name}
                              description={project.path + (project.referencingBots.length > 0
                                ? translate(' · 参照中: {value}', { value: project.referencingBots.join(', ') })
                                : '')}
                            >
                              <Button
                                size="xs"
                                variant="ghost"
                                className="text-muted-foreground"
                                disabled={project.referencingBots.length > 0}
                                onClick={() => void handleDeleteHostProject(project.name)}
                              >
                                {translate('削除')}
                              </Button>
                            </SettingsRow>
                            <ProjectDisplayEditor
                              project={shape}
                              onSave={(patch) =>
                                void handleSaveProjectDisplay(project.name, patch)
                              }
                            />
                            <ProjectEnvEditor
                              project={shape}
                              onSave={(env, secrets) =>
                                handleSaveProjectEnv(project.name, env, secrets)
                              }
                            />
                            <ProjectAccessEditor
                              project={shape}
                              onSave={(patch) =>
                                handleSaveProjectAccess(project.name, patch)
                              }
                              onRepoTrustChanged={() => refresh()}
                            />
                          </>
                        )
                      }}
                    </RegisteredProjects>
                  </SettingsGroup>
                  <SettingsGroup
                    title={translate('プロジェクトを追加')}
                    description={translate('フォルダーを登録します。表示名は任意です（英小文字の識別名は自動で付きます）。')}
                  >
                    <SettingsRow wrapActions label={translate('フォルダー')}>
                      <Input
                        className="w-64 max-w-full"
                        value={hostProjectPath}
                        onChange={(e) => setHostProjectPath(e.target.value)}
                        placeholder="/Users/you/src/project"
                      />
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          void window.manta.pickFolder().then((path) => {
                            if (path) setHostProjectPath(path)
                          })
                        }}
                      >
                        {translate('フォルダーを選ぶ')}</Button>
                    </SettingsRow>
                    <SettingsRow wrapActions label={translate('表示名')}>
                      <Input
                        className="w-64 max-w-full"
                        value={hostProjectName}
                        onChange={(e) => setHostProjectName(e.target.value)}
                        placeholder={translate('表示名（任意）')}
                      />
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={!hostProjectPath.trim()}
                        onClick={() => {
                          void handleCreateHostProject(
                            hostProjectPath,
                            hostProjectName
                          ).then(() => {
                            setHostProjectPath('')
                            setHostProjectName('')
                          })
                        }}
                      >
                        {translate('プロジェクトを追加')}</Button>
                    </SettingsRow>
                    <SettingsRow
                      label={translate('一括登録')}
                      description={translate('フォルダー内の Git リポジトリをまとめて登録します。')}
                    >
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setProjectImportOpen(true)}
                      >
                        {translate('フォルダから取り込む')}</Button>
                    </SettingsRow>
                  </SettingsGroup>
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
                      {/* Batch BN-2: Orca's ChatFontFamilySetting —
                          the same FontAutocomplete as the app font
                          row, with the empty value riding as the
                          labelled default row (empty = the chat
                          inherits the app font). The preset select +
                          custom text + Save trio is gone. */}
                      <SettingsRow
                        label={translate('フォント')}
                        description={translate('チャット本文のフォントファミリー')}
                      >
                        <FontAutocomplete
                          value={appearance.fontFamily ?? ''}
                          suggestions={appFontSuggestions}
                          onChange={(next) =>
                            void handleAppearanceChange({
                              fontFamily: next.trim() || null
                            })
                          }
                          onRequestSuggestions={requestAppFontSuggestions}
                          fontsUnavailable={appFontsUnavailable}
                          placeholder={translate('アプリのフォントと同じ')}
                          fallbackValue=""
                          defaultOptionLabel={translate('アプリのフォントと同じ')}
                          ariaLabel={translate('フォント')}
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('文字サイズ')} description={translate('12〜28 px')}>
                        <NumberField
                          value={appearance.fontSize}
                          min={12}
                          max={28}
                          integer
                          suffix="px"
                          onChange={(fontSize) => void handleAppearanceChange({ fontSize })}
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('コードの文字サイズ')} description={translate('10〜24 px')}>
                        <NumberField
                          value={appearance.codeFontSize}
                          min={10}
                          max={24}
                          integer
                          suffix="px"
                          onChange={(codeFontSize) =>
                            void handleAppearanceChange({ codeFontSize })
                          }
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('行間')} description={translate('1.2〜2.2')}>
                        <NumberField
                          value={appearance.lineHeight}
                          min={1.2}
                          max={2.2}
                          step={0.1}
                          onChange={(lineHeight) => void handleAppearanceChange({ lineHeight })}
                        />
                      </SettingsRow>
                      <SettingsRow label={translate('読み幅')} description={translate('会話カラムの最大幅')}>
                        {/* Batch BN-2: Orca's width row is a segmented
                            control, not a select. */}
                        <SettingsSegmentedControl
                          ariaLabel={translate('読み幅')}
                          value={appearance.width}
                          onChange={(value) =>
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
                        <ChatContrastSlider
                          value={appearance.contrast}
                          onCommit={(contrast) =>
                            void handleAppearanceChange({ contrast })
                          }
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
                    <SettingsRow
                      label={translate('Antigravity の Claude/GPT 使用量を表示')}
                      description={translate('下部の使用量バーで Claude/GPT プールを表示するかを選択します。Gemini プールはそのまま表示されます。')}
                    >
                      <Switch
                        checked={showAntigravityClaudeGptPool}
                        onCheckedChange={handleShowAntigravityClaudeGptPoolChange}
                        aria-label={translate('Antigravity の Claude/GPT 使用量を表示')}
                      />
                    </SettingsRow>
                    <SettingsRow label={translate('サイドバーの見た目')} description={translate('左サイドバーの背景の扱いです')}>
                      {/* Batch BN-2: Orca's left-sidebar row is a
                          segmented control, not a select. */}
                      <SettingsSegmentedControl
                        ariaLabel={translate('サイドバーの見た目')}
                        value={hostAppearance?.sidebarAppearance ?? 'default'}
                        onChange={(value) =>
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
                      {/* Batch BN-2: Orca's ColorField pairs the
                          swatch with a hex text field (placeholder =
                          the fallback colour); the text commits on
                          the debounced settings grammar. */}
                      <DebouncedSettingsTextInput
                        className="h-7 w-24 text-[13px]"
                        value={hostAppearance?.sidebarTintColor ?? ''}
                        commit={(next) =>
                          void handleHostAppearanceChange({
                            sidebarTintColor: next.trim() || null
                          })
                        }
                        placeholder="#7c6cf0"
                        aria-label={translate('サイドバーの色')}
                      />
                      <NumberField
                        value={hostAppearance?.sidebarTintOpacity ?? 8}
                        min={0}
                        max={100}
                        integer
                        suffix="%"
                        className="h-7 w-20 text-[13px]"
                        aria-label={translate('サイドバーの色の濃さ')}
                        onChange={(value) =>
                          void handleHostAppearanceChange({ sidebarTintOpacity: value })
                        }
                      />
                    </SettingsRow>
                    {/* Batch BN-2: Orca's UIZoomControl — a
                        stepper over the window zoom level the
                        batch R bridge steps (⌘= / ⌘- / ⌘0 are the
                        same actions on the shortcuts page). The
                        bridge clamps to [-3, 3]; Orca's own range
                        runs to 5 (§67). */}
                    <SettingsRow
                      label={translate('UI ズーム')}
                      description={translate('⌘= で拡大、⌘- で縮小、⌘0 でリセット')}
                    >
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="icon-sm"
                          onClick={() => stepUiZoom('out')}
                          disabled={uiZoomLevel <= -3}
                          aria-label={translate('縮小')}
                        >
                          <Minus className="size-3" />
                        </Button>
                        <span className="w-14 text-center text-sm tabular-nums text-foreground">
                          {zoomLevelToPercent(uiZoomLevel)}%
                        </span>
                        <Button
                          variant="outline"
                          size="icon-sm"
                          onClick={() => stepUiZoom('in')}
                          disabled={uiZoomLevel >= 3}
                          aria-label={translate('拡大')}
                        >
                          <Plus className="size-3" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => stepUiZoom('reset')}
                          disabled={uiZoomLevel === 0}
                          className="ml-1 gap-1.5"
                        >
                          <RotateCcw className="size-3" />
                          {translate('リセット')}
                        </Button>
                      </div>
                    </SettingsRow>
                    <SettingsRow label={translate('アプリのフォント')} description={translate('インターフェースで使用されるフォントを選択します')}>
                      <FontAutocomplete
                        value={hostAppearance?.appFontFamily ?? DEFAULT_APP_FONT_FAMILY}
                        suggestions={appFontSuggestions}
                        onChange={(next) =>
                          void handleHostAppearanceChange({ appFontFamily: next })
                        }
                        onRequestSuggestions={requestAppFontSuggestions}
                        fontsUnavailable={appFontsUnavailable}
                        disabled={!hostAppearance}
                        ariaLabel={translate('アプリのフォント')}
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
              {settingsPage === 'shortcuts' && <ShortcutsPage />}
              {settingsPage === 'host' && <HostIntegrationPage />}
              {settingsPage === 'about' && (
                <SettingsSection
                  title={translate('Manta について')}
                  description={translate('Manta は常駐 Bot のホストアプリです。Bot ごとにアカウントとエージェントを物理的に分け、頭脳は割り当てたエージェント CLI（Claude Code / Codex / Antigravity / OpenCode Go）が担います。Bot 自身は設定・記憶・窓口の束で、プロジェクトの作業はワーカーに委ねます。')}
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
          // Effective visibility only (see the settings aside): a
          // saved-hidden sidebar shown as the narrow sheet shows.
          (narrow ? !sidebarSheetShown : sidebarHidden) && 'hidden'
        )}
        inert={narrow && !sidebarSheetShown}
        data-narrow-overlay={sidebarSheetShown ? 'sidebar' : undefined}
        style={{
          width: renderedSidebarWidth,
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
              setNarrowSheet(null)
            }}
            aria-current={view === 'automations' ? 'page' : undefined}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium tracking-tight outline-none hover:bg-worktree-sidebar-foreground/8 hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring',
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
              className="flex flex-1 items-center rounded-md text-left text-xs font-semibold text-muted-foreground/80 outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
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
                'flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-worktree-sidebar-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring',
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
                  className="relative flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-worktree-sidebar-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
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
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-worktree-sidebar-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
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
                  className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-worktree-sidebar-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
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
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-worktree-sidebar-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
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
              const lookView = lookAround[bot.name]
              const upNextCount = lookView
                ? lookView.items.filter(
                    (item) => item.createdAt > (lookView.state.seenAt ?? 0)
                  ).length
                : 0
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
                  upNextCount={upNextCount}
                  onRevealUpNext={() => revealUpNext(bot.name)}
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
                    setNarrowSheet(null)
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
                chats={treeChats(bot.name)}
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
                chatFolds={chatFolds}
                onToggleChatFold={(parentKey) => toggleChatFold(bot.name, parentKey)}
                workerExtras={treeWorkerCounts[bot.name] ?? {}}
                onShowMoreWorkers={(parentKey) =>
                  setTreeWorkerCounts((prev) => ({
                    ...prev,
                    [bot.name]: {
                      ...prev[bot.name],
                      [parentKey]: (prev[bot.name]?.[parentKey] ?? 0) + 1
                    }
                  }))
                }
                onShowFewerWorkers={(parentKey) =>
                  setTreeWorkerCounts((prev) => ({
                    ...prev,
                    [bot.name]: { ...prev[bot.name], [parentKey]: 0 }
                  }))
                }
                onActivate={(tab) => {
                  setView('chat')
                  activateTab(bot.name, tab)
                  setNarrowSheet(null)
                }}
                onOpenGroup={(groupId) => {
                  setView('chat')
                  openGroup(groupId)
                  setNarrowSheet(null)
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
              setNarrowSheet(null)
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
          // The card's second line is a STATE line (Orca's
          // BotHoverDetails: Paused / Idle / the working action —
          // never the description, which Orca keeps in the name
          // tooltip). Manta's card prints the purpose as its own
          // paragraph, so when botActivity's idle fallback borrows
          // the purpose, the card would stack the same text twice;
          // the fallback case reads アイドル here instead. The row's
          // own line (botRowLine) keeps the purpose fallback, as
          // Orca's row does — no purpose paragraph sits beside it.
          const activityLine = botActivity(bot)
          const hoverLine =
            bot.purpose && activityLine === bot.purpose
              ? translate('アイドル')
              : activityLine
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
                {hoverLine}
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
              draftStore={draftStore}
              draftKey={groupDraftKey(activeGroup.id)}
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
              onMemberMode={(botName, choice) => {
                void window.manta
                  .setSessionMode(botName, choice, {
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
              key={currentWorkerKey}
              scrollKey={currentWorkerKey}
              revealNonce={workerRevealNonce[currentWorkerKey] ?? 0}
              bot={current}
              draftStore={draftStore}
              draftKey={botDraftKey(current.name, { kind: 'worker', id: currentWorkerId })}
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
              onBack={() => openChat(current.name, null)}
              onSend={async (text) => {
                try {
                  const result = await window.manta.sendWorkerMessage(
                    current.name,
                    currentWorkerId,
                    text
                  )
                  const draftKey = botDraftKey(current.name, { kind: 'worker', id: currentWorkerId })
                  if (draftStore.get(draftKey).trim() === text) {
                    draftStore.set(draftKey, '')
                  }
                  // A queued brief emits no task event (nothing
                  // started), so refresh the read and the worker
                  // list here; a started task refreshes again via
                  // its own events.
                  const key = currentWorkerKey
                  workerReadRefresh.request(key)
                  void refreshWorkersByBot(current.name)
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
              key={currentChatKey}
              pendingAttachments={sideAttachments[currentChatKey] ?? []}
              setPendingAttachments={(update) => setSideAttachments((prev) => ({
                ...prev,
                [currentChatKey]: typeof update === 'function'
                  ? update(prev[currentChatKey] ?? []) : update
              }))}
              bot={current}
              chat={currentChat}
              draftStore={draftStore}
              draftKey={botDraftKey(current.name, { kind: 'chat', id: currentChat.id })}
              items={chatMessages[currentChatKey] ?? []}
              busy={chatBusy[currentChatKey] ?? false}
              approvals={chatApprovals[currentChatKey] ?? []}
              questions={chatQuestions[currentChatKey] ?? []}
              catalog={chatCatalogs[currentChatKey] ?? null}
              contextUsage={contextUsages[currentChatKey] ?? null}
              promptSuggestion={
                chatBehavior.promptSuggestions
                  ? (generatedSuggestions[currentChatKey]?.text ?? null)
                  : null
              }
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
              onMode={(choice) => {
                void window.manta
                  .setSessionMode(current.name, choice, {
                    chatId: currentChat.id
                  })
                  .then(() => loadChatCatalog(current.name, currentChat.id))
                  .catch(() => {})
              }}
              onBack={() => openChat(current.name, null)}
              onSend={async (text, attachments) => {
                try {
                  await window.manta.sendChatMessage(
                    current.name,
                    currentChat.id,
                    text,
                    attachments.length > 0 ? attachments : undefined
                  )
                  return true
                } catch {
                  // The view restores the draft and attachments
                  // from this false; nothing was delivered.
                  return false
                }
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
              toolRunScope={currentChatKey}
              toolRunOpen={toolRunOpen}
              onToggleToolRun={(runItems, open) =>
                setToolRunOpen((prev) =>
                  withToolRunOpen(prev, currentChatKey, runItems, open)
                )
              }
              onOpenMemory={() => openMemoryFacts(current.name)}
              onOpenTidyReview={() => setTidyReviewBot(current.name)}
              botAvatarSrc={avatarSrcFor(current)}
              expandedTurns={expandedTurns}
              onToggleTurn={toggleTurn}
              onForkTurn={(turnId) =>
                handleForkAtTurn(current.name, turnId, currentChat.id)
              }
              onRewindTurn={(turnId) =>
                handleRewindRequest(current.name, turnId, currentChat.id)
              }
              dock={
                currentDockGroups.own.length > 0 ||
                currentDockGroups.elsewhere.length > 0
                  ? {
                      onClear: clearFailures,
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
                  carries no panel toggle (it lives in the titlebar)
                  and, since batch BO, Orca's chat-settings gear at
                  its right — AP's claim that Orca's pane header has
                  no gear was wrong about NativeChatSettingsButton;
                  bot settings still open from the panel's own
                  header gear (BENCHMARK §41, §72). */}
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
              {/* The chat settings gear (batch BO; Orca's
                  NativeChatPaneHeader right side — its
                  NativeChatSettingsButton): text size and width
                  over the same host chat appearance the
                  Settings → チャット page edits. Orca's other
                  right-side actions have no Manta counterpart:
                  Split Right is a split-pane action (Manta is
                  single-pane) and Hand off is the ADE continuation
                  surface. The account menu that sat here until BO
                  is gone (owner addendum 2): Orca's header carries
                  no selector — account switching lives in the Bot
                  settings agent page, and the login actions keep
                  always-reachable homes in Settings → Accounts,
                  the first screen, failure guidance, and the
                  sign-in notice above the composer. BENCHMARK §72
                  supersedes §41's note that kept the menu here. */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="chat-settings-trigger pointer-events-auto shrink-0 text-muted-foreground"
                    aria-label={translate('チャット設定')}
                    title={translate('チャット設定')}
                  >
                    <Settings className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuLabel>
                    <span className="flex items-center justify-between gap-4">
                      <span>{translate('テキストサイズ')}</span>
                      <span className="font-normal tabular-nums text-muted-foreground">
                        {appearance?.fontSize ?? 13} px
                      </span>
                    </span>
                  </DropdownMenuLabel>
                  <DropdownMenuItem
                    disabled={!appearance || appearance.fontSize >= 28}
                    onSelect={(event) => {
                      event.preventDefault()
                      stepChatFontSize('increase')
                    }}
                  >
                    <Plus />
                    {translate('フォントサイズを大きくする')}
                    <DropdownMenuShortcut>
                      {formatKeybindingList([
                        getEffectiveKeybindings('zoom.in', keybindingOverrides)[0] ?? ''
                      ])}
                    </DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!appearance || appearance.fontSize <= 12}
                    onSelect={(event) => {
                      event.preventDefault()
                      stepChatFontSize('decrease')
                    }}
                  >
                    <Minus />
                    {translate('フォントサイズを小さくする')}
                    <DropdownMenuShortcut>
                      {formatKeybindingList([
                        getEffectiveKeybindings('zoom.out', keybindingOverrides)[0] ?? ''
                      ])}
                    </DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!appearance || appearance.fontSize === 13}
                    onSelect={(event) => {
                      event.preventDefault()
                      stepChatFontSize('reset')
                    }}
                  >
                    <RotateCcw />
                    {translate('リセット')}
                    <DropdownMenuShortcut>
                      {formatKeybindingList([
                        getEffectiveKeybindings('zoom.reset', keybindingOverrides)[0] ?? ''
                      ])}
                    </DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{translate('幅')}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={appearance?.width ?? 'comfortable'}
                    onValueChange={(value) =>
                      void handleAppearanceChange({
                        width: value as ChatAppearance['width']
                      })
                    }
                  >
                    <DropdownMenuRadioItem value="comfortable">
                      {translate('標準')}
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="wide">
                      {translate('広い')}
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="full">
                      {translate('全幅')}
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="relative min-h-0 flex-1">
              {mainFind.open && <FindBar find={mainFind} />}
              <SelectionQuotePopover
                containerRef={scrollRef}
                onAdd={(text) => {
                  const key = botDraftKey(current.name, 'main')
                  draftStore.set(
                    key,
                    appendSelectionQuote(draftStore.get(key), formatSelectionQuote(text))
                  )
                  mainTextareaRef.current?.focus()
                }}
              />
              <div
                ref={attach}
                className="scrollbar-sleek h-full overflow-y-auto"
              >
                <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-4 px-4 pt-12 pb-6">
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
                    // Batch BJ: a turn's record row never renders (it
                    // settles its group), and a collapsed settled
                    // turn's detail rows hide behind its header.
                    if (turnGrouping.recordRows.has(index)) return null
                    const turnGroup = turnGrouping.groupByRow.get(index)
                    if (
                      turnGroup?.record &&
                      !turnGroup.hostOpened &&
                      turnGrouping.detailRows.has(index) &&
                      !turnGroupExpanded(turnGroup)
                    ) {
                      return null
                    }
                    const merged = mainFind.open ? undefined : workerEvents.merged.get(index)
                    const dispatchId = item.kind === 'worker' ? item.dispatchId : merged?.dispatchId
                    const dispatch = dispatchId ? dispatchById.get(dispatchId) : undefined
                    const row = !mainFind.open && workerEvents.hidden.has(index) ? null
                      : dispatch ? (
                        <WorkerCard
                          key={dispatch.id}
                          recovered={recovered.has(dispatch.id)}
                          resuming={lineage.resuming.has(dispatch.id)}
                          superseded={lineage.superseded.has(dispatch.id)}
                          indeterminate={lineage.indeterminate.has(dispatch.id)}
                          dispatch={dispatch}
                          reports={merged?.reports}
                          accountLabel={accountLabel(dispatch.agent, dispatch.account)}
                          onDiscard={(id) => void handleDiscardDispatch(id)}
                          onOpenWorker={(workerId) => current && openWorker(current.name, workerId)}
                          onResultDetailLoaded={(loaded) =>
                            setDispatches((prev) => ({
                              ...prev,
                              [loaded.botName]: mergeDispatches(prev[loaded.botName] ?? [], [loaded])
                            }))
                          }
                        />
                      ) : item.kind === 'toolrun' ? (
                      <ToolRun
                        key={`run-${item.items[0]?.id ?? index}`}
                        items={item.items}
                        open={toolRunEffectiveOpen(
                          toolRunOpen,
                          mainConversationToolRunScope(current.name),
                          item.items,
                          // #124 follow-up: the find bar's current hit
                          // opens its run (the search text covers the
                          // run's summaries) over the recorded fold,
                          // without rewriting toolRunOpen.
                          mainFind.open && mainFind.currentRow === index
                        )}
                        onToggleRun={() => {
                          const scope = mainConversationToolRunScope(current.name)
                          setToolRunOpen((prev) =>
                            withToolRunOpen(
                              prev,
                              scope,
                              item.items,
                              !toolRunEffectiveOpen(
                                prev,
                                scope,
                                item.items,
                                mainFind.open && mainFind.currentRow === index
                              )
                            )
                          )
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
                      <div className="worker-card flex min-h-6 items-center gap-1.5 font-sans text-sm text-chat-foreground-faint">
                        {translate('ワーカーの記録を読み込んでいます…')}
                      </div>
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
                    ) : item.kickoff ? (
                      <KickoffRow
                        key={index}
                        item={item}
                        first={index === firstKickoffIndex}
                        botName={current.name}
                      />
                    ) : item.notice ? (
                      <DeliveryNoticeRow
                        key={index}
                        notice={item.notice}
                        onOpenItem={item.notice.kind === 'item' ? () => {
                          const notice = item.notice
                          if (notice?.kind !== 'item') return
                          const target = items[current.name]?.items.find(row =>
                            notice.uid ? row.uid === notice.uid : row.number === notice.number)
                          if (!target) {
                            toast.error(translate('項目が見つかりません'))
                            return
                          }
                          setPanelTab('activity')
                          setPanelPlace('home')
                          setPanelOpen(current.name, true)
                          setRequestedItem({ bot: current.name, uid: target.uid })
                        } : undefined}
                        text={item.text}
                        at={item.at}
                        findCurrent={mainFind.currentRow === index}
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
                    ) : item.role === 'user' || item.role === 'assistant' ? (
                      <HomeMessageRow
                        key={index}
                        item={item}
                        botName={current.name}
                        canBranch={current.agent !== 'antigravity' && current.agent !== 'opencode-go'}
                        openerId={turnGroup?.record && turnGroup.openerIndex === index ? turnGroup.turnId : undefined}
                        finalId={turnGroup?.record && turnGroup.finalAssistantIndex === index ? turnGroup.turnId : undefined}
                        latest={index === lastAssistantIndex}
                        onReply={beginReply}
                        onFork={handleForkAtTurn}
                        onRewind={handleRewindRequest}
                      />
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
                        {row && (
                          <div
                            data-find-current={isFindCurrent || undefined}
                            className={findRowClass(isFindCurrent)}
                          >
                            {row}
                          </div>
                        )}
                        {index === clockIndex && turnClock}
                        {current &&
                          turnGroup &&
                          turnGroup.openerIndex === index &&
                          turnGroup.record &&
                          !turnGroup.hostOpened && (
                            <TurnHeader
                              botName={current.name}
                              avatar={current.avatar}
                              avatarSrc={avatarSrcFor(current)}
                              color={current.avatarColor}
                              record={turnGroup.record}
                              expanded={turnGroupExpanded(turnGroup)}
                              onToggle={toggleTurn}
                            />
                          )}
                      </Fragment>
                    )
                  })}
                  {clockIndex === -1 && turnClock}
                  {currentApprovals.map((approval) => (
                    <ApprovalCard
                      key={approval.requestId}
                      approval={approval}
                      escapeDenies
                      feedback={approvalFeedback[approval.requestId]}
                      onFeedback={(value) =>
                        setApprovalFeedback((prev) => ({ ...prev, [approval.requestId]: value }))
                      }
                      onRespond={handleApproval}
                    />
                  ))}
                  {currentWorkerApprovals.map((prompt) =>
                    prompt.kind === 'approval' && (
                      <ApprovalCard
                        key={prompt.requestId}
                        approval={prompt}
                        workerName={prompt.workerName}
                        escapeDenies
                        onRespond={(id, decision) => handleWorkerApproval(current.name, id, decision)}
                      />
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
              <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2 px-4">
                {current &&
                  (currentDockGroups.own.length > 0 ||
                    currentDockGroups.elsewhere.length > 0) && (
                    <WorkerDock
                      onClear={clearFailures}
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
                  <div
                    className="queued-bar flex flex-col gap-0.5 rounded-xl border border-border bg-card p-1.5"
                    inert={sendingQueue}
                    aria-busy={sendingQueue}
                  >
                    <div className="flex min-h-7 flex-wrap items-center gap-1 px-1 text-xs">
                      <button
                        type="button"
                        className="flex h-6 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 font-medium hover:bg-accent"
                        aria-expanded={!folded}
                        aria-controls="home-queue"
                        disabled={editingQueue}
                        onClick={() => setFoldedQueue(folded ? null : current.name)}
                      >
                        {currentQueue.held ? translate('保留中') : translate('送信待ち')}
                        {folded && currentQueue.items.length}
                        {folded ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />}
                      </button>
                      {currentQueue.items.length >= 2 && nativeFollowUp && (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={editingQueue || sendingQueue || current.paused}
                          onClick={() => void handleSteerQueued()}
                        >
                          <Send className="size-3.5" />
                          {translate('すべてまとめて送信')}
                        </Button>
                      )}
                    </div>
                    {currentQueue.items.some(item => item.afterCompact) && (
                      <div role="status" className="px-2 py-1 text-xs text-muted-foreground">
                        {translate('圧縮が終わると自動で送信します。')}
                      </div>
                    )}
                    {currentQueue.uncertainId && (
                      <div role="alert" className="px-2 py-1 text-xs text-destructive">
                        {translate('送信結果を確認できません。再送前に会話を確認してください。')}
                      </div>
                    )}
                    <div
                      id="home-queue"
                      role="region"
                      aria-label={translate('送信待ちのキュー')}
                      tabIndex={0}
                      className={cn(
                        folded ? 'hidden' : 'flex',
                        'queued-list scrollbar-sleek min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain',
                        queueEdit ? 'max-h-[min(18rem,25vh)]' : 'max-h-[min(10rem,20vh)]'
                      )}
                    >
                      {currentQueue.items.map((item) => (
                        <div
                          key={item.id}
                          className="queued-row flex shrink-0 items-start gap-1.5 rounded-lg px-1.5 py-1 text-[13px] hover:bg-foreground/5"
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
                          {item.afterCompact && (
                            <span className="shrink-0 text-xs text-muted-foreground">{translate('圧縮待ち')}</span>
                          )}
                          {currentQueue.uncertainId === item.id && (
                            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                          )}
                          {queueEdit?.id === item.id ? (
                            <QueuedEditForm
                              key={item.id}
                              initialText={item.text}
                              onSave={(text) => void handleSaveQueuedEdit(text)}
                              onCancel={() => setQueueEdit(null)}
                            />
                          ) : (
                            <>
                              <span title={item.text} className="queued-text line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                                {(() => {
                                  // A queued reply shows its chip, not
                                  // the raw quote block (batch AM, as
                                  // Orca's queued cards do).
                                  const quote = replyQuoteOf(item.text)
                                  if (!quote) return item.text || item.attachments?.map(file => file.name).join(', ')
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
                              {nativeFollowUp && (
                                <button
                                  type="button"
                                  className="queued-steer shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                                  disabled={editingQueue || current.paused}
                                  aria-label={translate('今すぐ送信')}
                                  title={translate('今すぐ送信')}
                                  onClick={() => void handleSteerQueued(item.id)}
                                >
                                  <ArrowUp className="size-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                className="queued-edit-button flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                                title={translate('キューの内容を編集')}
                                onClick={() =>
                                  setQueueEdit({ id: item.id })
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
                    </div>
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
                {/* The sign-in notice (batch BO): while the bot's
                    account is signed out, the chat itself offers the
                    sign-in — the always-reachable login path the
                    header account menu used to carry, in the
                    in-chat offer placement Orca uses for its offer
                    cards. The first screen and failure guidance
                    keep their own offers; this one covers a healthy
                    signed-out bot mid-life. */}
                {!current.loginStatus.loggedIn && !currentLogin && !showFirstScreen && (
                  <div className="sign-in-notice flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-[13px] text-foreground">
                    <span className="min-w-0 flex-1">
                      {translate('未ログイン — ログインすると Bot が使えるようになります')}</span>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleLogin()}
                    >
                      {translate('ログインする')}</Button>
                  </div>
                )}
                {currentLogin && currentTarget && (
                  <LoginPanel
                    onCheck={() => void handleLogin()}
                    run={currentLogin}
                    onSend={(target, code) => void handleLoginInput(target, code)}
                    onCancel={(target) => void handleLoginCancel(target)}
                    onDismiss={dismissLogin}
                  />
                )}
                {showDispatch && (
                  <DispatchPanel
                    boundProjectName={current.boundProject?.name ?? null}
                    workerOptions={[
                      ...(defaultName ? [] : [{
                        value: '@bot',
                        label: translate('{name}（{value} · {account}）', { name: translate('Bot から継承'), value: agentLabel(current.agent), account: accountLabel(current.agent, current.account) })
                      }]),
                      ...current.workers.map(worker => ({
                        value: worker.name,
                        label: translate('{name}（{value} · {account}）', { name: worker.name, value: agentLabel(worker.agent), account: accountLabel(worker.agent, worker.account) })
                      }))
                    ]}
                    worker={effectiveDispatchWorker}
                    onWorkerChange={setDispatchWorker}
                    initialTask={dispatchTaskStashRef.current}
                    error={dispatchError}
                    onClose={(task) => {
                      dispatchTaskStashRef.current = task
                      setShowDispatch(false)
                    }}
                    onSubmit={(task) => void handleDispatch(task)}
                  />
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
                {/* Issue #128: the question card no longer replaces the
                    composer. The card stands above it and the
                    HomeComposer stays mounted (same DOM node, draft
                    and selection intact), held inert by its own
                    #128 port while the question stands. */}
                {(currentQuestion || currentWorkerQuestionPending) && (
                  currentQuestion ? (
                    <QuestionPanel
                      key={currentQuestion.requestId}
                      pending={currentQuestion}
                      panelRef={homeQuestionCardRef}
                      heldKeysRef={homeQuestionHeldKeysRef}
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
                      panelRef={homeQuestionCardRef}
                      heldKeysRef={homeQuestionHeldKeysRef}
                      joinedTop={!!limitDockFailure}
                      onAnswer={(requestId, answers) =>
                        void handleWorkerAnswerQuestion(current.name, requestId, answers)
                      }
                      onDismiss={(requestId) =>
                        void handleWorkerDismissQuestion(current.name, requestId)
                      }
                    />
                  ) : null
                )}
                  <HomeComposer
                    bot={current}
                    draftStore={draftStore}
                    draftKey={botDraftKey(current.name, 'main')}
                    behavior={chatBehavior}
                    promptSuggestion={
                      current.paused || !chatBehavior.promptSuggestions
                        ? null
                        : (generatedSuggestions[current.name]?.text ?? null)
                    }
                    busy={currentBusy}
                    nativeFollowUp={nativeFollowUp}
                    catalog={currentCatalog}
                    attachments={currentAttachments}
                    replyTarget={currentReplyTarget}
                    permissionChoice={currentPermissionChoice}
                    conversationMode={conversationMode ?? undefined}
                    contextUsage={contextUsages[current.name] ?? null}
                    showDispatch={showDispatch}
                    joinedTop={!!limitDockFailure}
                    activeModes={activeCodexModes}
                    nextHomeMode={nextHomeMode}
                    steerHeadItem={steerHeadItem}
                    textareaRef={mainTextareaRef}
                    recallRef={recallRef}
                    onSend={(alternate) => handleSend(alternate)}
                    onStop={handleStop}
                    onSteerQueued={(id) => handleSteerQueued(id)}
                    onHostCommand={(name) => { void runHostCommand(name, '') }}
                    onStepRecall={stepRecall}
                    onClearReply={() =>
                      setReplyTargets((prev) => ({ ...prev, [current.name]: null }))
                    }
                    onRemoveAttachment={handleRemoveAttachment}
                    onPickAttachments={() => void handlePickAttachments()}
                    onPasteAttachments={(staged) =>
                      setPendingAttachments((prev) => ({
                        ...prev,
                        [current.name]: [...(prev[current.name] ?? []), ...staged]
                      }))
                    }
                    onToggleDispatch={() => {
                      setDispatchWorker('')
                      setShowDispatch((v) => !v)
                    }}
                    onModel={(value) => void handleComposerModel(value)}
                    onEffort={(value) => void handleComposerEffort(value)}
                    onMode={(choice) => void handleComposerMode(choice)}
                    onPermission={(choice) => handleComposerPermission(choice)}
                    onResetPermission={() => handleComposerReset()}
                    questionPending={homeQuestionPending !== null}
                    questionRequestId={homeQuestionRequestId}
                    questionCardRef={homeQuestionCardRef}
                    heldKeysRef={homeQuestionHeldKeysRef}
                    scopeKey={homeComposerScopeKey}
                  />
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
                setCreateGoMode('ask')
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
        {/* #141: while a narrow sheet is shown, a click outside it
            closes the sheet (T3 Code's popover-sheet semantics).
            The sidebar sheet starts below the titlebar so its
            toggles stay clickable to switch sheets. */}
        {narrowSheet && (
          <div
            data-narrow-backdrop=""
            aria-hidden="true"
            className="fixed inset-x-0 bottom-0 z-30 bg-foreground/10"
            style={{ top: narrowSheet === 'sidebar' ? 'var(--app-header-height)' : 0 }}
            onClick={() => setNarrowSheet(null)}
          />
        )}
        {/* Batch AP: the Bot panel is a full-height sibling of the
            content column now (Orca's RightSidebar), so its top
            strip lines up with the titlebar band. Batch AU (SW-06):
            the panel FOLLOWS the focused surface, the main column's
            own precedence — a group room shows the group's panel, a
            worker conversation its dispatched workers, and home /
            side chats keep the bot panel. While narrow it renders
            for a saved-open panel too, hidden+inert until its
            sheet is explicitly shown. */}
        {view === 'chat' && current && (panelOpen || panelSheetShown) && (
          activeGroup ? (
            <GroupPanel
              messages={messages}
              dispatches={dispatches}
              onOpenWorker={(name, id) => { setSelected(name); openWorker(name, id) }}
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
              overlayWidth={renderedPanelOverlayWidth}
              hidden={narrow && !panelSheetShown}
              onResizePanel={setPanelWidth}
              onCommitPanelWidth={commitPanelWidth}
              onClosePanel={closePanel}
            />
          ) : workerPanelKey ? (
            <WorkerActivityPanel
              key={workerPanelKey}
              originName={currentWorker ? panelWorkerLabel(currentWorker) : translate('ワーカー')}
              nested={nestedWorkers}
              sidebarWidth={sidebarHidden ? 0 : sidebarWidth}
              onOpenWorker={(workerId) => openWorker(current.name, workerId)}
              onStopWorker={(workerId) => handleStopWorker(current.name, workerId)}
              width={panelWidth}
              overlayWidth={renderedPanelOverlayWidth}
              hidden={narrow && !panelSheetShown}
              onResizePanel={setPanelWidth}
              onCommitPanelWidth={commitPanelWidth}
              onClosePanel={closePanel}
            />
          ) : (
          <BotPanel
            messages={currentMessages}
            bot={current}
            width={panelWidth}
            overlayWidth={renderedPanelOverlayWidth}
            hidden={narrow && !panelSheetShown}
            onResizePanel={setPanelWidth}
            onCommitPanelWidth={commitPanelWidth}
            onClosePanel={closePanel}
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
            lookAround={lookAround[current.name]}
            onToggleLookAround={(on) => {
              void window.manta
                .setLookAround(current.name, { on })
                .then((view) =>
                  setLookAround((prev) => ({ ...prev, [current.name]: view }))
                )
                .catch(() => undefined)
            }}
            onLookNow={() => void handleLookNow(current.name)}
            onStartSuggestion={(suggestionId) =>
              void handleStartSuggestion(current.name, suggestionId)
            }
            onDismissSuggestion={(suggestionId) =>
              void handleDismissSuggestion(current.name, suggestionId)
            }
            onMarkUpNextSeen={() => void handleMarkUpNextSeen(current.name)}
            upNextRevealNonce={
              upNextReveal?.bot === current.name ? upNextReveal.nonce : 0
            }
            onOpenSettingsPage={(page) => openBotSettings(current.name, page)}
            onOpenProjectSettings={() => {
              setSettingsPage('projects')
              setView('settings')
            }}
            onOpenAllAutomations={() => {
              setView('automations')
            }}
            onNewAutomation={() => {
              draftStore.set(
                botDraftKey(current.name, 'main'),
                translate('次の内容のオートメーションを設定してください： ')
              )
            }}
            requestedItem={requestedItem?.bot === current.name ? requestedItem.uid : null}
            onItemOpened={() => setRequestedItem(null)}
            itemsSurface={items[current.name]}
            allBots={bots}
            onItemsSurface={(botName, surface) =>
              setItems((prev) => ({ ...prev, [botName]: surface }))
            }
            onTogglePaused={() => void handleTogglePaused()}
            onCopyPath={() => void handleCopyBotPath(current)}
            chats={treeChats(current.name)}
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
                .catch(error => toast.error(error instanceof Error ? error.message : String(error)))
            }}
          />
          )
        )}
      </div>
      {view === 'chat' && current && (
        <UsageStrip
          bot={current}
          accountLabel={accountLabel(current.agent, current.account)}
          showAntigravityClaudeGptPool={showAntigravityClaudeGptPool}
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
        <DialogContent className="group-dialog sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{translate('グループを作成')}</DialogTitle>
            <DialogDescription>
              {translate('メンバー全員が同じ部屋で話します。各 Bot は自分のセッションとアカウントで応答します。')}</DialogDescription>
          </DialogHeader>
          {(() => {
            // One dialog for create and edit (batch BN-5, cluster C
            // §5; Orca's BotGroupDialog): the face cluster previews
            // the room beside the name, a suggestion from the picked
            // names waits behind Tab, and the pick rows share the
            // members dialog's anatomy.
            const pickedBots = groupMembers
              .map((id) => bots.find((bot) => bot.id === id))
              .filter((bot): bot is BotSummary => bot !== undefined)
            const suggestionShape =
              groupName.trim() === ''
                ? botGroupNameSuggestion(pickedBots.map((bot) => bot.name))
                : null
            const suggestion =
              suggestionShape === null
                ? null
                : suggestionShape.key === 'suggestTwo'
                  ? translate('{a} と {b}', suggestionShape.values)
                  : suggestionShape.key === 'suggestThree'
                    ? translate('{a}、{b} と {c}', suggestionShape.values)
                    : translate('{a}、{b} と他 {count} 件', suggestionShape.values)
            const missing =
              groupName.trim() === ''
                ? translate('名前を入力してください')
                : groupMembers.length < 2
                  ? translate('Bot を2つ以上選んでください')
                  : null
            const shownGroupBots = groupQuery.trim()
              ? bots.filter((bot) =>
                  bot.name.toLowerCase().includes(groupQuery.trim().toLowerCase())
                )
              : bots
            return (
              <>
                <div className="flex h-32 items-center justify-center">
                  <GroupFaces
                    members={pickedBots}
                    size={96}
                    avatarSrcFor={avatarSrcFor}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="group-name" className="sr-only">
                    {translate('名前')}
                  </Label>
                  <Input
                    id="group-name"
                    value={groupName}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                    onChange={(e) => setGroupName(e.target.value)}
                    onKeyDown={(event) => {
                      // Tab takes the suggestion (Orca's
                      // takeSuggestionOnTab: no shift, a suggestion
                      // present).
                      if (
                        event.key === 'Tab' &&
                        !event.shiftKey &&
                        suggestion !== null
                      ) {
                        event.preventDefault()
                        setGroupName(suggestion.slice(0, BOT_GROUP_NAME_MAX_LENGTH))
                      }
                    }}
                    placeholder={translate('グループ名を入力')}
                  />
                  {suggestion !== null && (
                    <button
                      type="button"
                      className="self-start rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() =>
                        setGroupName(suggestion.slice(0, BOT_GROUP_NAME_MAX_LENGTH))
                      }
                    >
                      {translate('候補:')} {suggestion}
                    </button>
                  )}
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <Label id="group-create-members-label">
                      {translate('メンバー')}
                    </Label>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {groupMembers.length > 0
                        ? translate('{count} 件選択中', { count: groupMembers.length })
                        : null}
                    </span>
                  </div>
                  {(bots.length > BOT_GROUP_FILTER_FROM || groupFilterUsed) && (
                    <Input
                      value={groupQuery}
                      onChange={(event) => {
                        setGroupQuery(event.target.value)
                        setGroupFilterUsed(true)
                      }}
                      placeholder={translate('ボットを検索')}
                      aria-label={translate('ボットを検索')}
                      className="h-8 text-[13px]"
                    />
                  )}
                  <div
                    role="group"
                    aria-labelledby="group-create-members-label"
                    className="scrollbar-sleek flex max-h-64 flex-col gap-0.5 overflow-y-auto"
                  >
                    {shownGroupBots.map((bot) => {
                      const on = groupMembers.includes(bot.id)
                      return (
                        <button
                          key={bot.id}
                          type="button"
                          aria-pressed={on}
                          disabled={groupCreating}
                          onClick={() =>
                            setGroupMembers((prev) =>
                              prev.includes(bot.id)
                                ? prev.filter((id) => id !== bot.id)
                                : [...prev, bot.id]
                            )
                          }
                          className={cn(
                            'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
                            on ? 'bg-accent' : 'hover:bg-accent/50'
                          )}
                        >
                          <BotAvatar
                            name={bot.name}
                            avatar={bot.avatar}
                            uploadSrc={avatarSrcFor(bot)}
                            color={bot.avatarColor}
                            className="size-8 rounded-lg text-xs"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] text-foreground">
                              {bot.name}
                            </span>
                            {bot.purpose && (
                              <span className="block truncate text-xs text-muted-foreground">
                                {bot.purpose}
                              </span>
                            )}
                          </span>
                          {on && <Check className="size-4 shrink-0 text-primary" />}
                        </button>
                      )
                    })}
                  </div>
                  {missing !== null && (
                    <p className="text-xs text-muted-foreground">{missing}</p>
                  )}
                  {groupError && (
                    <p className="text-[13px] text-destructive" role="alert">
                      {groupError}
                    </p>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="ghost" onClick={() => setGroupDialogOpen(false)}>
                    {translate('キャンセル')}</Button>
                  <Button
                    disabled={groupCreating || missing !== null}
                    onClick={() => {
                      void (async () => {
                        setGroupCreating(true)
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
                        } finally {
                          setGroupCreating(false)
                        }
                      })()
                    }}
                  >
                    {translate('作成')}</Button>
                </DialogFooter>
              </>
            )
          })()}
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
        <DialogContent size="form" className="max-h-[90vh] overflow-y-auto">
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
          <ImeInput
            ref={createNameRef}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              if (nameInvalid) setNameInvalid(false)
            }}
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
                return
              }
              // Enter moves to the purpose (Orca's name field), and
              // ⌘↩ submits from either field (batch BN-3).
              if (e.key === 'Enter' && !isImeCompositionKeyDown(e)) {
                e.preventDefault()
                if ((e.metaKey || e.ctrlKey) && createMode === 'create') {
                  void handleCreate()
                } else {
                  createPurposeRef.current?.focus()
                }
              }
            }}
            maxLength={64}
            placeholder={translate('名前')}
            aria-label={translate('ボット名')}
            aria-invalid={nameInvalid || undefined}
            className="w-full bg-transparent text-xl font-semibold outline-none placeholder:text-muted-foreground/60"
          />
          {nameInvalid && (
            <p role="alert" className="text-xs text-destructive">
              {translate('名前を入力してください')}
            </p>
          )}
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
              ref={createPurposeRef}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              onKeyDown={(e) => {
                // ⌘↩ submits from the purpose too (batch BN-3).
                if (
                  e.key === 'Enter' &&
                  (e.metaKey || e.ctrlKey) &&
                  !isImeCompositionKeyDown(e) &&
                  createMode === 'create'
                ) {
                  e.preventDefault()
                  void handleCreate()
                }
              }}
              maxLength={1000}
              placeholder={translate('この Bot が何をするか一文で（SOUL.md の種になります）')}
              rows={3}
              className="resize-none"
            />
            {purpose.length >= 800 && (
              <span className="self-end text-xs tabular-nums text-muted-foreground">
                {purpose.length} / 1000
              </span>
            )}
          </div>
          {createMode === 'create' && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-foreground">{translate('プロジェクト')}</span>
              <FormSelect
                value={createProjectRef}
                onValueChange={setCreateProjectRef}
                placeholder={translate('登録済みのプロジェクトから選ぶ（任意）')}
                options={[
                  { value: '', label: translate('なし') },
                  ...hostProjects.map((project) => ({
                    value: project.name,
                    label: project.displayName ?? project.name
                  }))
                ]}
              />
              <div className="flex items-center gap-2">
                <Input
                  value={createProjectPath}
                  onChange={(e) => setCreateProjectPath(e.target.value)}
                  placeholder={translate('新しいプロジェクトのフォルダー（任意）')}
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => {
                    void window.manta.pickFolder().then((path) => {
                      if (path) setCreateProjectPath(path)
                    })
                  }}
                >
                  {translate('フォルダーを選ぶ')}
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-foreground">{translate('エージェント')}</span>
            <CreateAgentLaunchPicker
              agents={AGENT_KINDS.filter((kind) => !disabledAgents.includes(kind))}
              agent={agent}
              defaultAgent={createDefaultAgent}
              model={createModel}
              effort={createEffort}
              models={createModelRows}
              effortOptions={createEffortOptions}
              permissionMode={creationPermission}
              chatPermission={chatPermission}
              chatPermissionLoaded={chatPermissionLoaded}
              onAgent={(next) => {
                if (next !== agent) {
                  setCreateGoMode('ask')
                  setAccountChoice(NEW_ACCOUNT)
                  setCreateModel('')
                }
                setAgent(next)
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
              onModel={setCreateModel}
              onEffort={setCreateEffort}
              onPermission={choice => {
                if (agent === 'opencode-go') setCreateGoMode(choice)
                else setPermissionMode(choice)
              }}
              onChatDefault={() => {
                if (agent !== createDefaultAgent) {
                  setAgent(createDefaultAgent)
                  setAccountChoice(NEW_ACCOUNT)
                }
                setCreateModel('')
                setCreateEffort('')
                setPermissionMode('own')
                setCreateGoMode('ask')
              }}
            />
            {agent === 'opencode-go' && createGoMode === 'workspace' && (
              <p className="text-xs">{permissionModeDescriptions().workspace}</p>
            )}
            {agent === 'opencode-go' && createGoMode === 'full-access' && (
              <p role="alert" className="text-xs text-destructive">{goFullWarning()} {translate('OpenCode Go の設定はホームだけに適用されます。派生ワーカー、別会話、定期実行は Ask です。')}</p>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              {translate('推論の深さです。あとから Bot の設定や会話のチップでも変えられます。')}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-foreground">{translate('アカウント')}</span>
            <FormSelect
              className="w-full"
              value={effectiveAccountChoice}
              onValueChange={value => {
                setCreateGoMode('ask')
                setAccountChoice(value)
              }}
              options={[
                ...(agent === 'opencode-go' ? [systemGoOption] : []),
                ...agentAccounts.map((account) => ({
                  value: account.name,
                  label: `${account.displayName ?? account.name}${account.loginStatus.loggedIn ? translate('（ログイン済み）') : translate('（未ログイン）')}`
                })),
                agent === 'opencode-go'
                  ? { value: GO_CREATE, label: translate('新しい専用アカウント') }
                  : { value: NEW_ACCOUNT, label: translate('新規ログイン') }
              ]}
            />
            {agent === 'opencode-go' && (
              <p className="text-xs text-muted-foreground">{translate('通常の OpenCode は端末の既存ログインを共有します。専用アカウントは別の保存先を使います。')}</p>
            )}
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
                creating ||
                (createMode === 'import' &&
                  (!selectedImport || Boolean(selectedImport.candidate.importedAs)))
              }
            >
              {creating && <Loader2 className="size-3.5 animate-spin" />}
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
      <Dialog
        open={rewindConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setRewindConfirm(null)
        }}
      >
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>{translate('ここに巻き戻しますか?')}</DialogTitle>
            <DialogDescription>
              {translate('このメッセージとそれ以降をすべて破棄しますか? メッセージは入力欄に戻り、編集して再送信できます。ディスク上のファイルの変更は保持されます。')}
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
              onClick={() => handleRewindConfirmed()}
            >
              {translate('巻き戻す')}
            </Button>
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
      <ProjectImportDialog
        open={projectImportOpen}
        onOpenChange={setProjectImportOpen}
        onImported={(names) => void handleProjectsImported(names)}
      />
      {/* Issue #90: the toasts follow the app appearance, as Orca's
          components/ui/sonner.tsx does — the theme setting rides on
          the Toaster (Sonner's 'light' default kept every toast white
          in dark mode), and the --normal-* variables paint the notice
          surface / text / edge from the --notice-* tokens the
          stylesheet resolves for the active palette. */}
      <Toaster
        theme={hostAppearance?.theme ?? 'system'}
        position="bottom-right"
        className="toaster group"
        style={
          {
            '--normal-bg': 'var(--notice-surface)',
            '--normal-text': 'var(--popover-foreground)',
            '--normal-border': 'var(--notice-border)',
            '--border-radius': 'var(--radius)'
          } as React.CSSProperties
        }
      />
    </div>
    </UsageDisplayContext.Provider>
    </ChatBehaviorChangeContext.Provider>
    </ChatBehaviorContext.Provider>
    </WorkerResumeContext.Provider>
  )
}
