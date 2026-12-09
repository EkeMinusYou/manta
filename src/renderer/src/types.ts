/**
 * The renderer's view of the IPC surface — single-sourced from the
 * preload module, which re-exports the main process's own types.
 * Orca keeps exactly one PreloadApi and its renderer imports those
 * types; a hand-maintained second copy of every payload type lived
 * in this file before and could drift from main's silently (it had:
 * the journal's newer fields and the dispatch record's worker fields
 * existed on one side only). Everything below is a type-only
 * re-export: nothing here exists at runtime.
 */
export type {
  AccountIdentity,
  AccountSummary,
  AccountUsage,
  UsageWindow,
  AgentAvailability,
  AgentKind,
  ApprovalDecision,
  BotImportCandidate,
  BotImportSource,
  BotImportedFrom,
  BotItemDetail,
  BotItemEvent,
  BotItemStatus,
  BotItemView,
  BotItemsSurface,
  BotProposal,
  BotMemoryAuthor,
  BotMemoryFactView,
  BotMemoryHistoryView,
  BotMemoryLine,
  BotMemorySurface,
  BotMemoryTopicView,
  BotNotifications,
  BotSummary,
  BotChatSummary,
  BotGroupSummary,
  ChatAppearance,
  CreateGroupInput,
  DecisionGate,
  GroupJournalLine,
  HostMcpServer,
  McpServerConfig,
  OrchestrationSettings,
  SkillSurfaceRow,
  ComposerCatalog,
  ComposerScope,
  CreateAccountInput,
  CreateBotInput,
  DispatchStatus,
  DispatchSummary,
  FailureInfo,
  FailureKind,
  ItemsEventPayload,
  JournalMessage,
  LoginEvent,
  LoginEventPayload,
  LoginStatus,
  LoginTarget,
  LookAroundView,
  MemoryUpkeepView,
  EffortOption,
  ModelOption,
  PermissionChoice,
  PermissionMode,
  PermissionRule,
  PlanEntry,
  ProjectKind,
  ProjectRef,
  QuestionAnswers,
  QuestionPrompt,
  QueuedItemView,
  ScheduleEventPayload,
  ScheduleInput,
  SchedulePrecheckResult,
  ScheduleRunRecord,
  ScheduleRunStatus,
  ScheduleSummary,
  ScheduleTrigger,
  SessionAttachment,
  SessionEvent,
  SessionEventPayload,
  SkillInfo,
  SlashCommandInfo,
  TurnActivity,
  AgyAuthSettings,
  AgyAuthSummary,
  CliUpdateRunResult,
  CliUpdateStatus,
  ComputerAwakeMode,
  HostIntegration,
  ProjectSecretDeclaration,
  WorkerApprovalPrompt,
  WorkerDefinition,
  WorkerDefinitionInput,
  WorkerEventPayload,
  WorkerPlacement,
  WorkerPrompt,
  WorkerQuestionPrompt,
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
  LanguageSetting,
  Locale
} from '../../preload'

import type { MantaApi } from '../../preload'

/** The bridge as the renderer names it: the preload's one API type. */
export type MantaBridge = MantaApi

declare global {
  interface Window {
    manta: MantaBridge
  }
}
