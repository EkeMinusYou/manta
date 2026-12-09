import { safeStorage } from 'electron'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { accountDir, getAccount, updateAccountRecord } from './accounts'
import { t } from './i18n'
import { stripBom } from '../shared/text-truncate'

/**
 * Antigravity sign-in alternatives (batch L, docs finding F9). Orca
 * offers three ways into an Antigravity account besides the default
 * Google sign-in (shared/agent-accounts/antigravity/
 * antigravity-chat-auth-config.ts): a Gemini API key and Google
 * Agent Platform over Application Default Credentials (its
 * 'oauth-business' mode is a Google Workspace sign-in — the same
 * browser flow as the personal one with a project attached, so
 * Manta's Google flow already covers that shape; the two genuinely
 * different paths are the ones ported here).
 *
 * How each works, following Orca:
 * - **Gemini API key**: the key the owner pastes is sealed by the OS
 *   keyring (Electron safeStorage — Orca's secret store) into
 *   `gemini-api-key.enc` inside the account folder, never written
 *   unsealed (antigravity-chat-api-key-store.ts; a host that cannot
 *   encrypt is refused, with the environment variable as the
 *   alternative). At launch the saved key is injected as
 *   GEMINI_API_KEY and wins over an inherited one
 *   (antigravity-chat-auth-environment.ts). Saving validates the key
 *   against Google when Google is reachable — a refusal (400/401/
 *   403) rejects the save; an unreachable Google keeps it
 *   (antigravity-chat-api-key.ts).
 * - **Agent Platform (ADC)**: the launch environment carries the
 *   resolved GOOGLE_CLOUD_PROJECT / GOOGLE_CLOUD_LOCATION ('global'
 *   default) and names the ADC file explicitly, because agy's HOME
 *   is the account folder, where gcloud's default ADC path does not
 *   exist (antigravity-agent-platform-project.ts).
 * - The method itself is projected into the account home's agy
 *   settings (`<account>/.gemini/antigravity-cli/settings.json`,
 *   `{ auth: { type } }`) the way Orca writes the projection into
 *   the home it owns (writeAntigravityChatSettings): that file is
 *   how agy picks the method. Returning to Google removes the
 *   projection Manta wrote (a Google sign-in clears it before
 *   launch, in Orca's words).
 *
 * The method is a property of the ACCOUNT (Manta's accounts are the
 * sign-in unit), stored on account.json; the key itself never is.
 * Status judgement (auth.ts): an API-key account is signed in when a
 * sealed key exists (existence only — status never decrypts, as in
 * Orca); an Agent Platform account when its ADC file exists.
 */

export type AgyAuthMethod = 'google' | 'gemini-api-key' | 'agent-platform'

export interface AgyAuthSettings {
  method: AgyAuthMethod
  /** Agent Platform: the Google Cloud project (saved value wins). */
  gcpProject?: string
  /** Agent Platform: the location (saved value wins; default 'global'). */
  gcpLocation?: string
}

export interface AgyAuthSummary extends AgyAuthSettings {
  /** A sealed Gemini API key is saved for this account. */
  hasSavedKey: boolean
  /** The ADC file an Agent Platform sign-in would use exists. */
  adcPresent: boolean
}

const KEY_FILE = 'gemini-api-key.enc'
const DEFAULT_LOCATION = 'global'

export function isAgyAuthMethod(value: unknown): value is AgyAuthMethod {
  return value === 'google' || value === 'gemini-api-key' || value === 'agent-platform'
}

/** The account's stored sign-in method settings, or null (= Google). */
export function getAgyAuth(accountName: string): AgyAuthSettings | null {
  const account = getAccount('antigravity', accountName)
  const stored = account?.agyAuth
  if (!stored || !isAgyAuthMethod(stored.method)) return null
  return {
    method: stored.method,
    ...(typeof stored.gcpProject === 'string' && stored.gcpProject
      ? { gcpProject: stored.gcpProject }
      : {}),
    ...(typeof stored.gcpLocation === 'string' && stored.gcpLocation
      ? { gcpLocation: stored.gcpLocation }
      : {})
  }
}

/** Store the method choice on the account record (project/location merged). */
export function setAgyAuth(
  accountName: string,
  patch: Partial<AgyAuthSettings>
): AgyAuthSettings | null {
  const current = getAgyAuth(accountName) ?? { method: 'google' as AgyAuthMethod }
  const next: AgyAuthSettings = {
    method: patch.method && isAgyAuthMethod(patch.method) ? patch.method : current.method,
    ...(patch.gcpProject !== undefined
      ? patch.gcpProject
        ? { gcpProject: patch.gcpProject }
        : {}
      : current.gcpProject
        ? { gcpProject: current.gcpProject }
        : {}),
    ...(patch.gcpLocation !== undefined
      ? patch.gcpLocation
        ? { gcpLocation: patch.gcpLocation }
        : {}
      : current.gcpLocation
        ? { gcpLocation: current.gcpLocation }
        : {})
  }
  updateAccountRecord('antigravity', accountName, { agyAuth: next })
  syncAgySettingsProjection(accountName)
  return next
}

// --- the sealed API key -------------------------------------------------

export interface KeySealer {
  isAvailable: () => boolean
  encrypt: (plain: string) => Buffer
  decrypt: (sealed: Buffer) => string
}

const electronSealer: KeySealer = {
  isAvailable: () => {
    try {
      return typeof safeStorage?.isEncryptionAvailable === 'function'
        ? safeStorage.isEncryptionAvailable()
        : false
    } catch {
      return false
    }
  },
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (sealed) => safeStorage.decryptString(sealed)
}

let sealer: KeySealer = electronSealer

/** Test seam (drivers): replace the OS-keyring sealer. */
export function setAgyKeySealer(next: KeySealer | null): void {
  sealer = next ?? electronSealer
}

function keyPath(accountName: string): string {
  return join(accountDir('antigravity', accountName), KEY_FILE)
}

/** Existence only, so status reads never ask the keyring to decrypt. */
export function hasSavedAgyApiKey(accountName: string): boolean {
  return existsSync(keyPath(accountName))
}

/** The saved key, or null when none is saved or it no longer decrypts. */
export function readSavedAgyApiKey(accountName: string): string | null {
  const file = keyPath(accountName)
  if (!existsSync(file)) return null
  try {
    const sealed = readFileSync(file, 'utf8')
    return sealer.decrypt(Buffer.from(sealed, 'base64')).trim() || null
  } catch {
    return null
  }
}

type KeyValidator = (apiKey: string) => Promise<void>

const googleKeyValidator: KeyValidator = async (apiKey) => {
  let response: Response
  try {
    response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
      {
        headers: { 'x-goog-api-key': apiKey },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000)
      }
    )
  } catch {
    // An unreachable Google keeps the key: offline saves still work.
    return
  }
  await response.body?.cancel().catch(() => undefined)
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new Error(t('Google がこの Gemini API キーを拒否しました。確認してもう一度貼り付けてください。'))
  }
}

let keyValidator: KeyValidator = googleKeyValidator

/** Test seam (drivers): replace the Google key validation. */
export function setAgyApiKeyValidator(next: KeyValidator | null): void {
  keyValidator = next ?? googleKeyValidator
}

/**
 * Save a pasted Gemini API key, sealed. Refuses when the host cannot
 * encrypt (Orca never writes a key unsealed or weakly sealed) and
 * when Google actively refuses the key.
 */
export async function saveAgyApiKey(accountName: string, apiKey: string): Promise<void> {
  const trimmed = apiKey.trim()
  if (!trimmed) throw new Error(t('Gemini API キーを入力してください。'))
  if (!sealer.isAvailable()) {
    throw new Error(
      t('このホストでは保存するキーを暗号化できません。代わりに GEMINI_API_KEY 環境変数を使ってください。')
    )
  }
  await keyValidator(trimmed)
  const file = keyPath(accountName)
  mkdirSync(accountDir('antigravity', accountName), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, sealer.encrypt(trimmed).toString('base64'), { mode: 0o600 })
  renameSync(tmp, file)
}

export function clearAgyApiKey(accountName: string): void {
  rmSync(keyPath(accountName), { force: true })
}

// --- Agent Platform (ADC) -------------------------------------------------

let realHomeOverride: string | null = null

/** Test seam (drivers): the host's real home (ADC/gcloud lookups). */
export function setAgyRealHomeForTest(dir: string | null): void {
  realHomeOverride = dir
}

function realHome(): string {
  return realHomeOverride ?? homedir()
}

/** The ADC file Google's libraries read: the env override, else gcloud's default under the REAL home. */
export function agentPlatformCredentialsFile(
  env: Readonly<Record<string, string | undefined>>
): string {
  return (
    env['GOOGLE_APPLICATION_CREDENTIALS'] ||
    join(realHome(), '.config', 'gcloud', 'application_default_credentials.json')
  )
}

function readJsonObject(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null
    // agy settings.json / ADC files can carry a UTF-8 BOM; agy strips
    // it, so this reader does too (Orca 3a2a21035, daily watch 2026-12-09).
    const parsed = JSON.parse(stripBom(readFileSync(path, 'utf8'))) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function gcloudConfigProject(): string | null {
  const file = join(realHome(), '.config', 'gcloud', 'configurations', 'config_default')
  let text: string
  try {
    if (!existsSync(file)) return null
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  let core = false
  for (const line of text.split('\n')) {
    const section = /^\s*\[([^\]]+)\]/.exec(line)
    if (section) {
      core = section[1]?.trim() === 'core'
      continue
    }
    const entry = core ? /^\s*project\s*=\s*(\S+)\s*$/.exec(line) : null
    if (entry) return entry[1] ?? null
  }
  return null
}

/** Saved values win, then the launch environment, then ADC's project, then gcloud's. */
export function resolveAgentPlatformProject(
  saved: AgyAuthSettings,
  env: Readonly<Record<string, string | undefined>>
): { project: string | null; location: string } {
  const adc = readJsonObject(agentPlatformCredentialsFile(env))
  const adcProject =
    (typeof adc?.['quota_project_id'] === 'string' && adc['quota_project_id']) ||
    (typeof adc?.['project_id'] === 'string' && adc['project_id']) ||
    null
  const project =
    saved.gcpProject ||
    env['GOOGLE_CLOUD_PROJECT'] ||
    adcProject ||
    env['CLOUDSDK_CORE_PROJECT'] ||
    gcloudConfigProject()
  return {
    project: project || null,
    location: saved.gcpLocation || env['GOOGLE_CLOUD_LOCATION'] || DEFAULT_LOCATION
  }
}

/**
 * The environment an Agent Platform launch carries (Orca's
 * agentPlatformEnvironment): the resolved project/location, and the
 * ADC file named explicitly — agy runs with the account folder as
 * HOME, where gcloud's default ADC path does not exist, so the file
 * Orca read is the file agy is told about.
 */
export function agentPlatformEnvironment(
  saved: AgyAuthSettings,
  env: Readonly<Record<string, string | undefined>>
): Record<string, string> {
  const { project, location } = resolveAgentPlatformProject(saved, env)
  const adcFile = agentPlatformCredentialsFile(env)
  const adcExists = existsSync(adcFile) && statSync(adcFile).isFile()
  return {
    ...(project ? { GOOGLE_CLOUD_PROJECT: project } : {}),
    GOOGLE_CLOUD_LOCATION: location,
    ...(adcExists ? { GOOGLE_APPLICATION_CREDENTIALS: adcFile } : {})
  }
}

// --- launch environment + settings projection ------------------------------

/**
 * The credential environment for one agy launch, over the account
 * env: the saved API key as GEMINI_API_KEY (a saved key wins over an
 * inherited one), or the Agent Platform projection. Google accounts
 * get nothing extra. Synchronous: every read here is a local file.
 */
export function agyAuthEnvironment(
  accountName: string,
  env: Readonly<Record<string, string | undefined>>
): Record<string, string> {
  const auth = getAgyAuth(accountName)
  if (!auth || auth.method === 'google') return {}
  if (auth.method === 'gemini-api-key') {
    const savedKey = readSavedAgyApiKey(accountName)
    if (!savedKey) return {}
    const env: Record<string, string> = {}
    env['GEMINI_API_KEY'] = savedKey
    return env
  }
  return agentPlatformEnvironment(auth, env)
}

function agySettingsPath(accountName: string): string {
  return join(
    accountDir('antigravity', accountName),
    '.gemini',
    'antigravity-cli',
    'settings.json'
  )
}

const PROJECTION_TYPES = new Set(['gemini-api-key', 'agent-platform', 'oauth-personal'])

/**
 * Keep the account home's agy settings projection in line with the
 * stored method (Orca's writeAntigravityChatSettings): a non-Google
 * method writes `{ auth: { type } }` (+ project/location for Agent
 * Platform); returning to Google removes a projection Manta wrote —
 * a file that is not Manta's projection is never touched.
 */
export function syncAgySettingsProjection(accountName: string): void {
  const auth = getAgyAuth(accountName)
  const file = agySettingsPath(accountName)
  if (!auth || auth.method === 'google') {
    if (!existsSync(file)) return
    const existing = readJsonObject(file)
    const type =
      typeof (existing?.['auth'] as Record<string, unknown> | undefined)?.['type'] ===
      'string'
        ? ((existing!['auth'] as Record<string, unknown>)['type'] as string)
        : null
    if (type && PROJECTION_TYPES.has(type)) rmSync(file, { force: true })
    return
  }
  const projection = JSON.stringify({
    auth: { type: auth.method },
    ...(auth.method === 'agent-platform'
      ? {
          ...(auth.gcpProject ? { gcpProject: auth.gcpProject } : {}),
          ...(auth.gcpLocation ? { gcpLocation: auth.gcpLocation } : {})
        }
      : {})
  })
  if (existsSync(file) && readFileSync(file, 'utf8') === projection) return
  mkdirSync(join(accountDir('antigravity', accountName), '.gemini', 'antigravity-cli'), {
    recursive: true
  })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, projection, { mode: 0o600 })
  renameSync(tmp, file)
}

// --- status / identity inputs for auth.ts ---------------------------------

/**
 * The sign-in verdict for a method account, or null when the account
 * uses the Google flow (auth.ts's token-file rule applies):
 * API key = a sealed key exists; Agent Platform = the ADC file
 * exists.
 */
export function agyMethodLoggedIn(
  accountName: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean | null {
  const auth = getAgyAuth(accountName)
  if (!auth || auth.method === 'google') return null
  if (auth.method === 'gemini-api-key') return hasSavedAgyApiKey(accountName)
  return existsSync(agentPlatformCredentialsFile(env))
}

/**
 * The identity a method account can name: an Agent Platform service
 * account's `client_email` from its ADC file. API keys name nobody.
 * Undefined = not a method account (auth.ts falls back to the token
 * identity); null = a method account with no nameable identity.
 */
export function agyMethodIdentityEmail(accountName: string): string | null | undefined {
  const auth = getAgyAuth(accountName)
  if (!auth || auth.method === 'google') return undefined
  if (auth.method !== 'agent-platform') return null
  const adc = readJsonObject(agentPlatformCredentialsFile(process.env))
  const email = adc?.['client_email']
  return typeof email === 'string' && email ? email : null
}

/** The renderer-facing summary of an agy account's sign-in method. */
export function agyAuthSummary(accountName: string): AgyAuthSummary | null {
  const auth = getAgyAuth(accountName)
  if (!auth) return null
  return {
    ...auth,
    hasSavedKey: hasSavedAgyApiKey(accountName),
    adcPresent: existsSync(agentPlatformCredentialsFile(process.env))
  }
}
