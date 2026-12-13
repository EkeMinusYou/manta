import { workerLimitBounds } from '../shared/worker-limits'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { mantaHome, type AgentKind } from './bots'
import {
  isComputerAwakeMode,
  type ComputerAwakeMode
} from './keep-awake'
import { isPermissionChoice, type PermissionChoice } from './permission-modes'
import {
  LANGUAGE_SETTING_DEFAULT,
  normalizeLanguageSetting,
  type LanguageSetting
} from '../shared/locales'
import {
  DEFAULT_USAGE_PERCENTAGE_DISPLAY,
  normalizeUsagePercentageDisplay,
  type UsagePercentageDisplay
} from '../shared/usage-display'
import {
  DEFAULT_SHOW_ANTIGRAVITY_CLAUDE_GPT_POOL,
  normalizeShowAntigravityClaudeGptPool
} from '../shared/usage-strip'
import { normalizeThemeMode, type ThemeMode } from '../shared/theme'
import { normalizeUpdateDelayDays } from '../shared/update-delay'
import {
  isKeybindingActionId,
  normalizeKeybindingArrayForAction,
  normalizeKeybindingOverrides,
  type KeybindingOverrides
} from '../shared/keybindings'

/**
 * Host-level settings that are not any one bot's: a single JSON file
 * at <MANTA_HOME>/settings.json, read fresh on every access (the file
 * is tiny and the reads are launch-time, not hot-path). Every setter
 * loads, modifies and writes the whole record, so the fields below
 * never clobber each other.
 *
 * The chat permission default is the permission a bot whose own
 * choice is 'own' ("same as chats") inherits. Orca keeps the same
 * default in its global settings (nativeChatPermissionMode); its
 * factory value there is 'full-access', for interactive ADE chats the
 * owner watches turn by turn. Manta's factory value is 'ask' —
 * Manta's bots are unattended residents, and the inherit chain only
 * ever widens a bot the owner explicitly set to 'own' (recorded
 * deviation, BENCHMARK §1).
 */
export interface HostSettings {
  /**
   * The UI language (batch S; the setting's shape is Orca's
   * `uiLanguage` — Manta ships Japanese + English by owner decision,
   * BENCHMARK §19). 'system'
   * follows the OS locale (Japanese OS → Japanese, anything else →
   * English); 'ja' / 'en' pin one language. Lives here, not in
   * appearance, because it also drives main-process copy.
   */
  language: LanguageSetting
  /**
   * The usage percentage display mode (batch AQ; Orca's
   * `usagePercentageDisplay`): whether every usage surface renders
   * a window's USED percent or its REMAINING percent. A display
   * preference only — reads always yield used percent, and health
   * tones always follow consumption. Default 'used' (Orca's).
   */
  usagePercentageDisplay: UsagePercentageDisplay
  /**
   * Whether the bottom usage strip shows Antigravity's Claude/GPT
   * pool ("Claude and GPT models") beside the Gemini pool
   * (owner request, 2026-12-12; BENCHMARK §63). A strip-only
   * display preference: the Gemini pool, other providers, the
   * popover/details listings and every read are unaffected.
   * Default true (shown) — a missing field reads as shown.
   */
  showAntigravityClaudeGptPool: boolean
  chatPermissionChoice: PermissionChoice
  chatAppearance: ChatAppearance
  orchestration: OrchestrationSettings
  /**
   * Keep-awake (batch L, F5): Orca's ComputerAwakeMode — 'on' holds
   * the machine awake while the app runs, 'auto' holds it while any
   * agent works, 'off' never holds. Default 'off' (Orca's factory
   * posture; the owner opts in).
   */
  computerAwakeMode: ComputerAwakeMode
  /**
   * Whether the app checks the agent CLIs for updates (batch L, F4;
   * Orca's "Check for agent CLI updates" toggle, on by default).
   * Running an update is always an explicit action either way.
   */
  cliUpdateChecks: boolean
  /**
   * The app update delay in days (batch BN-2; Orca's
   * `updateDelayDays`): a release is offered only once it has been
   * published at least this many days. 0 = no delay. Normalized by
   * the shared port (invalid → 0, capped at 90).
   */
  updateDelayDays: number
  /**
   * The left sidebar's width in px (batch M): Orca keeps the same
   * fact in its persisted UI state (sidebarWidth, default 280) and
   * the chrome layout drags it. Manta stores it here, in the host
   * settings file the window-state persistence sits next to, clamped
   * to the drag handle's range.
   */
  sidebarWidth: number
  /**
   * The right Bot panel's width in px (batch Q): the panel was
   * ported at a fixed w-80 (320) and the QA surface loop flagged it
   * (R6) — Orca's right sidebar is drag-resizable too
   * (RIGHT_SIDEBAR_MIN/MAX_WIDTH 200/500 in its layout constants).
   * Same storage and clamping shape as sidebarWidth; the range is
   * 240–560 because the panel's rows carry label+value pairs the
   * sidebar's list rows do not.
   */
  panelWidth: number
  /**
   * Per-agent host settings (batch R; Orca's §7 agent rows): the CLI
   * command override, the default CLI arguments and the default
   * environment for each provider, plus the provider's disabled
   * flag. One record per provider, normalized on read.
   */
  agents: AgentSettingsMap
  /**
   * The owner's default agent (batch R; Orca's `defaultTuiAgent`):
   * the creation dialog starts here when the owner has not created
   * a bot yet in this install; afterwards the last-used agent wins,
   * as it always has. Null = no configured default.
   */
  defaultAgent: AgentKind | null
  /**
   * The global bots switch (batch R; Orca's `botsEnabled`): while
   * off, no bot session starts, no schedule fires and no worker
   * dispatches — the resident fleet is parked host-wide. Individual
   * bots keep their own paused flags; this is the master above them.
   */
  botsEnabled: boolean
  /** Global notification gates (batch R; Orca's §11 pane). */
  notifications: GlobalNotificationSettings
  /** Chat behaviour toggles (batch R; Orca's §4 rows). */
  chatBehavior: ChatBehaviorSettings
  /** App-wide appearance beyond the chat column (batch R; Orca's §2 rows). */
  appearance: HostAppearanceSettings
  /** The app-level HTTP proxy for agent processes (batch R; Orca's §21). */
  proxy: ProxySettings
  /** The Claude prompt-cache countdown (batch R; Orca's §7 rows). */
  promptCache: PromptCacheSettings
  /**
   * HTTP/1.1 compatibility mode (batch R; Orca's §21): while on, the
   * app appends Chromium's disable-http2 switch at startup. Read once
   * at launch; a change asks for a restart like Orca's does.
   */
  http1CompatibilityMode: boolean
  /**
   * The host default for idle session stop (batch R; Orca's
   * `nativeChatIdleStopMinutes`): minutes a bot session may sit idle
   * before the host disposes it (its state persists; the next message
   * resumes). 0 = never. A bot's own record overrides this.
   */
  idleStopMinutes: number
  /**
   * Provider account order (batch R; Orca's §7 "accounts have a
   * defined order (up/down)"): account names per provider, in the
   * order the accounts page shows them. Accounts not named keep
   * their name order after the named ones.
   */
  accountOrders: Partial<Record<AgentKind, string[]>>
  /**
   * Keybinding overrides (batch BN-7; Orca's KeybindingOverrides
   * shape): an action's full replacement chord list — an empty list
   * means explicitly unassigned, an absent key means the catalog
   * defaults apply. Orca stores these in a keybindings.json file;
   * Manta keeps them here, in the one settings record (recorded
   * deviation, BENCHMARK §71).
   */
  keybindings: KeybindingOverrides
}

/**
 * The sidebar width's factory value and drag range (batch M). The
 * factory value is Orca's persisted-ui default (280,
 * src/shared/orca-profiles/constants.ts); batch X aligned the value —
 * batch M had shipped 260 with the difference unrecorded.
 */
export const SIDEBAR_WIDTH_DEFAULT = 280
export const SIDEBAR_WIDTH_MIN = 200
export const SIDEBAR_WIDTH_MAX = 480

/** A stored sidebar width read back clamped to the drag range. */
export function normalizeSidebarWidth(raw: unknown): number {
  return clampNumber(raw, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_DEFAULT)
}

/** The Bot panel width's factory value (Orca's 350 — the rig measured Orca's stored default at 350, rendered 349, batch AL; batch AD's 344 rested on a wrong reading) and drag range (batch Q). */
export const PANEL_WIDTH_DEFAULT = 350
export const PANEL_WIDTH_MIN = 240
export const PANEL_WIDTH_MAX = 560

/** A stored panel width read back clamped to the drag range. */
export function normalizePanelWidth(raw: unknown): number {
  return clampNumber(raw, PANEL_WIDTH_MIN, PANEL_WIDTH_MAX, PANEL_WIDTH_DEFAULT)
}

/**
 * The host's orchestration settings (batch K, F2 — Orca's
 * orchestration settings): how deep workers may nest, and whether a
 * bot (the coordinator) may answer its own workers' permission
 * prompts. Orca's nested-depth default is 4; its coordinator-approve
 * is an owner opt-in ("Let coordinators approve worker permission
 * prompts" — the owner still sees Allow/Deny and the first answer
 * wins), so Manta's defaults match: depth 4, approve off.
 */
export interface OrchestrationSettings {
  /** Deepest worker nesting: a bot's workers are depth 1. */
  maxWorkerDepth: number
  /** The bot may answer its workers' parked approval prompts itself. */
  coordinatorApproveWorkerPrompts: boolean
  /**
   * Automatic worker release (batch R; Orca's
   * `orchestrationWorkerAutoReleaseEnabled`): while on, the cleanup
   * sweep also releases idle workers whose last task settled (their
   * session handle drops and they close; records and worktrees stay,
   * exactly like a manual worker-release). Kept-open workers and
   * workers with a live task are never auto-released. Default off,
   * like Orca's opt-in.
   */
  workerAutoReleaseEnabled: boolean
  /**
   * Automatic worktree cleanup (issue #118; Orca's §17
   * `botWorkspaces`/`orchestrationWorkers` rules): while on, the
   * launch and periodic sweeps remove worker worktrees whose changes
   * are proven reflected in local main, whose failed/cancelled task
   * has been clean and commit-free for 24h, or whose git registration
   * is broken with the checkout gone — always behind the protections
   * in worktree-cleanup.ts, and always keeping the branch. While off,
   * no sweep removes anything (the settings panel still lists the
   * would-be verdicts). Default on: the launch sweep this gates has
   * been the always-on behaviour since batch L.
   */
  worktreeCleanupEnabled: boolean
}

export const DEFAULT_ORCHESTRATION: OrchestrationSettings = {
  maxWorkerDepth: workerLimitBounds.maxWorkerDepth.fallback,
  coordinatorApproveWorkerPrompts: false,
  workerAutoReleaseEnabled: false,
  worktreeCleanupEnabled: true
}

/** Orchestration settings read field by field, clamped to sane bounds. */
export function normalizeOrchestrationSettings(raw: unknown): OrchestrationSettings {
  const record = isRecordValue(raw) ? raw : {}
  return {
    maxWorkerDepth: Math.floor(clampNumber(
      record['maxWorkerDepth'],
      workerLimitBounds.maxWorkerDepth.min,
      workerLimitBounds.maxWorkerDepth.max,
      DEFAULT_ORCHESTRATION.maxWorkerDepth
    )),
    coordinatorApproveWorkerPrompts: record['coordinatorApproveWorkerPrompts'] === true,
    workerAutoReleaseEnabled: record['workerAutoReleaseEnabled'] === true,
    worktreeCleanupEnabled: record['worktreeCleanupEnabled'] !== false
  }
}

/**
 * One provider's host-level agent settings (batch R; Orca's §7
 * `agentCmdOverrides` / `agentDefaultArgs` / `agentDefaultEnv` /
 * `disabledTuiAgents`, kept per provider because Manta's providers
 * are a fixed trio, not Orca's open list):
 * - `commandOverride` replaces the resolved CLI path everywhere the
 *   CLI launches (sessions, workers, probes, login) — the owner's
 *   escape hatch for a CLI installed somewhere the search never
 *   looks, or a wrapper script.
 * - `defaultArgs` is one extra-args string in the same shape as a
 *   schedule's extraArgs, applied to every session and worker run of
 *   this provider, UNDER any per-automation extraArgs.
 * - `defaultEnv` is literal environment for every process of this
 *   provider, under the account pinning and (for workers) the
 *   project env. Values are configuration; anything secret belongs
 *   in a project secret declaration (Keychain) instead — the same
 *   discipline project-env.ts keeps.
 * - `disabled` hides the provider from the creation pickers.
 */
export interface AgentHostSettings {
  commandOverride: string | null
  defaultArgs: string
  defaultEnv: Record<string, string>
  disabled: boolean
}

export type AgentSettingsMap = Record<AgentKind, AgentHostSettings>

export const AGENT_KINDS: AgentKind[] = ['claude-code', 'codex', 'antigravity', 'opencode-go']

export const DEFAULT_AGENT_HOST_SETTINGS: AgentHostSettings = {
  commandOverride: null,
  defaultArgs: '',
  defaultEnv: {},
  disabled: false
}

function normalizeAgentHostSettings(raw: unknown): AgentHostSettings {
  const record = isRecordValue(raw) ? raw : {}
  const envRaw = isRecordValue(record['defaultEnv']) ? record['defaultEnv'] : {}
  const defaultEnv: Record<string, string> = {}
  for (const [key, value] of Object.entries(envRaw)) {
    if (typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      defaultEnv[key] = value
    }
  }
  const command = record['commandOverride']
  return {
    commandOverride:
      typeof command === 'string' && command.trim() ? command.trim() : null,
    defaultArgs: typeof record['defaultArgs'] === 'string' ? record['defaultArgs'] : '',
    defaultEnv,
    disabled: record['disabled'] === true
  }
}

/** The per-provider agent settings, each read field by field. */
export function normalizeAgentSettingsMap(raw: unknown): AgentSettingsMap {
  const record = isRecordValue(raw) ? raw : {}
  return {
    'claude-code': normalizeAgentHostSettings(record['claude-code']),
    codex: normalizeAgentHostSettings(record['codex']),
    'opencode-go': {
      ...normalizeAgentHostSettings(record['opencode-go']),
      defaultArgs: '',
      defaultEnv: {}
    },
    antigravity: normalizeAgentHostSettings(record['antigravity'])
  }
}

/** Orca's §11 global notification pane, in Manta's quiet-by-default posture. */
export interface GlobalNotificationSettings {
  /** The master switch: while off, no bot news raises a notification (the badge still counts). */
  master: boolean
  /** While on, notifications are not raised while the app's window is focused. */
  suppressWhenFocused: boolean
  /**
   * The notification sound: 'default' (the OS default), 'none'
   * (silent), or the name of a macOS system sound. A custom sound
   * file (below) wins over the name when both are set.
   */
  soundId: string
  /** A custom sound file's absolute path, or null. */
  customSoundPath: string | null
  /**
   * The notification sound volume, 0–100 (batch BN-2; Orca's
   * `soundVolume`). Applies to the sounds Manta plays itself (a
   * named system sound or a custom file); the OS default sound
   * rides Electron's option and has no volume, mirroring Orca's
   * 'system' row, which its volume slider never governs.
   */
  soundVolume: number
  /** Whether the Dock icon carries the needs-you count. */
  dockBadge: boolean
}

export const DEFAULT_NOTIFICATION_SETTINGS: GlobalNotificationSettings = {
  master: true,
  suppressWhenFocused: false,
  soundId: 'default',
  customSoundPath: null,
  soundVolume: 100,
  dockBadge: true
}

export function normalizeNotificationSettings(raw: unknown): GlobalNotificationSettings {
  const record = isRecordValue(raw) ? raw : {}
  const soundPath = record['customSoundPath']
  return {
    master: record['master'] !== false,
    suppressWhenFocused: record['suppressWhenFocused'] === true,
    soundId:
      typeof record['soundId'] === 'string' && record['soundId']
        ? record['soundId']
        : DEFAULT_NOTIFICATION_SETTINGS.soundId,
    customSoundPath:
      typeof soundPath === 'string' && soundPath.trim() ? soundPath : null,
    soundVolume: clampNumber(record['soundVolume'], 0, 100, DEFAULT_NOTIFICATION_SETTINGS.soundVolume),
    dockBadge: record['dockBadge'] !== false
  }
}

/** Orca's §4 chat-behaviour rows that are toggles, grouped. */
export interface ChatBehaviorSettings {
  /**
   * Sessions inherit the app process's environment (Orca's
   * `nativeChatInheritShellEnvironment`, on by default). While off,
   * sessions start from a minimal environment plus the allowlist
   * below, the agent defaults and the account pinning.
   */
  inheritShellEnvironment: boolean
  /** Variable names copied from the app environment when inheritance is off. */
  shellEnvAllowlist: string[]
  /** Scroll the transcript to the latest message when the owner sends. */
  scrollToLatestOnSend: boolean
  /** Show a 新着 divider at the first message the owner has not seen. */
  markNewMessages: boolean
  /** Name a new conversation from its first message (side chats). */
  autoNameChats: boolean
  /** The composer's spellcheck attribute. */
  composerSpellcheck: boolean
  /** Markdown input rules in the composer (bold/italic shortcuts, list continuation). */
  composerMarkdown: boolean
  /** Render images inline in chat messages (off shows them as links). */
  inlineVisuals: boolean
  /**
   * Hovering a link in a chat message shows a preview card of the
   * page (batch AI, D1; Orca's `nativeChatLinkPreviews`, on by
   * default). The fetch runs in the main process, on hover only,
   * through the link-preview address guard.
   */
  linkPreviews: boolean
  /**
   * After Claude or Codex replies, its guess at the owner's next
   * message shows in the empty composer (batch BP; Orca's
   * `nativeChatPromptSuggestions`, on by default — Orca reads it as
   * `!== false`). Each guess is an extra agent request that counts
   * toward that agent's usage; generation runs only while the
   * conversation is on screen.
   */
  promptSuggestions: boolean
  /** How much of the live turn status shows: full, compact (line only), or hidden. */
  turnActivityDisplay: 'full' | 'compact' | 'hidden'
  /**
   * Ask before quitting while a conversation is running (batch R;
   * Orca's §1 `confirmCloseRunningConversation`, on by default).
   */
  confirmCloseRunningConversation: boolean
  /** Ask before deleting an automation (batch R; Orca's §1, on by default). */
  confirmDeleteAutomation: boolean
  /** Ask before deleting a conversation (batch R; Orca's §1, on by default). */
  confirmDeleteChat: boolean
}

export const DEFAULT_CHAT_BEHAVIOR: ChatBehaviorSettings = {
  inheritShellEnvironment: true,
  shellEnvAllowlist: [],
  scrollToLatestOnSend: true,
  markNewMessages: true,
  autoNameChats: true,
  composerSpellcheck: false,
  composerMarkdown: true,
  inlineVisuals: true,
  linkPreviews: true,
  promptSuggestions: true,
  turnActivityDisplay: 'full',
  confirmCloseRunningConversation: true,
  confirmDeleteAutomation: true,
  confirmDeleteChat: true
}

export function normalizeChatBehavior(raw: unknown): ChatBehaviorSettings {
  const record = isRecordValue(raw) ? raw : {}
  const allowlist = Array.isArray(record['shellEnvAllowlist'])
    ? record['shellEnvAllowlist'].filter(
        (name): name is string =>
          typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      )
    : []
  const activity = record['turnActivityDisplay']
  return {
    inheritShellEnvironment: record['inheritShellEnvironment'] !== false,
    shellEnvAllowlist: allowlist,
    scrollToLatestOnSend: record['scrollToLatestOnSend'] !== false,
    markNewMessages: record['markNewMessages'] !== false,
    autoNameChats: record['autoNameChats'] !== false,
    composerSpellcheck: record['composerSpellcheck'] === true,
    composerMarkdown: record['composerMarkdown'] !== false,
    inlineVisuals: record['inlineVisuals'] !== false,
    linkPreviews: record['linkPreviews'] !== false,
    promptSuggestions: record['promptSuggestions'] !== false,
    turnActivityDisplay:
      activity === 'compact' || activity === 'hidden' ? activity : 'full',
    confirmCloseRunningConversation:
      record['confirmCloseRunningConversation'] !== false,
    confirmDeleteAutomation: record['confirmDeleteAutomation'] !== false,
    confirmDeleteChat: record['confirmDeleteChat'] !== false
  }
}

/** Orca's §2 appearance rows beyond the chat column. */
export interface HostAppearanceSettings {
  /**
   * The theme mode (batch R; resolution wired end to end in batch
   * BA): 'system' follows the OS; 'light'/'dark' pin the palette.
   * The shape is Orca's GlobalSettings['theme'] (shared/theme.ts).
   */
  theme: ThemeMode
  /**
   * The left sidebar's appearance: 'default' is the plain sidebar
   * surface, 'tinted' lays the tint color over it at the tint
   * opacity, 'translucent' asks the window for the sidebar vibrancy
   * material (the tint is then unused).
   */
  sidebarAppearance: 'default' | 'tinted' | 'translucent'
  /** The tint color (a CSS color), or null for the accent-derived default. */
  sidebarTintColor: string | null
  /** Tint strength, percent (0–100). */
  sidebarTintOpacity: number
  /** App-wide font family, or null for the app default. */
  appFontFamily: string | null
  /**
   * The macOS window material behind the app: 'off', or a vibrancy
   * material name Electron accepts. The background-blur toggle below
   * is what turns any material on; the material names which one.
   */
  windowMaterial: 'off' | 'under-window' | 'sidebar' | 'menu' | 'popover'
  /** Whether the window background blurs (a vibrancy material is applied). */
  windowBackgroundBlur: boolean
  /** Reduce animations and transitions across the app. */
  reduceVisualEffects: boolean
  /** The window title carries the app name (off: the selected bot's name). */
  showTitlebarAppName: boolean
}

export const DEFAULT_HOST_APPEARANCE: HostAppearanceSettings = {
  theme: 'system',
  sidebarAppearance: 'default',
  sidebarTintColor: null,
  // Orca's DEFAULT_LEFT_SIDEBAR_TINT_OPACITY is 0.08 (an 8% tint);
  // Manta's scale is percent, so the factory value is 8 (batch X —
  // batch R's 40 had no recorded reason).
  sidebarTintOpacity: 8,
  appFontFamily: null,
  windowMaterial: 'under-window',
  windowBackgroundBlur: false,
  reduceVisualEffects: false,
  showTitlebarAppName: true
}

export function normalizeHostAppearance(raw: unknown): HostAppearanceSettings {
  const record = isRecordValue(raw) ? raw : {}
  const sidebar = record['sidebarAppearance']
  const material = record['windowMaterial']
  const tint = record['sidebarTintColor']
  const font = record['appFontFamily']
  return {
    theme: normalizeThemeMode(record['theme']),
    sidebarAppearance:
      sidebar === 'tinted' || sidebar === 'translucent' ? sidebar : 'default',
    sidebarTintColor: typeof tint === 'string' && tint.trim() ? tint : null,
    sidebarTintOpacity: clampNumber(
      record['sidebarTintOpacity'],
      0,
      100,
      DEFAULT_HOST_APPEARANCE.sidebarTintOpacity
    ),
    appFontFamily: typeof font === 'string' && font.trim() ? font : null,
    windowMaterial:
      material === 'sidebar' ||
      material === 'menu' ||
      material === 'popover' ||
      material === 'off'
        ? material
        : 'under-window',
    windowBackgroundBlur: record['windowBackgroundBlur'] === true,
    reduceVisualEffects: record['reduceVisualEffects'] === true,
    showTitlebarAppName: record['showTitlebarAppName'] !== false
  }
}

/** The app-level proxy (Orca's §21 network rows), applied to agent processes. */
export interface ProxySettings {
  /** The proxy URL (http://host:port), or '' for none. */
  url: string
  /** The bypass list (NO_PROXY value), comma-separated hosts. */
  bypass: string
}

export const DEFAULT_PROXY_SETTINGS: ProxySettings = { url: '', bypass: '' }

export function normalizeProxySettings(raw: unknown): ProxySettings {
  const record = isRecordValue(raw) ? raw : {}
  return {
    url: typeof record['url'] === 'string' ? record['url'].trim() : '',
    bypass: typeof record['bypass'] === 'string' ? record['bypass'].trim() : ''
  }
}

/**
 * The environment a configured proxy contributes to an agent
 * process: the four conventional variables, upper- and lowercase,
 * plus NO_PROXY from the bypass list. Empty when no proxy is set —
 * the inherited environment then stands as it is.
 */
export function proxyEnvironment(settings: ProxySettings): Record<string, string> {
  if (!settings.url) return {}
  const env: Record<string, string> = {
    HTTP_PROXY: settings.url,
    HTTPS_PROXY: settings.url,
    http_proxy: settings.url,
    https_proxy: settings.url
  }
  if (settings.bypass) {
    env['NO_PROXY'] = settings.bypass
    env['no_proxy'] = settings.bypass
  }
  return env
}

/** The Claude prompt-cache countdown (Orca's §7 prompt cache rows). */
export interface PromptCacheSettings {
  /** Show the countdown to the cache's expiry in a Claude chat's header. */
  timerEnabled: boolean
  /** The cache lifetime the countdown measures, in ms (5 min or 1 h). */
  ttlMs: number
}

export const DEFAULT_PROMPT_CACHE: PromptCacheSettings = {
  timerEnabled: false,
  ttlMs: 300_000
}

export function normalizePromptCache(raw: unknown): PromptCacheSettings {
  const record = isRecordValue(raw) ? raw : {}
  const ttl = record['ttlMs']
  return {
    timerEnabled: record['timerEnabled'] === true,
    ttlMs: ttl === 3_600_000 ? 3_600_000 : 300_000
  }
}

/**
 * The chat's appearance, following Orca's native chat appearance
 * settings (shared/native-chat/settings/native-chat-appearance-settings.ts):
 * the reading font, sizes, line height, measure and contrast of the
 * chat surface. Orca's shape also carries matchTerminalInterface,
 * which syncs the chat to a terminal interface's theme — Manta has
 * no terminal interface, so that field is omitted here.
 */
export interface ChatAppearance {
  /** Font family for chat text, or null for the app default. */
  fontFamily: string | null
  /** Chat text size in px (12–28). */
  fontSize: number
  /** Code block text size in px (10–24). */
  codeFontSize: number
  /** Chat line height multiplier (1.2–2.2). */
  lineHeight: number
  /** The chat column's measure. */
  width: 'comfortable' | 'wide' | 'full'
  /** Chat contrast, percent (50–150). */
  contrast: number
}

/** Orca's factory appearance: the app font at its reading defaults. */
export const DEFAULT_CHAT_APPEARANCE: ChatAppearance = {
  fontFamily: null,
  fontSize: 13,
  codeFontSize: 12,
  lineHeight: 1.5,
  width: 'comfortable',
  contrast: 100
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** An appearance read back field by field, clamped to Orca's ranges. */
export function normalizeChatAppearance(raw: unknown): ChatAppearance {
  const record = isRecordValue(raw) ? raw : {}
  const fontFamily = record['fontFamily']
  const width = record['width']
  return {
    fontFamily:
      typeof fontFamily === 'string' && fontFamily.trim() ? fontFamily : null,
    fontSize: clampNumber(record['fontSize'], 12, 28, DEFAULT_CHAT_APPEARANCE.fontSize),
    codeFontSize: clampNumber(
      record['codeFontSize'],
      10,
      24,
      DEFAULT_CHAT_APPEARANCE.codeFontSize
    ),
    lineHeight: clampNumber(
      record['lineHeight'],
      1.2,
      2.2,
      DEFAULT_CHAT_APPEARANCE.lineHeight
    ),
    width: width === 'wide' || width === 'full' ? width : 'comfortable',
    contrast: clampNumber(record['contrast'], 50, 150, DEFAULT_CHAT_APPEARANCE.contrast)
  }
}

const DEFAULT_SETTINGS: HostSettings = {
  language: LANGUAGE_SETTING_DEFAULT,
  usagePercentageDisplay: DEFAULT_USAGE_PERCENTAGE_DISPLAY,
  showAntigravityClaudeGptPool: DEFAULT_SHOW_ANTIGRAVITY_CLAUDE_GPT_POOL,
  chatPermissionChoice: 'ask',
  chatAppearance: { ...DEFAULT_CHAT_APPEARANCE },
  orchestration: { ...DEFAULT_ORCHESTRATION },
  computerAwakeMode: 'off',
  cliUpdateChecks: true,
  updateDelayDays: 0,
  sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
  panelWidth: PANEL_WIDTH_DEFAULT,
  agents: normalizeAgentSettingsMap(undefined),
  defaultAgent: null,
  botsEnabled: true,
  notifications: { ...DEFAULT_NOTIFICATION_SETTINGS },
  chatBehavior: { ...DEFAULT_CHAT_BEHAVIOR },
  appearance: { ...DEFAULT_HOST_APPEARANCE },
  proxy: { ...DEFAULT_PROXY_SETTINGS },
  promptCache: { ...DEFAULT_PROMPT_CACHE },
  http1CompatibilityMode: false,
  idleStopMinutes: 30,
  accountOrders: {},
  keybindings: {}
}

/** Account names per provider, read back as clean unique string lists. */
function normalizeAccountOrders(raw: unknown): HostSettings['accountOrders'] {
  if (!isRecordValue(raw)) return {}
  const orders: HostSettings['accountOrders'] = {}
  for (const kind of AGENT_KINDS) {
    const list = raw[kind]
    if (!Array.isArray(list)) continue
    const names = list.filter(
      (name): name is string => typeof name === 'string' && name.length > 0
    )
    if (names.length > 0) orders[kind] = [...new Set(names)]
  }
  return orders
}

function settingsPath(): string {
  return join(mantaHome(), 'settings.json')
}

/** The host settings, with malformed fields read as their defaults. */
export function loadHostSettings(): HostSettings {
  const file = settingsPath()
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<HostSettings>
    return {
      language: normalizeLanguageSetting(parsed.language),
      usagePercentageDisplay: normalizeUsagePercentageDisplay(
        parsed.usagePercentageDisplay
      ),
      showAntigravityClaudeGptPool: normalizeShowAntigravityClaudeGptPool(
        parsed.showAntigravityClaudeGptPool
      ),
      chatPermissionChoice: isPermissionChoice(parsed.chatPermissionChoice)
        ? parsed.chatPermissionChoice
        : DEFAULT_SETTINGS.chatPermissionChoice,
      chatAppearance: normalizeChatAppearance(parsed.chatAppearance),
      orchestration: normalizeOrchestrationSettings(parsed.orchestration),
      computerAwakeMode: isComputerAwakeMode(parsed.computerAwakeMode)
        ? parsed.computerAwakeMode
        : DEFAULT_SETTINGS.computerAwakeMode,
      cliUpdateChecks:
        typeof parsed.cliUpdateChecks === 'boolean'
          ? parsed.cliUpdateChecks
          : DEFAULT_SETTINGS.cliUpdateChecks,
      updateDelayDays: normalizeUpdateDelayDays(parsed.updateDelayDays),
      sidebarWidth: normalizeSidebarWidth(parsed.sidebarWidth),
      panelWidth: normalizePanelWidth(parsed.panelWidth),
      agents: normalizeAgentSettingsMap(parsed.agents),
      defaultAgent:
        parsed.defaultAgent === 'claude-code' ||
        parsed.defaultAgent === 'codex' ||
        parsed.defaultAgent === 'antigravity' || parsed.defaultAgent === 'opencode-go'
          ? parsed.defaultAgent
          : null,
      botsEnabled: parsed.botsEnabled !== false,
      notifications: normalizeNotificationSettings(parsed.notifications),
      chatBehavior: normalizeChatBehavior(parsed.chatBehavior),
      appearance: normalizeHostAppearance(parsed.appearance),
      proxy: normalizeProxySettings(parsed.proxy),
      promptCache: normalizePromptCache(parsed.promptCache),
      http1CompatibilityMode: parsed.http1CompatibilityMode === true,
      idleStopMinutes: clampNumber(parsed.idleStopMinutes, 0, 1440, 30),
      accountOrders: normalizeAccountOrders(parsed.accountOrders),
      keybindings: normalizeKeybindingOverrides(parsed.keybindings)
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** The stored language setting (batch S). */
export function getLanguage(): LanguageSetting {
  return loadHostSettings().language
}

/** Set the stored language setting; returns the stored settings. */
export function setLanguage(language: LanguageSetting): HostSettings {
  const settings = loadHostSettings()
  settings.language = normalizeLanguageSetting(language)
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The stored usage percentage display mode (batch AQ). */
export function getUsagePercentageDisplay(): UsagePercentageDisplay {
  return loadHostSettings().usagePercentageDisplay
}

/** Set the usage percentage display mode; returns the stored settings. */
export function setUsagePercentageDisplay(mode: UsagePercentageDisplay): HostSettings {
  const settings = loadHostSettings()
  settings.usagePercentageDisplay = normalizeUsagePercentageDisplay(mode)
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The stored Claude/GPT pool visibility for the bottom usage strip. */
export function getShowAntigravityClaudeGptPool(): boolean {
  return loadHostSettings().showAntigravityClaudeGptPool
}

/** Set the Claude/GPT pool visibility; returns the stored settings. */
export function setShowAntigravityClaudeGptPool(show: boolean): HostSettings {
  const settings = loadHostSettings()
  settings.showAntigravityClaudeGptPool = normalizeShowAntigravityClaudeGptPool(show)
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The chat permission choice a bot set to 'own' inherits. */
export function getChatPermissionChoice(): PermissionChoice {
  return loadHostSettings().chatPermissionChoice
}

/** Set the host chat permission default; returns the stored settings. */
export function setChatPermissionChoice(choice: PermissionChoice): HostSettings {
  const settings: HostSettings = {
    ...loadHostSettings(),
    chatPermissionChoice: isPermissionChoice(choice)
      ? choice
      : DEFAULT_SETTINGS.chatPermissionChoice
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The chat's appearance (normalized; defaults when unset). */
export function getChatAppearance(): ChatAppearance {
  return loadHostSettings().chatAppearance
}

/** Merge a patch into the chat appearance, normalize and persist it. */
export function setChatAppearance(patch: Partial<ChatAppearance>): ChatAppearance {
  const current = loadHostSettings()
  const chatAppearance = normalizeChatAppearance({ ...current.chatAppearance, ...patch })
  writeJsonFileAtomic(settingsPath(), { ...current, chatAppearance })
  return chatAppearance
}

/** The keep-awake mode (batch L, F5). */
export function getComputerAwakeMode(): ComputerAwakeMode {
  return loadHostSettings().computerAwakeMode
}

/** Set the keep-awake mode; returns the stored settings. */
export function setComputerAwakeMode(mode: ComputerAwakeMode): HostSettings {
  const settings: HostSettings = {
    ...loadHostSettings(),
    computerAwakeMode: isComputerAwakeMode(mode)
      ? mode
      : DEFAULT_SETTINGS.computerAwakeMode
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** Whether agent-CLI update checks are enabled (batch L, F4). */
export function getCliUpdateChecks(): boolean {
  return loadHostSettings().cliUpdateChecks
}

/** Set the agent-CLI update-check toggle; returns the stored settings. */
export function setCliUpdateChecks(enabled: boolean): HostSettings {
  const settings: HostSettings = { ...loadHostSettings(), cliUpdateChecks: enabled }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The left sidebar's width in px (batch M; clamped on read and write). */
export function getSidebarWidth(): number {
  return loadHostSettings().sidebarWidth
}

/** Persist the sidebar width (the drag handle's drop); returns the stored width. */
export function setSidebarWidth(width: number): number {
  const settings: HostSettings = {
    ...loadHostSettings(),
    sidebarWidth: normalizeSidebarWidth(width)
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings.sidebarWidth
}

/** The right Bot panel's width in px (batch Q; clamped on read and write). */
export function getPanelWidth(): number {
  return loadHostSettings().panelWidth
}

/** Persist the panel width (the drag handle's drop); returns the stored width. */
export function setPanelWidth(width: number): number {
  const settings: HostSettings = {
    ...loadHostSettings(),
    panelWidth: normalizePanelWidth(width)
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings.panelWidth
}

/** The host's orchestration settings (depth cap, coordinator-approve). */
export function getOrchestrationSettings(): OrchestrationSettings {
  return loadHostSettings().orchestration
}

/** Merge a patch into the orchestration settings, normalize and persist. */
export function setOrchestrationSettings(
  patch: Partial<OrchestrationSettings>
): OrchestrationSettings {
  const current = loadHostSettings()
  const orchestration = normalizeOrchestrationSettings({
    ...current.orchestration,
    ...patch
  })
  writeJsonFileAtomic(settingsPath(), { ...current, orchestration })
  return orchestration
}

// ---------------------------------------------------------------------------
// Batch R accessors (settings parity). Each follows the file's rule:
// load, modify, write the whole record, so fields never clobber.
// ---------------------------------------------------------------------------

/** One provider's host agent settings. */
export function getAgentHostSettings(kind: AgentKind): AgentHostSettings {
  return loadHostSettings().agents[kind]
}

/** Merge a patch into one provider's agent settings; returns the stored row. */
export function setAgentHostSettings(
  kind: AgentKind,
  patch: Partial<AgentHostSettings>
): AgentHostSettings {
  const current = loadHostSettings()
  const agents = normalizeAgentSettingsMap({
    ...current.agents,
    [kind]: { ...current.agents[kind], ...patch }
  })
  writeJsonFileAtomic(settingsPath(), { ...current, agents })
  return agents[kind]
}

/** The provider's CLI command override, or null (agents.ts resolves through this). */
export function agentCommandOverride(kind: AgentKind): string | null {
  return loadHostSettings().agents[kind].commandOverride
}

/** The provider's default CLI args string ('' when none). */
export function agentDefaultArgs(kind: AgentKind): string {
  return loadHostSettings().agents[kind].defaultArgs
}

/** The provider's default environment ({} when none). */
export function agentDefaultEnv(kind: AgentKind): Record<string, string> {
  return loadHostSettings().agents[kind].defaultEnv
}

/** Whether a provider is disabled (hidden from the creation pickers). */
export function isAgentDisabled(kind: AgentKind): boolean {
  return loadHostSettings().agents[kind].disabled
}

/** The owner's configured default agent, or null. */
export function getDefaultAgent(): AgentKind | null {
  return loadHostSettings().defaultAgent
}

/** Set (or clear, with null) the default agent; returns the stored settings. */
export function setDefaultAgent(kind: AgentKind | null): HostSettings {
  const settings: HostSettings = { ...loadHostSettings(), defaultAgent: kind }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** Whether the resident fleet is enabled host-wide (the bots master switch). */
export function getBotsEnabled(): boolean {
  return loadHostSettings().botsEnabled
}

/** Set the bots master switch; returns the stored settings. */
export function setBotsEnabled(enabled: boolean): HostSettings {
  const settings: HostSettings = { ...loadHostSettings(), botsEnabled: enabled }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The global notification gates. */
export function getNotificationSettings(): GlobalNotificationSettings {
  return loadHostSettings().notifications
}

/** Merge a patch into the global notification gates; returns the stored row. */
export function setNotificationSettings(
  patch: Partial<GlobalNotificationSettings>
): GlobalNotificationSettings {
  const current = loadHostSettings()
  const notifications = normalizeNotificationSettings({
    ...current.notifications,
    ...patch
  })
  writeJsonFileAtomic(settingsPath(), { ...current, notifications })
  return notifications
}

/** The app update delay in days (batch BN-2; Orca's `updateDelayDays`). */
export function getUpdateDelayDays(): number {
  return loadHostSettings().updateDelayDays
}

/** Set the app update delay in days; returns the normalized value stored. */
export function setUpdateDelayDays(days: number): number {
  const current = loadHostSettings()
  const updateDelayDays = normalizeUpdateDelayDays(days)
  writeJsonFileAtomic(settingsPath(), { ...current, updateDelayDays })
  return updateDelayDays
}

/** The chat behaviour toggles. */
export function getChatBehavior(): ChatBehaviorSettings {
  return loadHostSettings().chatBehavior
}

/** Merge a patch into the chat behaviour toggles; returns the stored row. */
export function setChatBehavior(
  patch: Partial<ChatBehaviorSettings>
): ChatBehaviorSettings {
  const current = loadHostSettings()
  const chatBehavior = normalizeChatBehavior({ ...current.chatBehavior, ...patch })
  writeJsonFileAtomic(settingsPath(), { ...current, chatBehavior })
  return chatBehavior
}

/** The app-wide appearance beyond the chat column. */
export function getHostAppearance(): HostAppearanceSettings {
  return loadHostSettings().appearance
}

/** Merge a patch into the app-wide appearance; returns the stored row. */
export function setHostAppearance(
  patch: Partial<HostAppearanceSettings>
): HostAppearanceSettings {
  const current = loadHostSettings()
  const appearance = normalizeHostAppearance({ ...current.appearance, ...patch })
  writeJsonFileAtomic(settingsPath(), { ...current, appearance })
  return appearance
}

/** The proxy settings, and the environment they contribute. */
export function getProxySettings(): ProxySettings {
  return loadHostSettings().proxy
}

/** Merge a patch into the proxy settings; returns the stored row. */
export function setProxySettings(patch: Partial<ProxySettings>): ProxySettings {
  const current = loadHostSettings()
  const proxy = normalizeProxySettings({ ...current.proxy, ...patch })
  writeJsonFileAtomic(settingsPath(), { ...current, proxy })
  return proxy
}

/** The environment the configured proxy contributes to an agent process. */
export function getProxyEnvironment(): Record<string, string> {
  return proxyEnvironment(loadHostSettings().proxy)
}

/** The prompt-cache countdown settings. */
export function getPromptCacheSettings(): PromptCacheSettings {
  return loadHostSettings().promptCache
}

/** Merge a patch into the prompt-cache settings; returns the stored row. */
export function setPromptCacheSettings(
  patch: Partial<PromptCacheSettings>
): PromptCacheSettings {
  const current = loadHostSettings()
  const promptCache = normalizePromptCache({ ...current.promptCache, ...patch })
  writeJsonFileAtomic(settingsPath(), { ...current, promptCache })
  return promptCache
}

/** Whether HTTP/1.1 compatibility mode is on (read once at startup). */
export function getHttp1CompatibilityMode(): boolean {
  return loadHostSettings().http1CompatibilityMode
}

/** Set HTTP/1.1 compatibility mode; returns the stored settings. */
export function setHttp1CompatibilityMode(enabled: boolean): HostSettings {
  const settings: HostSettings = {
    ...loadHostSettings(),
    http1CompatibilityMode: enabled
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The host default idle-stop minutes (0 = never stop an idle session). */
export function getIdleStopMinutes(): number {
  return loadHostSettings().idleStopMinutes
}

/** Set the host default idle-stop minutes; returns the stored settings. */
export function setIdleStopMinutes(minutes: number): HostSettings {
  const settings: HostSettings = {
    ...loadHostSettings(),
    idleStopMinutes: clampNumber(minutes, 0, 1440, 30)
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The stored display order for one provider's accounts. */
export function getAccountOrder(provider: AgentKind): string[] {
  return [...(loadHostSettings().accountOrders[provider] ?? [])]
}

/** Set one provider's account display order; returns the stored settings. */
export function setAccountOrder(provider: AgentKind, names: string[]): HostSettings {
  const current = loadHostSettings()
  const settings: HostSettings = {
    ...current,
    accountOrders: {
      ...current.accountOrders,
      [provider]: [
        ...new Set(names.filter((name) => typeof name === 'string' && name.length > 0))
      ]
    }
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}

/** The stored keybinding overrides (batch BN-7). */
export function getKeybindings(): KeybindingOverrides {
  return loadHostSettings().keybindings
}

/**
 * Set one action's keybinding override; returns the stored map.
 * `bindings === null` removes the override (the catalog defaults
 * apply again — the page's Reset); an array replaces the action's
 * whole list, with [] meaning explicitly unassigned. Values are
 * normalized on the way in, so what is stored is canonical.
 */
export function setKeybindingBindings(
  actionId: string,
  bindings: readonly string[] | null
): KeybindingOverrides {
  const current = loadHostSettings()
  const keybindings: KeybindingOverrides = { ...current.keybindings }
  if (bindings === null) {
    delete keybindings[actionId as keyof KeybindingOverrides]
  } else if (isKeybindingActionId(actionId)) {
    const normalized = normalizeKeybindingArrayForAction(actionId, bindings)
    if (!Array.isArray(normalized)) {
      return current.keybindings
    }
    keybindings[actionId] = normalized
  } else {
    return current.keybindings
  }
  const settings: HostSettings = { ...current, keybindings }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings.keybindings
}

/** Sort accounts by their provider's stored order (unnamed keep their order, last). */
export function orderAccounts<T extends { provider: AgentKind; name: string }>(
  accounts: readonly T[]
): T[] {
  const orders = loadHostSettings().accountOrders
  const rank = (account: T): number => {
    const order = orders[account.provider] ?? []
    const index = order.indexOf(account.name)
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }
  return [...accounts].sort((a, b) => rank(a) - rank(b))
}
