import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountDir } from './accounts'
import type { AgentKind } from './bots'

export interface LoginStatus {
  loggedIn: boolean
  /** ISO timestamp when the stored credential expires, when the CLI records one. */
  expiresAt: string | null
  /** True when a recorded expiry is already in the past (a refresh token may still renew it). */
  expired: boolean
}

const NOT_LOGGED_IN: LoginStatus = { loggedIn: false, expiresAt: null, expired: false }

/**
 * Login state is judged from the credential files the CLIs themselves keep
 * inside the account's folder (the CLAUDE_CONFIG_DIR / CODEX_HOME target).
 * Accounts are first-class (see accounts.ts): the state belongs to the
 * account, and every bot referencing that account shares it. Only presence
 * and expiry ever leave this module: token values are never read into a
 * returned value, never logged, and never written anywhere.
 *
 * - Claude Code: `<account>/.credentials.json`, `claudeAiOauth.accessToken`
 *   (plus `claudeAiOauth.expiresAt` when present).
 * - Codex: `<account>/auth.json`, either `OPENAI_API_KEY` (API-key auth) or
 *   `tokens.access_token` (ChatGPT OAuth). Expiry comes from
 *   `tokens.expires_at` when recorded, else from the `exp` claim of the
 *   stored id/access token (real auth.json files record no plain expiry).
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

/** An expiry recorded either as an ISO string or as epoch seconds. */
function readExpiresAt(value: unknown): string | null {
  if (typeof value === 'string' && value) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Epoch seconds (Codex-style). A millisecond value would be far beyond
    // any real expiry, so values below 1e12 are treated as seconds.
    const ms = value < 1e12 ? value * 1000 : value
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return null
}

function withExpiry(loggedIn: boolean, expiresAt: string | null): LoginStatus {
  return {
    loggedIn,
    expiresAt,
    expired: expiresAt !== null && new Date(expiresAt).getTime() < Date.now()
  }
}

/**
 * Decode a JWT's payload claims. The claims object itself stays inside
 * this module's callers here: only single, named claims (an expiry, an
 * email) are ever read out of it, and the token value never leaves.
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
 * The `exp` claim of a JWT, as an ISO string; null when the token is not a
 * readable JWT. Codex records no plain expiry field in auth.json — the
 * expiry lives in the id/access token itself (Orca reads it the same way).
 * Only the exp claim is decoded; the token value never leaves this module.
 */
function jwtExpiresAt(token: unknown): string | null {
  const payload = jwtPayload(token)
  return payload ? readExpiresAt(payload['exp']) : null
}

function claudeStatus(accountDir: string): LoginStatus {
  const data = readJsonFile(join(accountDir, '.credentials.json'))
  if (!isRecord(data)) return NOT_LOGGED_IN
  const oauth = data['claudeAiOauth']
  if (!isRecord(oauth)) return NOT_LOGGED_IN
  return withExpiry(nonEmptyString(oauth['accessToken']), readExpiresAt(oauth['expiresAt']))
}

function codexStatus(accountDir: string): LoginStatus {
  const data = readJsonFile(join(accountDir, 'auth.json'))
  if (!isRecord(data)) return NOT_LOGGED_IN
  const tokens = data['tokens']
  const apiKey = nonEmptyString(data['OPENAI_API_KEY'])
  const accessToken = isRecord(tokens) && nonEmptyString(tokens['access_token'])
  const expiresAt = isRecord(tokens)
    ? (readExpiresAt(tokens['expires_at'] ?? tokens['expiresAt']) ??
      jwtExpiresAt(tokens['id_token']) ??
      jwtExpiresAt(tokens['access_token']))
    : readExpiresAt(data['expires_at'])
  return withExpiry(apiKey || accessToken, expiresAt)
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
 * No expiry is recorded in the file store, so expiresAt stays null.
 */
function agyStatus(accountDirPath: string): LoginStatus {
  const tokenPath = join(accountDirPath, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  return withExpiry(existsSync(tokenPath), null)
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
