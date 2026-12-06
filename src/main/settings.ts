import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { mantaHome } from './bots'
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
  orchestration: { ...DEFAULT_ORCHESTRATION }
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
      orchestration: normalizeOrchestrationSettings(parsed.orchestration)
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
