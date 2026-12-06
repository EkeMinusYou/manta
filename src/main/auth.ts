import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountDir } from './accounts'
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
    case 'antigravity':
      return agyStatus(dir)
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
 * - Antigravity: the file store's token file is opaque and carries no
 *   readable identity, so there is nothing safe to show.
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
      return null
  }
}
