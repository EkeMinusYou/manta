import { goStatus } from './opencode-go'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountDir, goAccountHome, listAccounts } from './accounts'
import { agyMethodIdentityEmail, agyMethodLoggedIn } from './agy-auth'
import { agyKeychainHoldsAgyItem, readAgyKeychainCredential } from './agy-keychain'
import type { AgentKind } from './bots'
import { probeClaudeKeychain } from './keychain'
import { stripBom } from '../shared/text-truncate'

export interface LoginStatus {
  loggedIn: boolean
  goCredential?: 'console' | 'key'
}

const NOT_LOGGED_IN: LoginStatus = { loggedIn: false }

/**
 * Login state is judged from the credential files the CLIs themselves keep
 * inside the account's folder (the CLAUDE_CONFIG_DIR / CODEX_HOME target).
 * Accounts are first-class (see accounts.ts): the state belongs to the
 * account, and every bot referencing that account shares it.
 *
 * Semantics follow Orca (owner rule: match Orca unless there is a specific
 * recorded reason): the presence of a structurally valid credential IS
 * "signed in", and that is all this module judges. Orca never pre-judges
 * expiry from token claims — its sign-in warnings ('missing-sign-in' /
 * 'stale-sign-in' in shared/agent-accounts/codex/codex-account-auth-warning.ts)
 * are derived from real auth failures the CLI reports when used (the
 * taxonomy in codex-auth-errors.ts: a refresh token that "has expired /
 * was already used / was revoked", a 401, and so on). Manta's equivalent
 * channel is failures.ts: a turn that actually fails classifies as
 * not_authenticated and offers re-login. Token values are never read into
 * a returned value, never logged, and never written anywhere; the only
 * claim ever read out of a token is the identity email (see
 * getAccountIdentity below).
 *
 * Why no expiry here — the 2026-12-06 bug this replaced: a real Codex
 * auth.json carries an id_token whose exp is ~1 hour after issue, an
 * access_token good for ~10 days, and a refresh_token the CLI renews
 * with on use. Reading a token's exp as "the login expiry" declared a
 * healthy login expired one hour in — while `codex login status` under
 * the same CODEX_HOME said "Logged in using ChatGPT". An access token's
 * expiry is not the login's expiry when a refresh token exists, and
 * without one it is still the CLI, not a clock, that gets the last word.
 *
 * - Claude Code: on macOS the login lives in the Keychain first — a
 *   scoped item `Claude Code-credentials-<sha256(dir)[:8]>` (see
 *   keychain.ts) — and `<account>/.credentials.json` is the fallback,
 *   which is the read order Orca's readClaudeOAuthCredentials uses
 *   (src/main/rate-limits/providers/claude/claude-oauth-credentials.ts:
 *   scoped Keychain, then file; the unsuffixed legacy item belongs to
 *   the system-default login and is never read for an account). Either
 *   store's `claudeAiOauth` counts by presence of an access token OR a
 *   refresh token: Orca's parse tracks refreshable credentials as a
 *   login in their own right ("a file with no token must not hide a
 *   refreshable … Keychain login"), because the CLI mints a fresh
 *   access token from the refresh token on use.
 * - Codex: `<account>/auth.json`, either `OPENAI_API_KEY` (API-key auth)
 *   or `tokens.access_token` (ChatGPT OAuth).
 * - Antigravity: agy keeps its credential in one of two stores of
 *   the account home (its HOME): the macOS keychain Manta prepares
 *   for the account (the current ACP sign-in flow — batch AB), or
 *   the file store `<account>/.gemini/antigravity-cli/
 *   antigravity-oauth-token` (the older paste-code flow). Either
 *   store holding the credential IS "signed in" — see agyStatus.
 *
 * Judging is asynchronous because the Keychain probe is a subprocess
 * (Orca's reads are async for the same reason); the file-only providers
 * simply resolve immediately.
 */
function readJsonFile(path: string): unknown {
  try {
    if (!existsSync(path)) return null
    // Provider-written files (.claude.json, auth.json, …) can carry a
    // UTF-8 BOM from a Windows editor; the CLIs strip it, so readers
    // here do too (Orca 3fd922cff, daily watch 2026-12-09).
    return JSON.parse(stripBom(readFileSync(path, 'utf8'))) as unknown
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * Decode a JWT's payload claims. The claims object itself stays inside
 * this module's callers here: only single, named claims (an email, for
 * the identity below) are ever read out of it, and the token value never
 * leaves.
 */
function jwtPayload(token: unknown): Record<string, unknown> | null {
  if (!nonEmptyString(token)) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown
    return isRecord(payload) ? payload : null
  } catch {
    return null
  }
}

/**
 * Presence inside one Claude credentials payload (the JSON text of
 * `.credentials.json`, or of the Keychain item — both stores carry the
 * same shape). Returns null when the text is not that shape at all.
 * Only the presence of the two token fields is read; the values stay
 * inside this module.
 */
function claudeCredentialPresence(raw: string): { access: boolean; refresh: boolean } | null {
  let data: unknown
  try {
    data = JSON.parse(stripBom(raw)) as unknown
  } catch {
    return null
  }
  if (!isRecord(data)) return null
  const oauth = data['claudeAiOauth']
  if (!isRecord(oauth)) return null
  return {
    access: nonEmptyString(oauth['accessToken']),
    refresh: nonEmptyString(oauth['refreshToken'])
  }
}

function readTextFile(path: string): string | null {
  try {
    if (!existsSync(path)) return null
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

async function claudeStatus(dir: string): Promise<LoginStatus> {
  // Keychain first on darwin (probeClaudeKeychain resolves 'absent'
  // immediately on other platforms, and whenever no item exists).
  const probe = await probeClaudeKeychain(dir)
  if (probe.kind === 'found') {
    const presence = claudeCredentialPresence(probe.payload)
    // An item stored under Claude's scoped service name IS a stored
    // credential; if its payload no longer parses as the shape this
    // build knows, presence is still the honest verdict — health is
    // arbitrated by real failures (failures.ts), never by this guess.
    if (!presence) return { loggedIn: true }
    return { loggedIn: presence.access || presence.refresh }
  }
  // 'absent', or 'unavailable' (locked keychain, security failure):
  // the file decides. An unavailable probe with an empty file reads
  // signed-out here, and a genuinely healthy login behind it surfaces
  // through the real-failure channel instead — the same arbitration
  // Orca's stale-sign-in warning relies on.
  const raw = readTextFile(join(dir, '.credentials.json'))
  if (raw === null) return NOT_LOGGED_IN
  const presence = claudeCredentialPresence(raw)
  if (!presence) return NOT_LOGGED_IN
  return { loggedIn: presence.access || presence.refresh }
}

/** The access token inside one Claude credentials payload, or null. */
function claudeAccessToken(raw: string): string | null {
  let data: unknown
  try {
    data = JSON.parse(stripBom(raw)) as unknown
  } catch {
    return null
  }
  if (!isRecord(data)) return null
  const oauth = data['claudeAiOauth']
  if (!isRecord(oauth)) return null
  const token = oauth['accessToken']
  return nonEmptyString(token) ? token : null
}

/**
 * The account's Claude OAuth access token, for main-process reads
 * that act as the account (the usage read in usage.ts — Orca polls
 * the same endpoint with the same credential). Keychain first on
 * macOS, then `.credentials.json`, the stores claudeStatus judges.
 * The value never crosses IPC and is never logged; it stays inside
 * the main process, which is the boundary auth.ts's presence-only
 * readers exist to protect.
 */
export async function readClaudeAccessToken(dir: string): Promise<string | null> {
  const probe = await probeClaudeKeychain(dir)
  if (probe.kind === 'found') {
    const token = claudeAccessToken(probe.payload)
    if (token) return token
  }
  const raw = readTextFile(join(dir, '.credentials.json'))
  return raw === null ? null : claudeAccessToken(raw)
}

function codexStatus(accountDir: string): LoginStatus {
  const data = readJsonFile(join(accountDir, 'auth.json'))
  if (!isRecord(data)) return NOT_LOGGED_IN
  const tokens = data['tokens']
  const apiKey = nonEmptyString(data['OPENAI_API_KEY'])
  const accessToken = isRecord(tokens) && nonEmptyString(tokens['access_token'])
  return { loggedIn: apiKey || accessToken }
}

/**
 * Antigravity (agy) login state (batch AB — the provisional
 * file-only judgement replaced by the settled two-store one).
 *
 * agy has two credential stores, and a sign-in lands in exactly one
 * of them:
 * - the account keychain (batches Z/AA): the current sign-in flow
 *   (`agy acp --login`) stores its credential ONLY there, as the
 *   go-keyring item in `<account>/Library/Keychains/
 *   login.keychain-db`. Proven on the real machine 2026-12-07
 *   21:12: agy's own log records the completed authentication, the
 *   keychain holds the item — and no token file is ever written.
 *   The file-only judgement this replaces read that healthy login
 *   as signed out forever, so every owner retry "failed" while
 *   actually succeeding invisibly.
 * - the file store: the older paste-code flow wrote
 *   `<account>/.gemini/antigravity-cli/antigravity-oauth-token`
 *   (2026-12-07 17:18, the since-deleted "private" account).
 *
 * Signed in = either store holds the credential (Orca's
 * agy-credential-presence.ts judges the same pair of stores). The
 * keychain half is the batch AA byte scan (agyKeychainHoldsAgyItem):
 * a pure file read — no `security` call, no dialog, no failure mode
 * that could take the status surface down; a missing or locked
 * keychain simply contributes its file-signal answer. Presence is
 * the whole test, as with the other providers: no expiry is read
 * out of either store (health is arbitrated by real failures).
 * `jetski_state.pbtxt` and friends under .gemini/antigravity-cli/
 * exist after any agy run, signed in or not, so they prove nothing
 * and are deliberately not used.
 */
function agyStatus(accountDirPath: string, accountName: string): LoginStatus {
  const tokenPath = join(accountDirPath, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  return { loggedIn: existsSync(tokenPath) || agyKeychainHoldsAgyItem(accountName) }
}

export async function getLoginStatus(
  provider: AgentKind,
  accountName: string
): Promise<LoginStatus> {
  const dir = accountDir(provider, accountName)
  switch (provider) {
    case 'claude-code':
      return claudeStatus(dir)
    case 'codex':
      return codexStatus(dir)
    case 'opencode-go':
      return goStatus(goAccountHome(accountName))
    case 'antigravity': {
      // A method account (batch L, F9 — Gemini API key / Agent
      // Platform) is judged by its own store, not the OAuth token
      // file: a sealed key's existence, an ADC file's existence.
      const method = agyMethodLoggedIn(accountName)
      if (method !== null) return { loggedIn: method }
      return agyStatus(dir, accountName)
    }
  }
}

/**
 * Who an account is signed in as, when the provider's own files say —
 * the identification shown next to the account's local name (audit
 * G11). Display-only: the identity string goes to the local UI and
 * nowhere else (never into a bot's journal, a session, or a log), and
 * no token material is read into it — only the identity claims below.
 *
 * - Claude Code: the CLI's global config file in the account folder —
 *   `.config.json` (legacy, preferred) or `.claude.json` — carries
 *   `oauthAccount.emailAddress` and `oauthAccount.organizationName`
 *   (Orca reads the same file and fields).
 * - Codex: the `email` claim of the id_token in auth.json, falling back
 *   to the `https://api.openai.com/profile` claim's email (Orca's
 *   readCodexAuthIdentity reads the same claims). API-key accounts have
 *   no id_token and therefore no identity.
 * - Antigravity: the credential itself, in whichever store holds
 *   it (batch AB): the token file is a JSON credential (Orca's
 *   native-credential-codec.ts parses the same shape): an
 *   `id_token` — at the top level or inside the `token` object —
 *   whose payload is a Google identity token. The email is read
 *   under Orca's rule (issuer is Google, a subject is present, and
 *   the email counts only when `email_verified` is true); when a
 *   refresh has dropped the id_token, the credential's own stored
 *   `id_token_email` is the fallback. The keychain store carries
 *   the same credential contents (go-keyring-wrapped — see
 *   readAgyKeychainCredential in agy-keychain.ts), so the same
 *   parse applies to it. A credential that does not parse as that
 *   shape (an opaque blob), or a keychain store that cannot be
 *   read, yields no identity: the account then shows as signed in
 *   without an email — never as signed out. agy's own state files
 *   (cache/, conversation summaries) hold no identity and are not
 *   read; Orca's only other identity source is a network userinfo
 *   call at vault-save time, which a display read does not copy.
 */
export interface AccountIdentity {
  email: string
  /** Claude Code only: the organization the account belongs to, when recorded. */
  organizationName?: string
}

function claudeIdentity(dir: string): AccountIdentity | null {
  for (const file of ['.config.json', '.claude.json']) {
    const data = readJsonFile(join(dir, file))
    if (!isRecord(data)) continue
    const oauthAccount = data['oauthAccount']
    if (!isRecord(oauthAccount)) continue
    const email = oauthAccount['emailAddress']
    if (!nonEmptyString(email)) continue
    const organizationName = oauthAccount['organizationName']
    return {
      email,
      ...(nonEmptyString(organizationName) ? { organizationName } : {})
    }
  }
  return null
}

function codexIdentity(dir: string): AccountIdentity | null {
  const data = readJsonFile(join(dir, 'auth.json'))
  if (!isRecord(data)) return null
  const tokens = data['tokens']
  if (!isRecord(tokens)) return null
  const payload = jwtPayload(tokens['id_token'])
  if (!payload) return null
  if (nonEmptyString(payload['email'])) return { email: payload['email'] }
  const profile = payload['https://api.openai.com/profile']
  if (isRecord(profile) && nonEmptyString(profile['email'])) {
    return { email: profile['email'] }
  }
  return null
}

/** Orca caps the agy credential it will decode at 64 KiB; same bound here. */
const AGY_CREDENTIAL_MAX_BYTES = 64 * 1024

/**
 * The identity inside an agy token file's contents, or null when the
 * contents are not the JSON credential agy writes (Orca's
 * parseAntigravityNativeCredential + readIdentity, reduced to the
 * identity projection): the credential is `{ id_token?, token? }`
 * (a legacy grant keeps the token fields at the top level), the
 * id_token is a Google identity token, and its email counts only
 * when Google marked it verified. When no id_token survives — agy's
 * refresh drops it — the file's own `id_token_email` stands in.
 * Facts only: the subject is the stable Google account id the
 * duplicate judgement compares; no token material is returned.
 */
function agyCredentialIdentity(
  raw: string
): { email?: string; subject?: string } | null {
  if (Buffer.byteLength(raw, 'utf8') > AGY_CREDENTIAL_MAX_BYTES) return null
  let data: unknown
  try {
    data = JSON.parse(stripBom(raw)) as unknown
  } catch {
    return null
  }
  if (!isRecord(data)) return null
  const legacy = !('token' in data) && !('auth_method' in data)
  const token = legacy ? data : data['token']
  const idToken = data['id_token'] ?? (isRecord(token) ? token['id_token'] : undefined)
  const payload = jwtPayload(idToken)
  let email: string | undefined
  let subject: string | undefined
  if (
    payload &&
    (payload['iss'] === 'accounts.google.com' ||
      payload['iss'] === 'https://accounts.google.com') &&
    nonEmptyString(payload['sub'])
  ) {
    subject = payload['sub']
    if (payload['email_verified'] === true && nonEmptyString(payload['email'])) {
      email = payload['email']
    }
  }
  if (email === undefined && nonEmptyString(data['id_token_email'])) {
    email = data['id_token_email']
  }
  if (email === undefined && subject === undefined) return null
  return {
    ...(email !== undefined ? { email } : {}),
    ...(subject !== undefined ? { subject } : {})
  }
}

function readAgyCredentialIdentity(dir: string): { email?: string; subject?: string } | null {
  const raw = readTextFile(
    join(dir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  )
  return raw === null ? null : agyCredentialIdentity(raw)
}

/**
 * The identity inside the keychain store's credential, or null
 * when that store holds nothing readable (no item, an unreadable
 * keychain, an unparseable credential). The contents are the same
 * JSON shape as the file store's, so the same projection applies.
 */
async function readAgyKeychainIdentity(
  accountName: string
): Promise<{ email?: string; subject?: string } | null> {
  const contents = await readAgyKeychainCredential(accountName)
  return typeof contents === 'string' ? agyCredentialIdentity(contents) : null
}

async function agyIdentity(dir: string, accountName: string): Promise<AccountIdentity | null> {
  // A method account (batch L, F9) names itself from its own store:
  // an Agent Platform service account's client_email; an API key
  // names nobody. Undefined means the Google flow — the credential
  // reads below, file store first, keychain store behind it.
  const methodEmail = agyMethodIdentityEmail(accountName)
  if (methodEmail !== undefined) {
    return methodEmail ? { email: methodEmail } : null
  }
  const fileIdentity = readAgyCredentialIdentity(dir)
  if (fileIdentity?.email) return { email: fileIdentity.email }
  const keychainIdentity = await readAgyKeychainIdentity(accountName)
  return keychainIdentity?.email ? { email: keychainIdentity.email } : null
}

export async function getAccountIdentity(
  provider: AgentKind,
  accountName: string
): Promise<AccountIdentity | null> {
  const dir = accountDir(provider, accountName)
  switch (provider) {
    case 'claude-code':
      return claudeIdentity(dir)
    case 'codex':
      return codexIdentity(dir)
    case 'opencode-go':
      return null
    case 'antigravity':
      return agyIdentity(dir, accountName)
  }
}

/**
 * Login-completion judgement (Orca's codex-login-auth-snapshot.ts):
 * when a login flow ends, "the CLI exited" is not proof of anything —
 * the credential itself is. A snapshot is the account's credential
 * bytes, read before the flow starts and again when it ends:
 *
 * - a Buffer: the credential bytes (held in memory only — never
 *   persisted, never logged, never shown);
 * - null: no credential is stored;
 * - undefined: the store could not be read (a locked Keychain, an IO
 *   error), so no change judgement is possible from bytes.
 *
 * The stores mirror each provider's login-status read: Claude's
 * Keychain item first on macOS, then `.credentials.json`; Codex's
 * `auth.json`; Antigravity's token file, else its keychain
 * credential (batch AB — a keychain-flow sign-in changes no file,
 * so a file-only snapshot would judge every such login
 * "unchanged").
 */
export type CredentialSnapshot = Buffer | null | undefined

function readBytesOrNull(path: string): CredentialSnapshot {
  if (!existsSync(path)) return null
  try {
    return readFileSync(path)
  } catch {
    return undefined
  }
}

export async function readCredentialSnapshot(
  provider: AgentKind,
  accountName: string
): Promise<CredentialSnapshot> {
  const dir = accountDir(provider, accountName)
  switch (provider) {
    case 'claude-code': {
      const probe = await probeClaudeKeychain(dir)
      if (probe.kind === 'found') return Buffer.from(probe.payload, 'utf8')
      if (probe.kind === 'unavailable') return undefined
      return readBytesOrNull(join(dir, '.credentials.json'))
    }
    case 'codex':
      return readBytesOrNull(join(dir, 'auth.json'))
    case 'opencode-go':
      return null
    case 'antigravity': {
      const file = readBytesOrNull(
        join(dir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
      )
      if (file !== null) return file
      const contents = await readAgyKeychainCredential(accountName)
      if (contents === undefined) return undefined
      return contents === null ? null : Buffer.from(contents, 'utf8')
    }
  }
}

/**
 * Orca's loginAuthChanged, verbatim in shape: a change is proven only
 * when both snapshots are readable, the ending one holds a credential,
 * and the bytes differ — a metadata-only touch (a rewritten file with
 * the same credential) does not end a reauthentication early.
 */
export function loginAuthChanged(
  initial: CredentialSnapshot,
  current: CredentialSnapshot
): boolean {
  if (initial === undefined || current === undefined) return false
  if (current === null) return false
  if (initial === null) return true
  return !initial.equals(current)
}

/**
 * The identity facts a duplicate judgement compares — a stricter read
 * than the display identity above, because two account records signed
 * into the same login must be recognised even when the display string
 * would look the same for different organisations. Facts only: no
 * token material, and the values never leave this module's callers.
 *
 * - Claude Code (Orca's isSameClaudeLogin): the email plus the
 *   organization UUID from the same `oauthAccount` record the display
 *   identity reads.
 * - Codex (Orca's readCodexAuthIdentity): the email plus the provider
 *   account id — `tokens.account_id`, else the
 *   `https://api.openai.com/auth` claim's `chatgpt_account_id`, else
 *   the payload's own `chatgpt_account_id`.
 * - Antigravity: the credential's Google identity (the same parse
 *   as the display identity above, from whichever store holds the
 *   credential — batch AB): the email plus the id_token's subject
 *   as the provider account id. A credential with neither (an
 *   opaque blob, an unreadable keychain store) yields no facts, so
 *   no duplicate judgement is possible for it.
 */
export interface IdentityFacts {
  email?: string
  /** Claude Code only: oauthAccount.organizationUuid. */
  organizationUuid?: string
  /** Codex: the ChatGPT account id; Antigravity: the Google subject. */
  providerAccountId?: string
}

function claudeIdentityFacts(dir: string): IdentityFacts | null {
  for (const file of ['.config.json', '.claude.json']) {
    const data = readJsonFile(join(dir, file))
    if (!isRecord(data)) continue
    const oauthAccount = data['oauthAccount']
    if (!isRecord(oauthAccount)) continue
    const email = oauthAccount['emailAddress']
    if (!nonEmptyString(email)) continue
    const organizationUuid = oauthAccount['organizationUuid']
    return {
      email,
      ...(nonEmptyString(organizationUuid) ? { organizationUuid } : {})
    }
  }
  return null
}

function codexIdentityFacts(dir: string): IdentityFacts | null {
  const data = readJsonFile(join(dir, 'auth.json'))
  if (!isRecord(data)) return null
  const tokens = data['tokens']
  if (!isRecord(tokens)) return null
  const payload = jwtPayload(tokens['id_token'])
  if (!payload) return null
  let email: string | undefined
  if (nonEmptyString(payload['email'])) {
    email = payload['email']
  } else {
    const profile = payload['https://api.openai.com/profile']
    if (isRecord(profile) && nonEmptyString(profile['email'])) email = profile['email']
  }
  const authClaims = payload['https://api.openai.com/auth']
  let providerAccountId: string | undefined
  if (nonEmptyString(tokens['account_id'])) {
    providerAccountId = tokens['account_id']
  } else if (isRecord(authClaims) && nonEmptyString(authClaims['chatgpt_account_id'])) {
    providerAccountId = authClaims['chatgpt_account_id']
  } else if (nonEmptyString(payload['chatgpt_account_id'])) {
    providerAccountId = payload['chatgpt_account_id']
  }
  if (email === undefined && providerAccountId === undefined) return null
  return {
    ...(email !== undefined ? { email } : {}),
    ...(providerAccountId !== undefined ? { providerAccountId } : {})
  }
}

async function agyIdentityFacts(
  dir: string,
  accountName: string
): Promise<IdentityFacts | null> {
  const identity =
    readAgyCredentialIdentity(dir) ?? (await readAgyKeychainIdentity(accountName))
  if (!identity) return null
  return {
    ...(identity.email !== undefined ? { email: identity.email } : {}),
    ...(identity.subject !== undefined ? { providerAccountId: identity.subject } : {})
  }
}

export async function readIdentityFacts(
  provider: AgentKind,
  accountName: string
): Promise<IdentityFacts | null> {
  const dir = accountDir(provider, accountName)
  switch (provider) {
    case 'claude-code':
      return claudeIdentityFacts(dir)
    case 'codex':
      return codexIdentityFacts(dir)
    case 'opencode-go':
      return null
    case 'antigravity':
      return agyIdentityFacts(dir, accountName)
  }
}

function sameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/**
 * Whether two accounts' facts name the same login. Orca's rule for
 * Claude (isSameClaudeLogin): the emails must match, and the
 * organization UUIDs must match or be missing on either side — the
 * same person in two organisations is NOT the same login when both
 * sides name one. For Codex and Antigravity the provider account id
 * decides when both sides carry one; the email decides otherwise.
 * No facts on either side is never a match.
 */
export function identityFactsMatch(
  provider: AgentKind,
  a: IdentityFacts | null,
  b: IdentityFacts | null
): boolean {
  if (!a || !b) return false
  switch (provider) {
    case 'claude-code': {
      if (!a.email || !b.email || !sameEmail(a.email, b.email)) return false
      if (a.organizationUuid && b.organizationUuid) {
        return a.organizationUuid === b.organizationUuid
      }
      return true
    }
    case 'opencode-go':
    case 'codex':
    case 'antigravity': {
      if (a.providerAccountId && b.providerAccountId) {
        return a.providerAccountId === b.providerAccountId
      }
      if (a.email && b.email) return sameEmail(a.email, b.email)
      return false
    }
  }
}

/**
 * The name of another account record of the same provider that is
 * signed into the same login as `accountName`, when the identity
 * facts prove one — the duplicate the login flow surfaces (Orca
 * refuses the sign-in for its own account records; Manta's accounts
 * are owner-created folders, so the flow reports the duplicate and
 * leaves both records alone — see BENCHMARK §3). Null when there is
 * no proven duplicate, including when no facts can be read at all.
 */
export async function findDuplicateAccount(
  provider: AgentKind,
  accountName: string
): Promise<string | null> {
  const mine = await readIdentityFacts(provider, accountName)
  if (!mine) return null
  for (const other of listAccounts(provider)) {
    if (other.name === accountName) continue
    if (identityFactsMatch(provider, mine, await readIdentityFacts(provider, other.name))) {
      return other.name
    }
  }
  return null
}
