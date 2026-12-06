import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonFileAtomic } from './accounts'
import { mantaHome } from './bots'
import { isPermissionChoice, type PermissionChoice } from './permission-modes'

/**
 * Host-level settings that are not any one bot's: a single JSON file
 * at <MANTA_HOME>/settings.json, read fresh on every access (the file
 * is tiny and the reads are launch-time, not hot-path).
 *
 * The one setting today is the chat permission default: the
 * permission a bot whose own choice is 'own' ("same as chats")
 * inherits. Orca keeps the same default in its global settings
 * (nativeChatPermissionMode); its factory value there is
 * 'full-access', for interactive ADE chats the owner watches turn by
 * turn. Manta's factory value is 'ask' — Manta's bots are unattended
 * residents, and the inherit chain only ever widens a bot the owner
 * explicitly set to 'own' (recorded deviation, BENCHMARK §1).
 */
export interface HostSettings {
  chatPermissionChoice: PermissionChoice
}

const DEFAULT_SETTINGS: HostSettings = { chatPermissionChoice: 'ask' }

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
        : DEFAULT_SETTINGS.chatPermissionChoice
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
    chatPermissionChoice: isPermissionChoice(choice)
      ? choice
      : DEFAULT_SETTINGS.chatPermissionChoice
  }
  writeJsonFileAtomic(settingsPath(), settings)
  return settings
}
