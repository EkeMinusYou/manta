import { type WorkerLimit } from '../shared/worker-limits'
import { summarizeDispatchesForList, summarizeWorkersForList } from '../shared/worker-result-summary'
import {
  app,
  BrowserWindow,
  Notification,
  Menu,
  dialog,
  ipcMain,
  nativeTheme,
  screen,
  shell
} from 'electron'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { basename, extname, join } from 'node:path'
import {
  createAccount,
  deleteAccount,
  listAccounts,
  setAccountDisplayName,
  MAX_DISPLAY_NAME_LENGTH,
  writeJsonFileAtomic,
  type AccountSummary,
  type CreateAccountInput
} from './accounts'
import { agentAvailability, installAgent, resolveAgentBinary } from './agents'
import { getAccountIdentity, getLoginStatus } from './auth'
import {
  readConfigSyncState,
  syncAccountConfig,
  syncAllAccountConfigs
} from './config-mirror'
import {
  agyAuthSummary,
  clearAgyApiKey,
  saveAgyApiKey,
  setAgyAuth,
  type AgyAuthSettings
} from './agy-auth'
import {
  checkCliUpdate,
  runCliUpdate,
  type CliUpdateRunResult,
  type CliUpdateStatus
} from './cli-updates'
import { KeepAwakeService, type ComputerAwakeMode } from './keep-awake'
import {
  botDir,
  createBot,
  deleteBot,
  ensureCliLauncher,
  getBotById,
  listBots,
  mantaHome,
  readBotAvatarDataUrl,
  renameBot,
  saveBotAvatarUpload,
  setBotOrder,
  setCliRuntime,
  readBotSoul,
  readBotSoulHistory,
  updateBotAccount,
  updateBotAvatar,
  updateBotAvatarColor,
  updateBotIdleCompaction,
  updateBotIdleStop,
  updateBotItemsStaleDays,
  writeBotSoul,
  updateBotDisabledSkills,
  updateBotSkillProjects,
  updateBotHostMcpServers,
  updateBotMemoryUpkeep,
  updateBotEffort,
  updateBotModel,
  updateBotNotifications,
  updateBotNotificationsMuted,
  updateBotPaused,
  updateBotPermissionMode,
  updateBotWorkerLimit,
  updateBotBoundProject,
  updateBotBoundProjectGrants,
  updateBotTools,
  setBotDefaultWorker,
  updateBotWorkers,
  type AgentKind,
  type BotDefinition,
  type BotNotifications,
  type BotSummary,
  type CreateBotInput,
  type WorkerDefinitionInput
} from './bots'
import {
  deleteBotChat,
  listBotChats,
  renameBotChat,
  type BotChatSummary
} from './chats'
import {
  GroupManager,
  createGroup,
  deleteGroup,
  getGroup,
  loadGroupJournal,
  updateGroup,
  type BotGroupSummary,
  type CreateGroupInput,
  type GroupJournalLine
} from './groups'
import { getLinkPreview } from './link-preview'
import type { LinkPreviewResult } from '../shared/link-preview'
import { UpdateService } from './app-updater'
import { loadElectronUpdater } from './electron-updater-loader'
import type { UpdateSnapshot } from '../shared/update-status'
import {
  addHostMcpServer,
  listHostMcpServers,
  normalizeMcpServer,
  parseMcpPaste,
  removeHostMcpServer,
  setHostMcpServerEnabled,
  updateHostMcpServer,
  type HostMcpServer,
  type McpServerConfig
} from './mcp'
import {
  listSkillProjectViews,
  listSkillSurface,
  setBotSkillEnabled,
  type SkillSurfaceRow
} from './skills'
import type { BotSkillProjectView } from '../shared/bot-skill-projects'
import {
  getAgentHostSettings,
  getBotsEnabled,
  getChatBehavior,
  getCliUpdateChecks,
  getComputerAwakeMode,
  getDefaultAgent,
  getHostAppearance,
  getHttp1CompatibilityMode,
  getIdleStopMinutes,
  getKeybindings,
  getLanguage,
  getShowAntigravityClaudeGptPool,
  getUsagePercentageDisplay,
  getNotificationSettings,
  getUpdateDelayDays,
  getOrchestrationSettings,
  getPromptCacheSettings,
  getProxySettings,
  setAgentHostSettings,
  setBotsEnabled,
  setChatBehavior,
  setCliUpdateChecks,
  setComputerAwakeMode,
  setDefaultAgent,
  setHostAppearance,
  setHttp1CompatibilityMode,
  setIdleStopMinutes,
  setKeybindingBindings,
  setLanguage,
  setShowAntigravityClaudeGptPool,
  setUsagePercentageDisplay,
  setNotificationSettings,
  setUpdateDelayDays,
  setOrchestrationSettings,
  setPromptCacheSettings,
  setProxySettings,
  type AgentHostSettings,
  type ChatBehaviorSettings,
  type GlobalNotificationSettings,
  type HostAppearanceSettings,
  type OrchestrationSettings,
  type PromptCacheSettings,
  type ProxySettings
} from './settings'
import { BOT_IMPORT_APP_LABELS, findBotImportSources } from './bot-import'
import { listSystemFontFamilies } from './system-fonts'
import { systemLocale, t } from './i18n'
import { resolveLocale, type LanguageSetting, type Locale } from '../shared/locales'
import type { KeybindingOverrides } from '../shared/keybindings'
import type { UsagePercentageDisplay } from '../shared/usage-display'
import { themeBackgroundColor } from '../shared/theme'
import { BotNotificationService, notificationSound } from './notifications'
import { playSoundFile, resolveSystemSoundPath } from './sound-playback'
import { ProposalManager, listProposals } from './proposals'
import type { PermissionChoice } from './permission-modes'
import {
  getAccountOrder,
  getChatAppearance,
  getChatPermissionChoice,
  getPanelWidth,
  getSidebarWidth,
  orderAccounts,
  setAccountOrder,
  setChatAppearance,
  setChatPermissionChoice,
  setPanelWidth,
  setSidebarWidth,
  type ChatAppearance
} from './settings'
import {
  addBotMemoryFact,
  editBotMemoryFact,
  forgetBotMemoryFact,
  listBotMemoryFacts,
  listBotMemoryHistoryView,
  listBotMemoryTopics,
  removeBotMemoryHistory,
  undoBotMemoryHistoryRow,
  type BotMemoryFactView,
  type BotMemoryHistoryView,
  type BotMemoryTopicView
} from './bot-memory'
import {
  maybeRunMemoryUpkeep,
  maybeRunMemoryUpkeepAgent,
  memoryUpkeepView,
  runMemoryUpkeep,
  type MemoryUpkeepView
} from './memory-upkeep'
import {
  closeAbandonedLooks,
  defaultIdleItems,
  dismissSuggestion,
  lookAroundView,
  lookNow,
  markUpNextSeen,
  maybeRunLookAround,
  setLookAroundDeps,
  startSuggestion,
  unseenSuggestionCount,
  type LookAroundView
} from './look-around'
import { suggestProjectSetup } from './setup-suggestion'
import {
  approveProjectRepoSetup,
  repoSetupForProject,
  revokeProjectRepoSetup
} from './repo-setup'
import { updateBotLookAround } from './bots'
import {
  createProject,
  deleteProject,
  importProjects,
  listProjects,
  migrateBotProjectBindings,
  migrateEmbeddedProjects,
  referencingBots,
  resolveBoundProject,
  updateProject,
  type CreateProjectInput,
  type ProjectImportResultEntry,
  type ProjectSummary,
  type UpdateProjectPatch
} from './projects'
import {
  scanFolderForRepos,
  type FolderScanResult,
  type RepoScanOptions
} from './project-scan'
import { getAccountUsage } from './usage'
import { isValidThreadId, latestAssistantLine, loadHomeHistory, loadJournal, type JournalMessage } from './journal'
import { GO_SYSTEM } from '../shared/opencode-account'
import { checkGoLogin, LoginManager, type LoginTarget } from './login'
import { loadPermissionRules, removePermissionRule, type PermissionRule } from './permissions'
import {
  Scheduler,
  listAllScheduleRuns,
  listAllSchedules,
  listSchedules,
  loadScheduleRuns,
  precheckSchedule,
  setBotSchedules,
  type BotScheduleListing,
  type BotScheduleRunListing,
  type ScheduleInput,
  type SchedulePrecheckResult,
  type ScheduleRunRecord,
  type ScheduleSummary
} from './schedules'
import {
  SessionManager,
  type ApprovalDecision,
  type QuestionAnswers,
  type SessionAttachment
} from './sessions'
import {
  checkedItemAttachments,
  itemImageDataUrl,
  stageAttachmentData,
  stageAttachmentFiles,
  stagePastedText,
  stageTempFile,
  validateAttachments
} from './attachments'
import {
  catalogModels,
  defaultModelOf,
  modelKnownInList,
  orderEffortLevels,
  providerEfforts,
  splitUltracodeEffort,
  type ModelOption
} from './models'
import { resolveAccountModels } from './model-resolution'
import { listSkills } from './skills'
import { OrchestrationServer } from './orchestration-server'
import { WorktreeCleanupScheduler } from './worktree-cleanup'
import {
  WorkerManager,
  workerWakeText,
  type DecisionGate,
  type DispatchSummary,
  type WorkerPrompt,
  type WorkerReadResult,
  type WorkerSummary
} from './workers'
import {
  ItemManager,
  botItemActor,
  botItemAskOf,
  botItemAskText,
  botItemPrRefOfUrl,
  ownerItemActor,
  type BotItemAsk,
  type BotItemAssignee,
  type BotItemStatus,
  type BotItemView,
  type ItemDispatchFact
} from './items'
import { ItemUsageLimitWaits } from './item-usage-limit-waits'
import { ItemIdleNotes } from './item-idle-note'
import { WorkerSilenceWatch, workerSilenceNoticeText } from './worker-silence-watch'
import type { ItemAskAnswerEntry } from '../shared/item-ask'

// The scheduler settles its fired runs through per-run callbacks
// (SessionManager.runScheduled), not by observing session events, so
// the listener only broadcasts. The scheduler is still created after
// the session manager it fires through.
let scheduler: Scheduler | null = null
// Issue #118: the worktree-cleanup scheduler (launch sweep + hourly
// tick + the owner's manual run, all joined through one in-flight
// run). Created in the boot pass below, after resumeInterruptedWork.
let worktreeCleanup: WorktreeCleanupScheduler | null = null
let updates: UpdateService | null = null
// Batch BU: the item usage-limit waits, built once the item store
// and the worker manager exist (below); the scheduler's tick and the
// change hooks below only ever call it through this cell.
let itemUsageLimitWaits: ItemUsageLimitWaits | null = null
// Issue #150: the worker-silence watch, built once the worker
// manager, item store and session manager exist (below); the
// worker hooks only ever call it through this cell.
let workerSilenceWatch: WorkerSilenceWatch | null = null
/** Parked worker prompts by task, so a resolution unpauses exactly its task (#150). */
const silencePromptTasks = new Map<string, Set<string>>()

function silencePromptParked(prompt: WorkerPrompt): void {
  const parked = silencePromptTasks.get(prompt.taskId) ?? new Set<string>()
  parked.add(prompt.requestId)
  silencePromptTasks.set(prompt.taskId, parked)
  workerSilenceWatch?.setWaiting(prompt.taskId, true)
}

function silencePromptResolved(requestId: string): void {
  for (const [taskId, parked] of silencePromptTasks) {
    if (!parked.delete(requestId)) continue
    if (parked.size === 0) {
      silencePromptTasks.delete(taskId)
      workerSilenceWatch?.setWaiting(taskId, false)
    }
    return
  }
}

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, payload)
  }
}

/**
 * The notification service (notifications.ts — Orca's quiet-by-
 * default model): native notifications only where a bot's owner
 * opted in per bot; the dock badge is the always-on signal. The
 * Electron adapter lives here: a notification click focuses the app
 * on its bot.
 */
const notifications = new BotNotificationService({
  show: (key, notice) => {
    if (!Notification.isSupported()) return
    // The owner's volume (batch BN-2) has no Electron counterpart:
    // below full volume a file-backed sound (a custom file, or a
    // system sound name that resolves to one) is played by Manta
    // itself at the volume and the banner goes silent; at full
    // volume — and for the OS default — delivery is batch R's,
    // unchanged.
    const volume = getNotificationSettings().soundVolume
    const selfPlayPath =
      notice.sound && notice.sound !== 'none' && volume < 100
        ? notice.sound.startsWith('/')
          ? existsSync(notice.sound)
            ? notice.sound
            : null
          : resolveSystemSoundPath(notice.sound)
        : null
    const item = new Notification({
      title: notice.title,
      body: notice.body,
      // The global sound choice (batch R): 'none' is silence; a name
      // or a custom file rides Electron's sound option; null is the
      // OS default (option omitted).
      ...(notice.sound === 'none' || selfPlayPath
        ? { silent: true }
        : notice.sound
          ? { sound: notice.sound }
          : {})
    })
    if (selfPlayPath) {
      void playSoundFile(selfPlayPath, volume / 100)
    }
    item.on('click', () => {
      const window = BrowserWindow.getAllWindows()[0]
      if (window) {
        if (window.isMinimized()) window.restore()
        window.focus()
      }
      broadcast('app:focusBot', { botName: notice.botName })
    })
    void key
    item.show()
  },
  setBadge: (count) => {
    // Orca's unread-badge: darwin only, '99+' past two digits.
    if (process.platform !== 'darwin' || !app.dock) return
    app.dock.setBadge(count <= 0 ? '' : count > 99 ? '99+' : String(count))
  },
  botByName: (name) => listBots().find((bot) => bot.name === name) ?? null,
  // Suppress-when-focused (batch R): any focused app window counts.
  isFocused: () => BrowserWindow.getAllWindows().some((window) => window.isFocused())
})

/**
 * Per-bot main-turn tracking for the notification service: a turn's
 * outcome is read off its event stream — an error seen during the
 * turn makes it a failure at turn_end; a turn_end with no assistant
 * text and no tool calls is a quiet completion (not news).
 */
interface TurnTrack {
  sawError: boolean
  sawOutput: boolean
}
const turnTracks = new Map<string, TurnTrack>()

/**
 * Keep-awake (batch L, F5): the mode is the host setting; the work
 * count comes from the turn streams this file already routes — a
 * session turn (user_message → turn_end, scheduled runs included,
 * since their turns ride the same listener) or a worker task
 * (onTaskStarted → onTaskSettled below).
 */
const keepAwake = new KeepAwakeService()

/**
 * Kick one bot's memory-upkeep agent half (batch AH): the tidy-up
 * turn runs in its own thread through the session manager, and a
 * landed change goes through the bot's memory record like every
 * other memory change (batch AJ), so no in-flight turn needs to be
 * told about it. Fire and forget — the module records its own
 * failures in the upkeep state.
 */
function kickMemoryUpkeepAgent(bot: BotDefinition, now: Date, force = false): void {
  void maybeRunMemoryUpkeepAgent(
    bot,
    now,
    (target, prompt) =>
      new Promise<string>((resolve) => {
        sessions.runMemoryTidy(target, prompt, resolve)
      }),
    force ? { force: true } : undefined
  )
    .then((result) => {
      // A landed agent tidy leaves its line in the Home Chat when
      // it settles (batch AS), like the deterministic half does at
      // its own return below.
      if (result) sessions.noteTidyUp(bot, result.changes)
    })
    .catch((error) => {
      console.warn(`[memory-upkeep] agent kick failed for ${bot.name}`, error)
    })
}

const sessions = new SessionManager((botName, event) => {
  broadcast('session:event', { botName, event })
  switch (event.type) {
    case 'user_message':
      // Every turn opens with its user message: it supersedes the
      // bot's unseen failure and starts a fresh turn track.
      notifications.ownerMessaged(botName)
      keepAwake.workStarted()
      turnTracks.set(botName, { sawError: false, sawOutput: false })
      break
    case 'approval_request':
    case 'question_request':
      notifications.promptOpened(botName)
      break
    case 'approval_resolved':
    case 'question_resolved':
      notifications.promptClosed(botName)
      break
    case 'notice': {
      // A group-thread member's notice (batch N): the session
      // manager forwards it tagged with the group id, and the room's
      // shared journal records it as a system line attributed to
      // the member — the group's transcript of the fallback, where
      // the owner reads the round. (Side-chat notices need no host
      // work: they journal in the chat's own stream and the chat
      // view renders them from there.)
      const groupId = (event as { groupId?: string }).groupId
      if (groupId) groups.noteSystem(groupId, botName, event.message)
      break
    }
    case 'memory_updated': {
      // A group-thread member's memory receipt (batch AS): the
      // session manager forwards it tagged with the group id after
      // the member's reply settled, and the room's shared journal
      // records it as an attributed system line carrying the note —
      // the same receipt, in the room's transcript. Main and side
      // chat receipts need no host work: they journal in their own
      // streams and their views render them from the live event.
      const groupId = (event as { groupId?: string }).groupId
      if (groupId) groups.noteMemory(groupId, botName, event.note)
      break
    }
    case 'text':
    case 'tool': {
      const track = turnTracks.get(botName)
      if (track) track.sawOutput = true
      break
    }
    case 'error': {
      const track = turnTracks.get(botName)
      if (track) track.sawError = true
      break
    }
    case 'turn_end': {
      keepAwake.workFinished()
      const track = turnTracks.get(botName) ?? { sawError: false, sawOutput: false }
      turnTracks.delete(botName)
      if (track.sawError) {
        notifications.workSettled(botName, { kind: 'failed' })
      } else {
        notifications.workSettled(botName, {
          kind: 'completed',
          quiet: !track.sawOutput
        })
      }
      break
    }
    default:
      break
  }
})

// Look around (batch BG): the patrol borrows the session manager's
// thread machinery and the item store's idle facts; its state changes
// broadcast to the renderer and feed the suggestion attention count,
// like the item and proposal stores.
setLookAroundDeps({
  runLook: (bot, runId, prompt, onSettled) => {
    sessions.runLookAround(bot, runId, prompt, onSettled)
  },
  cancelLook: (botName, runId) => sessions.cancelThread(botName, runId),
  idleItems: (bot) => defaultIdleItems(bot),
  onChange: (botId) => {
    const bot = getBotById(botId)
    if (!bot) return
    broadcast('look:event', { botName: bot.name })
    notifications.setSuggestionAttention(bot.name, unseenSuggestionCount(bot, Date.now()))
  }
})

scheduler = new Scheduler({
  sessions,
  onEvent: (botName, schedules) => {
    broadcast('schedule:event', { botName, schedules })
  },
  // Memory upkeep rides the scheduler's tick (S3): a run that lands
  // is a memory-record change like any other (batch AJ), so no
  // in-flight turn needs to hear about it. The agent half
  // (batch AH) is kicked after the deterministic pass, in the
  // background: its tidy-up turn takes minutes, never the tick.
  onUpkeepDue: (bot, now) => {
    const result = maybeRunMemoryUpkeep(bot, now)
    if (result) sessions.noteTidyUp(bot, result.changes)
    kickMemoryUpkeepAgent(bot, now)
  },
  // Look around rides the same tick (batch BG): the patrol module
  // judges due-ness itself (arming, cadence slots, the usage-limit
  // hold). Runs a previous process left open are closed once, here,
  // before the first judgement.
  onLookAroundDue: (bot, now) => {
    closeAbandonedLooks(listBots(), now.getTime())
    maybeRunLookAround(bot, now.getTime())
  },
  onRunSettled: (botName, outcome) => {
    if (outcome === 'done') {
      notifications.workSettled(botName, { kind: 'completed', quiet: false })
    } else if (outcome === 'failed') {
      notifications.workSettled(botName, { kind: 'failed' })
    }
  },
  // Idle stop / idle compaction (batch R): the session manager
  // judges its own sessions against the per-bot + host limits.
  onIdleDue: (bot, now) => {
    sessions.judgeIdleSessions(bot, now.getTime())
  },
  // Item usage-limit waits (batch BU): the scheduler's minute ends
  // a stop whose time has come even when its worker says nothing new.
  onItemUsageLimitDue: (now) => {
    itemUsageLimitWaits?.tick(now.getTime())
  },
  // The Bots master switch (batch R): the scheduler stands down
  // entirely while it is off.
  botsEnabled: () => getBotsEnabled()
})

const logins = new LoginManager((target, event) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('login:event', { account: target, event })
  }
  // A completed login is a config-inheritance refresh point (batch
  // L, F3): the owner's real config may have moved with the sign-in,
  // and the mirror follows it while the flow is fresh.
  if (event.type === 'done' && event.ok && target.provider !== 'opencode-go') {
    try {
      syncAccountConfig(target.provider, target.name)
    } catch {
      // The mirror records its own failures as account warnings.
    }
  }
})

const workers = new WorkerManager(
  (botName, dispatch) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('worker:event', { botName, dispatch })
    }
  },
  {
    homeWorkerPermission: (bot) => sessions.homeWorkerPermission(bot),
    coordinatorPermission: (bot, context) => sessions.coordinatorPermission(bot, context),
    homeTurnId: (bot, context) => sessions.homeTurnId(bot, context),
    // A task the bot itself dispatched settled: wake the bot with the
    // outcome (Orca's worker_done mail, translated to Manta's
    // no-mail model — DESIGN.md §7). The notice names the worker and
    // the task, and points at the task-specific CLI command for
    // the full record and any follow-up. Owner-dispatched (UI) tasks
    // never wake: their cards already report in the chat.
    onBotTaskSettled: (bot, worker, task) => {
      // The worker can outlive a pause or rename. Never wake a replacement
      // bot that happens to have the old name.
      const current = listBots().find((entry) => entry.id === bot.id)
      if (!current) return
      sessions.send(current, workerWakeText(worker, task), {
        worker: { id: worker.id, name: worker.workerName, taskId: task.id }
      })
    },
    // A worker task started: keep-awake counts it until its settle.
    onTaskStarted: (bot, worker, task) => {
      keepAwake.workStarted()
      // The silence watch (#150) covers bot-launched agent tasks
      // only: UI one-shots are the owner's own surface, and the
      // host's integration/diff-handoff operations run no agent.
      if (task.origin === 'bot' && !task.localIntegration && !task.diffHandoff) {
        workerSilenceWatch?.begin({
          botId: bot.id,
          botName: bot.name,
          workerId: worker.id,
          workerName: worker.workerName,
          taskId: task.id,
          ...(task.itemNumber ? { itemNumber: task.itemNumber } : {})
        })
      }
    },
    // Worker activity (output/tool progress, #150): the silence
    // watch's clock resets from the worker's own stream only.
    onTaskActivity: (_botId, _botName, _workerId, taskId) => {
      workerSilenceWatch?.noteActivity(taskId)
    },
    // A gate-held start named an item (#113): link its first dispatch
    // now that the dispatch exists.
    onItemDispatchStarted: (bot, _worker, task, itemNumber) => {
      linkParkedItemDispatch(bot, task, itemNumber)
    },
    // Every worker outcome reaches the notification service (the bot
    // wake above stays bot-origin only).
    onTaskSettled: (bot, _worker, task) => {
      // The task is done running: its silence watch ends with it (#150).
      workerSilenceWatch?.end(task.id)
      keepAwake.workFinished()
      if (task.status === 'done') {
        notifications.workSettled(bot.name, { kind: 'completed', quiet: false })
      } else if (task.status === 'failed') {
        notifications.workSettled(bot.name, { kind: 'failed' })
      }
      // A settled worker can leave only stopped ones on its item
      // (batch BU): a limit stop arms the wait, any settle rechecks it.
      itemUsageLimitWaits?.noteDispatchSettled(task)
      itemUsageLimitWaits?.recheck()
    },
    // A worker's parked prompt: the renderer's needs-you surface and
    // the notification service both hear it (batch E item 3).
    onPrompt: (prompt: WorkerPrompt) => {
      broadcast('worker:prompt', { prompt })
      notifications.promptOpened(prompt.botName)
      // Waiting on the owner/bot pauses the silence clock (#150).
      silencePromptParked(prompt)
    },
    onPromptResolved: (botName, requestId) => {
      broadcast('worker:promptResolved', { botName, requestId })
      notifications.promptClosed(botName)
      silencePromptResolved(requestId)
    },
    // Decision gates (batch K, F2): the renderer's gate cards follow
    // the same broadcast shape as worker prompts.
    onGate: (gate: DecisionGate) => {
      broadcast('gate:event', { botName: gate.botName, gate })
    },
    onGateResolved: (gate: DecisionGate) => {
      broadcast('gate:event', { botName: gate.botName, gate })
    },
    // A host-created pull request (#105): record its URL on the item
    // that links this task or worker, once. No linked item (or a
    // closed/full one) simply leaves the URL to the structured
    // result and the worker record.
    linkPullRequest: (bot, worker, task, url) => {
      const current = listBots().find((entry) => entry.id === bot.id) ?? bot
      const item = items.listItems(current).find((candidate) =>
        candidate.links.some((link) => link.kind === 'dispatch' &&
          (link.ref === task.id || link.ref === worker.id)))
      if (!item) return false
      const ref = botItemPrRefOfUrl(url)
      if (ref && item.links.some((link) => link.kind === 'pr' && link.ref === ref)) return true
      try {
        items.linkItem(current, ownerItemActor(), item.uid, url)
        return true
      } catch {
        return false
      }
    }
  }
)

/**
 * Group chats (groups.ts, batch K): several bots in one room, each
 * answering through its own group thread in the session manager —
 * its own journal, provider session and account. Room lines
 * broadcast as they land so the group view follows the round live.
 */
const groups = new GroupManager({
  onLine: (group, line) => {
    broadcast('group:event', { groupId: group.id, line })
  },
  deliver: (bot, group, prompt, attachments, onSettled) => {
    sessions.sendGroupTurn(bot, group, prompt, attachments, onSettled)
  }
})

sessions.onHomeDelivery = (bot, turnId, input) => workers.noteHomeDelivery(bot, turnId, input)

/** A bot's side chats dressed for the renderer, with live busy state. */
function chatSummaries(botName: string): BotChatSummary[] {
  return listBotChats(botName).map((chat) => ({
    ...chat,
    busy: sessions.chatBusy(botName, chat.id)
  }))
}

/**
 * The bot items board (items.ts — Orca's bot items): persistent work
 * items per bot. A wake — a reassignment handoff, an item made for a
 * bot, an owner's comment or answer — is delivered into the target
 * bot's own conversation as a tagged message (Orca's owed mail,
 * translated to the no-mail model), and Needs you membership feeds
 * the notification service's badge. Link views and the close guard
 * read worker states from the same WorkerManager.
 */
const items = new ItemManager(
  {
    onWake: (bot, item, text) => {
      sessions.send(bot, text, {
        item: { uid: item.uid, number: item.number, title: item.title }
      })
    },
    onChange: (botName) => {
      broadcast('items:event', { botName })
      // An item that changed can be one whose worker already stopped
      // (batch BU): while a stop is known, its items are looked at again.
      itemUsageLimitWaits?.recheck()
    },
    onAttention: (botName, count) => {
      notifications.setItemAttention(botName, count)
    }
  },
  {
    dispatches: (botName): ItemDispatchFact[] =>
      workers.listDispatches(botName).map((dispatch) => ({
        id: dispatch.id,
        ...(dispatch.workerId ? { workerId: dispatch.workerId } : {}),
        status: dispatch.status,
        ...(dispatch.discarded ? { discarded: true } : {}),
        task: dispatch.task
      }))
  }
)

/**
 * Link a gate-held start's first dispatch to the item it named when
 * the gate was parked (#113). ItemManager re-reads the item, so a
 * close, a cross-bot move, a reassignment to the owner, or a new
 * question made while the gate was parked all win over the parked
 * number; a failed link never fails the started dispatch.
 */
function linkParkedItemDispatch(
  bot: BotDefinition,
  task: DispatchSummary,
  itemNumber: number
): void {
  try {
    items.linkStartedWorker(bot, botItemActor(bot), itemNumber, task.id)
  } catch {
    // The dispatch record carries the number; the link can be made by hand.
  }
}

/**
 * Item usage-limit waits (batch BU, BE §G-16): In progress items
 * whose every live worker stopped on its agent's usage limit wait
 * on the soonest reset, and go back to In progress when it passes.
 * The stop is the dispatch's own failure record (Manta has no
 * per-session status feed); the minute tick, worker settles and item
 * changes drive it, and the boot pass below clears waits a restart
 * outlived.
 */
itemUsageLimitWaits = new ItemUsageLimitWaits({
  listBots,
  items,
  dispatches: (botName) => workers.listDispatches(botName)
})

/**
 * Idle-item notes (#115): at every Home turn opening the session
 * manager asks for the note; it reconciles the bot's In progress
 * items against the same dispatch/worker/prompt/gate/schedule
 * reads the item views use, fresh each time, and says which items
 * nothing runs for — once per item state (item-idle-note.ts). The
 * note writes nothing: item status stays the bot's to move.
 */
const itemIdleNotes = new ItemIdleNotes({
  items: (bot) => items.listItems(bot),
  dispatches: (botName) => workers.listDispatches(botName),
  workers: (botName) => workers.listWorkers(botName),
  prompts: (botName) => workers.listPendingPrompts(botName),
  gates: (botName) => workers.listGates(botName),
  activeAutomations: (botName) =>
    new Set(listSchedules(botName).filter((schedule) => schedule.enabled).map((schedule) => schedule.id))
})
sessions.onHomeTurnNote = (bot) => itemIdleNotes.noteFor(bot)

/**
 * Worker silence watch (#150, worker-silence-watch.ts — Orca's
 * chat-worker-model-wait, adapted): a bot-launched worker with no
 * output or tool progress for 15 continuous minutes gets ONE
 * notice in its bot's Home, still running, nothing stopped. The
 * watch is its own module and effect: it never stops, retries, or
 * completes a worker, and it shares no state with the settle
 * judgment (#147), the send paths (#148), or the approval
 * prompts (#145) beyond reading their records at fire time. The
 * notice rides the worker-option send (an async host report,
 * queued even behind a busy or paused Home turn) without a
 * taskId, so it can never occupy a settle wake's dedupe slot.
 */
workerSilenceWatch = new WorkerSilenceWatch({
  deliver: (notice) => {
    try {
      const bot = listBots().find((entry) => entry.id === notice.botId)
      if (!bot) return false
      const itemNumber =
        notice.itemNumber ??
        items
          .listItems(bot)
          .find((item) =>
            item.links.some((link) => link.kind === 'dispatch' && link.ref === notice.taskId)
          )?.number
      sessions.send(
        bot,
        workerSilenceNoticeText({ ...notice, ...(itemNumber ? { itemNumber } : {}) }),
        { worker: { id: notice.workerId, name: notice.workerName } }
      )
      return true
    } catch {
      return false
    }
  },
  isRunning: (target) => {
    const bot = listBots().find((entry) => entry.id === target.botId)
    if (!bot) return false
    const task = workers.listDispatches(bot.name).find((entry) => entry.id === target.taskId)
    return !!task && task.status === 'running' && !task.discarded
  },
  isWaiting: (target) => {
    const bot = listBots().find((entry) => entry.id === target.botId)
    if (!bot) return false
    return workers
      .listPendingPrompts(bot.name)
      .some((prompt) => prompt.taskId === target.taskId)
  }
})

/**
 * Bot proposals (proposals.ts, F10): a bot proposes another bot; the
 * record waits here until the owner's Create press runs createBot.
 * Changes broadcast to the renderer (its Needs you rows carry the
 * Create/Dismiss buttons), and pending counts feed the badge.
 */
const proposals = new ProposalManager({
  onChange: () => broadcast('proposals:event', {}),
  onAttention: (botName, count) => notifications.setProposalAttention(botName, count)
})

// The bot-facing CLI's local endpoint (orchestration-server.ts): the
// same WorkerManager and ItemManager behind a Unix socket in
// MANTA_HOME, so a bot's `./manta` launcher reaches exactly the
// machinery the UI uses. The batch-I ports add the live Scheduler
// (bot-run automations), the proposal store, and the session host
// line (import cards).
const orchestration = new OrchestrationServer(workers, items, {
  scheduler: {
    runNow: (botName, scheduleId) => {
      if (!scheduler) throw new Error('Scheduler is not running')
      return scheduler.runNow(botName, scheduleId)
    }
  },
  proposals,
  sessions
})

function findBot(botName: string) {
  const bot = listBots().find((candidate) => candidate.name === botName)
  if (!bot) throw new Error(`Unknown bot: ${botName}`)
  return bot
}

/**
 * The Bots master switch's IPC gate (batch R): while the fleet is
 * parked host-wide, entry points that would START bot work refuse
 * with the reason, the same shape a paused bot's refusal takes.
 * Reads (history, settings, lists) are never gated.
 */
function assertBotsEnabled(): void {
  if (!getBotsEnabled()) {
    throw new Error(t('Bot はホスト全体で停止中です。設定の「この Mac」で再開できます。'))
  }
}

function botTarget(botName: string): LoginTarget {
  const bot = findBot(botName)
  return { provider: bot.agent, name: bot.account }
}

/** A bot definition dressed as its summary (login state + identity). */
async function botSummary(bot: ReturnType<typeof findBot>): Promise<BotSummary> {
  return {
    ...bot,
    ...(bot.agent === 'opencode-go' ? { goHomeOverride: sessions.goHomeOverride(bot) } : {}),
    // The record stores the bound project's slug (batch BX); every
    // surface consumes the resolved registry entry, with the slug
    // kept beside it for pickers.
    boundProject: resolveBoundProject(bot),
    boundProjectRef: bot.boundProject,
    homePath: botDir(bot.name),
    loginStatus: await getLoginStatus(bot.agent, bot.account),
    identity: await getAccountIdentity(bot.agent, bot.account),
    latestLine: latestAssistantLine(
      bot.name,
      listBotChats(bot.name).map((chat) => chat.id)
    )
  }
}

interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  isMaximized?: boolean
}

function windowStatePath(): string {
  return join(mantaHome(), 'window-state.json')
}

/**
 * The saved window bounds, when they are still usable: a sane size,
 * and — when a position was saved — the bounds' center inside some
 * display's work area (a display unplugged since the save must not
 * strand the window off-screen). Anything else reads as no state,
 * and the window opens at the default size.
 */
function loadWindowState(): WindowState | null {
  try {
    const file = windowStatePath()
    if (!existsSync(file)) return null
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<WindowState>
    if (typeof parsed.width !== 'number' || typeof parsed.height !== 'number') return null
    if (parsed.width < 480 || parsed.height < 360) return null
    const state: WindowState = {
      width: Math.floor(parsed.width),
      height: Math.floor(parsed.height),
      isMaximized: parsed.isMaximized === true
    }
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
      const centerX = parsed.x + parsed.width / 2
      const centerY = parsed.y + parsed.height / 2
      const onDisplay = screen.getAllDisplays().some((display) => {
        const area = display.workArea
        return (
          centerX >= area.x &&
          centerX < area.x + area.width &&
          centerY >= area.y &&
          centerY < area.y + area.height
        )
      })
      if (!onDisplay) return null
      state.x = Math.floor(parsed.x)
      state.y = Math.floor(parsed.y)
    }
    return state
  } catch {
    return null
  }
}

/**
 * Apply the appearance settings that live on the native side
 * (batch R; Orca's §2 theme / window-material rows): the theme
 * source Electron follows, and — when the owner turns the window
 * background blur on — the vibrancy material the window is built
 * with. The title follows showTitlebarAppName through
 * applyWindowTitle below.
 */
function applyNativeAppearance(window?: BrowserWindow): void {
  const appearance = getHostAppearance()
  nativeTheme.themeSource =
    appearance.theme === 'light' || appearance.theme === 'dark'
      ? appearance.theme
      : 'system'
  if (window) {
    const vibrancy =
      appearance.windowBackgroundBlur && appearance.windowMaterial !== 'off'
        ? appearance.windowMaterial
        : null
    window.setVibrancy(vibrancy)
    // The window's own paint under the page (batch BA): the resolved
    // palette's --background token, so the frame the window first
    // shows in is never the wrong color — at launch, on a settings
    // change, and when the OS scheme flips under 'system'. While a
    // vibrancy material is active the material IS the background;
    // an opaque color would paint over it, so it is left alone.
    if (!vibrancy) {
      window.setBackgroundColor(themeBackgroundColor(nativeTheme.shouldUseDarkColors))
    }
  }
}

// Live OS switching under the 'system' theme mode (batch BA): the
// renderer hears the flip through matchMedia; the window's own
// background follows it here. Subscribed once, at module scope.
nativeTheme.on('updated', () => {
  const appearance = getHostAppearance()
  if (appearance.windowBackgroundBlur && appearance.windowMaterial !== 'off') return
  for (const window of BrowserWindow.getAllWindows()) {
    window.setBackgroundColor(themeBackgroundColor(nativeTheme.shouldUseDarkColors))
  }
})

/** The window title: the app name, or the selected bot's name (batch R). */
function applyWindowTitle(window: BrowserWindow, selectedBotName?: string | null): void {
  const appearance = getHostAppearance()
  window.setTitle(
    appearance.showTitlebarAppName || !selectedBotName ? 'Manta' : selectedBotName
  )
}

/** Set once the owner confirms closing over running work (batch R). */
let closeConfirmed = false

function isHomeSender(event: Electron.IpcMainInvokeEvent): boolean {
  const expected = process.env['ELECTRON_RENDERER_URL'] || pathToFileURL(join(__dirname, '../renderer/index.html')).href
  return event.senderFrame === event.sender.mainFrame &&
    BrowserWindow.getFocusedWindow()?.webContents === event.sender &&
    event.sender.getURL() === new URL(expected).href
}

function assertHomeSender(event: Electron.IpcMainInvokeEvent): void {
  if (!isHomeSender(event)) {
    throw new Error('Local integration requires the active Manta window.')
  }
}

function createWindow(): void {
  const saved = loadWindowState()
  applyNativeAppearance()
  const mainWindow = new BrowserWindow({
    ...(saved
      ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
      : { width: 1100, height: 760 }),
    show: false,
    autoHideMenuBar: true,
    // Batch BA: paint the window in the resolved theme's background
    // from the first frame (themeSource was set just above, so
    // shouldUseDarkColors already reflects the stored mode).
    backgroundColor: themeBackgroundColor(nativeTheme.shouldUseDarkColors),
    // Batch AP (Orca createMainWindow.ts): the window chrome is the
    // renderer's own 36px titlebar; the macOS traffic lights float
    // inset at the same spot Orca pins them (x 16, y 12 = the 18px
    // titlebar centre minus the 6px light radius).
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 12 }
        }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  applyNativeAppearance(mainWindow)
  applyWindowTitle(mainWindow)
  if (saved?.isMaximized) mainWindow.maximize()

  // Persist the window's bounds for the next launch: on close, and
  // debounced while the owner drags or resizes.
  const saveWindowState = (): void => {
    try {
      writeJsonFileAtomic(windowStatePath(), {
        ...mainWindow.getBounds(),
        isMaximized: mainWindow.isMaximized()
      })
    } catch {
      // A failed save only costs the next launch its restored bounds.
    }
  }
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(saveWindowState, 500)
  }
  mainWindow.on('resize', scheduleSave)
  mainWindow.on('move', scheduleSave)
  mainWindow.on('close', saveWindowState)
  // Quit confirmation (batch R; Orca's §1
  // confirmCloseRunningConversation): closing the window while any
  // conversation has work in flight asks first — the renderer shows
  // the confirmation and answers through app:confirmClose, which
  // re-enters here with the guard lifted. The toggle off, or no work
  // running, closes as always.
  mainWindow.on('close', (event) => {
    if (closeConfirmed) return
    if (!getChatBehavior().confirmCloseRunningConversation) return
    if (!sessions.anyWorkRunning()) return
    event.preventDefault()
    mainWindow.webContents.send('app:closeRequested')
  })

  // Batch AP: the renderer's custom titlebar drops its traffic-light
  // pad in full screen (the lights are hidden there), mirroring Orca's
  // layout state.
  mainWindow.on('enter-full-screen', () => {
    mainWindow.webContents.send('app:fullScreen', true)
  })
  mainWindow.on('leave-full-screen', () => {
    mainWindow.webContents.send('app:fullScreen', false)
  })
  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// HTTP/1.1 compatibility mode (batch R; Orca's §21): the switch is
// read once at launch, before the app is ready — a change takes
// effect on the next start, as the settings row says.
if (getHttp1CompatibilityMode()) {
  app.commandLine.appendSwitch('disable-http2')
}

void app.whenReady().then(() => {
  // Login state is judged in the main process at list time, from the
  // credential files inside each account's folder. A bot's status is the
  // status of the account it references.
  ipcMain.handle('bots:list', (): Promise<BotSummary[]> =>
    Promise.all(listBots().map(botSummary))
  )
  ipcMain.handle('bots:create', (_event, input: CreateBotInput) => {
    const bot = createBot(input)
    // A bot created on a fresh auto-account starts from the mirrored
    // config too (batch L, F3); for an existing account this is a
    // cheap refresh.
    try {
      if (bot.agent !== 'opencode-go') syncAccountConfig(bot.agent, bot.account)
    } catch {
      // The mirror records its own failures as account warnings.
    }
    return bot.agent === 'opencode-go' ? botSummary(bot) : bot
  })
  // Bot administration (BENCHMARK §1): delete archives the bot's folder
  // under the trash dir (the account is untouched) and removes its
  // out-of-home memory history; rename rewrites the record in place
  // (the folder and stable UUID do not move); a model change drops the
  // live session like an account switch does, since the model is a
  // launch-time choice.
  ipcMain.handle('bots:delete', (_event, botName: string): { archivedTo: string } => {
    const bot = findBot(botName)
    // Delete guard: a bot whose workers are mid-run is not archived
    // from under them — their records and worktrees live in the bot's
    // folder, and a run settling into the archived folder would
    // resurrect it as a phantom. (Orca deletes a bot's automations
    // before the bot for the same reason: nothing may still be
    // running when the teardown starts.)
    if (workers.hasLiveRuns(botName)) {
      throw new Error(
        t('ワーカーが実行中のため削除できません。タスクが終わってから削除してください。')
      )
    }
    sessions.disposeBot(botName)
    const archivedTo = deleteBot(botName)
    removeBotMemoryHistory(bot.id)
    return { archivedTo }
  })
  ipcMain.handle(
    'bots:rename',
    (_event, botName: string, newName: string): Promise<BotSummary> => {
      findBot(botName)
      sessions.disposeBot(botName)
      return botSummary(renameBot(botName, newName))
    }
  )
  ipcMain.handle(
    'bots:setModel',
    (_event, botName: string, model: string | null): Promise<BotSummary> => {
      const bot = updateBotModel(botName, model)
      sessions.disposeBot(botName)
      return botSummary(bot)
    }
  )
  // The bot's reasoning effort (batch M): the settings effort picker
  // writes the record; like the model, the live session is dropped —
  // for Claude the effort is a launch option, and one posture for
  // all three providers keeps the semantics single.
  ipcMain.handle(
    'bots:setEffort',
    (_event, botName: string, effort: string | null): Promise<BotSummary> => {
      const bot = updateBotEffort(botName, effort)
      sessions.disposeBot(botName)
      return botSummary(bot)
    }
  )
  ipcMain.handle(
    'bots:setPaused',
    (_event, botName: string, paused: boolean): Promise<BotSummary> => {
      // No session drop: pausing refuses new sends and leaves a running
      // turn (and the session) exactly as it is.
      const bot = updateBotPaused(botName, paused)
      if (paused) workers.clearHomeRequest(bot)
      sessions.syncQueue(bot)
      return botSummary(bot)
    }
  )
  // The bot's permission choice (batch E item 2): the settings radio
  // rows write the record; the live session is NOT dropped — it
  // applies the new choice from the next turn (mid-turn turns finish
  // under the mode they started with). A conversation whose mode was
  // set in the composer keeps it (stickiness, sessions.ts).
  ipcMain.handle(
    'bots:setPermissionMode',
    (_event, botName: string, choice: PermissionChoice): Promise<BotSummary> => {
      const bot = updateBotPermissionMode(botName, choice)
      sessions.noteBotPermissionChanged(bot)
      return botSummary(bot)
    }
  )
  // The composer's per-conversation permission picker: live state in
  // the session manager, not the record.
  ipcMain.handle(
    'session:setPermissionMode',
    (_event, botName: string, choice: PermissionChoice) => {
      const bot = findBot(botName)
      sessions.setPermissionChoice(bot, choice)
      return sessions.activeCodexMode(bot)
    }
  )
  ipcMain.handle('session:clearPermissionMode', (_event, botName: string) => {
    const bot = findBot(botName)
    sessions.clearPermissionChoice(bot)
    return sessions.activeCodexMode(bot)
  })
  // The host chat permission default (the record choice 'own'
  // resolves through it): read and written from the settings 権限
  // group; a change re-resolves every conversation running on 'own'.
  ipcMain.handle('app:getChatPermission', (): PermissionChoice => getChatPermissionChoice())
  ipcMain.handle('app:setChatPermission', (_event, choice: PermissionChoice) => {
    setChatPermissionChoice(choice)
    sessions.refreshPermissionChoices(listBots())
  })
  // The chat's appearance (settings.ts, Orca's native chat appearance
  // ranges): read and patched from the settings surface; the renderer
  // applies the returned value to the chat.
  ipcMain.handle('app:getAppearance', (): ChatAppearance => getChatAppearance())
  ipcMain.handle(
    'app:setAppearance',
    (_event, patch: Partial<ChatAppearance>): ChatAppearance => setChatAppearance(patch)
  )
  // Agent availability and install (agents.ts): the creation flow
  // checks whether a picked agent's CLI exists here, and offers its
  // install one-liner when it does not.
  ipcMain.handle('agents:availability', (_event, kind: AgentKind) => agentAvailability(kind))
  ipcMain.handle('agents:install', (_event, kind: AgentKind) => installAgent(kind))
  // The bot's notification toggles (batch E item 1): per-bot opt-in,
  // off by default; the record is the whole surface.
  ipcMain.handle(
    'bots:setNotifications',
    (
      _event,
      botName: string,
      patch: Partial<BotNotifications>
    ): Promise<BotSummary> => botSummary(updateBotNotifications(botName, patch))
  )
  // The bot's notification mute: silences desktop delivery regardless
  // of the toggles above; the dock badge is unaffected.
  ipcMain.handle(
    'bots:setNotificationsMuted',
    (_event, botName: string, muted: boolean): Promise<BotSummary> =>
      botSummary(updateBotNotificationsMuted(botName, muted))
  )
  // The bot's avatar (batch G): a mascot / upload reference / initial
  // tile on the record, the sidebar order, and the upload path — the
  // owner picks a source image (any common format, for cropping in
  // the renderer), and the cropped PNG comes back through
  // saveAvatarUpload, which enforces Orca's isBotAvatarImage rules.
  ipcMain.handle(
    'bots:setAvatar',
    (_event, botName: string, avatar: string | null): Promise<BotSummary> =>
      botSummary(updateBotAvatar(botName, avatar))
  )
  ipcMain.handle(
    'bots:setOrder',
    (_event, names: string[]): Promise<BotSummary[]> =>
      Promise.all(setBotOrder(names).map(botSummary))
  )
  ipcMain.handle('bots:avatarData', (_event, botName: string): string | null => {
    findBot(botName)
    return readBotAvatarDataUrl(botName)
  })
  ipcMain.handle(
    'bots:saveAvatarUpload',
    (_event, botName: string, bytes: Uint8Array): Promise<BotSummary> =>
      botSummary(saveBotAvatarUpload(botName, bytes))
  )
  ipcMain.handle('bots:pickAvatarSource', async (_event, botName: string) => {
    findBot(botName)
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      properties: ['openFile'] as const,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
    }
    const result = window
      ? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
      : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
    if (result.canceled || !result.filePaths[0]) return null
    const path = result.filePaths[0]
    if (statSync(path).size > 10 * 1024 * 1024) {
      throw new Error('Avatar source image is too large (max 10 MB)')
    }
    const mimeByExtension: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif'
    }
    const mime = mimeByExtension[extname(path).toLowerCase()] ?? 'application/octet-stream'
    return {
      dataUrl: `data:${mime};base64,${readFileSync(path).toString('base64')}`,
      fileName: basename(path)
    }
  })
  // Opening a first-run bot's chat sends its creation kickoff (at most
  // twice ever; the manager guards every repeat).
  ipcMain.handle('bots:kickoff', (_event, botName: string) => {
    sessions.kickoff(findBot(botName))
  })
  // The persisted conversation, read back from the bot's journal so the
  // chat survives app restarts.
  ipcMain.handle('bots:history', (_event, botName: string): JournalMessage[] => {
    const bot = findBot(botName)
    // Opening the chat is also where a send queue persisted across a
    // restart is restored, shown, and resumed (sessions.syncQueue).
    sessions.syncQueue(bot)
    return loadHomeHistory(botName)
  })
  ipcMain.handle('bots:setAccount', (_event, botName: string, accountName: string) => {
    const bot = updateBotAccount(botName, accountName)
    workers.clearHomeRequest(bot)
    // The live session still runs with the old account's environment.
    sessions.disposeBot(botName)
    return botSummary(bot)
  })
  // Bot-scoped login handlers are a shortcut for "log in to this bot's
  // account"; the account-scoped handlers below are the primary surface.
  ipcMain.handle('bots:login', (_event, botName: string) => {
    logins.startForBot(findBot(botName))
  })
  ipcMain.handle('bots:loginInput', (_event, botName: string, text: string) => {
    logins.sendInput(botTarget(botName), text)
  })
  ipcMain.handle('bots:loginCancel', (_event, botName: string) => {
    logins.cancel(botTarget(botName))
  })
  ipcMain.handle('accounts:defaultOpenCode', () => checkGoLogin(GO_SYSTEM))
  ipcMain.handle('accounts:list', (): Promise<AccountSummary[]> =>
    Promise.all(
      // The owner's stored per-provider order (batch R) dresses the
      // name order the store reads.
      orderAccounts(listAccounts()).map(async (account) => ({
        ...account,
        loginStatus: await getLoginStatus(account.provider, account.name),
        identity: await getAccountIdentity(account.provider, account.name),
        configSync: readConfigSyncState(account.provider, account.name),
        agyAuthSummary:
          account.provider === 'antigravity' ? agyAuthSummary(account.name) : null
      }))
    )
  )
  ipcMain.handle(
    'accounts:create',
    async (_event, input: CreateAccountInput): Promise<AccountSummary> => {
      const account = createAccount(input)
      // Config inheritance starts at creation (batch L, F3): the
      // account home opens with the owner's real config mirrored in.
      syncAccountConfig(account.provider, account.name)
      return {
        ...account,
        loginStatus: await getLoginStatus(account.provider, account.name),
        identity: await getAccountIdentity(account.provider, account.name),
        configSync: readConfigSyncState(account.provider, account.name),
        agyAuthSummary:
          account.provider === 'antigravity' ? agyAuthSummary(account.name) : null
      }
    }
  )
  // The account display label (batch W; Orca's account rename):
  // presentation only — the record's displayName field changes, the
  // folder, the slug and every reference stay put. Answers with the
  // fresh summary, like the other account setters.
  ipcMain.handle(
    'accounts:setDisplayName',
    async (
      _event,
      target: LoginTarget,
      label: string | null
    ): Promise<AccountSummary> => {
      if (typeof label === 'string' && label.trim().length > MAX_DISPLAY_NAME_LENGTH) {
        throw new Error(
          t('表示名は {max} 文字以内で入力してください', { max: MAX_DISPLAY_NAME_LENGTH })
        )
      }
      const account = setAccountDisplayName(target.provider, target.name, label)
      if (!account) {
        throw new Error(`Unknown account: ${target.provider}/${target.name}`)
      }
      return {
        ...account,
        loginStatus: await getLoginStatus(account.provider, account.name),
        identity: await getAccountIdentity(account.provider, account.name),
        configSync: readConfigSyncState(account.provider, account.name),
        agyAuthSummary:
          account.provider === 'antigravity' ? agyAuthSummary(account.name) : null
      }
    }
  )
  // Re-run one account's config mirror on demand (batch L, F3): the
  // account card's refresh, for when the owner just edited the real
  // config and wants the account to follow now.
  ipcMain.handle(
    'accounts:refreshConfig',
    async (_event, target: LoginTarget): Promise<AccountSummary> => {
      const state = syncAccountConfig(target.provider, target.name)
      const account = listAccounts().find(
        (entry) => entry.provider === target.provider && entry.name === target.name
      )
      if (!account) throw new Error(`Unknown account: ${target.provider}/${target.name}`)
      return {
        ...account,
        loginStatus: await getLoginStatus(account.provider, account.name),
        identity: await getAccountIdentity(account.provider, account.name),
        configSync: state,
        agyAuthSummary:
          account.provider === 'antigravity' ? agyAuthSummary(account.name) : null
      }
    }
  )
  // The agy sign-in method (batch L, F9): the method choice lives on
  // the account record; the API key is sealed by agy-auth and never
  // crosses IPC back out — only its existence is reported.
  ipcMain.handle(
    'accounts:setAgyAuth',
    (_event, target: LoginTarget, patch: Partial<AgyAuthSettings>) => {
      if (target.provider !== 'antigravity') {
        throw new Error(t('サインイン方法の選択は Antigravity のアカウントだけです。'))
      }
      setAgyAuth(target.name, patch)
      return agyAuthSummary(target.name)
    }
  )
  ipcMain.handle(
    'accounts:setAgyApiKey',
    async (_event, target: LoginTarget, apiKey: string) => {
      if (target.provider !== 'antigravity') {
        throw new Error(t('Gemini API キーは Antigravity のアカウントだけです。'))
      }
      await saveAgyApiKey(target.name, apiKey)
      setAgyAuth(target.name, { method: 'gemini-api-key' })
      return agyAuthSummary(target.name)
    }
  )
  ipcMain.handle('accounts:clearAgyApiKey', (_event, target: LoginTarget) => {
    if (target.provider !== 'antigravity') {
      throw new Error(t('Gemini API キーは Antigravity のアカウントだけです。'))
    }
    clearAgyApiKey(target.name)
    return agyAuthSummary(target.name)
  })
  // Agent-CLI updates (batch L, F4): the check is gated by the host
  // toggle; running an update is always the owner's explicit press.
  ipcMain.handle(
    'agents:updateCheck',
    async (): Promise<CliUpdateStatus[]> => {
      if (!getCliUpdateChecks()) return []
      return Promise.all(
        (['claude-code', 'codex', 'antigravity', 'opencode-go'] as AgentKind[]).map((kind) =>
          checkCliUpdate(kind)
        )
      )
    }
  )
  ipcMain.handle(
    'agents:runUpdate',
    (_event, kind: AgentKind): Promise<CliUpdateRunResult> => runCliUpdate(kind)
  )
  // The host integration settings (batch L, F4/F5): keep-awake mode
  // and the CLI update-check toggle, on the ホスト settings page.
  ipcMain.handle('app:getHostIntegration', () => ({
    computerAwakeMode: getComputerAwakeMode(),
    cliUpdateChecks: getCliUpdateChecks(),
    keepAwakeActive: keepAwake.active
  }))
  ipcMain.handle(
    'app:setComputerAwakeMode',
    (_event, mode: ComputerAwakeMode) => {
      const settings = setComputerAwakeMode(mode)
      keepAwake.setMode(settings.computerAwakeMode)
      return {
        computerAwakeMode: settings.computerAwakeMode,
        cliUpdateChecks: settings.cliUpdateChecks,
        keepAwakeActive: keepAwake.active
      }
    }
  )
  ipcMain.handle('app:setCliUpdateChecks', (_event, enabled: boolean) => {
    const settings = setCliUpdateChecks(enabled)
    return {
      computerAwakeMode: settings.computerAwakeMode,
      cliUpdateChecks: settings.cliUpdateChecks,
      keepAwakeActive: keepAwake.active
    }
  })
  ipcMain.handle('accounts:delete', async (_event, target: LoginTarget) => {
    // Delete guard: an account with a login flow in flight is not
    // deleted mid-flow — the flow writes credentials into the very
    // folder deletion removes. (deleteAccount itself refuses while
    // any bot — or any bot's worker definition — references the
    // account.)
    if (logins.isRunning(target)) {
      throw new Error(
        t('ログイン処理中のため削除できません。ログインが終わってから削除してください。')
      )
    }
    await deleteAccount(target.provider, target.name)
  })
  ipcMain.handle(
    'accounts:login',
    (_event, target: LoginTarget, options?: { linkOnly?: boolean }) => {
      logins.start(target, options)
    }
  )
  ipcMain.handle('accounts:loginInput', (_event, target: LoginTarget, text: string) => {
    logins.sendInput(target, text)
  })
  ipcMain.handle('accounts:loginCancel', (_event, target: LoginTarget) => {
    logins.cancel(target)
  })
  ipcMain.handle('session:homeAuto', (event, name: string) => {
    assertBotsEnabled()
    assertHomeSender(event)
    return workers.homeAutoStatus(findBot(name))
  })
  ipcMain.handle('session:setHomeAuto', (event, name: string, context: string, publicKey: string | null) => {
    assertBotsEnabled()
    assertHomeSender(event)
    const bot = findBot(name)
    if (workers.homeAutoStatus(bot).context !== context) throw new Error('Home target changed.')
    workers.setHomeAuto(bot, publicKey)
  })
  ipcMain.handle(
    'session:send',
    (_event, botName: string, text: string, attachments?: SessionAttachment[], queue = true) => {
      assertBotsEnabled()
      const staged = validateAttachments(botName, attachments)
      if (attachments?.length && (staged?.length !== attachments.length ||
          staged.some(file => !statSync(file.path, { throwIfNoEntry: false })?.isFile()))) {
        throw new Error(t('添付ファイルを確認できないため、下書きに戻しました。'))
      }
      const bot = findBot(botName)
      const deliver = (message: string, trustedHome = false) => {
        if (!queue) {
          return sessions.sendOwnerMessage(bot, message, staged, trustedHome)
        }
        sessions.send(bot, message, staged ? { attachments: staged } : undefined, trustedHome)
      }
      // A background sender may still send ordinary chat, but cannot
      // establish the preceding owner request or authorize its result.
      const trustedHome = isHomeSender(_event)
      return deliver(text, trustedHome)
    }
  )
  ipcMain.handle('session:stop', (_event, botName: string) => {
    sessions.stop(findBot(botName))
  })
  ipcMain.handle('session:removeQueued', (_event, botName: string, id: string) => {
    sessions.removeQueuedById(findBot(botName), id)
  })
  ipcMain.handle('session:cancelAutoContinue', (_event, botName: string) => {
    sessions.cancelAutoContinue(botName)
  })
  ipcMain.handle(
    'session:resumeAutoContinue',
    (_event, botName: string, resetsAt: string) => {
      sessions.resumeAutoContinue(findBot(botName), resetsAt)
    }
  )
  ipcMain.handle('session:continueAfterLimit', (_event, botName: string) => {
    sessions.continueAfterLimit(botName)
  })
  ipcMain.handle('session:steerQueued', (_event, botName: string, id: string) => {
    assertBotsEnabled()
    return sessions.steerQueued(findBot(botName), id)
  })
  ipcMain.handle(
    'session:editQueued',
    (_event, botName: string, id: string, text: string) => {
      sessions.editQueued(findBot(botName), id, text)
    }
  )
  ipcMain.handle('session:reorderQueued', (_event, botName: string, ids: string[]) => {
    sessions.reorderQueued(findBot(botName), ids)
  })
  ipcMain.handle('session:sendAllQueued', (_event, botName: string, ids: string[]) => {
    assertBotsEnabled()
    return sessions.sendAllQueued(findBot(botName), ids)
  })
  ipcMain.handle('session:releaseQueue', (_event, botName: string) => {
    sessions.releaseQueue(findBot(botName))
  })
  // A composer scope (batch N): absent is the bot's main
  // conversation; `chatId` addresses one of its side chats, and
  // `groupId` addresses this bot's thread in that group (the group
  // composer asks per member bot, never for the room as a whole).
  type ComposerScopeArg = { chatId?: string; groupId?: string } | null | undefined
  ipcMain.handle(
    'session:setModel',
    (
      _event,
      botName: string,
      model: string | null,
      scope?: ComposerScopeArg
    ) => {
      const bot = findBot(botName)
      if (scope?.chatId) sessions.setChatModelChoice(bot, scope.chatId, model)
      else if (scope?.groupId) sessions.setGroupModelChoice(bot, scope.groupId, model)
      else sessions.setModelChoice(bot, model)
    }
  )
  ipcMain.handle(
    'session:setEffort',
    (
      _event,
      botName: string,
      effort: string | null,
      scope?: ComposerScopeArg
    ) => {
      const bot = findBot(botName)
      if (scope?.chatId) sessions.setChatEffortChoice(bot, scope.chatId, effort)
      else if (scope?.groupId) sessions.setGroupEffortChoice(bot, scope.groupId, effort)
      else sessions.setEffortChoice(bot, effort)
    }
  )
  ipcMain.handle(
    'session:setMode',
    (
      _event,
      botName: string,
      choice: string | null,
      scope?: ComposerScopeArg
    ) => {
      const bot = findBot(botName)
      if (scope?.chatId) sessions.setChatModeChoice(bot, scope.chatId, choice)
      else if (scope?.groupId) sessions.setGroupModeChoice(bot, scope.groupId, choice)
      else sessions.setModeChoice(bot, choice)
    }
  )
  // Prompt-suggestion reader interest (batch BP): the renderer
  // declares it for the conversation on screen (main or a side
  // chat) while the host setting is on; generation is gated on it.
  // Group threads show no ghost, so the group scope never declares.
  ipcMain.handle(
    'session:setPromptSuggestionInterest',
    (_event, botName: string, wanted: boolean, scope?: ComposerScopeArg) => {
      const bot = findBot(botName)
      sessions.setPromptSuggestionInterest(bot, wanted, scope?.chatId)
    }
  )
  ipcMain.handle(
    'session:composerCatalog',
    async (_event, botName: string, scope?: ComposerScopeArg) => {
    const bot = findBot(botName)
    const live = scope
      ? sessions.liveSessionInfoFor(bot, scope)
      : sessions.liveSessionInfo(bot)
    // The picker's model list (batch M): the live session's own list
    // first, then the account's live resolution (a throwaway probe,
    // cached), then the static catalog. Only a LIVE list is
    // authoritative for the stored-model check below — a catalog
    // that merely lags the provider must never declare a stored
    // model dead.
    let models: ModelOption[]
    let liveList = false
    if (live.models) {
      models = live.models
      liveList = true
    } else {
      const resolved = await resolveAccountModels(bot.agent, bot.account)
      models = bot.agent === 'opencode-go' || resolved.models.length > 0 ? resolved.models : catalogModels(bot.agent)
      liveList = resolved.source === 'live'
    }
    // The conversation's own choices (batch N): a scoped catalog
    // reads the scoped conversation's pick, never the main one's.
    const modelChoice = scope?.chatId
      ? sessions.chatModelChoiceFor(bot, scope.chatId)
      : scope?.groupId
        ? sessions.groupModelChoiceFor(bot, scope.groupId)
        : sessions.modelChoiceFor(bot)
    const effortChoice = scope?.chatId
      ? sessions.chatEffortChoiceFor(bot, scope.chatId)
      : scope?.groupId
        ? sessions.groupEffortChoiceFor(bot, scope.groupId)
        : sessions.effortChoiceFor(bot)
    // The stored/chosen model validated against the authoritative
    // list: unknown → the composer and settings say so and name what
    // runs instead (the provider default); the turn itself falls
    // back in the session (sessions.ts), never a hard failure.
    const modelFallback =
      bot.agent !== 'opencode-go' && modelChoice && liveList && models.length > 0 && !modelKnownInList(modelChoice, models)
        ? { stored: modelChoice, using: defaultModelOf(models)?.label ?? null }
        : null
    // The effort picker's levels: the effective model's own row
    // first, then the live session's advertised surface (agy's ACP
    // thought level), then the provider's ladder. agy without a
    // surface offers no effort control at all.
    const effectiveRow = modelChoice
      ? (models.find((row) => row.id === modelChoice || row.resolvedModel === modelChoice) ??
        null)
      : (models.find((row) => row.isDefault) ?? null)
    const efforts =
      effectiveRow?.efforts ??
      live.efforts ??
      (bot.agent === 'antigravity' ? [] : providerEfforts(bot.agent))
    // The mode layer (batch BN-6): the conversation's mode choice
    // and the descriptor the effective model's row advertises —
    // Claude's fast-mode flag for a model that supports it, Codex's
    // service tiers as a select. No surface, no control.
    const modeChoice = scope?.chatId
      ? sessions.chatModeChoiceFor(bot, scope.chatId)
      : scope?.groupId
        ? sessions.groupModeChoiceFor(bot, scope.groupId)
        : sessions.modeChoiceFor(bot)
    const modeRow = effectiveRow ?? models[0] ?? null
    const mode =
      bot.agent === 'claude-code' && modeRow?.supportsFastMode
        ? { kind: 'fast' as const, on: modeChoice === 'fast' }
        : bot.agent === 'codex' && modeRow?.serviceTiers && modeRow.serviceTiers.length > 0
          ? { kind: 'tier' as const, tiers: modeRow.serviceTiers, choice: modeChoice }
          : null
    // Effort stops weakest-first, with an advertised Ultracode mode
    // split out into its own toggle beside the stops (batch BN-6).
    const { efforts: effortStops, ultracode } = splitUltracodeEffort(
      orderEffortLevels(efforts)
    )
    return {
      models,
      modelChoice,
      modelFallback,
      efforts: effortStops,
      effortChoice,
      effortAvailable: effortStops.length > 0 || ultracode !== null,
      ultracode,
      mode,
      skills: listSkills(bot),
      commands: live.commands ?? [],
      planAvailable: live.planAvailable,
      planOn: scope ? false : sessions.planModeFor(bot)
    }
  })
  // The main composer's @ file references (batch BN-6): the bot's
  // own folder, walked shallowly — hidden entries and dependency
  // trees are not reference material. Paths come back relative,
  // folders with a trailing slash; the renderer ranks and caps.
  ipcMain.handle(
    'session:listBotFiles',
    async (_event, botName: string): Promise<string[]> => {
      const bot = findBot(botName)
      const root = botDir(bot.name)
      const out: string[] = []
      const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
        if (out.length >= 1000 || depth > 6) return
        let entries
        try {
          entries = await readdir(dir, { withFileTypes: true })
        } catch {
          return
        }
        entries.sort((a, b) => a.name.localeCompare(b.name))
        for (const entry of entries) {
          if (out.length >= 1000) return
          if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name
          if (entry.isDirectory()) {
            out.push(`${rel}/`)
            await walk(join(dir, entry.name), rel, depth + 1)
          } else if (entry.isFile()) {
            out.push(rel)
          }
        }
      }
      await walk(root, '', 0)
      return out
    }
  )
  // The project path's folder picker (batch BN-3): one directory,
  // answered as its path, or null when the owner cancels.
  ipcMain.handle('app:pickFolder', async (): Promise<string | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { properties: ['openDirectory'] as const }
    const result = window
      ? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
      : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
    if (result.canceled) return null
    return result.filePaths[0] ?? null
  })
  ipcMain.handle('session:pickAttachments', async (_event, botName: string) => {
    const bot = findBot(botName)
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { properties: ['openFile', 'multiSelections'] as const }
    const result = window
      ? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
      : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
    if (result.canceled) return []
    return stageAttachmentFiles(bot.name, result.filePaths)
  })
  // Composer drag-and-drop (batch Y): the renderer resolves dropped
  // files to local paths (webUtils.getPathForFile in the preload)
  // and stages them here — the same intake loop as the picker, so a
  // drop and a pick validate, cap and skip identically.
  ipcMain.handle(
    'session:stageAttachments',
    (_event, botName: string, paths: string[]): SessionAttachment[] => {
      const bot = findBot(botName)
      const clean = Array.isArray(paths)
        ? paths.filter((path): path is string => typeof path === 'string' && path.length > 0)
        : []
      return stageAttachmentFiles(bot.name, clean)
    }
  )
  // Composer paste intake (batch AM): a pasted image arrives as
  // bytes (the clipboard has no path for it), and a long paste
  // arrives as text to stage as a "Pasted text" file — the same
  // attachments directory and caps as picked files. The group form
  // returns a temp source path instead: a room stages per responder
  // at delivery time.
  ipcMain.handle(
    'session:stageAttachmentData',
    (_event, botName: string, name: string, data: ArrayBuffer): SessionAttachment => {
      const bot = findBot(botName)
      return stageAttachmentData(bot.name, String(name ?? ''), Buffer.from(data))
    }
  )
  ipcMain.handle(
    'session:stagePastedText',
    (_event, botName: string, text: string): SessionAttachment => {
      const bot = findBot(botName)
      return stagePastedText(bot.name, String(text ?? ''))
    }
  )
  ipcMain.handle(
    'session:stageTempFile',
    (_event, name: string, data: ArrayBuffer): string => {
      return stageTempFile(String(name ?? ''), Buffer.from(data))
    }
  )
  ipcMain.handle('session:clearConversation', (_event, botName: string, requireEmptyQueue?: boolean) => {
    return sessions.clearConversation(findBot(botName), requireEmptyQueue)
  })
  ipcMain.handle('session:forkConversation', (_event, botName: string) => {
    return sessions.forkConversation(findBot(botName))
  })
  ipcMain.handle(
    'session:rewindConversation',
    (_event, botName: string, turnId: string, chatId?: string) => {
      return sessions.rewindConversation(
        findBot(botName),
        String(turnId ?? ''),
        typeof chatId === 'string' && chatId ? chatId : undefined
      )
    }
  )
  ipcMain.handle(
    'session:forkConversationAt',
    (_event, botName: string, turnId: string, chatId?: string) => {
      return sessions.forkConversationAt(
        findBot(botName),
        String(turnId ?? ''),
        typeof chatId === 'string' && chatId ? chatId : undefined
      )
    }
  )
  ipcMain.handle('session:compactConversation', (_event, botName: string) => {
    return sessions.compactConversation(findBot(botName))
  })
  ipcMain.handle('session:setPlanMode', (_event, botName: string, on: boolean) => {
    return sessions.setPlanMode(findBot(botName), on)
  })
  ipcMain.handle(
    'session:approval',
    (
      _event,
      botName: string,
      requestId: string,
      decision: ApprovalDecision,
      feedback?: string
    ) => {
      sessions.respondApproval(
        findBot(botName),
        requestId,
        decision === 'allow' || decision === 'allow_always' ? decision : 'deny',
        typeof feedback === 'string' && feedback ? feedback : undefined
      )
    }
  )
  ipcMain.handle(
    'session:question',
    (_event, botName: string, requestId: string, answers: QuestionAnswers) => {
      sessions.respondQuestion(findBot(botName), requestId, answers)
    }
  )
  ipcMain.handle('session:dismissQuestion', (_event, botName: string, requestId: string) => {
    sessions.dismissQuestion(findBot(botName), requestId)
  })
  // Projects and workers (BENCHMARK §4, §79): the host project
  // registry and each bot's references into it, edited from the
  // settings surfaces. Changing them does not touch the bot's live
  // session — they take effect at the next dispatch.
  const projectSummary = (project: ReturnType<typeof listProjects>[number]): ProjectSummary => ({
    ...project,
    referencingBots: referencingBots(project.name)
  })
  ipcMain.handle('projects:suggestSetup', (_event, name: string) => suggestProjectSetup(name))
  // Repository setup trust (#97): the host reads the project's
  // orca.yaml itself; approval records that read's content hash
  // against the project, and a later change mismatches again.
  ipcMain.handle('projects:repoSetup', (_event, name: string) => repoSetupForProject(name))
  ipcMain.handle('projects:approveRepoSetup', (_event, name: string, contentHash: string) => approveProjectRepoSetup(name, contentHash))
  ipcMain.handle('projects:revokeRepoSetup', (_event, name: string) => revokeProjectRepoSetup(name))
  ipcMain.handle('projects:list', (): ProjectSummary[] =>
    listProjects().map(projectSummary)
  )
  ipcMain.handle(
    'projects:create',
    (_event, input: CreateProjectInput): ProjectSummary =>
      projectSummary(createProject(input))
  )
  ipcMain.handle(
    'projects:update',
    (_event, name: string, patch: UpdateProjectPatch): ProjectSummary =>
      projectSummary(updateProject(name, patch))
  )
  ipcMain.handle('projects:delete', (_event, name: string): ProjectSummary[] => {
    deleteProject(name)
    return listProjects().map(projectSummary)
  })
  // Folder bulk import (batch BV): scan one folder for the git
  // repositories nested inside it, then register the picked ones
  // through the registry's own create path (importProjects).
  ipcMain.handle(
    'projects:scanFolder',
    (_event, path: string, options?: RepoScanOptions): Promise<FolderScanResult> =>
      scanFolderForRepos(path, options)
  )
  ipcMain.handle(
    'projects:import',
    (_event, paths: string[]): ProjectImportResultEntry[] => importProjects(paths)
  )
  // The bot's one project setting (batch BX): the binding and its
  // secret grants. Both are launch-time facts (the bound env and
  // the skills listing are built at session launch), so the live
  // sessions drop and the next turn relaunches under the new
  // binding — the model change's posture.
  ipcMain.handle(
    'bots:setBoundProject',
    (_event, botName: string, ref: string | null): Promise<BotSummary> => {
      const bot = updateBotBoundProject(botName, ref)
      workers.clearHomeRequest(bot)
      sessions.disposeBot(botName)
      return botSummary(bot)
    }
  )
  ipcMain.handle(
    'bots:setBoundProjectGrants',
    (_event, botName: string, grants: string[]): Promise<BotSummary> => {
      const bot = updateBotBoundProjectGrants(botName, grants)
      workers.clearHomeRequest(bot)
      sessions.disposeBot(botName)
      return botSummary(bot)
    }
  )
  ipcMain.handle(
    'bots:setWorkerLimit',
    (_event, id: string, key: WorkerLimit, value: number | null) => {
      const bot = updateBotWorkerLimit(id, key, value)
      workers.retryWaitingBriefs(bot)
    }
  )
  ipcMain.handle('bots:setDefaultWorker', (_event, id: string, name: string | null) =>
    setBotDefaultWorker(id, name))
  ipcMain.handle(
    'bots:setWorkers',
    (_event, botName: string, input: WorkerDefinitionInput[]): Promise<BotSummary> =>
      botSummary(updateBotWorkers(botName, input))
  )
  // Worker dispatch (BENCHMARK §4): run a task in the bot's bound
  // project through one of its workers; status and results stream
  // back as worker:event payloads and are listed from the dispatch
  // records. There is no project argument — the binding decides
  // (workers.ts resolveProject refuses an unbound bot).
  ipcMain.handle(
    'workers:dispatch',
    (_event, botName: string, workerName: string, task: string): DispatchSummary => {
      assertBotsEnabled()
      const bot = findBot(botName)
      return workers.dispatch(bot, workerName, task)
    }
  )
  ipcMain.handle('workers:list', (_event, botName: string): DispatchSummary[] => {
    findBot(botName)
    // #156: the list payload carries only a grapheme-safe summary of
    // each result body; the full text stays in main (and on disk)
    // and is fetched on demand (workers:read, workers:progress).
    // The records themselves are never rewritten by this copy.
    return summarizeDispatchesForList(workers.listDispatches(botName))
  })
  // The worker conversation (batch AF): the persistent workers
  // behind the dispatches, one worker read back with its task
  // history, and the owner's direct send — the same manager calls
  // the bot-facing CLI drives, through the owner's door.
  ipcMain.handle('workers:listWorkers', (_event, botName: string): WorkerSummary[] => {
    findBot(botName)
    // #156: same list boundary — only lastTask's result bodies are
    // summarized; counts, reuse, approval mode and the brief the
    // panel search matches on pass through untouched.
    return summarizeWorkersForList(workers.listWorkers(botName))
  })
  ipcMain.handle(
    'workers:read',
    (_event, botName: string, workerId: string): WorkerReadResult => {
      findBot(botName)
      return workers.readWorker(botName, workerId)
    }
  )
  ipcMain.handle(
    'workers:resumeFailed',
    (_event, botName: string, workerId: string, resumeTaskId: string): Promise<DispatchSummary> => {
      assertBotsEnabled()
      return workers.sendToWorker(findBot(botName), workerId, { resumeTaskId })
    }
  )
  ipcMain.handle(
    'workers:sendMessage',
    async (
      _event,
      botName: string,
      workerId: string,
      text: string
    ): Promise<{ queued: boolean; task?: DispatchSummary }> => {
      assertBotsEnabled()
      const bot = findBot(botName)
      return workers.sendOwnerMessage(bot, workerId, text)
    }
  )
  ipcMain.handle(
    'workers:stop',
    async (_event, botName: string, workerId: string): Promise<WorkerSummary> => {
      findBot(botName)
      return workers.stopWorker(botName, workerId)
    }
  )
  ipcMain.handle(
    'workers:progress',
    (_event, botName: string, id: string, action: 'check' | 'stop') => {
      findBot(botName)
      return workers.dispatchProgress(botName, id, action)
    }
  )
  ipcMain.handle(
    'workers:discard',
    async (_event, botName: string, dispatchId: string): Promise<DispatchSummary> => {
      findBot(botName)
      return workers.discard(botName, dispatchId)
    }
  )
  // Worker prompts (batch E item 3): the approvals and questions a
  // worker parked with the owner, answered from the owning bot's
  // chat. The initial list covers prompts parked before the window
  // (re)loaded; live ones arrive as worker:prompt broadcasts.
  ipcMain.handle('workers:pendingPrompts', (_event, botName: string): WorkerPrompt[] => {
    findBot(botName)
    return workers.listPendingPrompts(botName)
  })
  ipcMain.handle(
    'workers:respondApproval',
    (_event, botName: string, requestId: string, decision: ApprovalDecision) => {
      findBot(botName)
      if (!workers.listPendingPrompts(botName).some(prompt => prompt.requestId === requestId)) return
      workers.respondApproval(
        requestId,
        decision === 'allow' || decision === 'allow_always' ? decision : 'deny'
      )
    }
  )
  ipcMain.handle(
    'workers:respondQuestion',
    (_event, botName: string, requestId: string, answers: QuestionAnswers) => {
      findBot(botName)
      workers.respondQuestion(requestId, answers)
    }
  )
  ipcMain.handle(
    'workers:dismissQuestion',
    (_event, botName: string, requestId: string) => {
      findBot(botName)
      workers.dismissQuestion(requestId)
    }
  )
  // The bot items board (items.ts): the owner's surface over the
  // same ItemManager the bot-facing CLI drives. Reads answer with
  // the dressed list (link views resolved, corruption counted);
  // mutations answer with the fresh list, so the panel re-renders
  // from the record. Cross-bot reassign also fires items:event for
  // the target bot via the manager's onChange hook.
  ipcMain.handle(
    'items:list',
    (_event, botName: string): { items: BotItemView[]; corruptCount: number } => {
      return items.listItemViews(findBot(botName))
    }
  )
  ipcMain.handle(
    'items:show',
    (_event, botName: string, uid: string) => {
      const detail = items.showItem(findBot(botName), uid)
      for (const event of detail.events) {
        const ask = event.kind === 'status' && botItemAskOf(event.data.ask)
        if (ask) event.data = { ...event.data, askText: botItemAskText(ask) }
      }
      return detail
    }
  )
  ipcMain.handle(
    'items:create',
    (
      _event,
      botName: string,
      input: {
        title: string
        description?: string
        doneMeans?: string
        status?: BotItemStatus
        forOwner?: boolean
      }
    ): { items: BotItemView[]; corruptCount: number } => {
      const bot = findBot(botName)
      items.addItem(bot, ownerItemActor(), {
        title: input.title,
        description: input.description ?? null,
        doneMeans: input.doneMeans ?? null,
        status: input.status,
        ...(input.forOwner ? { assignee: { kind: 'owner' } as BotItemAssignee } : {})
      })
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle(
    'items:comment',
    (
      _event,
      botName: string,
      uid: string,
      text: string,
      attachments?: SessionAttachment[]
    ) => {
      const bot = findBot(botName)
      // The staged-rows boundary, the sessions' own: only rows the
      // picker actually staged for this bot reach the comment.
      const staged = checkedItemAttachments(bot.name, attachments)
      items.commentItem(
        bot,
        ownerItemActor(),
        uid,
        text,
        { attachments: staged }
      )
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle('items:dictate', (event) => {
    if (process.platform !== 'darwin' || !event.sender.isFocused()) return false
    Menu.sendActionToFirstResponder('startDictation:')
    return true
  })
  ipcMain.handle(
    'items:attachmentDataUrl',
    (_event, botName: string, uid: string, path: string): string | null => {
      const bot = findBot(botName)
      if (!items.hasCommentImage(bot, uid, path)) return null
      return itemImageDataUrl(bot.name, path)
    }
  )
  ipcMain.handle(
    'items:answer',
    (_event, botName: string, uid: string, answers: ItemAskAnswerEntry[]) => {
      const bot = findBot(botName)
      items.answerItem(bot, uid, answers)
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle('items:markSeen', (_event, botName: string) => {
    items.markItemsSeen(findBot(botName))
  })
  ipcMain.handle(
    'items:set',
    (
      _event,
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
    ) => {
      const bot = findBot(botName)
      items.setItem(bot, ownerItemActor(), uid, patch)
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle(
    'items:done',
    (_event, botName: string, uid: string, note?: string) => {
      const bot = findBot(botName)
      items.doneItem(bot, ownerItemActor(), uid, { note })
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle(
    'items:cancel',
    (_event, botName: string, uid: string, reason: string) => {
      const bot = findBot(botName)
      items.cancelItem(bot, ownerItemActor(), uid, { reason })
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle(
    'items:link',
    (_event, botName: string, uid: string, ref: string) => {
      const bot = findBot(botName)
      items.linkItem(bot, ownerItemActor(), uid, ref)
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle(
    'items:snooze',
    (_event, botName: string, uid: string, until: number) => {
      const bot = findBot(botName)
      items.snoozeItem(bot, uid, until)
      return items.listItemViews(bot)
    }
  )
  ipcMain.handle('items:unsnooze', (_event, botName: string, uid: string) => {
    const bot = findBot(botName)
    items.unsnoozeItem(bot, uid)
    return items.listItemViews(bot)
  })
  ipcMain.handle(
    'items:reassign',
    (
      _event,
      botName: string,
      uid: string,
      target: { kind: 'owner' } | { kind: 'bot'; botId: string },
      note?: string
    ) => {
      const bot = findBot(botName)
      const assignee: BotItemAssignee =
        target.kind === 'owner'
          ? { kind: 'owner' }
          : {
              kind: 'bot',
              botId: target.botId,
              name: listBots().find((candidate) => candidate.id === target.botId)?.name ?? null
            }
      items.reassignItem(bot, ownerItemActor(), uid, assignee, note)
      return items.listItemViews(bot)
    }
  )
  // The bot's stored always-allow rules (permissions.json), for the
  // chat's rules bar: list them, and revoke one by index.
  ipcMain.handle('bots:permissionRules', (_event, botName: string): PermissionRule[] => {
    findBot(botName)
    return loadPermissionRules(botName)
  })
  ipcMain.handle(
    'bots:revokePermissionRule',
    (_event, botName: string, index: number): PermissionRule[] => {
      findBot(botName)
      return removePermissionRule(botName, index)
    }
  )
  // The bot's memory surface (BENCHMARK §1): the current MEMORY.md
  // facts and the out-of-home change history, for the settings 記憶
  // groups. A forget / an undo lands in the file, is recorded in the
  // history, and is also applied to any in-flight turn's snapshot so
  // the turn-end guard cannot resurrect what the owner retired; each
  // handler answers with the fresh surface, so the page re-renders
  // from the record, not from optimism.
  const memorySurface = (
    bot: ReturnType<typeof findBot>
  ): {
    facts: BotMemoryFactView[]
    history: BotMemoryHistoryView[]
    topics: BotMemoryTopicView[]
    archive: boolean
  } => {
    const listed = listBotMemoryTopics(bot.name)
    return {
      facts: listBotMemoryFacts(bot.name),
      history: listBotMemoryHistoryView(bot.id),
      topics: listed.topics,
      archive: listed.archive
    }
  }
  ipcMain.handle('bots:memory', (_event, botName: string) => {
    return memorySurface(findBot(botName))
  })
  ipcMain.handle(
    'bots:memoryForget',
    (_event, botName: string, fact: { line: number; text: string }) => {
      const bot = findBot(botName)
      forgetBotMemoryFact(bot, fact)
      return memorySurface(bot)
    }
  )
  // The owner's quick-add of a fact (batch BN-3): same record/history
  // machinery as a forget, answered with the fresh surface.
  ipcMain.handle('bots:memoryAdd', (_event, botName: string, text: string) => {
    const bot = findBot(botName)
    addBotMemoryFact(bot, text)
    return memorySurface(bot)
  })
  // The owner's inline edit of a fact (G12): same record/history
  // machinery as a forget, answered with the fresh surface.
  ipcMain.handle(
    'bots:memoryEdit',
    (_event, botName: string, fact: { text: string }, newText: string) => {
      const bot = findBot(botName)
      editBotMemoryFact(bot, fact, newText)
      return memorySurface(bot)
    }
  )
  ipcMain.handle('bots:memoryUndo', (_event, botName: string, rowId: string) => {
    const bot = findBot(botName)
    undoBotMemoryHistoryRow(bot, rowId)
    return memorySurface(bot)
  })
  // Memory upkeep (S3): the per-bot setting and its last run, the
  // settings write, and the manual "tidy now" — which a paused bot
  // refuses, as Orca's does.
  ipcMain.handle(
    'bots:memoryUpkeep',
    (_event, botName: string): MemoryUpkeepView => memoryUpkeepView(findBot(botName))
  )
  ipcMain.handle(
    'bots:setMemoryUpkeep',
    (
      _event,
      botName: string,
      patch: { on?: boolean; every?: 'night' | 'week' }
    ): MemoryUpkeepView => {
      findBot(botName)
      return memoryUpkeepView(updateBotMemoryUpkeep(botName, patch))
    }
  )
  // Look around (batch BG): the per-bot setting and Up next state,
  // the settings write, Look now, and the owner's Start / Dismiss /
  // seen acts on a suggestion.
  ipcMain.handle(
    'bots:lookAround',
    (_event, botName: string): LookAroundView => lookAroundView(findBot(botName))
  )
  ipcMain.handle(
    'bots:setLookAround',
    (
      _event,
      botName: string,
      patch: {
        on?: boolean
        every?: 'every-4h' | 'every-2h' | 'twice-daily' | 'mornings'
        weekdaysOnly?: boolean
        focus?: string
      }
    ): LookAroundView => {
      findBot(botName)
      return lookAroundView(updateBotLookAround(botName, patch))
    }
  )
  ipcMain.handle('bots:lookNow', (_event, botName: string): LookAroundView => {
    const bot = findBot(botName)
    const outcome = lookNow(bot.id)
    if ('refused' in outcome) {
      throw new Error(
        outcome.refused === 'paused'
          ? t('「{name}」は一時停止中です。', { name: botName })
          : outcome.refused === 'off'
            ? t('見回りはオフになっています。')
            : outcome.refused === 'running'
              ? t('見回り中です。')
              : t('このBotは見回りできません。')
      )
    }
    return lookAroundView(bot)
  })
  ipcMain.handle(
    'bots:startSuggestion',
    (_event, botName: string, suggestionId: string): { ask: string } => {
      const bot = findBot(botName)
      const outcome = startSuggestion(bot.id, suggestionId)
      if (!outcome.ok) throw new Error(`Suggestion ${outcome.refusal}`)
      return { ask: outcome.ask }
    }
  )
  ipcMain.handle('bots:dismissSuggestion', (_event, botName: string, suggestionId: string) => {
    const bot = findBot(botName)
    const outcome = dismissSuggestion(bot.id, suggestionId)
    if (!outcome.ok) throw new Error(`Suggestion ${outcome.refusal}`)
    return lookAroundView(bot)
  })
  ipcMain.handle('bots:markUpNextSeen', (_event, botName: string) => {
    const bot = findBot(botName)
    markUpNextSeen(bot.id)
    return lookAroundView(bot)
  })
  ipcMain.handle('bots:tidyNowMemory', (_event, botName: string) => {
    const bot = findBot(botName)
    if (bot.paused) throw new Error(`Bot "${botName}" is paused`)
    const result = runMemoryUpkeep(bot, new Date())
    if (result) sessions.noteTidyUp(bot, result.changes)
    // The agent half rides along asynchronously (batch AH): the
    // answer keeps carrying the deterministic result, as before.
    kickMemoryUpkeepAgent(bot, new Date(), true)
    return { upkeep: memoryUpkeepView(bot), memory: memorySurface(bot) }
  })
  // Proactive per-account usage (D6): the providers' real reads —
  // Codex live via its app-server, Claude from its sessions'
  // recorded announcements, Antigravity honestly unavailable.
  ipcMain.handle(
    'accounts:usage',
    (_event, provider: AgentKind, account: string, force?: boolean) =>
      getAccountUsage(provider, account, force === true)
  )
  // The creation dialog's model picker (G14, live since batch M):
  // the account's own resolved list when an existing account is
  // picked (a throwaway probe under that account's home, cached);
  // for the dialog's "new login" choice there is no account home
  // yet, so the static catalog stands in — the record is validated
  // against the live list from the first composer catalog on, and a
  // bad pick falls back at turn start instead of failing.
  // The effort ladder rides along (batch N): the dialog's effort
  // picker narrows it by the picked model's own row, exactly as the
  // composer catalog does. Antigravity's ladder is empty — its
  // effort surface is session-advertised only, so the dialog offers
  // no effort pick for it rather than inventing one.
  ipcMain.handle(
    'bots:modelCatalog',
    async (_event, agent: AgentKind, account?: string | null) => {
      const efforts = providerEfforts(agent)
      if (!account) return { models: catalogModels(agent), efforts, source: 'catalog' }
      const resolved = await resolveAccountModels(agent, account)
      return {
        source: resolved.source,
        models: agent === 'opencode-go' || resolved.models.length > 0 ? resolved.models : catalogModels(agent),
        efforts
      }
    }
  )
  // The left sidebar's width (batch M): persisted in the host
  // settings next to the window state, clamped on read and write.
  ipcMain.handle('app:getSidebarWidth', (): number => getSidebarWidth())
  ipcMain.handle(
    'app:setSidebarWidth',
    (_event, width: number): number => setSidebarWidth(width)
  )
  // The right Bot panel's width (batch Q): the same persistence
  // shape as the sidebar's, in the same host settings file.
  ipcMain.handle('app:getPanelWidth', (): number => getPanelWidth())
  ipcMain.handle(
    'app:setPanelWidth',
    (_event, width: number): number => setPanelWidth(width)
  )
  // Schedules (BENCHMARK §5): per-bot definitions in the bot folder,
  // edited as a whole list from the settings surface; the scheduler
  // re-reads them from disk on every pass, so edits apply at once.
  ipcMain.handle('schedules:list', (_event, botName: string): ScheduleSummary[] => {
    findBot(botName)
    return listSchedules(botName)
  })
  ipcMain.handle(
    'schedules:set',
    (_event, botName: string, inputs: ScheduleInput[]): ScheduleSummary[] => {
      findBot(botName)
      return setBotSchedules(botName, inputs)
    }
  )
  // The durable run history behind the settings surface's per-schedule
  // history view (schedule-runs.jsonl, newest last).
  ipcMain.handle('schedules:runs', (_event, botName: string): ScheduleRunRecord[] => {
    findBot(botName)
    return loadScheduleRuns(botName)
  })
  // Run a schedule immediately (Orca's `automations run`): fires in
  // its own thread now, cadence untouched. Throws for a paused bot or
  // a run already in flight; the settings surface shows the error.
  ipcMain.handle(
    'schedules:runNow',
    (_event, botName: string, scheduleId: string): ScheduleSummary[] => {
      assertBotsEnabled()
      findBot(botName)
      if (!scheduler) throw new Error('Scheduler is not running')
      return scheduler.runNow(botName, scheduleId)
    }
  )
  // Validate a schedule definition before saving (the form's 検証）:
  // the save-time validation plus the first firing it would produce.
  ipcMain.handle(
    'schedules:precheck',
    (_event, botName: string, input: ScheduleInput): SchedulePrecheckResult => {
      findBot(botName)
      return precheckSchedule(input)
    }
  )
  // Cancel a schedule's run that is still in flight (Orca's
  // `automations cancel-run`); answers whether a run was cancelled.
  ipcMain.handle(
    'schedules:cancelRun',
    (_event, botName: string, scheduleId: string): boolean => {
      findBot(botName)
      if (!scheduler) throw new Error('Scheduler is not running')
      return scheduler.cancelRun(botName, scheduleId)
    }
  )
  // ---------------------------------------------------------------
  // Batch R (settings parity): the host agent rows, the global
  // settings panes' stores, the per-bot rows, the cross-bot
  // Automations pane, worker cleanup, and diagnostics.
  // ---------------------------------------------------------------
  // Per-agent host rows （この Mac): override / default args /
  // default env / disabled, with the path the override resolves to
  // so a dead override is visible where it is set.
  ipcMain.handle('app:getAgentSettings', (_event, kind: AgentKind) => ({
    settings: getAgentHostSettings(kind),
    resolvedPath: resolveAgentBinary(kind)
  }))
  ipcMain.handle(
    'app:setAgentSettings',
    (_event, kind: AgentKind, patch: Partial<AgentHostSettings>) => {
      const settings = setAgentHostSettings(kind, patch)
      return { settings, resolvedPath: resolveAgentBinary(kind) }
    }
  )
  ipcMain.handle('app:getDefaultAgent', (): AgentKind | null => getDefaultAgent())
  ipcMain.handle('app:setDefaultAgent', (_event, kind: AgentKind | null) =>
    setDefaultAgent(kind)
  )
  ipcMain.handle('app:getBotsEnabled', (): boolean => getBotsEnabled())
  ipcMain.handle('app:setBotsEnabled', (_event, enabled: boolean): boolean => {
    setBotsEnabled(enabled)
    if (enabled) {
      for (const bot of listBots()) sessions.syncQueue(bot)
    }
    return getBotsEnabled()
  })
  ipcMain.handle(
    'app:getNotificationSettings',
    (): GlobalNotificationSettings => getNotificationSettings()
  )
  ipcMain.handle(
    'app:setNotificationSettings',
    (_event, patch: Partial<GlobalNotificationSettings>) =>
      setNotificationSettings(patch)
  )
  ipcMain.handle('notifications:test', (): void => {
    notifications.sendTestNotification()
  })
  ipcMain.handle('app:getChatBehavior', (): ChatBehaviorSettings => getChatBehavior())
  ipcMain.handle(
    'app:setChatBehavior',
    (_event, patch: Partial<ChatBehaviorSettings>) => setChatBehavior(patch)
  )
  ipcMain.handle('app:getKeybindings', (): KeybindingOverrides => getKeybindings())
  ipcMain.handle(
    'app:setKeybindingBindings',
    (_event, actionId: string, bindings: string[] | null) =>
      setKeybindingBindings(actionId, bindings)
  )
  // Batch S (i18n): the stored language setting and the resolved
  // locale for the renderer. A change broadcasts to every window so
  // the UI switches without a restart; main-process copy re-resolves
  // per call from the settings file, so it follows automatically.
  ipcMain.handle('app:getLanguage', (): { language: LanguageSetting; locale: Locale } => ({
    language: getLanguage(),
    locale: resolveLocale(getLanguage(), systemLocale())
  }))
  ipcMain.handle(
    'app:setLanguage',
    (_event, language: LanguageSetting): { language: LanguageSetting; locale: Locale } => {
      const settings = setLanguage(language)
      const locale = resolveLocale(settings.language, systemLocale())
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('app:locale-changed', locale)
      }
      return { language: settings.language, locale }
    }
  )
  // Batch AQ: the usage percentage display mode (used/remaining).
  // A pure display preference; no broadcast is needed — the renderer
  // that changes it re-renders, and other surfaces read it on open.
  ipcMain.handle(
    'app:getUsagePercentageDisplay',
    (): UsagePercentageDisplay => getUsagePercentageDisplay()
  )
  ipcMain.handle(
    'app:setUsagePercentageDisplay',
    (_event, mode: UsagePercentageDisplay): UsagePercentageDisplay =>
      setUsagePercentageDisplay(mode).usagePercentageDisplay
  )
  // The bottom strip's Antigravity Claude/GPT pool visibility: the
  // same pure display-preference shape (no broadcast — the renderer
  // that changes it re-renders, others read it on open).
  ipcMain.handle(
    'app:getShowAntigravityClaudeGptPool',
    (): boolean => getShowAntigravityClaudeGptPool()
  )
  ipcMain.handle(
    'app:setShowAntigravityClaudeGptPool',
    (_event, show: boolean): boolean =>
      setShowAntigravityClaudeGptPool(show).showAntigravityClaudeGptPool
  )
  ipcMain.handle('app:getHostAppearance', (): HostAppearanceSettings => getHostAppearance())
  // Batch BL: the app font control's installed-font enumeration
  // (Orca's settings:listFonts). Cached in system-fonts; an
  // unreadable OS list resolves to [] and the renderer says so.
  ipcMain.handle('app:listFonts', (): Promise<string[]> => listSystemFontFamilies())
  // Batch BN-2 (Orca's shell.pickAudio + notifications.playSound):
  // the sound pane picks a custom file instead of typing its path,
  // and previews the resolved sound at the stored volume. 'default'
  // (the OS sound) and 'none' have nothing to preview — Orca's
  // player likewise never plays its 'system' row.
  ipcMain.handle('app:pickSoundFile', async (): Promise<string | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      properties: ['openFile'] as const,
      filters: [
        { name: 'Audio', extensions: ['aiff', 'aif', 'wav', 'mp3', 'm4a', 'caf', 'aac'] }
      ]
    }
    const result = window
      ? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
      : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('app:previewNotificationSound', async (): Promise<boolean> => {
    const sound = notificationSound()
    if (!sound || sound === 'none') return false
    const path = sound.startsWith('/')
      ? existsSync(sound)
        ? sound
        : null
      : resolveSystemSoundPath(sound)
    if (!path) return false
    return playSoundFile(path, getNotificationSettings().soundVolume / 100)
  })
  ipcMain.handle(
    'app:setHostAppearance',
    (_event, patch: Partial<HostAppearanceSettings>): HostAppearanceSettings => {
      const appearance = setHostAppearance(patch)
      // The native half applies at once: theme source, vibrancy,
      // and the window title on every open window.
      for (const window of BrowserWindow.getAllWindows()) {
        applyNativeAppearance(window)
        applyWindowTitle(window)
      }
      return appearance
    }
  )
  ipcMain.handle('app:getProxySettings', (): ProxySettings => getProxySettings())
  ipcMain.handle(
    'app:setProxySettings',
    (_event, patch: Partial<ProxySettings>) => setProxySettings(patch)
  )
  ipcMain.handle(
    'app:getPromptCacheSettings',
    (): PromptCacheSettings => getPromptCacheSettings()
  )
  ipcMain.handle(
    'app:setPromptCacheSettings',
    (_event, patch: Partial<PromptCacheSettings>) => setPromptCacheSettings(patch)
  )
  ipcMain.handle('app:getHttp1Compatibility', (): boolean => getHttp1CompatibilityMode())
  ipcMain.handle('app:setHttp1Compatibility', (_event, enabled: boolean) =>
    setHttp1CompatibilityMode(enabled)
  )
  ipcMain.handle('app:getIdleStopMinutes', (): number => getIdleStopMinutes())
  ipcMain.handle('app:setIdleStopMinutes', (_event, minutes: number) =>
    setIdleStopMinutes(minutes)
  )
  ipcMain.handle(
    'accounts:reorder',
    (_event, provider: AgentKind, names: string[]): string[] => {
      setAccountOrder(provider, names)
      return getAccountOrder(provider)
    }
  )
  // Per-bot rows (batch R): idle stop / idle compaction, the mascot
  // tile color, the items stale window — each answers with the bot's
  // fresh summary, like the other per-bot setters.
  ipcMain.handle(
    'bots:setIdleStop',
    (_event, botName: string, minutes: number | null): Promise<BotSummary> =>
      botSummary(updateBotIdleStop(botName, minutes))
  )
  ipcMain.handle(
    'bots:setIdleCompaction',
    (_event, botName: string, on: boolean): Promise<BotSummary> =>
      botSummary(updateBotIdleCompaction(botName, on))
  )
  ipcMain.handle(
    'bots:setAvatarColor',
    (_event, botName: string, color: string | null): Promise<BotSummary> =>
      botSummary(updateBotAvatarColor(botName, color))
  )
  ipcMain.handle(
    'bots:setItemsStaleDays',
    (_event, botName: string, days: number | 'never'): Promise<BotSummary> =>
      botSummary(updateBotItemsStaleDays(botName, days))
  )
  // The bot's SOUL.md (batch R, A6): the file is the source of
  // truth; the answer carries the text and how many recorded
  // revisions sit behind it.
  ipcMain.handle('bots:getSoul', (_event, botName: string) => {
    findBot(botName)
    return {
      text: readBotSoul(botName),
      revisions: readBotSoulHistory(botName).length
    }
  })
  ipcMain.handle('bots:setSoul', (_event, botName: string, text: string) => {
    findBot(botName)
    writeBotSoul(botName, text)
    return {
      text: readBotSoul(botName),
      revisions: readBotSoulHistory(botName).length
    }
  })
  // The global Automations pane (batch R, A7): every bot's
  // schedules in one list; edits and runs go through the per-bot
  // handlers above, so the pane invents no second machinery.
  ipcMain.handle('schedules:listAll', (): BotScheduleListing[] =>
    listAllSchedules(listBots().map((bot) => bot.name))
  )
  // The cross-bot run history (batch AV): the 実行 tab of the
  // top-level Automations view reads every bot's history at once.
  ipcMain.handle('schedules:listAllRuns', (): BotScheduleRunListing[] =>
    listAllScheduleRuns(listBots().map((bot) => bot.name))
  )
  // Worker cleanup (batch R; periodic since issue #118): the manual
  // run joins the same sweep the launch and the hourly tick run
  // (plus auto-release), and the activity it and the automatic
  // sweeps leave in the records. The report is the read-only twin:
  // the same verdicts and sizes the settings panel lists.
  ipcMain.handle('workers:cleanupNow', async () => {
    const bots = listBots()
    if (worktreeCleanup) {
      await worktreeCleanup.runNow()
    } else {
      await workers.sweepFinishedWorktrees(bots)
      await workers.autoReleaseIdleWorkers(bots)
    }
    return workers.cleanupActivity(bots)
  })
  ipcMain.handle('workers:cleanupActivity', () => workers.cleanupActivity(listBots()))
  ipcMain.handle('workers:cleanupReport', () =>
    workers.worktreeCleanupReport(listBots())
  )
  // The main conversation's last-activity stamp, for the prompt-
  // cache countdown in the chat header (batch R).
  ipcMain.handle('session:activity', (_event, botName: string) => ({
    lastActivityAt: sessions.sessionLastActivityAt(botName)
  }))
  // Diagnostics bundle (batch R; Orca's §19 export): structure and
  // counts only — the bot-import redaction discipline. No message
  // text, no env values (env rows export as key names), no
  // credentials, no journal content.
  ipcMain.handle('app:exportDiagnostics', async (): Promise<string | null> => {
    const bots = listBots()
    const agentRows = (['claude-code', 'codex', 'antigravity', 'opencode-go'] as AgentKind[]).map(
      (kind) => {
        const row = getAgentHostSettings(kind)
        return {
          provider: kind,
          disabled: row.disabled,
          commandOverride: row.commandOverride,
          resolvedPath: resolveAgentBinary(kind),
          defaultArgsSet: row.defaultArgs.trim().length > 0,
          defaultEnvKeys: Object.keys(row.defaultEnv).sort()
        }
      }
    )
    const bundle = {
      app: { name: 'Manta', version: app.getVersion(), platform: process.platform },
      exportedAt: new Date().toISOString(),
      agents: agentRows,
      accounts: listAccounts().map((account) => ({
        provider: account.provider,
        name: account.name
      })),
      bots: bots.map((bot) => ({
        name: bot.name,
        agent: bot.agent,
        account: bot.account,
        model: bot.model,
        paused: bot.paused,
        boundProject: bot.boundProject,
        workers: bot.workers.length,
        schedules: listSchedules(bot.name).length
      })),
      settings: {
        botsEnabled: getBotsEnabled(),
        idleStopMinutes: getIdleStopMinutes(),
        orchestration: getOrchestrationSettings()
      }
    }
    const result = await dialog.showSaveDialog({
      title: t('診断情報を書き出す'),
      defaultPath: `manta-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return null
    writeFileSync(result.filePath, `${JSON.stringify(bundle, null, 2)}\n`)
    return result.filePath
  })
  // DevTools on demand (batch R; Orca's §21 row): the settings
  // surface's button opens the inspector for its own window.
  ipcMain.handle('app:openDevTools', (event): void => {
    event.sender.openDevTools({ mode: 'detach' })
  })
  // The renderer's answer to a gated window close (batch R): the
  // guard lifts and the close goes through.
  ipcMain.handle('app:confirmClose', (): void => {
    closeConfirmed = true
    for (const window of BrowserWindow.getAllWindows()) window.close()
  })
  // Bot proposals (proposals.ts, F10): the owner's two decisions.
  // Create runs the ordinary creation path and answers with the new
  // bot's summary, so the renderer can select it and start the
  // streamlined login flow when the proposal named no account.
  ipcMain.handle('proposals:list', () => listProposals())
  ipcMain.handle(
    'proposals:create',
    async (_event, proposalId: string): Promise<BotSummary> => {
      const { bot } = proposals.createFromProposal(proposalId)
      return botSummary(bot)
    }
  )
  ipcMain.handle('proposals:dismiss', (_event, proposalId: string) =>
    proposals.dismissProposal(proposalId)
  )
  // Import discovery (bot-import.ts, D3): the other apps' bots on
  // this computer, from folder names and one name line only.
  ipcMain.handle('bots:importSources', () => findBotImportSources())
  // An import Update: the owner asks an already-imported bot to
  // re-read its predecessor and post a fresh (delta) plan. Delivered
  // as a host message in the bot's own conversation — the same wake
  // shape worker and item notices use.
  ipcMain.handle('bots:requestImportUpdate', (_event, botName: string): void => {
    const bot = findBot(botName)
    if (!bot.importedFrom) throw new Error(`Bot "${botName}" was not imported`)
    const app = BOT_IMPORT_APP_LABELS[bot.importedFrom.app]
    sessions.send(
      bot,
      `[Manta: your owner asked for an import update from ${app}. Its files are in ${bot.importedFrom.path}. ` +
        'Re-read the old bot through `manta bot import-read`, post an updated plan with `manta bot import-plan` ' +
        '(set "again": true and put what is already here in the "already" group), and wait for your owner\u2019s answer before changing anything.]',
      // A host instruction, not a message the owner typed: the chat
      // shows it as a system notice (batch AC).
      { hostTurn: 'import-update' }
    )
  })

  // One scheduled run's conversation thread, read from its own journal
  // stream under the bot's threads/ folder (journal.ts scopes).
  ipcMain.handle(
    'bots:threadHistory',
    (_event, botName: string, threadId: string): JournalMessage[] => {
      findBot(botName)
      if (!isValidThreadId(threadId)) return []
      return loadJournal(botName, { threadId })
    }
  )

  // -- Batch K: conversation tree (chats), group chats, MCP, skills,
  // gates, orchestration settings -----------------------------------

  ipcMain.handle('chats:list', (_event, botName: string): BotChatSummary[] => {
    findBot(botName)
    return chatSummaries(botName)
  })
  ipcMain.handle(
    'chats:create',
    (_event, botName: string, title?: string, protectedIds?: string[]) => {
      const chat = sessions.createSideChat(findBot(botName), title, protectedIds)
      return { chatId: chat.id, chats: chatSummaries(botName) }
    }
  )
  ipcMain.handle(
    'chats:rename',
    (_event, botName: string, chatId: string, title: string): BotChatSummary[] => {
      findBot(botName)
      renameBotChat(botName, chatId, title)
      return chatSummaries(botName)
    }
  )
  ipcMain.handle(
    'chats:delete',
    (_event, botName: string, chatId: string): BotChatSummary[] => {
      findBot(botName)
      sessions.disposeChat(botName, chatId)
      deleteBotChat(botName, chatId)
      return chatSummaries(botName)
    }
  )
  ipcMain.handle(
    'chats:send',
    (_event, botName: string, chatId: string, text: string, attachments?: SessionAttachment[]) => {
      assertBotsEnabled()
      sessions.sendChat(findBot(botName), chatId, text, attachments)
    }
  )
  ipcMain.handle('chats:stop', (_event, botName: string, chatId: string) => {
    sessions.stopChat(findBot(botName), chatId)
  })

  ipcMain.handle('groups:list', (): BotGroupSummary[] => groups.summaries())
  ipcMain.handle(
    'groups:create',
    (_event, input: CreateGroupInput): BotGroupSummary[] => {
      createGroup(input)
      return groups.summaries()
    }
  )
  ipcMain.handle(
    'groups:update',
    (_event, groupId: string, patch: Partial<CreateGroupInput>): BotGroupSummary[] => {
      updateGroup(groupId, patch)
      return groups.summaries()
    }
  )
  ipcMain.handle('groups:delete', (_event, groupId: string): BotGroupSummary[] => {
    const group = getGroup(groupId)
    if (group) {
      for (const botId of group.memberBotIds) {
        const bot = getBotById(botId)
        if (bot) sessions.disposeGroupThread(bot.name, groupId)
      }
    }
    deleteGroup(groupId)
    return groups.summaries()
  })
  ipcMain.handle('groups:history', (_event, groupId: string): GroupJournalLine[] => {
    if (!getGroup(groupId)) return []
    return loadGroupJournal(groupId)
  })
  ipcMain.handle(
    'groups:send',
    (_event, groupId: string, text: string, sourcePaths?: string[]) => {
      assertBotsEnabled()
      const clean = Array.isArray(sourcePaths)
        ? sourcePaths.filter((path): path is string => typeof path === 'string' && path.length > 0)
        : undefined
      groups.send(groupId, text, clean)
    }
  )

  // App updates (batch AI, D3): the service is created lazily here
  // because the updater module loads asynchronously. Checks run
  // on the service's own cadence; install is owner-consented only.
  ipcMain.handle('updates:getStatus', (): UpdateSnapshot =>
    updates?.snapshot() ?? { supported: false, status: { state: 'idle' } }
  )
  ipcMain.handle('updates:check', async (): Promise<UpdateSnapshot> => {
    await updates?.check(true)
    return updates?.snapshot() ?? { supported: false, status: { state: 'idle' } }
  })
  ipcMain.handle('updates:install', (): void => {
    updates?.install()
  })
  // The update delay (batch BN-2; Orca's UpdateDelaySetting): the
  // setter stores the normalized days, then re-checks when the
  // current status is one a fresh check can move (Orca's
  // canRecheckAfterDelayChange set) so the row reflects the new
  // delay without waiting a day.
  ipcMain.handle('updates:getDelayDays', (): number => getUpdateDelayDays())
  ipcMain.handle(
    'updates:setDelayDays',
    async (_event, raw: unknown): Promise<number> => {
      const stored = setUpdateDelayDays(
        typeof raw === 'number' ? raw : Number.NaN
      )
      const state = updates?.snapshot().status.state
      if (
        state === 'idle' ||
        state === 'checking' ||
        state === 'not-available' ||
        state === 'available' ||
        state === 'error'
      ) {
        await updates?.check(false)
      }
      return stored
    }
  )
  void loadElectronUpdater().then((mod) => {
    updates = new UpdateService({
      updater: mod?.autoUpdater ?? null,
      packaged: app.isPackaged,
      onStatus: (snapshot) => broadcast('updates:status', snapshot),
      getUpdateDelayDays: () => getUpdateDelayDays()
    })
    broadcast('updates:status', updates.snapshot())
    updates.start()
  })

  // Link previews (batch AI, D1; Orca's linkPreview:get): the
  // renderer asks only when a link is hovered or focused; the
  // fetch itself is guarded and cached in link-preview.ts and
  // never throws — an unusable URL or page is `unavailable`.
  ipcMain.handle(
    'linkPreview:get',
    async (_event, rawArgs?: unknown): Promise<LinkPreviewResult> => {
      const url =
        rawArgs &&
        typeof rawArgs === 'object' &&
        'url' in rawArgs &&
        typeof (rawArgs as { url: unknown }).url === 'string'
          ? (rawArgs as { url: string }).url
          : null
      return url ? getLinkPreview({ url }) : { kind: 'unavailable' }
    }
  )

  ipcMain.handle('mcp:list', (): HostMcpServer[] => listHostMcpServers())
  ipcMain.handle('mcp:add', (_event, raw: unknown): HostMcpServer[] => {
    const server = normalizeMcpServer(raw)
    if (!server) throw new Error('Invalid MCP server entry.')
    return addHostMcpServer(server)
  })
  ipcMain.handle(
    'mcp:update',
    (_event, id: string, raw: unknown): HostMcpServer[] => {
      const server = normalizeMcpServer(raw)
      if (!server) throw new Error('Invalid MCP server entry.')
      return updateHostMcpServer(id, server)
    }
  )
  ipcMain.handle(
    'mcp:setEnabled',
    (_event, id: string, enabled: boolean): HostMcpServer[] =>
      setHostMcpServerEnabled(id, enabled)
  )
  ipcMain.handle('mcp:remove', (_event, id: string): HostMcpServer[] =>
    removeHostMcpServer(id)
  )
  ipcMain.handle('mcp:parsePaste', (_event, text: string): McpServerConfig[] =>
    parseMcpPaste(text)
  )

  ipcMain.handle(
    'bots:setTools',
    async (_event, botName: string, tools: McpServerConfig[]): Promise<BotSummary> => {
      const bot = updateBotTools(botName, tools)
      // The tool set is a launch-time fact: live sessions relaunch
      // with the new set (a removal is a revocation).
      sessions.refreshSessions(botName)
      return botSummary(bot)
    }
  )
  ipcMain.handle(
    'bots:setHostMcpServers',
    async (_event, botName: string, enabled: boolean): Promise<BotSummary> => {
      const bot = updateBotHostMcpServers(botName, enabled)
      sessions.refreshSessions(botName)
      return botSummary(bot)
    }
  )
  ipcMain.handle('bots:skillSurface', (_event, botName: string): SkillSurfaceRow[] =>
    listSkillSurface(findBot(botName))
  )
  ipcMain.handle(
    'bots:setSkillEnabled',
    (_event, botName: string, skillName: string, enabled: boolean): SkillSurfaceRow[] =>
      setBotSkillEnabled(findBot(botName), skillName, enabled)
  )
  ipcMain.handle(
    'bots:setDisabledSkills',
    async (_event, botName: string, disabled: string[]): Promise<BotSummary> => {
      const bot = updateBotDisabledSkills(botName, disabled)
      return botSummary(bot)
    }
  )
  ipcMain.handle(
    'bots:skillProjectViews',
    (_event, botName: string, extraPaths?: string[]): BotSkillProjectView[] =>
      listSkillProjectViews(findBot(botName), extraPaths ?? [])
  )
  ipcMain.handle(
    'bots:setSkillProjects',
    async (_event, botName: string, projects: string[]): Promise<BotSummary> => {
      const bot = updateBotSkillProjects(botName, projects)
      return botSummary(bot)
    }
  )

  ipcMain.handle('gates:list', (_event, botName: string): DecisionGate[] => {
    findBot(botName)
    return workers.listGates(botName)
  })
  ipcMain.handle(
    'gates:resolve',
    (_event, botName: string, gateId: string, resolution: string): DecisionGate => {
      findBot(botName)
      return workers.resolveGate(botName, gateId, resolution, 'owner')
    }
  )

  ipcMain.handle(
    'app:getOrchestrationSettings',
    (): OrchestrationSettings => getOrchestrationSettings()
  )
  ipcMain.handle(
    'app:setOrchestrationSettings',
    (_event, patch: Partial<OrchestrationSettings>): OrchestrationSettings => {
      const settings = setOrchestrationSettings(patch)
      if (patch.maxWorkerDepth !== undefined) {
        for (const bot of listBots()) {
          if (bot.maxWorkerDepth === undefined) workers.retryWaitingBriefs(bot)
        }
      }
      return settings
    }
  )

  // Batch BT's one-time destructive migration, before anything in
  // this boot pass (or any handler) reads a bot: embedded project
  // records are hoisted into the host registry and bot records are
  // rewritten to references (projects.ts migrateEmbeddedProjects).
  // Later boots find only references and do nothing.
  const projectMigration = migrateEmbeddedProjects()
  if (projectMigration.botsRewritten > 0) {
    console.log(
      `[projects] migrated ${projectMigration.botsRewritten} bot(s) to registry references ` +
        `(${projectMigration.projectsCreated} project(s) registered` +
        (projectMigration.suffixed.length > 0
          ? `; suffixed slugs: ${projectMigration.suffixed.join(', ')}`
          : '') +
        ')'
    )
  }

  // Batch BX's one-time destructive migration, right behind BT's:
  // the reference list each bot now carries collapses into its one
  // binding (default reference first, else the first reference) and
  // the list fields leave bot.json. Later boots find only bindings.
  const bindingMigration = migrateBotProjectBindings()
  if (bindingMigration.botsRewritten > 0) {
    console.log(
      `[projects] unified ${bindingMigration.botsRewritten} bot(s) to a bound project ` +
        `(${bindingMigration.fromDefault} from their default, ` +
        `${bindingMigration.fromFirstReference} from their first reference, ` +
        `${bindingMigration.unbound} left unbound)`
    )
  }

  // Keep-awake takes the stored mode before any work starts (F5).
  keepAwake.setMode(getComputerAwakeMode())

  // Config inheritance's boot pass (batch L, F3): every account's
  // mirror follows the owner's real config, and a source that broke
  // while the app was closed lands as the account's warning.
  syncAllAccountConfigs(listAccounts())

  scheduler?.start()

  // Restart survival for the chat side: rebuild every bot's run state
  // from its queue log and re-arm any usage-limit auto-continue that
  // was pending when the app closed (sessions.restoreContinues).
  sessions.restoreContinues(listBots())

  // Batch AO's one-time destructive rewrite: worker instance and
  // dispatch record files from before records carried their
  // dispatching conversation gain one in place (see workers.ts).
  // Before the resume below, so continuations copy a rewritten
  // instance's chat like any new task does.
  workers.rewriteLegacyChats(listBots())

  // Restart survival for worker tasks (batch L, D7 extension):
  // mid-flight tasks continue on their workers — before the first
  // listing settles stale records the ordinary way — and finished
  // one-shot worktrees get their auto-clean decision.
  workers.resumeInterruptedWork(listBots())
  // Issue #118: the launch sweep is the scheduler's first run; the
  // hourly tick then re-judges with the identical rules (Orca's
  // hourly cleanup cadence), and every entry point joins the one
  // in-flight sweep instead of racing a second one.
  worktreeCleanup = new WorktreeCleanupScheduler(async () => {
    const bots = listBots()
    await workers.sweepFinishedWorktrees(bots)
    await workers.autoReleaseIdleWorkers(bots)
  })
  worktreeCleanup.start(60 * 60 * 1000)
  void worktreeCleanup.runNow()

  // Item usage-limit waits (batch BU): the first pass is
  // unconditional — a wait saved before the app closed may outlive
  // every stop, and a dispatch that failed on a limit while the app
  // was closed waits from here.
  itemUsageLimitWaits?.boot()

  // The item board's attention seed: bots with items waiting in
  // Needs you join the dock badge from the start (silently — the
  // seed never raises a notification).
  for (const bot of listBots()) {
    notifications.seedItemAttention(bot.name, items.needsYouCount(bot))
  }

  // The proposal attention seed: pending bot proposals join the
  // badge the same way (silently).
  for (const [botName, count] of proposals.pendingCounts()) {
    notifications.seedProposalAttention(botName, count)
  }

  // The suggestion attention seed: unseen look-around suggestions
  // join the badge the same way (silently).
  for (const bot of listBots()) {
    notifications.seedSuggestionAttention(bot.name, unseenSuggestionCount(bot, Date.now()))
  }

  // The bot-facing CLI: point the generated `./manta` launchers at
  // this build's CLI script (the packaged resources copy, or the dev
  // tree's), refresh every existing bot's launcher, and start serving
  // the orchestration socket. A start failure (another instance is
  // already serving) degrades the CLI surface only — the app itself
  // keeps running.
  setCliRuntime({
    execPath: process.execPath,
    scriptPath: app.isPackaged
      ? join(process.resourcesPath, 'cli', 'manta.mjs')
      : join(app.getAppPath(), 'cli', 'manta.mjs')
  })
  for (const bot of listBots()) {
    ensureCliLauncher(bot)
  }
  void orchestration.start().catch((error: unknown) => {
    console.error('orchestration server failed to start:', error)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  updates?.stop()
  scheduler?.stop()
  worktreeCleanup?.stop()
  sessions.disposeAll()
  logins.disposeAll()
  workerSilenceWatch?.dispose()
  workers.disposeAll()
  orchestration.dispose()
  keepAwake.dispose()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
