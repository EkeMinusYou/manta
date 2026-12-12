import { GO_SYSTEM } from '../shared/opencode-account'
import { goHome } from './opencode-go'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agyAuthEnvironment, type AgyAuthSettings } from './agy-auth'
import { ensureAgyKeychain } from './agy-keychain'
import type { AccountIdentity, LoginStatus } from './auth'
import type { AgentKind } from './bots'
import type { ConfigSyncState } from './config-mirror'
import { deleteClaudeKeychainCredentials } from './keychain'

/**
 * Accounts are first-class in Manta (DESIGN.md §2): the app manages several
 * accounts per provider, each with its own dedicated folder under
 * ~/.manta/accounts/<provider>/<name>/, and a bot only *references* the
 * account it may use. Login happens once per account and is shared by every
 * bot pointing at it — credential copies per bot would fight over token
 * refreshes and break each other.
 *
 * Physical separation lives at this level now: different accounts never
 * share a folder, and there is still no global "active account" pointer —
 * each bot names its account explicitly in bot.json.
 *
 * This module deliberately depends on bots.ts / auth.ts for types only, so
 * the runtime dependency direction stays one-way (bots → accounts,
 * auth → accounts).
 */
export interface AccountDefinition {
  provider: AgentKind
  name: string
  /**
   * The owner's display label for this account (batch W; Orca's
   * managed-account display names, claude-account-selection.ts
   * rename(accountId, displayName)). Pure presentation: the slug
   * (`name`) stays the identifier in storage, env paths and every
   * reference; renaming touches this field and nothing else — no
   * folder move, no record rewrite anywhere else. Absent = surfaces
   * show the slug.
   */
  displayName?: string
  createdAt: string
  /**
   * When a login flow last completed for this account (the credential
   * actually changed and judged signed in — see login.ts), ISO.
   * Orca stamps the same fact on its account registrations
   * (lastAuthenticatedAt); records written before this field existed
   * simply lack it.
   */
  lastAuthenticatedAt?: string
  /**
   * Antigravity only (batch L, F9): the account's sign-in method
   * (agy-auth.ts). Absent = the Google browser sign-in. The API key
   * itself never lands here — it is sealed beside account.json.
   */
  agyAuth?: AgyAuthSettings
}

/** An account plus its current login state, as shown in the UI. */
export interface AccountSummary extends AccountDefinition {
  loginStatus: LoginStatus
  /** Who the account is signed in as, when its files say (display only). */
  identity: AccountIdentity | null
  /**
   * Config-inheritance state (batch L, F3; config-mirror.ts),
   * assembled by the index.ts handlers. `warning` is the line the
   * account card shows while the owner's real config can't be
   * mirrored.
   */
  configSync?: ConfigSyncState | null
  /** The agy sign-in method summary (batch L, F9), antigravity only. */
  agyAuthSummary?: import('./agy-auth').AgyAuthSummary | null
}

export interface CreateAccountInput {
  provider: AgentKind
  name: string
}

export const PROVIDERS: AgentKind[] = ['claude-code', 'codex', 'antigravity', 'opencode-go']

function mantaHome(): string {
  return process.env['MANTA_HOME'] ?? join(homedir(), '.manta')
}

export function accountsDir(): string {
  return join(mantaHome(), 'accounts')
}

export function providerDir(provider: AgentKind): string {
  return join(accountsDir(), provider)
}

/** The agent's config home for this account (CLAUDE_CONFIG_DIR / CODEX_HOME target). */
export function accountDir(provider: AgentKind, name: string): string {
  return join(providerDir(provider), name)
}

// Account names keep the slug rule of their own (batch V): an account
// name IS a folder name under accounts/<provider>/ and an identifier
// picked from lists — never a display string. Bot DISPLAY names went
// free-form in batch V (isValidBotName in bots.ts); account names did
// not. The length cap follows Orca's BOT_NAME_MAX_LENGTH.
export const MAX_NAME_LENGTH = 64
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/

export function isValidAccountName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && NAME_RE.test(name)
}

/**
 * Write a small JSON state file whole-or-not-at-all: write to a temp file
 * in the same folder, then rename over the target, so a crash mid-write
 * leaves the previous file intact instead of a torn one the reader would
 * have to drop. (Orca's bot home writes are durable the same way.)
 */
export function writeJsonFileAtomic(path: string, value: unknown): void {
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n')
  renameSync(tmp, path)
}

function readAccount(provider: AgentKind, name: string): AccountDefinition | null {
  const file = join(accountDir(provider, name), 'account.json')
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as AccountDefinition
    if (parsed.provider !== provider || parsed.name !== name) return null
    return parsed
  } catch {
    return null
  }
}

export function getAccount(provider: AgentKind, name: string): AccountDefinition | null {
  return readAccount(provider, name)
}

/**
 * Stamp `lastAuthenticatedAt` on an account record after a login flow
 * judged itself completed. Returns the updated record, or null when
 * the account does not exist. Other fields are preserved as stored.
 */
export function markAccountAuthenticated(
  provider: AgentKind,
  name: string
): AccountDefinition | null {
  const account = readAccount(provider, name)
  if (!account) return null
  const updated: AccountDefinition = {
    ...account,
    lastAuthenticatedAt: new Date().toISOString()
  }
  writeJsonFileAtomic(join(accountDir(provider, name), 'account.json'), updated)
  return updated
}

/**
 * Merge a patch into an account record (other fields preserved as
 * stored). Returns the updated record, or null when the account does
 * not exist. The generic form of markAccountAuthenticated, for
 * settings that live on the record (the agy sign-in method, F9).
 */
export function updateAccountRecord(
  provider: AgentKind,
  name: string,
  patch: Partial<AccountDefinition>
): AccountDefinition | null {
  const account = readAccount(provider, name)
  if (!account) return null
  const updated: AccountDefinition = { ...account, ...patch }
  writeJsonFileAtomic(join(accountDir(provider, name), 'account.json'), updated)
  return updated
}

// null means unmanaged. A missing or malformed managed name must never
// turn into a request for the machine's default OpenCode identity.
export function goAccountHome(name: string): string | null {
  if (name === GO_SYSTEM) return null
  if (!isValidAccountName(name)) throw new Error('Invalid OpenCode account')
  return accountDir('opencode-go', name)
}

export function canUseAccount(provider: AgentKind, name: string): boolean {
  return (provider === 'opencode-go' && name === GO_SYSTEM) ||
    (isValidAccountName(name) && accountExists(provider, name))
}

export function accountExists(provider: AgentKind, name: string): boolean {
  return readAccount(provider, name) !== null
}

/** Orca's display-name cap (MANAGED_ACCOUNT_DISPLAY_NAME_MAX_LENGTH). */
export const MAX_DISPLAY_NAME_LENGTH = 120

/**
 * Normalize an owner-typed display label (Orca's
 * normalizeManagedAccountDisplayName): trim; blank clears the label
 * (null); over the cap is an error. Returns the label to store.
 */
export function normalizeAccountDisplayName(input: string | null | undefined): string | null {
  const trimmed = (input ?? '').trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
    throw new Error(
      `Account display names can be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`
    )
  }
  return trimmed
}

/** The name surfaces show for an account: its label when set, else its slug. */
export function accountDisplayLabel(account: AccountDefinition): string {
  return account.displayName ?? account.name
}

/**
 * Set or clear an account's display label. Only the record's
 * displayName field changes — the folder, the slug and every
 * reference stay exactly as they were. Returns the updated record,
 * or null when the account does not exist.
 */
export function setAccountDisplayName(
  provider: AgentKind,
  name: string,
  input: string | null | undefined
): AccountDefinition | null {
  const label = normalizeAccountDisplayName(input)
  const account = readAccount(provider, name)
  if (!account) return null
  const updated: AccountDefinition = { ...account }
  if (label === null) {
    delete updated.displayName
  } else {
    updated.displayName = label
  }
  writeJsonFileAtomic(join(accountDir(provider, name), 'account.json'), updated)
  return updated
}

export function listAccounts(provider?: AgentKind): AccountDefinition[] {
  const providers = provider ? [provider] : PROVIDERS
  const accounts: AccountDefinition[] = []
  for (const candidate of providers) {
    const dir = providerDir(candidate)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const account = readAccount(candidate, entry.name)
      if (account) accounts.push(account)
    }
  }
  return accounts.sort(
    (a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name)
  )
}

export function createAccount(input: CreateAccountInput): AccountDefinition {
  if (!isValidAccountName(input.name)) {
    throw new Error(
      `Invalid account name: ${input.name} (use lowercase letters, digits, hyphens; up to ${MAX_NAME_LENGTH} characters)`
    )
  }
  const dir = accountDir(input.provider, input.name)
  if (existsSync(dir)) {
    throw new Error(`Account already exists: ${input.provider}/${input.name}`)
  }
  const account: AccountDefinition = {
    provider: input.provider,
    name: input.name,
    createdAt: new Date().toISOString()
  }
  mkdirSync(dir, { recursive: true, ...(input.provider === 'opencode-go' ? { mode: 0o700 } : {}) })
  writeJsonFileAtomic(join(dir, 'account.json'), account)
  if (input.provider === 'antigravity') {
    // Prepare the account's own login keychain from the start
    // (agy-keychain.ts, batch Z): agy's first sign-in must find it
    // already there, never meet the system "Keychain Not Found"
    // dialog. Best-effort here — creation itself must not fail over
    // it; every agy launch prepares again, and that is where a
    // failure is surfaced to the owner.
    void ensureAgyKeychain(input.name).catch(() => undefined)
  }
  return account
}

/**
 * The base name for an account the app creates on the owner's behalf.
 * Account names are folder names (lowercase ASCII, see NAME_RE), so
 * the base is the provider's short slug; the display surfaces pair it
 * with the provider's label ("Claude Code / claude"). The renderer's
 * settings-form suggestion mirrors this table — this one is the
 * authority, since allocation happens here.
 */
const AUTO_ACCOUNT_BASE: Record<AgentKind, string> = {
  'claude-code': 'claude',
  codex: 'codex',
  'opencode-go': 'opencode-go',
  antigravity: 'antigravity'
}

/**
 * The next free account name for a provider, allocated the way bot
 * folders are (bots.ts createBot): the base name first, then -2, -3,
 * ... while a folder with that name exists. A name is taken when its
 * folder exists at all — a folder without a readable account.json
 * still belongs to someone and is never handed out again.
 */
export function allocateAccountName(provider: AgentKind): string {
  const base = AUTO_ACCOUNT_BASE[provider]
  if (!existsSync(accountDir(provider, base))) return base
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base}-${suffix}`
    if (!existsSync(accountDir(provider, candidate))) return candidate
  }
}

/**
 * Create an account with an allocated name. This is the bot-creation
 * path's account: Orca has no account-name form at all (its bots ride
 * on the CLI login the host detects), so Manta's creation flow must
 * not ask the owner to invent one either — the record is created by
 * the app, named by allocation, and the owner names accounts only on
 * the explicit second-account path in Settings. The storage model
 * (named records under ~/.manta/accounts/<provider>/<name>/,
 * DESIGN.md §2) is unchanged.
 */
export function createAutoAccount(provider: AgentKind): AccountDefinition {
  return createAccount({ provider, name: allocateAccountName(provider) })
}

/**
 * Names of the bots that reference this account. Read straight from the
 * bot folders so this module needs no runtime import from bots.ts.
 */
export function referencingBots(provider: AgentKind, name: string): string[] {
  const dir = join(mantaHome(), 'bots')
  if (!existsSync(dir)) return []
  const names: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      const parsed = JSON.parse(
        readFileSync(join(dir, entry.name, 'bot.json'), 'utf8')
      ) as { agent?: unknown; account?: unknown; workers?: unknown }
      if (parsed.agent === provider && parsed.account === name) {
        names.push(entry.name)
        continue
      }
      // Worker definitions reference accounts too (a worker runs on
      // its own definition's account, which may differ from the bot's):
      // an account a bot's worker uses is as referenced as the bot's
      // own, and deleting it would strand the worker the same way.
      if (Array.isArray(parsed.workers)) {
        const usedByWorker = parsed.workers.some(
          (worker) =>
            typeof worker === 'object' &&
            worker !== null &&
            (worker as { agent?: unknown }).agent === provider &&
            (worker as { account?: unknown }).account === name
        )
        if (usedByWorker) names.push(entry.name)
      }
    } catch {
      // An unreadable bot.json cannot be shown to reference the account.
    }
  }
  return names.sort()
}

export async function deleteAccount(provider: AgentKind, name: string): Promise<void> {
  if (!accountExists(provider, name)) {
    throw new Error(`Unknown account: ${provider}/${name}`)
  }
  const users = referencingBots(provider, name)
  if (users.length > 0) {
    throw new Error(
      `Account ${provider}/${name} is still used by bot(s): ${users.join(', ')}`
    )
  }
  const dir = accountDir(provider, name)
  if (provider === 'claude-code') {
    // A Claude login may live in the macOS Keychain, scoped by a hash
    // of this folder's path — removing only the folder would leave the
    // credential behind, and an account recreated at the same path
    // would silently resurrect the "deleted" login. Orca deletes the
    // scoped items before removing the folder
    // (removeClaudeAccountFolder); the deletion is best-effort and
    // never blocks the removal.
    await deleteClaudeKeychainCredentials(dir)
  }
  // An Antigravity account's keychain needs no such step: it lives
  // inside the account folder (agy-keychain.ts, batch Z) and is
  // removed with it below.
  rmSync(dir, { recursive: true, force: true })
}

/**
 * Environment overrides that pin an agent process to this account's folder.
 * This is the one place the provider → env var mapping lives.
 */
export function accountEnv(provider: AgentKind, name: string): Record<string, string> {
  const dir = accountDir(provider, name)
  switch (provider) {
    case 'claude-code':
      return { CLAUDE_CONFIG_DIR: dir }
    case 'codex':
      return { CODEX_HOME: dir }
    case 'opencode-go':
      return goHome(goAccountHome(name))
    case 'antigravity':
      // agy has no config-dir variable of its own: its state lives under
      // $HOME/.gemini/, so the process HOME itself is redirected to the
      // account folder (DESIGN.md §2 — verified on the real machine: a
      // scratch HOME does not see the real login and grows a fresh state
      // tree). The rest of the environment is inherited unchanged.
      //
      // Two additions ride on every agy launch (batch L):
      // - AGY_CLI_DISABLE_AUTO_UPDATE (F4): Orca sets this in its agy
      //   ACP launch spec so agy's background updater never replaces
      //   the CLI mid-session (antigravity-acp-launch-spec.ts).
      // - the sign-in method's credential environment (F9,
      //   agy-auth.ts): a saved Gemini API key as GEMINI_API_KEY, or
      //   the Agent Platform project/location/ADC projection.
      return {
        HOME: dir,
        AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
        ...agyAuthEnvironment(name, process.env)
      }
  }
}
