import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountDir } from './accounts'
import type { AgentKind } from './bots'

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
 * - Claude Code: `<account>/.credentials.json` carries
 *   `claudeAiOauth.accessToken`.
 * - Codex: `<account>/auth.json`, either `OPENAI_API_KEY` (API-key auth)
 *   or `tokens.access_token` (ChatGPT OAuth).
 * - Antigravity: `<account>/.gemini/antigravity-cli/antigravity-oauth-token`
 *   exists (the account folder is agy's HOME). Provisional — see
 *   agyStatus below.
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

function claudeStatus(accountDir: string): LoginStatus {
  const data = readJsonFile(join(accountDir, '.credentials.json'))
  if (!isRecord(data)) return NOT_LOGGED_IN
  const oauth = data['claudeAiOauth']
  if (!isRecord(oauth)) return NOT_LOGGED_IN
  return { loggedIn: nonEmptyString(oauth['accessToken']) }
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

export function getLoginStatus(provider: AgentKind, accountName: string): LoginStatus {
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
