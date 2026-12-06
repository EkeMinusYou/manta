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
 * The `exp` claim of a JWT, as an ISO string; null when the token is not a
 * readable JWT. Codex records no plain expiry field in auth.json — the
 * expiry lives in the id/access token itself (Orca reads it the same way).
 * Only the exp claim is decoded; the token value never leaves this module.
 */
function jwtExpiresAt(token: unknown): string | null {
  if (!nonEmptyString(token)) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: unknown
    }
    return readExpiresAt(payload.exp)
  } catch {
    return null
  }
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

export function getLoginStatus(provider: AgentKind, accountName: string): LoginStatus {
  const dir = accountDir(provider, accountName)
  return provider === 'claude-code' ? claudeStatus(dir) : codexStatus(dir)
}
