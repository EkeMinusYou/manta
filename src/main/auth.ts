import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountDir, listAccounts } from './accounts'
import { agyMethodIdentityEmail, agyMethodLoggedIn } from './agy-auth'
import type { AgentKind } from './bots'
import { probeClaudeKeychain } from './keychain'

export interface LoginStatus {
  loggedIn: boolean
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
 * - Antigravity: `<account>/.gemini/antigravity-cli/antigravity-oauth-token`
 *   exists (the account folder is agy's HOME). Provisional — see
 *   agyStatus below.
 *
 * Judging is asynchronous because the Keychain probe is a subprocess
 * (Orca's reads are async for the same reason); the file-only providers
 * simply resolve immediately.
 */
function readJsonFile(path: string): unknown {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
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
    data = JSON.parse(raw) as unknown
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

function codexStatus(accountDir: string): LoginStatus {
  const data = readJsonFile(join(accountDir, 'auth.json'))
  if (!isRecord(data)) return NOT_LOGGED_IN
  const tokens = data['tokens']
  const apiKey = nonEmptyString(data['OPENAI_API_KEY'])
  const accessToken = isRecord(tokens) && nonEmptyString(tokens['access_token'])
  return { loggedIn: apiKey || accessToken }
}

/**
 * Antigravity (agy) login state — PROVISIONAL marker, pending the
 * real-machine check listed in BENCHMARK §3.
 *
 * agy keeps its OAuth token in a file store at
 * `<HOME>/.gemini/antigravity-cli/antigravity-oauth-token`; the mere
 * existence of that file is the "signed in" test for the file store
 * (Orca's credential-presence check reads it the same way, and the
 * account folder is the process HOME here — see accounts.ts). The
 * token's value is never read.
 *
 * Two known gaps until the real machine settles them:
 * - On macOS agy can prefer the login Keychain over the file store
 *   (Orca checks the Keychain separately). A Keychain-stored login
 *   would read as signed out here — a false negative, never a false
 *   positive.
 * - `jetski_state.pbtxt` and friends under .gemini/antigravity-cli/
 *   exist after any agy run, signed in or not, so they prove nothing
 *   and are deliberately not used.
 * Presence is the whole test, as with the other providers: LoginStatus
 * carries no expiry for anyone (see the semantics note at the top).
 */
function agyStatus(accountDirPath: string): LoginStatus {
  const tokenPath = join(accountDirPath, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  return { loggedIn: existsSync(tokenPath) }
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
    case 'antigravity': {
      // A method account (batch L, F9 — Gemini API key / Agent
      // Platform) is judged by its own store, not the OAuth token
      // file: a sealed key's existence, an ADC file's existence.
      const method = agyMethodLoggedIn(accountName)
      if (method !== null) return { loggedIn: method }
      return agyStatus(dir)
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
 * - Antigravity: the token file is a JSON credential (Orca's
 *   native-credential-codec.ts parses the same file): an `id_token`
 *   — at the top level or inside the `token` object — whose payload
 *   is a Google identity token. The email is read under Orca's rule
 *   (issuer is Google, a subject is present, and the email counts
 *   only when `email_verified` is true); when a refresh has dropped
 *   the id_token, agy's own stored `id_token_email` is the fallback.
 *   A file that does not parse as that shape (an opaque blob, a
 *   keychain-only login) yields no identity. The read is of the file
 *   store only — the same provisional scope as agyStatus above: a
 *   login agy keeps in the macOS Keychain instead is not read here.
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
    data = JSON.parse(raw) as unknown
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

function agyIdentity(dir: string, accountName: string): AccountIdentity | null {
  // A method account (batch L, F9) names itself from its own store:
  // an Agent Platform service account's client_email; an API key
  // names nobody. Undefined means the Google flow — the token read.
  const methodEmail = agyMethodIdentityEmail(accountName)
  if (methodEmail !== undefined) {
    return methodEmail ? { email: methodEmail } : null
  }
  const identity = readAgyCredentialIdentity(dir)
  return identity?.email ? { email: identity.email } : null
}

export function getAccountIdentity(
  provider: AgentKind,
  accountName: string
): AccountIdentity | null {
  const dir = accountDir(provider, accountName)
  switch (provider) {
    case 'claude-code':
      return claudeIdentity(dir)
    case 'codex':
      return codexIdentity(dir)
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
 * `auth.json`; Antigravity's token file.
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
    case 'antigravity':
      return readBytesOrNull(
        join(dir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
      )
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
 * - Antigravity: the token file's Google identity (the same parse as
 *   the display identity above): the email plus the id_token's
 *   subject as the provider account id. A credential with neither
 *   (an opaque blob, a keychain-only login) yields no facts, so no
 *   duplicate judgement is possible for it.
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

function agyIdentityFacts(dir: string): IdentityFacts | null {
  const identity = readAgyCredentialIdentity(dir)
  if (!identity) return null
  return {
    ...(identity.email !== undefined ? { email: identity.email } : {}),
    ...(identity.subject !== undefined ? { providerAccountId: identity.subject } : {})
  }
}

export function readIdentityFacts(
  provider: AgentKind,
  accountName: string
): IdentityFacts | null {
  const dir = accountDir(provider, accountName)
  switch (provider) {
    case 'claude-code':
      return claudeIdentityFacts(dir)
    case 'codex':
      return codexIdentityFacts(dir)
    case 'antigravity':
      return agyIdentityFacts(dir)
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
export function findDuplicateAccount(provider: AgentKind, accountName: string): string | null {
  const mine = readIdentityFacts(provider, accountName)
  if (!mine) return null
  for (const other of listAccounts(provider)) {
    if (other.name === accountName) continue
    if (identityFactsMatch(provider, mine, readIdentityFacts(provider, other.name))) {
      return other.name
    }
  }
  return null
}
