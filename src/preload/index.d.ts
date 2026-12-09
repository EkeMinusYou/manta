import type { AccountSummary, CreateAccountInput } from '../main/accounts';
import type { AgentAvailability } from '../main/agents';
import type { AccountIdentity, LoginStatus } from '../main/auth';
import type { BotMemoryAuthor, BotMemoryFactView, BotMemoryHistoryView, BotMemoryLine, BotMemoryTopicView } from '../main/bot-memory';
import type { MemoryUpkeepView } from '../main/memory-upkeep';
import type { AccountUsage, UsageWindow } from '../main/usage';
import type { AgentKind, BotImportedFrom, BotNotifications, BotSummary, CreateBotInput, PermissionMode, ProjectKind, ProjectRef, WorkerDefinition, WorkerDefinitionInput, WorkerPlacement } from '../main/bots';
import type { BotImportCandidate, BotImportSource } from '../main/bot-import';
import type { BotProposal } from '../main/proposals';
import type { PermissionChoice } from '../main/permission-modes';
import type { ChatAppearance } from '../main/settings';
import type { FailureInfo, FailureKind } from '../main/failures';
import type { JournalMessage } from '../main/journal';
import type { LinkPreviewResult } from '../shared/link-preview';
import type { UpdateSnapshot } from '../shared/update-status';
import type { LoginEvent, LoginTarget } from '../main/login';
import type { ScheduleInput, SchedulePrecheckResult, ScheduleRunRecord, ScheduleRunStatus, ScheduleSummary, ScheduleTrigger } from '../main/schedules';
import type { ApprovalDecision, PermissionRule, PlanEntry, QuestionAnswers, QuestionPrompt, QueuedItemView, SessionAttachment, SessionEvent, SlashCommandInfo, TurnActivity } from '../main/sessions';
import type { EffortOption, ModelOption } from '../main/models';
import type { SkillInfo, SkillSurfaceRow } from '../main/skills';
import type { AgyAuthSettings, AgyAuthSummary } from '../main/agy-auth';
import type { CliUpdateRunResult, CliUpdateStatus } from '../main/cli-updates';
import type { ComputerAwakeMode } from '../main/keep-awake';
import type { ProjectSecretDeclaration } from '../main/project-env';
/** The ホスト settings page's integration state (batch L, F4/F5). */
export interface HostIntegration {
    computerAwakeMode: ComputerAwakeMode;
    cliUpdateChecks: boolean;
    keepAwakeActive: boolean;
}
import type { DecisionGate, DispatchStatus, DispatchSummary, WorkerApprovalPrompt, WorkerPrompt, WorkerQuestionPrompt, WorkerReadResult, WorkerSummary } from '../main/workers';
import type { BotChatSummary } from '../main/chats';
import type { BotGroupSummary, CreateGroupInput, GroupJournalLine } from '../main/groups';
import type { HostMcpServer, McpServerConfig } from '../main/mcp';
import type { AgentHostSettings, ChatBehaviorSettings, GlobalNotificationSettings, HostAppearanceSettings, OrchestrationSettings, PromptCacheSettings, ProxySettings } from '../main/settings';
import type { LanguageSetting, Locale } from '../shared/locales';
import type { UsagePercentageDisplay } from '../shared/usage-display';
export type { UsagePercentageDisplay } from '../shared/usage-display';
export type { LanguageSetting, Locale } from '../shared/locales';
import type { BotScheduleListing, BotScheduleRunListing } from '../main/schedules';
import type { WorkerCleanupActivity } from '../main/workers';
import type { BotItemAsk, BotItemEvent, BotItemStatus, BotItemView } from '../main/items';
export type { AccountIdentity, AccountSummary, AccountUsage, UsageWindow, MemoryUpkeepView, AgentAvailability, AgentKind, ApprovalDecision, BotImportCandidate, BotImportSource, BotImportedFrom, BotItemEvent, BotItemStatus, BotItemView, BotMemoryAuthor, BotProposal, BotMemoryFactView, BotMemoryHistoryView, BotMemoryLine, BotMemoryTopicView, BotNotifications, BotSummary, ChatAppearance, CreateAccountInput, CreateBotInput, DecisionGate, DispatchStatus, DispatchSummary, FailureInfo, FailureKind, JournalMessage, LoginEvent, LoginStatus, LoginTarget, BotChatSummary, BotGroupSummary, CreateGroupInput, GroupJournalLine, HostMcpServer, McpServerConfig, OrchestrationSettings, AgentHostSettings, BotScheduleListing, BotScheduleRunListing, ChatBehaviorSettings, GlobalNotificationSettings, HostAppearanceSettings, PromptCacheSettings, ProxySettings, WorkerCleanupActivity, SkillSurfaceRow, PermissionChoice, PermissionMode, PermissionRule, PlanEntry, ProjectKind, ProjectRef, QuestionAnswers, QuestionPrompt, QueuedItemView, ScheduleInput, SchedulePrecheckResult, ScheduleRunRecord, ScheduleRunStatus, ScheduleSummary, ScheduleTrigger, SessionAttachment, SessionEvent, SlashCommandInfo, TurnActivity, EffortOption, ModelOption, SkillInfo, WorkerApprovalPrompt, WorkerDefinition, WorkerDefinitionInput, WorkerPlacement, WorkerPrompt, WorkerQuestionPrompt, WorkerReadResult, WorkerSummary, AgyAuthSettings, AgyAuthSummary, CliUpdateRunResult, CliUpdateStatus, ComputerAwakeMode, ProjectSecretDeclaration };
export interface BotMemorySurface {
    facts: BotMemoryFactView[];
    history: BotMemoryHistoryView[];
    /** Topic files under memory/ (G12) and whether the archive file exists. */
    topics: BotMemoryTopicView[];
    archive: boolean;
}
/** The items board payload (items.ts): dressed items plus the store's corruption count. */
export interface BotItemsSurface {
    items: BotItemView[];
    corruptCount: number;
}
/** One item with its full event history, for the board's detail view. */
export interface BotItemDetail {
    item: BotItemView;
    events: BotItemEvent[];
}
export interface ItemsEventPayload {
    botName: string;
}
/**
 * Which conversation a composer surface addresses (batch N):
 * absent is the bot's main conversation, `chatId` one of its side
 * chats, `groupId` this bot's thread in that group.
 */
export interface ComposerScope {
    chatId?: string;
    groupId?: string;
}
export interface SessionEventPayload {
    botName: string;
    /**
     * The event, tagged with its conversation when it is not the
     * bot's main one (batch K): `chatId` for a side chat, `groupId`
     * for a group thread the bot is answering in.
     */
    event: SessionEvent & {
        chatId?: string;
        groupId?: string;
    };
}
/**
 * Everything the composer needs for one bot (batch F): the model
 * picker's options and the conversation's current choice, the skills
 * picker rows, the agent-advertised slash commands, and whether
 * `/plan` can apply to this conversation.
 */
export interface ComposerCatalog {
    models: ModelOption[];
    modelChoice: string | null;
    /**
     * The chosen/stored model is not in the account's live list
     * (batch M): it falls back to the provider default at turn start,
     * and the pickers say so. `using` is the fallback row's label when
     * the list names one.
     */
    modelFallback: {
        stored: string;
        using: string | null;
    } | null;
    /** Effort levels offered for the effective model (empty = no effort control). */
    efforts: EffortOption[];
    effortChoice: string | null;
    effortAvailable: boolean;
    skills: SkillInfo[];
    commands: SlashCommandInfo[];
    planAvailable: boolean;
    planOn: boolean;
}
export interface WorkerEventPayload {
    botName: string;
    dispatch: DispatchSummary;
}
export interface ScheduleEventPayload {
    botName: string;
    schedules: ScheduleSummary[];
}
export interface LoginEventPayload {
    account: LoginTarget;
    event: LoginEvent;
}
export interface WorkerPromptPayload {
    prompt: WorkerPrompt;
}
export interface WorkerPromptResolvedPayload {
    botName: string;
    requestId: string;
}
export interface FocusBotPayload {
    botName: string;
}
export interface GroupEventPayload {
    groupId: string;
    line: GroupJournalLine;
}
export interface GateEventPayload {
    botName: string;
    gate: DecisionGate;
}
export interface MantaApi {
    version: string;
    listBots: () => Promise<BotSummary[]>;
    createBot: (input: CreateBotInput) => Promise<BotSummary>;
    deleteBot: (botName: string) => Promise<{
        archivedTo: string;
    }>;
    renameBot: (botName: string, newName: string) => Promise<BotSummary>;
    setBotModel: (botName: string, model: string | null) => Promise<BotSummary>;
    setBotEffort: (botName: string, effort: string | null) => Promise<BotSummary>;
    getSidebarWidth: () => Promise<number>;
    setSidebarWidth: (width: number) => Promise<number>;
    getPanelWidth: () => Promise<number>;
    setPanelWidth: (width: number) => Promise<number>;
    getAgentSettings: (kind: AgentKind) => Promise<{
        settings: AgentHostSettings;
        resolvedPath: string | null;
    }>;
    setAgentSettings: (kind: AgentKind, patch: Partial<AgentHostSettings>) => Promise<{
        settings: AgentHostSettings;
        resolvedPath: string | null;
    }>;
    getDefaultAgent: () => Promise<AgentKind | null>;
    setDefaultAgent: (kind: AgentKind | null) => Promise<unknown>;
    getBotsEnabled: () => Promise<boolean>;
    setBotsEnabled: (enabled: boolean) => Promise<boolean>;
    getNotificationSettings: () => Promise<GlobalNotificationSettings>;
    setNotificationSettings: (patch: Partial<GlobalNotificationSettings>) => Promise<GlobalNotificationSettings>;
    sendTestNotification: () => Promise<void>;
    getChatBehavior: () => Promise<ChatBehaviorSettings>;
    setChatBehavior: (patch: Partial<ChatBehaviorSettings>) => Promise<ChatBehaviorSettings>;
    getHostAppearance: () => Promise<HostAppearanceSettings>;
    setHostAppearance: (patch: Partial<HostAppearanceSettings>) => Promise<HostAppearanceSettings>;
    /** Batch S (i18n): the stored language setting + resolved locale. */
    getLanguage: () => Promise<{
        language: LanguageSetting;
        locale: Locale;
    }>;
    setLanguage: (language: LanguageSetting) => Promise<{
        language: LanguageSetting;
        locale: Locale;
    }>;
    onLocaleChanged: (callback: (locale: Locale) => void) => () => void;
    /** Batch AQ: the usage percentage display mode (used/remaining). */
    getUsagePercentageDisplay: () => Promise<UsagePercentageDisplay>;
    setUsagePercentageDisplay: (mode: UsagePercentageDisplay) => Promise<UsagePercentageDisplay>;
    getProxySettings: () => Promise<ProxySettings>;
    setProxySettings: (patch: Partial<ProxySettings>) => Promise<ProxySettings>;
    getPromptCacheSettings: () => Promise<PromptCacheSettings>;
    setPromptCacheSettings: (patch: Partial<PromptCacheSettings>) => Promise<PromptCacheSettings>;
    getHttp1Compatibility: () => Promise<boolean>;
    setHttp1Compatibility: (enabled: boolean) => Promise<unknown>;
    getIdleStopMinutes: () => Promise<number>;
    setIdleStopMinutes: (minutes: number) => Promise<unknown>;
    reorderAccounts: (provider: AgentKind, names: string[]) => Promise<string[]>;
    setBotIdleStop: (botName: string, minutes: number | null) => Promise<BotSummary>;
    setBotIdleCompaction: (botName: string, on: boolean) => Promise<BotSummary>;
    setBotAvatarColor: (botName: string, color: string | null) => Promise<BotSummary>;
    setBotItemsStaleDays: (botName: string, days: number | 'never') => Promise<BotSummary>;
    getBotSoul: (botName: string) => Promise<{
        text: string;
        revisions: number;
    }>;
    setBotSoul: (botName: string, text: string) => Promise<{
        text: string;
        revisions: number;
    }>;
    listAllSchedules: () => Promise<BotScheduleListing[]>;
    listAllScheduleRuns: () => Promise<BotScheduleRunListing[]>;
    cleanupWorkersNow: () => Promise<WorkerCleanupActivity[]>;
    listCleanupActivity: () => Promise<WorkerCleanupActivity[]>;
    getSessionActivity: (botName: string) => Promise<{
        lastActivityAt: number | null;
    }>;
    exportDiagnostics: () => Promise<string | null>;
    openDevTools: () => Promise<void>;
    setBotPaused: (botName: string, paused: boolean) => Promise<BotSummary>;
    setBotPermissionMode: (botName: string, choice: PermissionChoice) => Promise<BotSummary>;
    setSessionPermissionMode: (botName: string, choice: PermissionChoice) => Promise<void>;
    clearSessionPermissionMode: (botName: string) => Promise<void>;
    getChatPermission: () => Promise<PermissionChoice>;
    setChatPermission: (choice: PermissionChoice) => Promise<void>;
    getAgentAvailability: (kind: AgentKind) => Promise<AgentAvailability>;
    installAgent: (kind: AgentKind) => Promise<AgentAvailability>;
    setBotAvatar: (botName: string, avatar: string | null) => Promise<BotSummary>;
    pickAvatarSource: (botName: string) => Promise<{
        dataUrl: string;
        fileName: string;
    } | null>;
    saveBotAvatarUpload: (botName: string, bytes: Uint8Array) => Promise<BotSummary>;
    getBotAvatarData: (botName: string) => Promise<string | null>;
    setBotOrder: (names: string[]) => Promise<BotSummary[]>;
    getChatAppearance: () => Promise<ChatAppearance>;
    setChatAppearance: (patch: Partial<ChatAppearance>) => Promise<ChatAppearance>;
    setBotNotifications: (botName: string, patch: Partial<BotNotifications>) => Promise<BotSummary>;
    setBotNotificationsMuted: (botName: string, muted: boolean) => Promise<BotSummary>;
    kickoffBot: (botName: string) => Promise<void>;
    getHistory: (botName: string) => Promise<JournalMessage[]>;
    setBotAccount: (botName: string, accountName: string) => Promise<BotSummary>;
    startLogin: (botName: string) => Promise<void>;
    sendLoginInput: (botName: string, text: string) => Promise<void>;
    cancelLogin: (botName: string) => Promise<void>;
    listAccounts: () => Promise<AccountSummary[]>;
    createAccount: (input: CreateAccountInput) => Promise<AccountSummary>;
    deleteAccount: (target: LoginTarget) => Promise<void>;
    startAccountLogin: (target: LoginTarget) => Promise<void>;
    sendAccountLoginInput: (target: LoginTarget, text: string) => Promise<void>;
    cancelAccountLogin: (target: LoginTarget) => Promise<void>;
    refreshAccountConfig: (target: LoginTarget) => Promise<AccountSummary>;
    setAccountDisplayName: (target: LoginTarget, label: string | null) => Promise<AccountSummary>;
    setAgyAuth: (target: LoginTarget, patch: Partial<AgyAuthSettings>) => Promise<AgyAuthSummary | null>;
    setAgyApiKey: (target: LoginTarget, apiKey: string) => Promise<AgyAuthSummary | null>;
    clearAgyApiKey: (target: LoginTarget) => Promise<AgyAuthSummary | null>;
    checkCliUpdates: () => Promise<CliUpdateStatus[]>;
    runCliUpdate: (kind: AgentKind) => Promise<CliUpdateRunResult>;
    getHostIntegration: () => Promise<HostIntegration>;
    setComputerAwakeMode: (mode: ComputerAwakeMode) => Promise<HostIntegration>;
    setCliUpdateChecks: (enabled: boolean) => Promise<HostIntegration>;
    sendMessage: (botName: string, text: string, attachments?: SessionAttachment[]) => Promise<void>;
    steerMessage: (botName: string, text: string, attachments?: SessionAttachment[]) => Promise<void>;
    stopTurn: (botName: string) => Promise<void>;
    removeQueued: (botName: string, id: string) => Promise<void>;
    steerQueued: (botName: string, id: string) => Promise<void>;
    editQueued: (botName: string, id: string, text: string) => Promise<void>;
    reorderQueued: (botName: string, ids: string[]) => Promise<void>;
    sendAllQueued: (botName: string) => Promise<void>;
    releaseQueue: (botName: string) => Promise<void>;
    setSessionModel: (botName: string, model: string | null, scope?: ComposerScope) => Promise<void>;
    setSessionEffort: (botName: string, effort: string | null, scope?: ComposerScope) => Promise<void>;
    getComposerCatalog: (botName: string, scope?: ComposerScope) => Promise<ComposerCatalog>;
    pickAttachments: (botName: string) => Promise<SessionAttachment[]>;
    /**
     * Resolve a dropped File to its local path (batch Y; Electron's
     * webUtils — the only path a renderer File has). '' when the file
     * has no local path (a virtual/browser file).
     */
    getPathForFile: (file: File) => string;
    /** Stage dropped files (already resolved to paths) for a bot. */
    stageAttachments: (botName: string, paths: string[]) => Promise<SessionAttachment[]>;
    /** Stage pasted bytes (a clipboard image has no path) for a bot (batch AM). */
    stageAttachmentData: (botName: string, name: string, data: ArrayBuffer) => Promise<SessionAttachment>;
    /** Stage a long paste as a "Pasted text" file for a bot (batch AM). */
    stagePastedText: (botName: string, text: string) => Promise<SessionAttachment>;
    /** Stage bytes as a host temp file (group-room pastes) (batch AM). */
    stageTempFile: (name: string, data: ArrayBuffer) => Promise<string>;
    clearConversation: (botName: string) => Promise<boolean>;
    forkConversation: (botName: string) => Promise<boolean>;
    compactConversation: (botName: string) => Promise<boolean>;
    setPlanMode: (botName: string, on: boolean) => Promise<boolean>;
    respondApproval: (botName: string, requestId: string, decision: ApprovalDecision, feedback?: string) => Promise<void>;
    respondQuestion: (botName: string, requestId: string, answers: QuestionAnswers) => Promise<void>;
    dismissQuestion: (botName: string, requestId: string) => Promise<void>;
    getPermissionRules: (botName: string) => Promise<PermissionRule[]>;
    revokePermissionRule: (botName: string, index: number) => Promise<PermissionRule[]>;
    getBotMemory: (botName: string) => Promise<BotMemorySurface>;
    forgetBotMemoryFact: (botName: string, fact: {
        line: number;
        text: string;
    }) => Promise<BotMemorySurface>;
    editBotMemoryFact: (botName: string, fact: {
        text: string;
    }, newText: string) => Promise<BotMemorySurface>;
    undoBotMemoryHistoryRow: (botName: string, rowId: string) => Promise<BotMemorySurface>;
    getMemoryUpkeep: (botName: string) => Promise<MemoryUpkeepView>;
    setMemoryUpkeep: (botName: string, patch: {
        on?: boolean;
        every?: 'night' | 'week';
    }) => Promise<MemoryUpkeepView>;
    tidyMemoryNow: (botName: string) => Promise<{
        upkeep: MemoryUpkeepView;
        memory: BotMemorySurface;
    }>;
    getAccountUsage: (provider: AgentKind, account: string, force?: boolean) => Promise<AccountUsage>;
    getModelCatalog: (agent: AgentKind, account?: string | null) => Promise<{
        models: ModelOption[];
        efforts: EffortOption[];
    }>;
    setBotProjects: (botName: string, projects: Array<{
        path: string;
        name?: string;
        env?: Record<string, string>;
        secrets?: ProjectSecretDeclaration[];
    }>, defaultProject?: string | null) => Promise<BotSummary>;
    setBotWorkers: (botName: string, workers: WorkerDefinitionInput[]) => Promise<BotSummary>;
    dispatchWorker: (botName: string, workerName: string, projectPath: string, task: string) => Promise<DispatchSummary>;
    listDispatches: (botName: string) => Promise<DispatchSummary[]>;
    discardDispatch: (botName: string, dispatchId: string) => Promise<DispatchSummary>;
    listWorkers: (botName: string) => Promise<WorkerSummary[]>;
    readWorker: (botName: string, workerId: string) => Promise<WorkerReadResult>;
    sendWorkerMessage: (botName: string, workerId: string, text: string) => Promise<{
        queued: boolean;
        task?: DispatchSummary;
    }>;
    stopWorker: (botName: string, workerId: string) => Promise<WorkerSummary>;
    listWorkerPrompts: (botName: string) => Promise<WorkerPrompt[]>;
    respondWorkerApproval: (botName: string, requestId: string, decision: ApprovalDecision) => Promise<void>;
    respondWorkerQuestion: (botName: string, requestId: string, answers: QuestionAnswers) => Promise<void>;
    dismissWorkerQuestion: (botName: string, requestId: string) => Promise<void>;
    listItems: (botName: string) => Promise<BotItemsSurface>;
    showItem: (botName: string, uid: string) => Promise<BotItemDetail>;
    createItem: (botName: string, input: {
        title: string;
        description?: string;
        doneMeans?: string;
        status?: BotItemStatus;
        forOwner?: boolean;
    }) => Promise<BotItemsSurface>;
    commentItem: (botName: string, uid: string, text: string, attachments?: SessionAttachment[]) => Promise<BotItemsSurface>;
    /** A comment image's data URL for the item pane's thumbnails. */
    itemAttachmentDataUrl: (botName: string, path: string) => Promise<string | null>;
    answerItem: (botName: string, uid: string, picks: number[][]) => Promise<BotItemsSurface>;
    markItemsSeen: (botName: string) => Promise<void>;
    setItem: (botName: string, uid: string, patch: {
        title?: string;
        description?: string | null;
        doneMeans?: string | null;
        status?: BotItemStatus;
        note?: string;
        ask?: string | BotItemAsk;
    }) => Promise<BotItemsSurface>;
    doneItem: (botName: string, uid: string, note?: string) => Promise<BotItemsSurface>;
    cancelItem: (botName: string, uid: string, reason: string) => Promise<BotItemsSurface>;
    linkItem: (botName: string, uid: string, ref: string) => Promise<BotItemsSurface>;
    snoozeItem: (botName: string, uid: string, until: number) => Promise<BotItemsSurface>;
    unsnoozeItem: (botName: string, uid: string) => Promise<BotItemsSurface>;
    reassignItem: (botName: string, uid: string, target: {
        kind: 'owner';
    } | {
        kind: 'bot';
        botId: string;
    }, note?: string) => Promise<BotItemsSurface>;
    listProposals: () => Promise<BotProposal[]>;
    createProposalBot: (proposalId: string) => Promise<BotSummary>;
    dismissProposal: (proposalId: string) => Promise<BotProposal>;
    listBotImportSources: () => Promise<BotImportSource[]>;
    requestImportUpdate: (botName: string) => Promise<void>;
    listSchedules: (botName: string) => Promise<ScheduleSummary[]>;
    setSchedules: (botName: string, schedules: ScheduleInput[]) => Promise<ScheduleSummary[]>;
    listScheduleRuns: (botName: string) => Promise<ScheduleRunRecord[]>;
    runScheduleNow: (botName: string, scheduleId: string) => Promise<ScheduleSummary[]>;
    precheckSchedule: (botName: string, input: ScheduleInput) => Promise<SchedulePrecheckResult>;
    cancelScheduleRun: (botName: string, scheduleId: string) => Promise<boolean>;
    getThreadHistory: (botName: string, threadId: string) => Promise<JournalMessage[]>;
    listChats: (botName: string) => Promise<BotChatSummary[]>;
    createChat: (botName: string, title?: string) => Promise<BotChatSummary[]>;
    renameChat: (botName: string, chatId: string, title: string) => Promise<BotChatSummary[]>;
    deleteChat: (botName: string, chatId: string) => Promise<BotChatSummary[]>;
    sendChatMessage: (botName: string, chatId: string, text: string, attachments?: SessionAttachment[]) => Promise<void>;
    stopChatTurn: (botName: string, chatId: string) => Promise<void>;
    listGroups: () => Promise<BotGroupSummary[]>;
    createGroup: (input: CreateGroupInput) => Promise<BotGroupSummary[]>;
    updateGroup: (groupId: string, patch: Partial<CreateGroupInput>) => Promise<BotGroupSummary[]>;
    deleteGroup: (groupId: string) => Promise<BotGroupSummary[]>;
    getGroupHistory: (groupId: string) => Promise<GroupJournalLine[]>;
    sendGroupMessage: (groupId: string, text: string, sourcePaths?: string[]) => Promise<void>;
    onGroupEvent: (callback: (payload: GroupEventPayload) => void) => () => void;
    getLinkPreview: (url: string) => Promise<LinkPreviewResult>;
    getUpdateStatus: () => Promise<UpdateSnapshot>;
    checkForAppUpdate: () => Promise<UpdateSnapshot>;
    installAppUpdate: () => Promise<void>;
    onUpdateStatus: (callback: (snapshot: UpdateSnapshot) => void) => () => void;
    listHostMcpServers: () => Promise<HostMcpServer[]>;
    addHostMcpServer: (server: McpServerConfig) => Promise<HostMcpServer[]>;
    updateHostMcpServer: (id: string, server: McpServerConfig) => Promise<HostMcpServer[]>;
    setHostMcpServerEnabled: (id: string, enabled: boolean) => Promise<HostMcpServer[]>;
    removeHostMcpServer: (id: string) => Promise<HostMcpServer[]>;
    parseMcpPaste: (text: string) => Promise<McpServerConfig[]>;
    setBotTools: (botName: string, tools: McpServerConfig[]) => Promise<BotSummary>;
    setBotHostMcpServers: (botName: string, enabled: boolean) => Promise<BotSummary>;
    getSkillSurface: (botName: string) => Promise<SkillSurfaceRow[]>;
    setSkillEnabled: (botName: string, skillName: string, enabled: boolean) => Promise<SkillSurfaceRow[]>;
    setBotDisabledSkills: (botName: string, disabled: string[]) => Promise<BotSummary>;
    listGates: (botName: string) => Promise<DecisionGate[]>;
    resolveGate: (botName: string, gateId: string, resolution: string) => Promise<DecisionGate>;
    onGateEvent: (callback: (payload: GateEventPayload) => void) => () => void;
    getOrchestrationSettings: () => Promise<OrchestrationSettings>;
    setOrchestrationSettings: (patch: Partial<OrchestrationSettings>) => Promise<OrchestrationSettings>;
    onScheduleEvent: (callback: (payload: ScheduleEventPayload) => void) => () => void;
    onSessionEvent: (callback: (payload: SessionEventPayload) => void) => () => void;
    onLoginEvent: (callback: (payload: LoginEventPayload) => void) => () => void;
    onWorkerEvent: (callback: (payload: WorkerEventPayload) => void) => () => void;
    onWorkerPrompt: (callback: (payload: WorkerPromptPayload) => void) => () => void;
    onWorkerPromptResolved: (callback: (payload: WorkerPromptResolvedPayload) => void) => () => void;
    onItemsEvent: (callback: (payload: ItemsEventPayload) => void) => () => void;
    onProposalsEvent: (callback: () => void) => () => void;
    onFocusBot: (callback: (payload: FocusBotPayload) => void) => () => void;
    onCloseRequested: (callback: () => void) => () => void;
    onFullScreen: (callback: (fullScreen: boolean) => void) => () => void;
    confirmClose: () => Promise<void>;
    zoomIn: () => Promise<number>;
    zoomOut: () => Promise<number>;
    zoomReset: () => Promise<number>;
}
