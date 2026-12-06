import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { userInfo } from 'node:os'

/**
 * macOS Keychain access for Claude Code credentials, following Orca's
 * implementation shape (src/main/macos-keychain/generic-password.ts and
 * src/main/claude-accounts/runtime-auth/keychain.ts in the Orca clone;
 * MIT, see THIRD-PARTY-NOTICES.md). Orca shells out to the `security`
 * CLI the same way — there is no native module on either side.
 *
 * Why this exists: on macOS, Claude Code 2.1+ stores its OAuth login in
 * the Keychain under a service name scoped to the config dir —
 * `Claude Code-credentials-<sha256(CLAUDE_CONFIG_DIR)[:8]>` — and the
 * `.credentials.json` file inside the dir is only a fallback. A reader
 * that checks the file alone (as auth.ts used to) can call a healthy
 * Keychain login "signed out". auth.ts therefore probes here first on
 * darwin and falls back to the file.
 *
 * The credential value itself is handled the way auth.ts handles token
 * files: it is parsed in this process for the presence judgement and
 * then discarded — never returned to a caller outside auth.ts, never
 * logged, never written anywhere. The CLI subprocess reads its own
 * store; Manta passes it nothing.
 */

const SECURITY_TIMEOUT_MS = 3_000

interface SecurityResult {
  stdout: string
}

/** Orca's not-found test: exit code 44, or the "could not be found" text. */
function isKeychainNotFoundError(error: unknown): boolean {
  const record = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown
    stderr?: unknown
    message?: unknown
  }
  const text =
    `${String(record.stderr ?? '')} ${String(record.message ?? '')}`.toLowerCase()
  return record.code === 44 || text.includes('could not be found') || text.includes('not be found')
}

function execSecurityCommand(args: string[]): Promise<SecurityResult> {
  return new Promise((resolve, reject) => {
    execFile('security', args, { timeout: SECURITY_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error) {
        reject(Object.assign(error, { stdout: String(stdout), stderr: String(stderr) }))
        return
      }
      resolve({ stdout: String(stdout) })
    })
  })
}

/**
 * Read one generic-password item's value. Returns null when the item
 * does not exist; throws on any other failure (locked keychain, timeout)
 * so the caller can tell "absent" from "unavailable" — Orca keeps the
 * same distinction, because an unreadable Keychain must not be reported
 * as a definite sign-out.
 */
export async function readKeychainPassword(
  service: string,
  account: string
): Promise<string | null> {
  if (process.platform !== 'darwin') return null
  try {
    const { stdout } = await execSecurityCommand([
      'find-generic-password',
      '-s',
      service,
      '-a',
      account,
      '-w'
    ])
    const value = stdout.trim()
    if (value) return value
    throw new Error(`Could not read macOS Keychain item ${service}/${account}.`)
  } catch (error) {
    if (isKeychainNotFoundError(error)) return null
    throw error
  }
}

/** Delete one generic-password item. False when there was nothing to delete. */
async function deleteKeychainPassword(service: string): Promise<boolean> {
  try {
    await execSecurityCommand(['delete-generic-password', '-s', service])
    return true
  } catch {
    return false
  }
}

const KEYCHAIN_ACCOUNT_PATTERN = /^[a-zA-Z0-9._-]+$/
const CLAUDE_CODE_FALLBACK_USER = 'claude-code-user'

/** The Keychain account name Claude Code writes under (Orca's getKeychainUser). */
export function claudeKeychainUser(): string {
  let user: string
  try {
    user = process.env['USER'] || process.env['USERNAME'] || userInfo().username
  } catch {
    return CLAUDE_CODE_FALLBACK_USER
  }
  return KEYCHAIN_ACCOUNT_PATTERN.test(user) ? user : CLAUDE_CODE_FALLBACK_USER
}

const ACTIVE_CLAUDE_SERVICE = 'Claude Code-credentials'

/** Claude 2.1+ config-scoped Keychain service name for a config dir. */
export function claudeKeychainService(configDir: string): string {
  const suffix = createHash('sha256').update(configDir.normalize('NFC')).digest('hex').slice(0, 8)
  return `${ACTIVE_CLAUDE_SERVICE}-${suffix}`
}

/**
 * The spellings of a config dir that may have been hashed into a
 * Keychain service name: the dir as passed, its canonical realpath (a
 * symlinked path resolves differently), each with and without a
 * trailing slash. Orca's spelling set additionally carries the literal
 * `~` / `$HOME` spellings, because Orca may inherit a CLAUDE_CONFIG_DIR
 * spelled that way; Manta always passes the absolute resolved path
 * (accounts.ts accountEnv), so those spellings cannot occur here and
 * are deliberately not probed.
 */
export function claudeConfigDirSpellings(configDir: string): string[] {
  const spellings = new Set<string>()
  const bases = [configDir]
  try {
    const canonical = realpathSync(configDir)
    if (canonical !== configDir) bases.push(canonical)
  } catch {
    // A missing dir has no canonical spelling; the as-passed one stands.
  }
  for (const base of bases) {
    const trimmed = base.replace(/[\\/]+$/, '')
    spellings.add(trimmed)
    spellings.add(`${trimmed}/`)
  }
  return [...spellings]
}

export type ClaudeKeychainProbe =
  | { kind: 'found'; payload: string }
  | { kind: 'absent' }
  | { kind: 'unavailable' }

/**
 * Probe the scoped Keychain items for a Claude config dir, in spelling
 * order. The unsuffixed legacy item is never consulted for an account
 * dir: Orca reserves it for the system-default login, and a managed
 * account must never read another login's credential.
 */
export async function probeClaudeKeychain(configDir: string): Promise<ClaudeKeychainProbe> {
  if (process.platform !== 'darwin') return { kind: 'absent' }
  const user = claudeKeychainUser()
  let unavailable = false
  for (const spelling of claudeConfigDirSpellings(configDir)) {
    try {
      const payload = await readKeychainPassword(claudeKeychainService(spelling), user)
      if (payload) return { kind: 'found', payload }
    } catch {
      unavailable = true
    }
  }
  return unavailable ? { kind: 'unavailable' } : { kind: 'absent' }
}

/**
 * Remove a Claude account's scoped Keychain items, mirroring Orca's
 * removeClaudeAccountFolder: for every spelling, delete repeatedly
 * (each `security delete-generic-password` removes a single item)
 * until a delete fails. Best-effort throughout — a Keychain failure
 * must not block the folder removal that follows it.
 */
export async function deleteClaudeKeychainCredentials(configDir: string): Promise<void> {
  if (process.platform !== 'darwin') return
  for (const spelling of claudeConfigDirSpellings(configDir)) {
    const service = claudeKeychainService(spelling)
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const deleted = await deleteKeychainPassword(service)
      if (!deleted) break
    }
  }
}
