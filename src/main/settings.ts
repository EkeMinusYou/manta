import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { mantaHome } from './bots'
import {
  isComputerAwakeMode,
  type ComputerAwakeMode
} from './keep-awake'
import { isPermissionChoice, type PermissionChoice } from './permission-modes'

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
}

/** The sidebar width's factory value and drag range (batch M). */
export const SIDEBAR_WIDTH_DEFAULT = 260
export const SIDEBAR_WIDTH_MIN = 200
export const SIDEBAR_WIDTH_MAX = 480

/** A stored sidebar width read back clamped to the drag range. */
export function normalizeSidebarWidth(raw: unknown): number {
  return clampNumber(raw, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_DEFAULT)
}

/** The Bot panel width's factory value (the ported w-80) and drag range (batch Q). */
export const PANEL_WIDTH_DEFAULT = 320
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
}

export const DEFAULT_ORCHESTRATION: OrchestrationSettings = {
  maxWorkerDepth: 4,
  coordinatorApproveWorkerPrompts: false
}

/** Orchestration settings read field by field, clamped to sane bounds. */
export function normalizeOrchestrationSettings(raw: unknown): OrchestrationSettings {
  const record = isRecordValue(raw) ? raw : {}
  return {
    maxWorkerDepth: clampNumber(
      record['maxWorkerDepth'],
      1,
      8,
      DEFAULT_ORCHESTRATION.maxWorkerDepth
    ),
    coordinatorApproveWorkerPrompts: record['coordinatorApproveWorkerPrompts'] === true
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
  chatPermissionChoice: 'ask',
  chatAppearance: { ...DEFAULT_CHAT_APPEARANCE },
  orchestration: { ...DEFAULT_ORCHESTRATION },
  computerAwakeMode: 'off',
  cliUpdateChecks: true,
  sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
  panelWidth: PANEL_WIDTH_DEFAULT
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
      sidebarWidth: normalizeSidebarWidth(parsed.sidebarWidth),
      panelWidth: normalizePanelWidth(parsed.panelWidth)
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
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
