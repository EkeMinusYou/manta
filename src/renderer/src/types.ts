export type AgentKind = 'claude-code' | 'codex' | 'antigravity'
export type PermissionMode = 'ask' | 'full'

export interface LoginStatus {
  loggedIn: boolean
}

/** Who an account is signed in as, when its files say (display only). */
export interface AccountIdentity {
  email: string
  organizationName?: string
}

export type ProjectKind = 'git' | 'folder'

export interface ProjectRef {
  path: string
  name: string
  kind: ProjectKind
}

export type WorkerPlacement = 'current' | 'new-child' | 'new-top-level'

export interface WorkerDefinition {
  name: string
  agent: AgentKind
  account: string
  model: string | null
  permissionMode: PermissionMode
  placement: WorkerPlacement
}

export interface WorkerDefinitionInput {
  name: string
  agent: AgentKind
  account: string
  model?: string | null
  permissionMode?: PermissionMode
  placement?: WorkerPlacement
}

export interface BotSummary {
  id: string
  name: string
  folder: string
  agent: AgentKind
  permissionMode: PermissionMode
  account: string
  model: string | null
  paused: boolean
  firstRun: boolean
  kickoffCount: number
  projects: ProjectRef[]
  defaultProject: string | null
  workers: WorkerDefinition[]
  createdAt: string
  loginStatus: LoginStatus
  identity: AccountIdentity | null
}

export interface CreateBotInput {
  name: string
  agent: AgentKind
  permissionMode: PermissionMode
  account: string
  purpose?: string
}

export interface AccountSummary {
  provider: AgentKind
  name: string
  createdAt: string
  loginStatus: LoginStatus
  identity: AccountIdentity | null
}

export interface CreateAccountInput {
  provider: AgentKind
  name: string
}

/** A login run belongs to an account (provider + account name). */
export interface LoginTarget {
  provider: AgentKind
  name: string
}

export type ApprovalDecision = 'allow' | 'deny' | 'allow_always'

/** A stored always-allow rule for a bot (permissions.json in its folder). */
export interface PermissionRule {
  toolName: string
  ruleContent?: string
}

export interface QuestionOption {
  label: string
  description?: string
}

export interface QuestionPrompt {
  question: string
  header?: string
  multiSelect: boolean
  options: QuestionOption[]
}

export type QuestionAnswers = Record<string, string | string[]>

/** The classified kind of a failed turn (see main's failures.ts). */
export type FailureKind =
  | 'not_authenticated'
  | 'usage_limit'
  | 'rate_limit'
  | 'cli_missing'
  | 'crashed'
  | 'unknown'

export interface FailureInfo {
  kind: FailureKind
  /** ISO timestamp of when a usage limit resets, when known. */
  resetsAt?: string
  /** Expandable detail for the live chat (a crashed process's stderr tail). */
  detail?: string
}

/** One persisted conversation line, as read back from the bot's journal. */
export interface JournalMessage {
  role: 'user' | 'assistant' | 'system' | 'tool' | 'worker'
  text: string
  at: string
  /** Tool lines only: the tool's display name, and whether it failed. */
  toolName?: string
  failed?: boolean
  /** Assistant lines only: the turn was stopped, so this text is partial. */
  stopped?: boolean
  /** Failed-turn system lines only: the classified failure kind and reset. */
  failureKind?: FailureKind
  failureResetsAt?: string
  /** Worker lines only: the dispatch this line belongs to, and its status then. */
  dispatchId?: string
  workerStatus?: string
  /** Worker lines only: the persistent worker the dispatch belongs to. */
  workerId?: string
  /** Schedule-fired user lines only: the schedule's id and display name. */
  scheduleId?: string
  scheduleName?: string
  /** Worker-wake user lines only: the worker that settled, and its definition name. */
  workerWakeId?: string
  workerWakeName?: string
}

/** When a schedule fires (main's schedules.ts; Orca's automation presets + expressions). */
export type ScheduleTrigger =
  | { kind: 'interval'; everyMinutes: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  | { kind: 'weekly'; dayOfWeek: number; time: string }
  | { kind: 'once'; at: string }
  | { kind: 'custom'; expression: string }

export type ScheduleRunStatus =
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped-paused'
  | 'skipped-missed'

/** One of a bot's schedules, with its runtime state (main's schedules.ts). */
export interface ScheduleSummary {
  id: string
  name: string
  prompt: string
  trigger: ScheduleTrigger
  enabled: boolean
  createdAt: string
  /** The IANA zone the trigger is read in, when one is named. */
  timezone?: string
  /** How late a missed slot may be and still fire once, in minutes. */
  missedRunGraceMinutes?: number
  lastRunAt: string | null
  lastRunStatus: ScheduleRunStatus | null
  nextRunAt: string | null
  /** The conversation thread of the most recent run, when it has one. */
  lastThreadId?: string | null
}

export interface ScheduleInput {
  id?: string
  name: string
  prompt: string
  trigger: ScheduleTrigger
  enabled?: boolean
  /** The zone the trigger is read in; null clears back to the host's clock. */
  timezone?: string | null
  /** The missed-run grace in minutes; omit for the default (720). */
  missedRunGraceMinutes?: number
}

/** One finished or skipped firing (main's schedules.ts run history). */
export interface ScheduleRunRecord {
  scheduleId: string
  name: string
  firedAt: string
  finishedAt?: string
  status: Exclude<ScheduleRunStatus, 'running'>
  detail?: string
  /** The conversation thread the run executed in, when it fired. */
  threadId?: string
}

export interface ScheduleEventPayload {
  botName: string
  schedules: ScheduleSummary[]
}

export type DispatchStatus = 'running' | 'done' | 'failed'

/** One worker dispatch, as recorded by the main process (workers.ts). */
export interface DispatchSummary {
  id: string
  botName: string
  workerName: string
  agent: AgentKind
  account: string
  projectPath: string
  projectName: string
  placement: WorkerPlacement
  effectivePlacement: 'worktree' | 'current'
  workdir: string
  branch?: string
  repoRoot?: string
  task: string
  status: DispatchStatus
  createdAt: string
  finishedAt?: string
  result?: string
  resultFile?: string
  errorMessage?: string
  failure?: FailureInfo
  discarded?: boolean
  resultText: string
  resultTruncated: boolean
}

export interface WorkerEventPayload {
  botName: string
  dispatch: DispatchSummary
}

export type SessionEvent =
  | { type: 'text'; text: string }
  | { type: 'turn_end' }
  | { type: 'error'; message: string; failure?: FailureInfo }
  | { type: 'notice'; message: string }
  | { type: 'exit' }
  | {
      type: 'user_message'
      text: string
      scheduleId?: string
      scheduleName?: string
      workerWakeId?: string
      workerWakeName?: string
    }
  | { type: 'queue'; items: string[]; held: boolean }
  | {
      type: 'tool'
      phase: 'start' | 'end'
      id: string
      tool: string
      summary: string
      detail?: string
      failed?: boolean
    }
  | {
      type: 'approval_request'
      requestId: string
      toolName: string
      summary: string
      detail: string
      alwaysAllowLabel?: string
    }
  | { type: 'approval_resolved'; requestId: string; decision: ApprovalDecision | 'dismissed' }
  | { type: 'question_request'; requestId: string; questions: QuestionPrompt[] }
  | { type: 'question_resolved'; requestId: string; outcome: 'answered' | 'dismissed' }
  | { type: 'permission_rules'; rules: PermissionRule[] }

export interface SessionEventPayload {
  botName: string
  event: SessionEvent
}

export type LoginEvent =
  | { type: 'output'; text: string }
  | { type: 'url'; url: string }
  | { type: 'done'; ok: boolean; status: LoginStatus; message: string }

export interface LoginEventPayload {
  account: LoginTarget
  event: LoginEvent
}

/** One fact of a bot's MEMORY.md, as the settings memory surface shows it (main's bot-memory.ts). */
export interface BotMemoryFactView {
  line: number
  text: string
  date: string | null
  source: string | null
}

export type BotMemoryAuthor =
  | { kind: 'chat'; source: string | null }
  | { kind: 'kept' }
  | { kind: 'owner' }
  | { kind: 'undo'; of: string }

export interface BotMemoryLine {
  line: string
  after: string | null
}

/** One recorded MEMORY.md change, with its undo state resolved (main's bot-memory.ts). */
export interface BotMemoryHistoryView {
  id: string
  at: number
  by: BotMemoryAuthor
  change: { added: BotMemoryLine[]; removed: BotMemoryLine[] }
  undoable: boolean
  undone: boolean
}

export interface BotMemorySurface {
  facts: BotMemoryFactView[]
  history: BotMemoryHistoryView[]
}

export interface MantaBridge {
  version: string
  listBots: () => Promise<BotSummary[]>
  createBot: (input: CreateBotInput) => Promise<BotSummary>
  deleteBot: (botName: string) => Promise<{ archivedTo: string }>
  renameBot: (botName: string, newName: string) => Promise<BotSummary>
  setBotModel: (botName: string, model: string | null) => Promise<BotSummary>
  setBotPaused: (botName: string, paused: boolean) => Promise<BotSummary>
  kickoffBot: (botName: string) => Promise<void>
  getHistory: (botName: string) => Promise<JournalMessage[]>
  setBotAccount: (botName: string, accountName: string) => Promise<BotSummary>
  startLogin: (botName: string) => Promise<void>
  sendLoginInput: (botName: string, text: string) => Promise<void>
  cancelLogin: (botName: string) => Promise<void>
  listAccounts: () => Promise<AccountSummary[]>
  createAccount: (input: CreateAccountInput) => Promise<AccountSummary>
  deleteAccount: (target: LoginTarget) => Promise<void>
  startAccountLogin: (target: LoginTarget) => Promise<void>
  sendAccountLoginInput: (target: LoginTarget, text: string) => Promise<void>
  cancelAccountLogin: (target: LoginTarget) => Promise<void>
  sendMessage: (botName: string, text: string) => Promise<void>
  stopTurn: (botName: string) => Promise<void>
  removeQueued: (botName: string, index: number) => Promise<void>
  releaseQueue: (botName: string) => Promise<void>
  respondApproval: (
    botName: string,
    requestId: string,
    decision: ApprovalDecision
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
  undoBotMemoryHistoryRow: (botName: string, rowId: string) => Promise<BotMemorySurface>
  setBotProjects: (
    botName: string,
    projects: Array<{ path: string; name?: string }>,
    defaultProject?: string | null
  ) => Promise<BotSummary>
  setBotWorkers: (botName: string, workers: WorkerDefinitionInput[]) => Promise<BotSummary>
  dispatchWorker: (
    botName: string,
    workerName: string,
    projectPath: string,
    task: string
  ) => Promise<DispatchSummary>
  listDispatches: (botName: string) => Promise<DispatchSummary[]>
  discardDispatch: (botName: string, dispatchId: string) => Promise<DispatchSummary>
  listSchedules: (botName: string) => Promise<ScheduleSummary[]>
  setSchedules: (botName: string, schedules: ScheduleInput[]) => Promise<ScheduleSummary[]>
  listScheduleRuns: (botName: string) => Promise<ScheduleRunRecord[]>
  getThreadHistory: (botName: string, threadId: string) => Promise<JournalMessage[]>
  onScheduleEvent: (callback: (payload: ScheduleEventPayload) => void) => () => void
  onSessionEvent: (callback: (payload: SessionEventPayload) => void) => () => void
  onLoginEvent: (callback: (payload: LoginEventPayload) => void) => () => void
  onWorkerEvent: (callback: (payload: WorkerEventPayload) => void) => () => void
}

declare global {
  interface Window {
    manta: MantaBridge
  }
}
