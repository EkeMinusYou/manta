import { type WorkerLimit } from '../shared/worker-limits'
import {
  contextBridge,
  ipcRenderer,
  webFrame,
  webUtils,
  type IpcRendererEvent
} from 'electron'

/** The window's current zoom level, stepped by the zoom bridge methods. */
let zoomLevel = 0
import type { ItemAskAnswerEntry } from '../shared/item-ask'
import type { AccountSummary, CreateAccountInput } from '../main/accounts'
import type { AgentAvailability } from '../main/agents'
import type { AccountIdentity, LoginStatus } from '../main/auth'
import type {
  BotMemoryAuthor,
  BotMemoryFactView,
  BotMemoryHistoryView,
  BotMemoryLine,
  BotMemoryTopicView
} from '../main/bot-memory'
import type { MemoryUpkeepView } from '../main/memory-upkeep'
import type { LookAroundView } from '../main/look-around'
import type { AccountUsage, UsageWindow } from '../main/usage'
import type {
  AgentKind,
  BotImportedFrom,
  BotNotifications,
  BotSummary,
  CreateBotInput,
  PermissionMode,
  ProjectKind,
  ProjectRef,
  WorkerDefinition,
  WorkerDefinitionInput,
  WorkerPlacement
} from '../main/bots'
import type { BotImportCandidate, BotImportSource } from '../main/bot-import'
import type {
  CreateProjectInput,
  ProjectImportResultEntry,
  ProjectSummary,
  UpdateProjectPatch
} from '../main/projects'
import type {
  FolderScanResult,
  RepoScanCandidate,
  RepoScanOptions
} from '../main/project-scan'
import type { BotProposal } from '../main/proposals'
import type { PermissionChoice } from '../main/permission-modes'
import type { ChatAppearance } from '../main/settings'
import type { FailureInfo, FailureKind } from '../main/failures'
import type { JournalMessage } from '../main/journal'
import type { LinkPreviewResult } from '../shared/link-preview'
import type { UpdateSnapshot } from '../shared/update-status'
import type { LoginEvent, LoginTarget } from '../main/login'
import type {
  ScheduleInput,
  SchedulePrecheckResult,
  ScheduleRunRecord,
  ScheduleRunStatus,
  ScheduleSummary,
  ScheduleTrigger
} from '../main/schedules'
import type {
  ApprovalDecision,
  ForkAtTurnResult,
  PermissionRule,
  PlanEntry,
  QuestionAnswers,
  QuestionPrompt,
  QueuedItemView,
  RewindConversationResult,
  SessionAttachment,
  SessionEvent,
  SlashCommandInfo,
  TurnActivity
} from '../main/sessions'
import type { ModelListSource } from '../main/model-resolution'
import type { EffortOption, ModelOption } from '../main/models'
import type { SkillInfo, SkillSurfaceRow } from '../main/skills'
import type { BotSkillProjectView } from '../shared/bot-skill-projects'
import type { AgyAuthSettings, AgyAuthSummary } from '../main/agy-auth'
import type { CliUpdateRunResult, CliUpdateStatus } from '../main/cli-updates'
import type { ComputerAwakeMode } from '../main/keep-awake'
import type { ProjectSecretDeclaration } from '../main/project-env'

/** The ホスト settings page's integration state (batch L, F4/F5). */
export interface HostIntegration {
  computerAwakeMode: ComputerAwakeMode
  cliUpdateChecks: boolean
  keepAwakeActive: boolean
}
import type {
  DecisionGate,
  DispatchStatus,
  DispatchSummary,
  WorkerApprovalPrompt,
  WorkerPrompt,
  WorkerQuestionPrompt,
  WorkerReadResult,
  WorkerSummary
} from '../main/workers'
import type { BotChatSummary } from '../main/chats'
import type {
  BotGroupSummary,
  CreateGroupInput,
  GroupJournalLine
} from '../main/groups'
import type { HostMcpServer, McpServerConfig } from '../main/mcp'
import type {
  AgentHostSettings,
  ChatBehaviorSettings,
  GlobalNotificationSettings,
  HostAppearanceSettings,
  OrchestrationSettings,
  PromptCacheSettings,
  ProxySettings
} from '../main/settings'
import type { LanguageSetting, Locale } from '../shared/locales'
import type { KeybindingActionId, KeybindingOverrides } from '../shared/keybindings'
import type { UsagePercentageDisplay } from '../shared/usage-display'
export type { UsagePercentageDisplay } from '../shared/usage-display'

export type { LanguageSetting, Locale } from '../shared/locales'
import type { BotScheduleListing, BotScheduleRunListing } from '../main/schedules'
import type { WorkerCleanupActivity, WorktreeCleanupReport } from '../main/workers'
import type {
  GoAiReview,
  GoAiReviewInput,
  GoReviewProvider
} from '../main/opencode-review'
import type {
  BotItemAsk,
  BotItemEvent,
  BotItemStatus,
  BotItemView
} from '../main/items'

export type {
  AccountIdentity,
  AccountSummary,
  AccountUsage,
  UsageWindow,
  MemoryUpkeepView,
  LookAroundView,
  AgentAvailability,
  AgentKind,
  ApprovalDecision,
  BotImportCandidate,
  BotImportSource,
  BotImportedFrom,
  BotItemEvent,
  BotItemStatus,
  BotItemView,
  BotMemoryAuthor,
  BotProposal,
  BotMemoryFactView,
  BotMemoryHistoryView,
  BotMemoryLine,
  BotMemoryTopicView,
  BotNotifications,
  BotSummary,
  ChatAppearance,
  CreateAccountInput,
  CreateBotInput,
  DecisionGate,
  DispatchStatus,
  DispatchSummary,
  FailureInfo,
  FailureKind,
  JournalMessage,
  LoginEvent,
  LoginStatus,
  LoginTarget,
  BotChatSummary,
  BotGroupSummary,
  CreateGroupInput,
  GroupJournalLine,
  HostMcpServer,
  McpServerConfig,
  BotSkillProjectView,
  OrchestrationSettings,
  AgentHostSettings,
  BotScheduleListing,
  BotScheduleRunListing,
  ChatBehaviorSettings,
  GlobalNotificationSettings,
  HostAppearanceSettings,
  PromptCacheSettings,
  ProxySettings,
  WorkerCleanupActivity,
  WorktreeCleanupReport,
  SkillSurfaceRow,
  PermissionChoice,
  PermissionMode,
  PermissionRule,
  PlanEntry,
  ProjectKind,
  ProjectRef,
  CreateProjectInput,
  ProjectImportResultEntry,
  ProjectSummary,
  UpdateProjectPatch,
  FolderScanResult,
  RepoScanCandidate,
  RepoScanOptions,
  QuestionAnswers,
  QuestionPrompt,
  QueuedItemView,
  ScheduleInput,
  SchedulePrecheckResult,
  ScheduleRunRecord,
  ScheduleRunStatus,
  ScheduleSummary,
  ScheduleTrigger,
  SessionAttachment,
  SessionEvent,
  SlashCommandInfo,
  TurnActivity,
  EffortOption,
  ModelOption,
  SkillInfo,
  WorkerApprovalPrompt,
  WorkerDefinition,
  WorkerDefinitionInput,
  GoAiReview,
  GoAiReviewInput,
  GoReviewProvider,
  WorkerPlacement,
  WorkerPrompt,
  WorkerQuestionPrompt,
  WorkerReadResult,
  WorkerSummary,
  AgyAuthSettings,
  AgyAuthSummary,
  CliUpdateRunResult,
  CliUpdateStatus,
  ComputerAwakeMode,
  ProjectSecretDeclaration
}

export interface BotMemorySurface {
  facts: BotMemoryFactView[]
  history: BotMemoryHistoryView[]
  /** Topic files under memory/ (G12) and whether the archive file exists. */
  topics: BotMemoryTopicView[]
  archive: boolean
}

/** The items board payload (items.ts): dressed items plus the store's corruption count. */
export interface BotItemsSurface {
  items: BotItemView[]
  corruptCount: number
}

/** One item with its full event history, for the board's detail view. */
export interface BotItemDetail {
  item: BotItemView
  events: BotItemEvent[]
}

export interface ItemsEventPayload {
  botName: string
}

/**
 * Which conversation a composer surface addresses (batch N):
 * absent is the bot's main conversation, `chatId` one of its side
 * chats, `groupId` this bot's thread in that group.
 */
export interface ComposerScope {
  chatId?: string
  groupId?: string
}

export interface SessionEventPayload {
  botName: string
  /**
   * The event, tagged with its conversation when it is not the
   * bot's main one (batch K): `chatId` for a side chat, `groupId`
   * for a group thread the bot is answering in.
   */
  event: SessionEvent & { chatId?: string; groupId?: string }
}

/**
 * Everything the composer needs for one bot (batch F): the model
 * picker's options and the conversation's current choice, the skills
 * picker rows, the agent-advertised slash commands, and whether
 * `/plan` can apply to this conversation.
 */
export interface ComposerCatalog {
  models: ModelOption[]
  modelChoice: string | null
  /**
   * The chosen/stored model is not in the account's live list
   * (batch M): it falls back to the provider default at turn start,
   * and the pickers say so. `using` is the fallback row's label when
   * the list names one.
   */
  modelFallback: { stored: string; using: string | null } | null
  /** Effort levels offered for the effective model (empty = no effort control). */
  efforts: EffortOption[]
  effortChoice: string | null
  effortAvailable: boolean
  /**
   * The Ultracode mode the effective model's surface advertises
   * (batch BN-6), split out of the effort stops: the picker renders
   * it as a toggle beside them, and the effort choice carries its
   * value while it is on. Null when the surface names none.
   */
  ultracode: EffortOption | null
  /**
   * The mode descriptor the effective model advertises (batch
   * BN-6): Claude's fast-mode flag, or Codex's service tiers as a
   * select whose `choice` is the conversation's current tier (null
   * = the default tier). Null when the model names no mode surface.
   */
  mode:
    | { kind: 'fast'; on: boolean }
    | { kind: 'tier'; tiers: EffortOption[]; choice: string | null }
    | null
  skills: SkillInfo[]
  commands: SlashCommandInfo[]
  planAvailable: boolean
  planOn: boolean
}

export interface WorkerEventPayload {
  botName: string
  dispatch: DispatchSummary
}

export interface ScheduleEventPayload {
  botName: string
  schedules: ScheduleSummary[]
}

export interface LookEventPayload {
  botName: string
}

export interface LoginEventPayload {
  account: LoginTarget
  event: LoginEvent
}

export interface WorkerPromptPayload {
  prompt: WorkerPrompt
}

export interface WorkerPromptResolvedPayload {
  botName: string
  requestId: string
}

export interface FocusBotPayload {
  botName: string
}

export interface GroupEventPayload {
  groupId: string
  line: GroupJournalLine
}

export interface GateEventPayload {
  botName: string
  gate: DecisionGate
}

export interface MantaApi {
  version: string
  listBots: () => Promise<BotSummary[]>
  createBot: (input: CreateBotInput) => Promise<BotSummary>
  deleteBot: (botName: string) => Promise<{ archivedTo: string }>
  renameBot: (botName: string, newName: string) => Promise<BotSummary>
  setBotModel: (botName: string, model: string | null) => Promise<BotSummary>
  setBotEffort: (botName: string, effort: string | null) => Promise<BotSummary>
  getSidebarWidth: () => Promise<number>
  setSidebarWidth: (width: number) => Promise<number>
  getPanelWidth: () => Promise<number>
  setPanelWidth: (width: number) => Promise<number>
  // Batch R (settings parity): host agent rows and global settings.
  getAgentSettings: (
    kind: AgentKind
  ) => Promise<{ settings: AgentHostSettings; resolvedPath: string | null }>
  setAgentSettings: (
    kind: AgentKind,
    patch: Partial<AgentHostSettings>
  ) => Promise<{ settings: AgentHostSettings; resolvedPath: string | null }>
  getDefaultAgent: () => Promise<AgentKind | null>
  setDefaultAgent: (kind: AgentKind | null) => Promise<unknown>
  getBotsEnabled: () => Promise<boolean>
  setBotsEnabled: (enabled: boolean) => Promise<boolean>
  getNotificationSettings: () => Promise<GlobalNotificationSettings>
  setNotificationSettings: (
    patch: Partial<GlobalNotificationSettings>
  ) => Promise<GlobalNotificationSettings>
  sendTestNotification: () => Promise<void>
  getChatBehavior: () => Promise<ChatBehaviorSettings>
  setChatBehavior: (patch: Partial<ChatBehaviorSettings>) => Promise<ChatBehaviorSettings>
  /** Batch BN-7: keybinding overrides (Orca's overrides shape). */
  getKeybindings: () => Promise<KeybindingOverrides>
  setKeybindingBindings: (
    actionId: KeybindingActionId,
    bindings: string[] | null
  ) => Promise<KeybindingOverrides>
  getHostAppearance: () => Promise<HostAppearanceSettings>
  setHostAppearance: (
    patch: Partial<HostAppearanceSettings>
  ) => Promise<HostAppearanceSettings>
  /** Batch BL: installed font families for the app font control ([] when unreadable). */
  listFonts: () => Promise<string[]>
  /** Batch S (i18n): the stored language setting + resolved locale. */
  getLanguage: () => Promise<{ language: LanguageSetting; locale: Locale }>
  setLanguage: (
    language: LanguageSetting
  ) => Promise<{ language: LanguageSetting; locale: Locale }>
  onLocaleChanged: (callback: (locale: Locale) => void) => () => void
  /** Batch AQ: the usage percentage display mode (used/remaining). */
  getUsagePercentageDisplay: () => Promise<UsagePercentageDisplay>
  setUsagePercentageDisplay: (
    mode: UsagePercentageDisplay
  ) => Promise<UsagePercentageDisplay>
  /** Whether the bottom strip shows Antigravity's Claude/GPT pool. */
  getShowAntigravityClaudeGptPool: () => Promise<boolean>
  setShowAntigravityClaudeGptPool: (show: boolean) => Promise<boolean>
  getProxySettings: () => Promise<ProxySettings>
  setProxySettings: (patch: Partial<ProxySettings>) => Promise<ProxySettings>
  getPromptCacheSettings: () => Promise<PromptCacheSettings>
  setPromptCacheSettings: (
    patch: Partial<PromptCacheSettings>
  ) => Promise<PromptCacheSettings>
  getHttp1Compatibility: () => Promise<boolean>
  setHttp1Compatibility: (enabled: boolean) => Promise<unknown>
  getIdleStopMinutes: () => Promise<number>
  setIdleStopMinutes: (minutes: number) => Promise<unknown>
  reorderAccounts: (provider: AgentKind, names: string[]) => Promise<string[]>
  setBotIdleStop: (botName: string, minutes: number | null) => Promise<BotSummary>
  setBotIdleCompaction: (botName: string, on: boolean) => Promise<BotSummary>
  setBotAvatarColor: (botName: string, color: string | null) => Promise<BotSummary>
  setBotItemsStaleDays: (botName: string, days: number | 'never') => Promise<BotSummary>
  getBotSoul: (botName: string) => Promise<{ text: string; revisions: number }>
  setBotSoul: (
    botName: string,
    text: string
  ) => Promise<{ text: string; revisions: number }>
  listAllSchedules: () => Promise<BotScheduleListing[]>
  listAllScheduleRuns: () => Promise<BotScheduleRunListing[]>
  cleanupWorkersNow: () => Promise<WorkerCleanupActivity[]>
  listCleanupActivity: () => Promise<WorkerCleanupActivity[]>
  getWorktreeCleanupReport: () => Promise<WorktreeCleanupReport>
  getSessionActivity: (
    botName: string
  ) => Promise<{ lastActivityAt: number | null }>
  exportDiagnostics: () => Promise<string | null>
  openDevTools: () => Promise<void>
  setBotPaused: (botName: string, paused: boolean) => Promise<BotSummary>
  setBotPermissionMode: (botName: string, choice: PermissionChoice) => Promise<BotSummary>
  setSessionPermissionMode: (botName: string, choice: PermissionChoice) => Promise<PermissionMode | undefined>
  clearSessionPermissionMode: (botName: string) => Promise<PermissionMode | undefined>
  getChatPermission: () => Promise<PermissionChoice>
  setChatPermission: (choice: PermissionChoice) => Promise<void>
  getAgentAvailability: (kind: AgentKind) => Promise<AgentAvailability>
  installAgent: (kind: AgentKind) => Promise<AgentAvailability>
  setBotAvatar: (botName: string, avatar: string | null) => Promise<BotSummary>
  pickAvatarSource: (
    botName: string
  ) => Promise<{ dataUrl: string; fileName: string } | null>
  saveBotAvatarUpload: (botName: string, bytes: Uint8Array) => Promise<BotSummary>
  getBotAvatarData: (botName: string) => Promise<string | null>
  setBotOrder: (names: string[]) => Promise<BotSummary[]>
  getChatAppearance: () => Promise<ChatAppearance>
  setChatAppearance: (patch: Partial<ChatAppearance>) => Promise<ChatAppearance>
  setBotNotifications: (
    botName: string,
    patch: Partial<BotNotifications>
  ) => Promise<BotSummary>
  setBotNotificationsMuted: (botName: string, muted: boolean) => Promise<BotSummary>
  kickoffBot: (botName: string) => Promise<void>
  getHistory: (botName: string) => Promise<JournalMessage[]>
  setBotAccount: (botName: string, accountName: string) => Promise<BotSummary>
  startLogin: (botName: string) => Promise<void>
  sendLoginInput: (botName: string, text: string) => Promise<void>
  cancelLogin: (botName: string) => Promise<void>
  checkDefaultOpenCode: () => Promise<{ status: LoginStatus; message: string }>
  listAccounts: () => Promise<AccountSummary[]>
  createAccount: (input: CreateAccountInput) => Promise<AccountSummary>
  deleteAccount: (target: LoginTarget) => Promise<void>
  startAccountLogin: (
    target: LoginTarget,
    options?: { linkOnly?: boolean }
  ) => Promise<void>
  sendAccountLoginInput: (target: LoginTarget, text: string) => Promise<void>
  cancelAccountLogin: (target: LoginTarget) => Promise<void>
  refreshAccountConfig: (target: LoginTarget) => Promise<AccountSummary>
  setAccountDisplayName: (
    target: LoginTarget,
    label: string | null
  ) => Promise<AccountSummary>
  setAgyAuth: (
    target: LoginTarget,
    patch: Partial<AgyAuthSettings>
  ) => Promise<AgyAuthSummary | null>
  setAgyApiKey: (target: LoginTarget, apiKey: string) => Promise<AgyAuthSummary | null>
  clearAgyApiKey: (target: LoginTarget) => Promise<AgyAuthSummary | null>
  checkCliUpdates: () => Promise<CliUpdateStatus[]>
  runCliUpdate: (kind: AgentKind) => Promise<CliUpdateRunResult>
  getHostIntegration: () => Promise<HostIntegration>
  setComputerAwakeMode: (mode: ComputerAwakeMode) => Promise<HostIntegration>
  setCliUpdateChecks: (enabled: boolean) => Promise<HostIntegration>
  sendMessage: (
    botName: string,
    text: string,
    attachments?: SessionAttachment[],
    queue?: boolean
  ) => Promise<void>
  stopTurn: (botName: string) => Promise<void>
  removeQueued: (botName: string, id: string) => Promise<void>
  cancelAutoContinue: (botName: string) => Promise<void>
  resumeAutoContinue: (botName: string, resetsAt: string) => Promise<void>
  continueAfterLimit: (botName: string) => Promise<void>
  steerQueued: (botName: string, id: string) => Promise<void>
  editQueued: (botName: string, id: string, text: string) => Promise<void>
  reorderQueued: (botName: string, ids: string[]) => Promise<void>
  sendAllQueued: (botName: string, ids: string[]) => Promise<void>
  releaseQueue: (botName: string) => Promise<void>
  setSessionModel: (
    botName: string,
    model: string | null,
    scope?: ComposerScope
  ) => Promise<void>
  setSessionEffort: (
    botName: string,
    effort: string | null,
    scope?: ComposerScope
  ) => Promise<void>
  setSessionMode: (
    botName: string,
    choice: string | null,
    scope?: ComposerScope
  ) => Promise<void>
  /** Declare reader interest in a conversation's prompt suggestions (batch BP). */
  setPromptSuggestionInterest: (
    botName: string,
    wanted: boolean,
    scope?: ComposerScope
  ) => Promise<void>
  getComposerCatalog: (
    botName: string,
    scope?: ComposerScope
  ) => Promise<ComposerCatalog>
  /** The bot folder's file paths for the composer's @ references (batch BN-6). */
  listBotFiles: (botName: string) => Promise<string[]>
  pickAttachments: (botName: string) => Promise<SessionAttachment[]>
  /**
   * Resolve a dropped File to its local path (batch Y; Electron's
   * webUtils — the only path a renderer File has). '' when the file
   * has no local path (a virtual/browser file).
   */
  getPathForFile: (file: File) => string
  /** Stage dropped files (already resolved to paths) for a bot. */
  stageAttachments: (botName: string, paths: string[]) => Promise<SessionAttachment[]>
  /** Stage pasted bytes (a clipboard image has no path) for a bot (batch AM). */
  stageAttachmentData: (
    botName: string,
    name: string,
    data: ArrayBuffer
  ) => Promise<SessionAttachment>
  /** Stage a long paste as a "Pasted text" file for a bot (batch AM). */
  stagePastedText: (botName: string, text: string) => Promise<SessionAttachment>
  /** Stage bytes as a host temp file (group-room pastes) (batch AM). */
  stageTempFile: (name: string, data: ArrayBuffer) => Promise<string>
  clearConversation: (botName: string, requireEmptyQueue?: boolean) => Promise<boolean>
  forkConversation: (botName: string) => Promise<boolean>
  /** Rewind a conversation to just before a turn (batch BJ). */
  rewindConversation: (
    botName: string,
    turnId: string,
    chatId?: string
  ) => Promise<RewindConversationResult>
  /** Fork a conversation at a settled turn into a new side chat (batch BJ). */
  forkConversationAt: (
    botName: string,
    turnId: string,
    chatId?: string
  ) => Promise<ForkAtTurnResult>
  compactConversation: (botName: string) => Promise<boolean>
  setPlanMode: (botName: string, on: boolean) => Promise<boolean>
  respondApproval: (
    botName: string,
    requestId: string,
    decision: ApprovalDecision,
    feedback?: string
  ) => Promise<void>
  respondQuestion: (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ) => Promise<void>
  dismissQuestion: (botName: string, requestId: string) => Promise<void>
  getPermissionRules: (botName: string) => Promise<PermissionRule[]>
  revokePermissionRule: (botName: string, index: number) => Promise<PermissionRule[]>
  getBotMemory: (botName: string) => Promise<BotMemorySurface>
  forgetBotMemoryFact: (
    botName: string,
    fact: { line: number; text: string }
  ) => Promise<BotMemorySurface>
  editBotMemoryFact: (
    botName: string,
    fact: { text: string },
    newText: string
  ) => Promise<BotMemorySurface>
  addBotMemoryFact: (botName: string, text: string) => Promise<BotMemorySurface>
  pickFolder: () => Promise<string | null>
  undoBotMemoryHistoryRow: (botName: string, rowId: string) => Promise<BotMemorySurface>
  getMemoryUpkeep: (botName: string) => Promise<MemoryUpkeepView>
  setMemoryUpkeep: (
    botName: string,
    patch: { on?: boolean; every?: 'night' | 'week' }
  ) => Promise<MemoryUpkeepView>
  tidyMemoryNow: (botName: string) => Promise<{
    upkeep: MemoryUpkeepView
    memory: BotMemorySurface
  }>
  getLookAround: (botName: string) => Promise<LookAroundView>
  setLookAround: (
    botName: string,
    patch: {
      on?: boolean
      every?: 'every-4h' | 'every-2h' | 'twice-daily' | 'mornings'
      weekdaysOnly?: boolean
      focus?: string
    }
  ) => Promise<LookAroundView>
  lookNow: (botName: string) => Promise<LookAroundView>
  startSuggestion: (botName: string, suggestionId: string) => Promise<{ ask: string }>
  dismissSuggestion: (botName: string, suggestionId: string) => Promise<LookAroundView>
  markUpNextSeen: (botName: string) => Promise<LookAroundView>
  onLookEvent: (callback: (payload: LookEventPayload) => void) => () => void
  getAccountUsage: (
    provider: AgentKind,
    account: string,
    force?: boolean
  ) => Promise<AccountUsage>
  getModelCatalog: (
    agent: AgentKind,
    account?: string | null
  ) => Promise<{ models: ModelOption[]; efforts: EffortOption[]; source: ModelListSource }>
  listProjects: () => Promise<ProjectSummary[]>
  createProject: (input: CreateProjectInput) => Promise<ProjectSummary>
  suggestProjectSetup: (name: string) => Promise<import('../main/setup-suggestion').SetupSuggestion>
  repoSetup: (name: string) => Promise<import('../main/repo-setup').RepoSetupSummary>
  approveRepoSetup: (name: string, contentHash: string) => Promise<import('../main/repo-setup').RepoSetupSummary>
  revokeRepoSetup: (name: string) => Promise<import('../main/repo-setup').RepoSetupSummary>
  updateProject: (name: string, patch: UpdateProjectPatch) => Promise<ProjectSummary>
  deleteProject: (name: string) => Promise<ProjectSummary[]>
  scanProjectFolder: (
    path: string,
    options?: RepoScanOptions
  ) => Promise<FolderScanResult>
  importProjects: (paths: string[]) => Promise<ProjectImportResultEntry[]>
  setBotBoundProject: (
    botName: string,
    ref: string | null
  ) => Promise<BotSummary>
  setBotBoundProjectGrants: (
    botName: string,
    grants: string[]
  ) => Promise<BotSummary>
  setBotWorkerLimit: (botId: string, key: WorkerLimit, value: number | null) => Promise<void>
  setBotDefaultWorker: (id: string, name: string | null) => Promise<void>
  setBotWorkers: (botName: string, workers: WorkerDefinitionInput[]) => Promise<BotSummary>
  dispatchWorker: (
    botName: string,
    workerName: string,
    task: string
  ) => Promise<DispatchSummary>
  listDispatches: (botName: string) => Promise<DispatchSummary[]>
  dispatchProgress: (
    botName: string,
    id: string,
    action: 'check' | 'stop'
  ) => Promise<DispatchSummary | null>
  discardDispatch: (botName: string, dispatchId: string) => Promise<DispatchSummary>
  homeAuto: (botName: string) => Promise<{
    root?: string; account: string; context: string; enabled: boolean; publicKey: string
  }>
  setHomeAuto: (botName: string, context: string, publicKey: string | null) => Promise<void>
  listWorkers: (botName: string) => Promise<WorkerSummary[]>
  readWorker: (botName: string, workerId: string) => Promise<WorkerReadResult>
  resumeFailedWorker: (botName: string, workerId: string, taskId: string) => Promise<DispatchSummary>
  sendWorkerMessage: (
    botName: string,
    workerId: string,
    text: string
  ) => Promise<{ queued: boolean; task?: DispatchSummary }>
  stopWorker: (botName: string, workerId: string) => Promise<WorkerSummary>
  listWorkerPrompts: (botName: string) => Promise<WorkerPrompt[]>
  respondWorkerApproval: (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
  ) => Promise<void>
  respondWorkerQuestion: (
    botName: string,
    requestId: string,
    answers: QuestionAnswers
  ) => Promise<void>
  dismissWorkerQuestion: (botName: string, requestId: string) => Promise<void>
  listItems: (botName: string) => Promise<BotItemsSurface>
  showItem: (botName: string, uid: string) => Promise<BotItemDetail>
  createItem: (
    botName: string,
    input: {
      title: string
      description?: string
      doneMeans?: string
      status?: BotItemStatus
      forOwner?: boolean
    }
  ) => Promise<BotItemsSurface>
  commentItem: (
    botName: string,
    uid: string,
    text: string,
    attachments?: SessionAttachment[]
  ) => Promise<BotItemsSurface>
  /** A comment image's data URL for the item pane's thumbnails. */
  dictateItemComment: () => Promise<boolean>
  itemAttachmentDataUrl: (botName: string, uid: string, path: string) => Promise<string | null>
  answerItem: (
    botName: string,
    uid: string,
    answers: ItemAskAnswerEntry[]
  ) => Promise<BotItemsSurface>
  markItemsSeen: (botName: string) => Promise<void>
  setItem: (
    botName: string,
    uid: string,
    patch: {
      title?: string
      description?: string | null
      doneMeans?: string | null
      status?: BotItemStatus
      note?: string
      ask?: string | BotItemAsk
    }
  ) => Promise<BotItemsSurface>
  doneItem: (botName: string, uid: string, note?: string) => Promise<BotItemsSurface>
  cancelItem: (botName: string, uid: string, reason: string) => Promise<BotItemsSurface>
  linkItem: (botName: string, uid: string, ref: string) => Promise<BotItemsSurface>
  snoozeItem: (botName: string, uid: string, until: number) => Promise<BotItemsSurface>
  unsnoozeItem: (botName: string, uid: string) => Promise<BotItemsSurface>
  reassignItem: (
    botName: string,
    uid: string,
    target: { kind: 'owner' } | { kind: 'bot'; botId: string },
    note?: string
  ) => Promise<BotItemsSurface>
  listProposals: () => Promise<BotProposal[]>
  createProposalBot: (proposalId: string) => Promise<BotSummary>
  dismissProposal: (proposalId: string) => Promise<BotProposal>
  listBotImportSources: () => Promise<BotImportSource[]>
  requestImportUpdate: (botName: string) => Promise<void>
  listSchedules: (botName: string) => Promise<ScheduleSummary[]>
  setSchedules: (botName: string, schedules: ScheduleInput[]) => Promise<ScheduleSummary[]>
  listScheduleRuns: (botName: string) => Promise<ScheduleRunRecord[]>
  runScheduleNow: (botName: string, scheduleId: string) => Promise<ScheduleSummary[]>
  precheckSchedule: (botName: string, input: ScheduleInput) => Promise<SchedulePrecheckResult>
  cancelScheduleRun: (botName: string, scheduleId: string) => Promise<boolean>
  getThreadHistory: (botName: string, threadId: string) => Promise<JournalMessage[]>
  listChats: (botName: string) => Promise<BotChatSummary[]>
  createChat: (botName: string, title?: string, protectedIds?: string[]) => Promise<{ chatId: string; chats: BotChatSummary[] }>
  renameChat: (
    botName: string,
    chatId: string,
    title: string
  ) => Promise<BotChatSummary[]>
  deleteChat: (botName: string, chatId: string) => Promise<BotChatSummary[]>
  sendChatMessage: (
    botName: string,
    chatId: string,
    text: string,
    attachments?: SessionAttachment[]
  ) => Promise<void>
  stopChatTurn: (botName: string, chatId: string) => Promise<void>
  listGroups: () => Promise<BotGroupSummary[]>
  createGroup: (input: CreateGroupInput) => Promise<BotGroupSummary[]>
  updateGroup: (
    groupId: string,
    patch: Partial<CreateGroupInput>
  ) => Promise<BotGroupSummary[]>
  deleteGroup: (groupId: string) => Promise<BotGroupSummary[]>
  getGroupHistory: (groupId: string) => Promise<GroupJournalLine[]>
  sendGroupMessage: (groupId: string, text: string, sourcePaths?: string[]) => Promise<void>
  onGroupEvent: (callback: (payload: GroupEventPayload) => void) => () => void
  getLinkPreview: (url: string) => Promise<LinkPreviewResult>
  getUpdateStatus: () => Promise<UpdateSnapshot>
  checkForAppUpdate: () => Promise<UpdateSnapshot>
  installAppUpdate: () => Promise<void>
  getUpdateDelayDays: () => Promise<number>
  setUpdateDelayDays: (days: number) => Promise<number>
  pickSoundFile: () => Promise<string | null>
  previewNotificationSound: () => Promise<boolean>
  onUpdateStatus: (callback: (snapshot: UpdateSnapshot) => void) => () => void
  listHostMcpServers: () => Promise<HostMcpServer[]>
  addHostMcpServer: (server: McpServerConfig) => Promise<HostMcpServer[]>
  updateHostMcpServer: (
    id: string,
    server: McpServerConfig
  ) => Promise<HostMcpServer[]>
  setHostMcpServerEnabled: (
    id: string,
    enabled: boolean
  ) => Promise<HostMcpServer[]>
  removeHostMcpServer: (id: string) => Promise<HostMcpServer[]>
  parseMcpPaste: (text: string) => Promise<McpServerConfig[]>
  setBotTools: (
    botName: string,
    tools: McpServerConfig[]
  ) => Promise<BotSummary>
  setBotHostMcpServers: (botName: string, enabled: boolean) => Promise<BotSummary>
  getSkillSurface: (botName: string) => Promise<SkillSurfaceRow[]>
  setSkillEnabled: (
    botName: string,
    skillName: string,
    enabled: boolean
  ) => Promise<SkillSurfaceRow[]>
  setBotDisabledSkills: (
    botName: string,
    disabled: string[]
  ) => Promise<BotSummary>
  getSkillProjectViews: (
    botName: string,
    extraPaths?: string[]
  ) => Promise<BotSkillProjectView[]>
  setBotSkillProjects: (
    botName: string,
    projects: string[]
  ) => Promise<BotSummary>
  listGates: (botName: string) => Promise<DecisionGate[]>
  resolveGate: (
    botName: string,
    gateId: string,
    resolution: string
  ) => Promise<DecisionGate>
  onGateEvent: (callback: (payload: GateEventPayload) => void) => () => void
  getOrchestrationSettings: () => Promise<OrchestrationSettings>
  setOrchestrationSettings: (
    patch: Partial<OrchestrationSettings>
  ) => Promise<OrchestrationSettings>
  onScheduleEvent: (callback: (payload: ScheduleEventPayload) => void) => () => void
  onSessionEvent: (callback: (payload: SessionEventPayload) => void) => () => void
  onLoginEvent: (callback: (payload: LoginEventPayload) => void) => () => void
  onWorkerEvent: (callback: (payload: WorkerEventPayload) => void) => () => void
  onWorkerPrompt: (callback: (payload: WorkerPromptPayload) => void) => () => void
  onWorkerPromptResolved: (
    callback: (payload: WorkerPromptResolvedPayload) => void
  ) => () => void
  onItemsEvent: (callback: (payload: ItemsEventPayload) => void) => () => void
  onProposalsEvent: (callback: () => void) => () => void
  onFocusBot: (callback: (payload: FocusBotPayload) => void) => () => void
  onCloseRequested: (callback: () => void) => () => void
  onFullScreen: (callback: (fullScreen: boolean) => void) => () => void
  confirmClose: () => Promise<void>
  zoomIn: () => Promise<number>
  zoomOut: () => Promise<number>
  zoomReset: () => Promise<number>
}

const api: MantaApi = {
  version: '0.0.1',
  listBots: () => ipcRenderer.invoke('bots:list') as Promise<BotSummary[]>,
  createBot: (input) => ipcRenderer.invoke('bots:create', input) as Promise<BotSummary>,
  deleteBot: (botName) =>
    ipcRenderer.invoke('bots:delete', botName) as Promise<{ archivedTo: string }>,
  renameBot: (botName, newName) =>
    ipcRenderer.invoke('bots:rename', botName, newName) as Promise<BotSummary>,
  setBotModel: (botName, model) =>
    ipcRenderer.invoke('bots:setModel', botName, model) as Promise<BotSummary>,
  setBotEffort: (botName, effort) =>
    ipcRenderer.invoke('bots:setEffort', botName, effort) as Promise<BotSummary>,
  getSidebarWidth: () => ipcRenderer.invoke('app:getSidebarWidth') as Promise<number>,
  setSidebarWidth: (width) =>
    ipcRenderer.invoke('app:setSidebarWidth', width) as Promise<number>,
  getPanelWidth: () => ipcRenderer.invoke('app:getPanelWidth') as Promise<number>,
  setPanelWidth: (width) =>
    ipcRenderer.invoke('app:setPanelWidth', width) as Promise<number>,
  getAgentSettings: (kind) =>
    ipcRenderer.invoke('app:getAgentSettings', kind) as Promise<{
      settings: AgentHostSettings
      resolvedPath: string | null
    }>,
  setAgentSettings: (kind, patch) =>
    ipcRenderer.invoke('app:setAgentSettings', kind, patch) as Promise<{
      settings: AgentHostSettings
      resolvedPath: string | null
    }>,
  getDefaultAgent: () =>
    ipcRenderer.invoke('app:getDefaultAgent') as Promise<AgentKind | null>,
  setDefaultAgent: (kind) => ipcRenderer.invoke('app:setDefaultAgent', kind),
  getBotsEnabled: () => ipcRenderer.invoke('app:getBotsEnabled') as Promise<boolean>,
  setBotsEnabled: (enabled) =>
    ipcRenderer.invoke('app:setBotsEnabled', enabled) as Promise<boolean>,
  getNotificationSettings: () =>
    ipcRenderer.invoke('app:getNotificationSettings') as Promise<GlobalNotificationSettings>,
  setNotificationSettings: (patch) =>
    ipcRenderer.invoke('app:setNotificationSettings', patch) as Promise<GlobalNotificationSettings>,
  sendTestNotification: () =>
    ipcRenderer.invoke('notifications:test') as Promise<void>,
  getChatBehavior: () =>
    ipcRenderer.invoke('app:getChatBehavior') as Promise<ChatBehaviorSettings>,
  setChatBehavior: (patch) =>
    ipcRenderer.invoke('app:setChatBehavior', patch) as Promise<ChatBehaviorSettings>,
  getKeybindings: () =>
    ipcRenderer.invoke('app:getKeybindings') as Promise<KeybindingOverrides>,
  setKeybindingBindings: (actionId, bindings) =>
    ipcRenderer.invoke(
      'app:setKeybindingBindings',
      actionId,
      bindings
    ) as Promise<KeybindingOverrides>,
  getHostAppearance: () =>
    ipcRenderer.invoke('app:getHostAppearance') as Promise<HostAppearanceSettings>,
  setHostAppearance: (patch) =>
    ipcRenderer.invoke('app:setHostAppearance', patch) as Promise<HostAppearanceSettings>,
  listFonts: () => ipcRenderer.invoke('app:listFonts') as Promise<string[]>,
  getLanguage: () =>
    ipcRenderer.invoke('app:getLanguage') as Promise<{
      language: LanguageSetting
      locale: Locale
    }>,
  setLanguage: (language) =>
    ipcRenderer.invoke('app:setLanguage', language) as Promise<{
      language: LanguageSetting
      locale: Locale
    }>,
  onLocaleChanged: (callback) => {
    const handler = (_event: IpcRendererEvent, locale: Locale): void => callback(locale)
    ipcRenderer.on('app:locale-changed', handler)
    return () => ipcRenderer.removeListener('app:locale-changed', handler)
  },
  getUsagePercentageDisplay: () =>
    ipcRenderer.invoke('app:getUsagePercentageDisplay') as Promise<UsagePercentageDisplay>,
  setUsagePercentageDisplay: (mode) =>
    ipcRenderer.invoke(
      'app:setUsagePercentageDisplay',
      mode
    ) as Promise<UsagePercentageDisplay>,
  getShowAntigravityClaudeGptPool: () =>
    ipcRenderer.invoke('app:getShowAntigravityClaudeGptPool') as Promise<boolean>,
  setShowAntigravityClaudeGptPool: (show) =>
    ipcRenderer.invoke(
      'app:setShowAntigravityClaudeGptPool',
      show
    ) as Promise<boolean>,
  getProxySettings: () =>
    ipcRenderer.invoke('app:getProxySettings') as Promise<ProxySettings>,
  setProxySettings: (patch) =>
    ipcRenderer.invoke('app:setProxySettings', patch) as Promise<ProxySettings>,
  getPromptCacheSettings: () =>
    ipcRenderer.invoke('app:getPromptCacheSettings') as Promise<PromptCacheSettings>,
  setPromptCacheSettings: (patch) =>
    ipcRenderer.invoke('app:setPromptCacheSettings', patch) as Promise<PromptCacheSettings>,
  getHttp1Compatibility: () =>
    ipcRenderer.invoke('app:getHttp1Compatibility') as Promise<boolean>,
  setHttp1Compatibility: (enabled) =>
    ipcRenderer.invoke('app:setHttp1Compatibility', enabled),
  getIdleStopMinutes: () =>
    ipcRenderer.invoke('app:getIdleStopMinutes') as Promise<number>,
  setIdleStopMinutes: (minutes) =>
    ipcRenderer.invoke('app:setIdleStopMinutes', minutes),
  reorderAccounts: (provider, names) =>
    ipcRenderer.invoke('accounts:reorder', provider, names) as Promise<string[]>,
  setBotIdleStop: (botName, minutes) =>
    ipcRenderer.invoke('bots:setIdleStop', botName, minutes) as Promise<BotSummary>,
  setBotIdleCompaction: (botName, on) =>
    ipcRenderer.invoke('bots:setIdleCompaction', botName, on) as Promise<BotSummary>,
  setBotAvatarColor: (botName, color) =>
    ipcRenderer.invoke('bots:setAvatarColor', botName, color) as Promise<BotSummary>,
  setBotItemsStaleDays: (botName, days) =>
    ipcRenderer.invoke('bots:setItemsStaleDays', botName, days) as Promise<BotSummary>,
  getBotSoul: (botName) =>
    ipcRenderer.invoke('bots:getSoul', botName) as Promise<{
      text: string
      revisions: number
    }>,
  setBotSoul: (botName, text) =>
    ipcRenderer.invoke('bots:setSoul', botName, text) as Promise<{
      text: string
      revisions: number
    }>,
  listAllSchedules: () =>
    ipcRenderer.invoke('schedules:listAll') as Promise<BotScheduleListing[]>,
  listAllScheduleRuns: () =>
    ipcRenderer.invoke('schedules:listAllRuns') as Promise<BotScheduleRunListing[]>,
  cleanupWorkersNow: () =>
    ipcRenderer.invoke('workers:cleanupNow') as Promise<WorkerCleanupActivity[]>,
  listCleanupActivity: () =>
    ipcRenderer.invoke('workers:cleanupActivity') as Promise<WorkerCleanupActivity[]>,
  getWorktreeCleanupReport: () =>
    ipcRenderer.invoke('workers:cleanupReport') as Promise<WorktreeCleanupReport>,
  getSessionActivity: (botName) =>
    ipcRenderer.invoke('session:activity', botName) as Promise<{
      lastActivityAt: number | null
    }>,
  exportDiagnostics: () =>
    ipcRenderer.invoke('app:exportDiagnostics') as Promise<string | null>,
  openDevTools: () => ipcRenderer.invoke('app:openDevTools') as Promise<void>,
  setBotPaused: (botName, paused) =>
    ipcRenderer.invoke('bots:setPaused', botName, paused) as Promise<BotSummary>,
  setBotPermissionMode: (botName, choice) =>
    ipcRenderer.invoke('bots:setPermissionMode', botName, choice) as Promise<BotSummary>,
  setSessionPermissionMode: (botName, choice) =>
    ipcRenderer.invoke('session:setPermissionMode', botName, choice) as Promise<PermissionMode | undefined>,
  clearSessionPermissionMode: (botName) =>
    ipcRenderer.invoke('session:clearPermissionMode', botName) as Promise<PermissionMode | undefined>,
  getChatPermission: () =>
    ipcRenderer.invoke('app:getChatPermission') as Promise<PermissionChoice>,
  setChatPermission: (choice) =>
    ipcRenderer.invoke('app:setChatPermission', choice) as Promise<void>,
  getAgentAvailability: (kind) =>
    ipcRenderer.invoke('agents:availability', kind) as Promise<AgentAvailability>,
  installAgent: (kind) =>
    ipcRenderer.invoke('agents:install', kind) as Promise<AgentAvailability>,
  setBotAvatar: (botName, avatar) =>
    ipcRenderer.invoke('bots:setAvatar', botName, avatar) as Promise<BotSummary>,
  pickAvatarSource: (botName) =>
    ipcRenderer.invoke('bots:pickAvatarSource', botName) as Promise<{
      dataUrl: string
      fileName: string
    } | null>,
  saveBotAvatarUpload: (botName, bytes) =>
    ipcRenderer.invoke('bots:saveAvatarUpload', botName, bytes) as Promise<BotSummary>,
  getBotAvatarData: (botName) =>
    ipcRenderer.invoke('bots:avatarData', botName) as Promise<string | null>,
  setBotOrder: (names) =>
    ipcRenderer.invoke('bots:setOrder', names) as Promise<BotSummary[]>,
  getChatAppearance: () =>
    ipcRenderer.invoke('app:getAppearance') as Promise<ChatAppearance>,
  setChatAppearance: (patch) =>
    ipcRenderer.invoke('app:setAppearance', patch) as Promise<ChatAppearance>,
  setBotNotifications: (botName, patch) =>
    ipcRenderer.invoke('bots:setNotifications', botName, patch) as Promise<BotSummary>,
  setBotNotificationsMuted: (botName, muted) =>
    ipcRenderer.invoke('bots:setNotificationsMuted', botName, muted) as Promise<BotSummary>,
  kickoffBot: (botName) => ipcRenderer.invoke('bots:kickoff', botName) as Promise<void>,
  getHistory: (botName) =>
    ipcRenderer.invoke('bots:history', botName) as Promise<JournalMessage[]>,
  setBotAccount: (botName, accountName) =>
    ipcRenderer.invoke('bots:setAccount', botName, accountName) as Promise<BotSummary>,
  startLogin: (botName) => ipcRenderer.invoke('bots:login', botName) as Promise<void>,
  sendLoginInput: (botName, text) =>
    ipcRenderer.invoke('bots:loginInput', botName, text) as Promise<void>,
  cancelLogin: (botName) => ipcRenderer.invoke('bots:loginCancel', botName) as Promise<void>,
  checkDefaultOpenCode: () => ipcRenderer.invoke('accounts:defaultOpenCode'),
  listAccounts: () => ipcRenderer.invoke('accounts:list') as Promise<AccountSummary[]>,
  createAccount: (input) =>
    ipcRenderer.invoke('accounts:create', input) as Promise<AccountSummary>,
  deleteAccount: (target) =>
    ipcRenderer.invoke('accounts:delete', target) as Promise<void>,
  startAccountLogin: (target, options) =>
    ipcRenderer.invoke('accounts:login', target, options) as Promise<void>,
  sendAccountLoginInput: (target, text) =>
    ipcRenderer.invoke('accounts:loginInput', target, text) as Promise<void>,
  cancelAccountLogin: (target) =>
    ipcRenderer.invoke('accounts:loginCancel', target) as Promise<void>,
  refreshAccountConfig: (target) =>
    ipcRenderer.invoke('accounts:refreshConfig', target) as Promise<AccountSummary>,
  setAccountDisplayName: (target, label) =>
    ipcRenderer.invoke('accounts:setDisplayName', target, label) as Promise<AccountSummary>,
  setAgyAuth: (target, patch) =>
    ipcRenderer.invoke('accounts:setAgyAuth', target, patch) as Promise<AgyAuthSummary | null>,
  setAgyApiKey: (target, apiKey) =>
    ipcRenderer.invoke('accounts:setAgyApiKey', target, apiKey) as Promise<AgyAuthSummary | null>,
  clearAgyApiKey: (target) =>
    ipcRenderer.invoke('accounts:clearAgyApiKey', target) as Promise<AgyAuthSummary | null>,
  checkCliUpdates: () =>
    ipcRenderer.invoke('agents:updateCheck') as Promise<CliUpdateStatus[]>,
  runCliUpdate: (kind) =>
    ipcRenderer.invoke('agents:runUpdate', kind) as Promise<CliUpdateRunResult>,
  getHostIntegration: () =>
    ipcRenderer.invoke('app:getHostIntegration') as Promise<HostIntegration>,
  setComputerAwakeMode: (mode) =>
    ipcRenderer.invoke('app:setComputerAwakeMode', mode) as Promise<HostIntegration>,
  setCliUpdateChecks: (enabled) =>
    ipcRenderer.invoke('app:setCliUpdateChecks', enabled) as Promise<HostIntegration>,
  sendMessage: (botName, text, attachments, queue) =>
    ipcRenderer.invoke('session:send', botName, text, attachments, queue) as Promise<void>,
  stopTurn: (botName) => ipcRenderer.invoke('session:stop', botName) as Promise<void>,
  removeQueued: (botName, id) =>
    ipcRenderer.invoke('session:removeQueued', botName, id) as Promise<void>,
  cancelAutoContinue: (botName) =>
    ipcRenderer.invoke('session:cancelAutoContinue', botName) as Promise<void>,
  resumeAutoContinue: (botName, resetsAt) =>
    ipcRenderer.invoke('session:resumeAutoContinue', botName, resetsAt) as Promise<void>,
  continueAfterLimit: (botName) =>
    ipcRenderer.invoke('session:continueAfterLimit', botName) as Promise<void>,
  steerQueued: (botName, id) =>
    ipcRenderer.invoke('session:steerQueued', botName, id) as Promise<void>,
  editQueued: (botName, id, text) =>
    ipcRenderer.invoke('session:editQueued', botName, id, text) as Promise<void>,
  reorderQueued: (botName, ids) =>
    ipcRenderer.invoke('session:reorderQueued', botName, ids) as Promise<void>,
  sendAllQueued: (botName, ids) =>
    ipcRenderer.invoke('session:sendAllQueued', botName, ids) as Promise<void>,
  releaseQueue: (botName) =>
    ipcRenderer.invoke('session:releaseQueue', botName) as Promise<void>,
  setSessionModel: (botName, model, scope) =>
    ipcRenderer.invoke('session:setModel', botName, model, scope ?? null) as Promise<void>,
  setSessionEffort: (botName, effort, scope) =>
    ipcRenderer.invoke('session:setEffort', botName, effort, scope ?? null) as Promise<void>,
  setSessionMode: (botName, choice, scope) =>
    ipcRenderer.invoke('session:setMode', botName, choice, scope ?? null) as Promise<void>,
  setPromptSuggestionInterest: (botName, wanted, scope) =>
    ipcRenderer.invoke(
      'session:setPromptSuggestionInterest',
      botName,
      wanted,
      scope ?? null
    ) as Promise<void>,
  getComposerCatalog: (botName, scope) =>
    ipcRenderer.invoke(
      'session:composerCatalog',
      botName,
      scope ?? null
    ) as Promise<ComposerCatalog>,
  listBotFiles: (botName) =>
    ipcRenderer.invoke('session:listBotFiles', botName) as Promise<string[]>,
  pickAttachments: (botName) =>
    ipcRenderer.invoke('session:pickAttachments', botName) as Promise<SessionAttachment[]>,
  getPathForFile: (file) => webUtils.getPathForFile(file),
  stageAttachments: (botName, paths) =>
    ipcRenderer.invoke('session:stageAttachments', botName, paths) as Promise<
      SessionAttachment[]
    >,
  stageAttachmentData: (botName, name, data) =>
    ipcRenderer.invoke('session:stageAttachmentData', botName, name, data) as Promise<SessionAttachment>,
  stagePastedText: (botName, text) =>
    ipcRenderer.invoke('session:stagePastedText', botName, text) as Promise<SessionAttachment>,
  stageTempFile: (name, data) =>
    ipcRenderer.invoke('session:stageTempFile', name, data) as Promise<string>,
  clearConversation: (botName, requireEmptyQueue) =>
    ipcRenderer.invoke('session:clearConversation', botName, requireEmptyQueue) as Promise<boolean>,
  forkConversation: (botName) =>
    ipcRenderer.invoke('session:forkConversation', botName) as Promise<boolean>,
  rewindConversation: (botName, turnId, chatId) =>
    ipcRenderer.invoke(
      'session:rewindConversation',
      botName,
      turnId,
      chatId
    ) as Promise<RewindConversationResult>,
  forkConversationAt: (botName, turnId, chatId) =>
    ipcRenderer.invoke(
      'session:forkConversationAt',
      botName,
      turnId,
      chatId
    ) as Promise<ForkAtTurnResult>,
  compactConversation: (botName) =>
    ipcRenderer.invoke('session:compactConversation', botName) as Promise<boolean>,
  setPlanMode: (botName, on) =>
    ipcRenderer.invoke('session:setPlanMode', botName, on) as Promise<boolean>,
  respondApproval: (botName, requestId, decision, feedback) =>
    ipcRenderer.invoke(
      'session:approval',
      botName,
      requestId,
      decision,
      feedback
    ) as Promise<void>,
  respondQuestion: (botName, requestId, answers) =>
    ipcRenderer.invoke('session:question', botName, requestId, answers) as Promise<void>,
  dismissQuestion: (botName, requestId) =>
    ipcRenderer.invoke('session:dismissQuestion', botName, requestId) as Promise<void>,
  getPermissionRules: (botName) =>
    ipcRenderer.invoke('bots:permissionRules', botName) as Promise<PermissionRule[]>,
  revokePermissionRule: (botName, index) =>
    ipcRenderer.invoke('bots:revokePermissionRule', botName, index) as Promise<
      PermissionRule[]
    >,
  getBotMemory: (botName) =>
    ipcRenderer.invoke('bots:memory', botName) as Promise<BotMemorySurface>,
  forgetBotMemoryFact: (botName, fact) =>
    ipcRenderer.invoke('bots:memoryForget', botName, fact) as Promise<BotMemorySurface>,
  editBotMemoryFact: (botName, fact, newText) =>
    ipcRenderer.invoke('bots:memoryEdit', botName, fact, newText) as Promise<BotMemorySurface>,
  addBotMemoryFact: (botName, text) =>
    ipcRenderer.invoke('bots:memoryAdd', botName, text) as Promise<BotMemorySurface>,
  pickFolder: () => ipcRenderer.invoke('app:pickFolder') as Promise<string | null>,
  undoBotMemoryHistoryRow: (botName, rowId) =>
    ipcRenderer.invoke('bots:memoryUndo', botName, rowId) as Promise<BotMemorySurface>,
  getMemoryUpkeep: (botName) =>
    ipcRenderer.invoke('bots:memoryUpkeep', botName) as Promise<MemoryUpkeepView>,
  setMemoryUpkeep: (botName, patch) =>
    ipcRenderer.invoke('bots:setMemoryUpkeep', botName, patch) as Promise<MemoryUpkeepView>,
  tidyMemoryNow: (botName) =>
    ipcRenderer.invoke('bots:tidyNowMemory', botName) as Promise<{
      upkeep: MemoryUpkeepView
      memory: BotMemorySurface
    }>,
  getLookAround: (botName) =>
    ipcRenderer.invoke('bots:lookAround', botName) as Promise<LookAroundView>,
  setLookAround: (botName, patch) =>
    ipcRenderer.invoke('bots:setLookAround', botName, patch) as Promise<LookAroundView>,
  lookNow: (botName) =>
    ipcRenderer.invoke('bots:lookNow', botName) as Promise<LookAroundView>,
  startSuggestion: (botName, suggestionId) =>
    ipcRenderer.invoke('bots:startSuggestion', botName, suggestionId) as Promise<{ ask: string }>,
  dismissSuggestion: (botName, suggestionId) =>
    ipcRenderer.invoke('bots:dismissSuggestion', botName, suggestionId) as Promise<LookAroundView>,
  markUpNextSeen: (botName) =>
    ipcRenderer.invoke('bots:markUpNextSeen', botName) as Promise<LookAroundView>,
  onLookEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: LookEventPayload): void =>
      callback(payload)
    ipcRenderer.on('look:event', handler)
    return () => ipcRenderer.removeListener('look:event', handler)
  },
  getAccountUsage: (provider, account, force) =>
    ipcRenderer.invoke('accounts:usage', provider, account, force) as Promise<AccountUsage>,
  getModelCatalog: (agent, account) =>
    ipcRenderer.invoke('bots:modelCatalog', agent, account ?? null) as Promise<{
      source: ModelListSource
      models: ModelOption[]
      efforts: EffortOption[]
    }>,
  listProjects: () =>
    ipcRenderer.invoke('projects:list') as Promise<ProjectSummary[]>,
  createProject: (input) =>
    ipcRenderer.invoke('projects:create', input) as Promise<ProjectSummary>,
  suggestProjectSetup: (name) => ipcRenderer.invoke('projects:suggestSetup', name),
  repoSetup: (name) => ipcRenderer.invoke('projects:repoSetup', name),
  approveRepoSetup: (name, contentHash) => ipcRenderer.invoke('projects:approveRepoSetup', name, contentHash),
  revokeRepoSetup: (name) => ipcRenderer.invoke('projects:revokeRepoSetup', name),
  updateProject: (name, patch) =>
    ipcRenderer.invoke('projects:update', name, patch) as Promise<ProjectSummary>,
  deleteProject: (name) =>
    ipcRenderer.invoke('projects:delete', name) as Promise<ProjectSummary[]>,
  scanProjectFolder: (path, options) =>
    ipcRenderer.invoke('projects:scanFolder', path, options) as Promise<FolderScanResult>,
  importProjects: (paths) =>
    ipcRenderer.invoke('projects:import', paths) as Promise<ProjectImportResultEntry[]>,
  setBotBoundProject: (botName, ref) =>
    ipcRenderer.invoke('bots:setBoundProject', botName, ref) as Promise<BotSummary>,
  setBotBoundProjectGrants: (botName, grants) =>
    ipcRenderer.invoke('bots:setBoundProjectGrants', botName, grants) as Promise<BotSummary>,
  setBotWorkerLimit: (botId, key, value) =>
    ipcRenderer.invoke('bots:setWorkerLimit', botId, key, value) as Promise<void>,
  setBotDefaultWorker: (id, name) =>
    ipcRenderer.invoke('bots:setDefaultWorker', id, name) as Promise<void>,
  setBotWorkers: (botName, workers) =>
    ipcRenderer.invoke('bots:setWorkers', botName, workers) as Promise<BotSummary>,
  dispatchWorker: (botName, workerName, task) =>
    ipcRenderer.invoke(
      'workers:dispatch',
      botName,
      workerName,
      task
    ) as Promise<DispatchSummary>,
  listDispatches: (botName) =>
    ipcRenderer.invoke('workers:list', botName) as Promise<DispatchSummary[]>,
  dispatchProgress: (botName, id, action) =>
    ipcRenderer.invoke('workers:progress', botName, id, action) as Promise<DispatchSummary | null>,
  discardDispatch: (botName, dispatchId) =>
    ipcRenderer.invoke('workers:discard', botName, dispatchId) as Promise<DispatchSummary>,
  homeAuto: (botName) => ipcRenderer.invoke('session:homeAuto', botName),
  setHomeAuto: (botName, context, key) => {
    if (!navigator.userActivation.isActive) return Promise.reject(new Error('Owner action required.'))
    return ipcRenderer.invoke('session:setHomeAuto', botName, context, key)
  },
  listWorkers: (botName) =>
    ipcRenderer.invoke('workers:listWorkers', botName) as Promise<WorkerSummary[]>,
  readWorker: (botName, workerId) =>
    ipcRenderer.invoke('workers:read', botName, workerId) as Promise<WorkerReadResult>,
  resumeFailedWorker: (botName, workerId, taskId) =>
    ipcRenderer.invoke('workers:resumeFailed', botName, workerId, taskId),
  sendWorkerMessage: (botName, workerId, text) =>
    ipcRenderer.invoke('workers:sendMessage', botName, workerId, text) as Promise<{
      queued: boolean
      task?: DispatchSummary
    }>,
  stopWorker: (botName, workerId) =>
    ipcRenderer.invoke('workers:stop', botName, workerId) as Promise<WorkerSummary>,
  listWorkerPrompts: (botName) =>
    ipcRenderer.invoke('workers:pendingPrompts', botName) as Promise<WorkerPrompt[]>,
  respondWorkerApproval: (botName, requestId, decision) =>
    ipcRenderer.invoke(
      'workers:respondApproval',
      botName,
      requestId,
      decision
    ) as Promise<void>,
  respondWorkerQuestion: (botName, requestId, answers) =>
    ipcRenderer.invoke(
      'workers:respondQuestion',
      botName,
      requestId,
      answers
    ) as Promise<void>,
  dismissWorkerQuestion: (botName, requestId) =>
    ipcRenderer.invoke('workers:dismissQuestion', botName, requestId) as Promise<void>,
  listItems: (botName) =>
    ipcRenderer.invoke('items:list', botName) as Promise<BotItemsSurface>,
  showItem: (botName, uid) =>
    ipcRenderer.invoke('items:show', botName, uid) as Promise<BotItemDetail>,
  createItem: (botName, input) =>
    ipcRenderer.invoke('items:create', botName, input) as Promise<BotItemsSurface>,
  commentItem: (botName, uid, text, attachments) =>
    ipcRenderer.invoke(
      'items:comment',
      botName,
      uid,
      text,
      attachments
    ) as Promise<BotItemsSurface>,
  dictateItemComment: () => ipcRenderer.invoke('items:dictate') as Promise<boolean>,
  itemAttachmentDataUrl: (botName, uid, path) =>
    ipcRenderer.invoke('items:attachmentDataUrl', botName, uid, path) as Promise<string | null>,
  answerItem: (botName, uid, answers) =>
    ipcRenderer.invoke('items:answer', botName, uid, answers) as Promise<BotItemsSurface>,
  markItemsSeen: (botName) =>
    ipcRenderer.invoke('items:markSeen', botName) as Promise<void>,
  setItem: (botName, uid, patch) =>
    ipcRenderer.invoke('items:set', botName, uid, patch) as Promise<BotItemsSurface>,
  doneItem: (botName, uid, note) =>
    ipcRenderer.invoke('items:done', botName, uid, note) as Promise<BotItemsSurface>,
  cancelItem: (botName, uid, reason) =>
    ipcRenderer.invoke('items:cancel', botName, uid, reason) as Promise<BotItemsSurface>,
  linkItem: (botName, uid, ref) =>
    ipcRenderer.invoke('items:link', botName, uid, ref) as Promise<BotItemsSurface>,
  snoozeItem: (botName, uid, until) =>
    ipcRenderer.invoke('items:snooze', botName, uid, until) as Promise<BotItemsSurface>,
  unsnoozeItem: (botName, uid) =>
    ipcRenderer.invoke('items:unsnooze', botName, uid) as Promise<BotItemsSurface>,
  reassignItem: (botName, uid, target, note) =>
    ipcRenderer.invoke(
      'items:reassign',
      botName,
      uid,
      target,
      note
    ) as Promise<BotItemsSurface>,
  listProposals: () => ipcRenderer.invoke('proposals:list') as Promise<BotProposal[]>,
  createProposalBot: (proposalId) =>
    ipcRenderer.invoke('proposals:create', proposalId) as Promise<BotSummary>,
  dismissProposal: (proposalId) =>
    ipcRenderer.invoke('proposals:dismiss', proposalId) as Promise<BotProposal>,
  listBotImportSources: () =>
    ipcRenderer.invoke('bots:importSources') as Promise<BotImportSource[]>,
  requestImportUpdate: (botName) =>
    ipcRenderer.invoke('bots:requestImportUpdate', botName) as Promise<void>,
  listSchedules: (botName) =>
    ipcRenderer.invoke('schedules:list', botName) as Promise<ScheduleSummary[]>,
  setSchedules: (botName, schedules) =>
    ipcRenderer.invoke('schedules:set', botName, schedules) as Promise<ScheduleSummary[]>,
  listScheduleRuns: (botName) =>
    ipcRenderer.invoke('schedules:runs', botName) as Promise<ScheduleRunRecord[]>,
  runScheduleNow: (botName, scheduleId) =>
    ipcRenderer.invoke('schedules:runNow', botName, scheduleId) as Promise<ScheduleSummary[]>,
  precheckSchedule: (botName, input) =>
    ipcRenderer.invoke(
      'schedules:precheck',
      botName,
      input
    ) as Promise<SchedulePrecheckResult>,
  cancelScheduleRun: (botName, scheduleId) =>
    ipcRenderer.invoke('schedules:cancelRun', botName, scheduleId) as Promise<boolean>,
  getThreadHistory: (botName, threadId) =>
    ipcRenderer.invoke('bots:threadHistory', botName, threadId) as Promise<JournalMessage[]>,
  listChats: (botName) =>
    ipcRenderer.invoke('chats:list', botName) as Promise<BotChatSummary[]>,
  createChat: (botName, title, protectedIds) =>
    ipcRenderer.invoke('chats:create', botName, title, protectedIds) as Promise<{ chatId: string; chats: BotChatSummary[] }>,
  renameChat: (botName, chatId, title) =>
    ipcRenderer.invoke('chats:rename', botName, chatId, title) as Promise<
      BotChatSummary[]
    >,
  deleteChat: (botName, chatId) =>
    ipcRenderer.invoke('chats:delete', botName, chatId) as Promise<BotChatSummary[]>,
  sendChatMessage: (botName, chatId, text, attachments) =>
    ipcRenderer.invoke('chats:send', botName, chatId, text, attachments) as Promise<void>,
  stopChatTurn: (botName, chatId) =>
    ipcRenderer.invoke('chats:stop', botName, chatId) as Promise<void>,
  listGroups: () => ipcRenderer.invoke('groups:list') as Promise<BotGroupSummary[]>,
  createGroup: (input) =>
    ipcRenderer.invoke('groups:create', input) as Promise<BotGroupSummary[]>,
  updateGroup: (groupId, patch) =>
    ipcRenderer.invoke('groups:update', groupId, patch) as Promise<BotGroupSummary[]>,
  deleteGroup: (groupId) =>
    ipcRenderer.invoke('groups:delete', groupId) as Promise<BotGroupSummary[]>,
  getGroupHistory: (groupId) =>
    ipcRenderer.invoke('groups:history', groupId) as Promise<GroupJournalLine[]>,
  sendGroupMessage: (groupId, text, sourcePaths) =>
    ipcRenderer.invoke('groups:send', groupId, text, sourcePaths) as Promise<void>,
  getLinkPreview: (url) =>
    ipcRenderer.invoke('linkPreview:get', { url }) as Promise<LinkPreviewResult>,
  getUpdateStatus: () => ipcRenderer.invoke('updates:getStatus') as Promise<UpdateSnapshot>,
  checkForAppUpdate: () => ipcRenderer.invoke('updates:check') as Promise<UpdateSnapshot>,
  installAppUpdate: () => ipcRenderer.invoke('updates:install') as Promise<void>,
  getUpdateDelayDays: () => ipcRenderer.invoke('updates:getDelayDays') as Promise<number>,
  setUpdateDelayDays: (days) =>
    ipcRenderer.invoke('updates:setDelayDays', days) as Promise<number>,
  pickSoundFile: () => ipcRenderer.invoke('app:pickSoundFile') as Promise<string | null>,
  previewNotificationSound: () =>
    ipcRenderer.invoke('app:previewNotificationSound') as Promise<boolean>,
  onUpdateStatus: (callback) => {
    const listener = (_event: IpcRendererEvent, snapshot: UpdateSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on('updates:status', listener)
    return () => ipcRenderer.removeListener('updates:status', listener)
  },
  onGroupEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: GroupEventPayload): void =>
      callback(payload)
    ipcRenderer.on('group:event', handler)
    return () => ipcRenderer.removeListener('group:event', handler)
  },
  listHostMcpServers: () =>
    ipcRenderer.invoke('mcp:list') as Promise<HostMcpServer[]>,
  addHostMcpServer: (server) =>
    ipcRenderer.invoke('mcp:add', server) as Promise<HostMcpServer[]>,
  updateHostMcpServer: (id, server) =>
    ipcRenderer.invoke('mcp:update', id, server) as Promise<HostMcpServer[]>,
  setHostMcpServerEnabled: (id, enabled) =>
    ipcRenderer.invoke('mcp:setEnabled', id, enabled) as Promise<HostMcpServer[]>,
  removeHostMcpServer: (id) =>
    ipcRenderer.invoke('mcp:remove', id) as Promise<HostMcpServer[]>,
  parseMcpPaste: (text) =>
    ipcRenderer.invoke('mcp:parsePaste', text) as Promise<McpServerConfig[]>,
  setBotTools: (botName, tools) =>
    ipcRenderer.invoke('bots:setTools', botName, tools) as Promise<BotSummary>,
  setBotHostMcpServers: (botName, enabled) =>
    ipcRenderer.invoke('bots:setHostMcpServers', botName, enabled) as Promise<BotSummary>,
  getSkillSurface: (botName) =>
    ipcRenderer.invoke('bots:skillSurface', botName) as Promise<SkillSurfaceRow[]>,
  setSkillEnabled: (botName, skillName, enabled) =>
    ipcRenderer.invoke(
      'bots:setSkillEnabled',
      botName,
      skillName,
      enabled
    ) as Promise<SkillSurfaceRow[]>,
  setBotDisabledSkills: (botName, disabled) =>
    ipcRenderer.invoke('bots:setDisabledSkills', botName, disabled) as Promise<BotSummary>,
  getSkillProjectViews: (botName, extraPaths) =>
    ipcRenderer.invoke('bots:skillProjectViews', botName, extraPaths) as Promise<
      BotSkillProjectView[]
    >,
  setBotSkillProjects: (botName, projects) =>
    ipcRenderer.invoke('bots:setSkillProjects', botName, projects) as Promise<BotSummary>,
  listGates: (botName) =>
    ipcRenderer.invoke('gates:list', botName) as Promise<DecisionGate[]>,
  resolveGate: (botName, gateId, resolution) =>
    ipcRenderer.invoke('gates:resolve', botName, gateId, resolution) as Promise<
      DecisionGate
    >,
  onGateEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: GateEventPayload): void =>
      callback(payload)
    ipcRenderer.on('gate:event', handler)
    return () => ipcRenderer.removeListener('gate:event', handler)
  },
  getOrchestrationSettings: () =>
    ipcRenderer.invoke('app:getOrchestrationSettings') as Promise<OrchestrationSettings>,
  setOrchestrationSettings: (patch) =>
    ipcRenderer.invoke(
      'app:setOrchestrationSettings',
      patch
    ) as Promise<OrchestrationSettings>,
  onScheduleEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: ScheduleEventPayload): void =>
      callback(payload)
    ipcRenderer.on('schedule:event', handler)
    return () => ipcRenderer.removeListener('schedule:event', handler)
  },
  onSessionEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: SessionEventPayload): void =>
      callback(payload)
    ipcRenderer.on('session:event', handler)
    return () => ipcRenderer.removeListener('session:event', handler)
  },
  onWorkerEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: WorkerEventPayload): void =>
      callback(payload)
    ipcRenderer.on('worker:event', handler)
    return () => ipcRenderer.removeListener('worker:event', handler)
  },
  onLoginEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: LoginEventPayload): void =>
      callback(payload)
    ipcRenderer.on('login:event', handler)
    return () => ipcRenderer.removeListener('login:event', handler)
  },
  onWorkerPrompt: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: WorkerPromptPayload): void =>
      callback(payload)
    ipcRenderer.on('worker:prompt', handler)
    return () => ipcRenderer.removeListener('worker:prompt', handler)
  },
  onWorkerPromptResolved: (callback) => {
    const handler = (
      _event: IpcRendererEvent,
      payload: WorkerPromptResolvedPayload
    ): void => callback(payload)
    ipcRenderer.on('worker:promptResolved', handler)
    return () => ipcRenderer.removeListener('worker:promptResolved', handler)
  },
  onItemsEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: ItemsEventPayload): void =>
      callback(payload)
    ipcRenderer.on('items:event', handler)
    return () => ipcRenderer.removeListener('items:event', handler)
  },
  onProposalsEvent: (callback) => {
    const handler = (): void => callback()
    ipcRenderer.on('proposals:event', handler)
    return () => ipcRenderer.removeListener('proposals:event', handler)
  },
  onFocusBot: (callback) => {
    const handler = (_event: IpcRendererEvent, payload: FocusBotPayload): void =>
      callback(payload)
    ipcRenderer.on('app:focusBot', handler)
    return () => ipcRenderer.removeListener('app:focusBot', handler)
  },
  onCloseRequested: (callback) => {
    const handler = (): void => callback()
    ipcRenderer.on('app:closeRequested', handler)
    return () => ipcRenderer.removeListener('app:closeRequested', handler)
  },
  onFullScreen: (callback) => {
    const handler = (_event: IpcRendererEvent, fullScreen: boolean): void =>
      callback(fullScreen)
    ipcRenderer.on('app:fullScreen', handler)
    return () => ipcRenderer.removeListener('app:fullScreen', handler)
  },
  confirmClose: () => ipcRenderer.invoke('app:confirmClose') as Promise<void>,
  // Window zoom (batch R keybindings): webFrame lives in the
  // preload, so the levels are kept here — step, and reset to 0.
  zoomIn: () => {
    zoomLevel = Math.min(3, zoomLevel + 0.5)
    webFrame.setZoomLevel(zoomLevel)
    return Promise.resolve(zoomLevel)
  },
  zoomOut: () => {
    zoomLevel = Math.max(-3, zoomLevel - 0.5)
    webFrame.setZoomLevel(zoomLevel)
    return Promise.resolve(zoomLevel)
  },
  zoomReset: () => {
    zoomLevel = 0
    webFrame.setZoomLevel(0)
    return Promise.resolve(0)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('manta', api)
}
