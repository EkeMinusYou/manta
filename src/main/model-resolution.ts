/**
 * Live model resolution (batch M): what models an account can
 * actually use, asked from the provider itself instead of read off
 * the static catalog in models.ts.
 *
 * - Codex: a throwaway `codex app-server` child under the account's
 *   CODEX_HOME answers `model/list` (paged, hidden rows excluded) —
 *   the same verb the live session refines its picker with, asked
 *   before any session exists. Orca resolves its Codex catalog the
 *   same way (codex-structured-model-catalog.ts).
 * - Claude: a throwaway Agent SDK query answers `supportedModels()`
 *   — the SDK surface over the CLI's `list_models` control request
 *   (Orca's claude-model-list-probe.ts reads the same answer off the
 *   raw CLI). The probe query never receives a user message.
 * - Antigravity: the account's own `agy models` listing, run under
 *   the account's HOME (Orca catalogues agy the same way — its
 *   parseAgyModelListing reads that command's output). A failed or
 *   empty listing reports `source: 'session'` with no rows: the ACP
 *   session's own inventory is then the only source, and callers
 *   keep the live session's list (or an empty picker until one
 *   starts). The static catalog stays empty either way — no list is
 *   ever invented for this provider.
 *
 * Results are cached per provider+account, fetched on demand only
 * (the creation dialog, the settings page and the composer ask;
 * `peekResolvedModels` never probes): a probe spawns a real CLI
 * process, so a live Codex / OpenCode Go list — the two providers
 * whose listings change rarely — is reused for 15 minutes, while
 * every other result (Claude / Antigravity lists and any probe
 * failure) stays on the minute cache so a transient failure or a
 * fresh login recovers quickly. Any probe failure falls back to the
 * static catalog with `source: 'catalog'` — the fallback note logic
 * in the pickers only trusts `live` lists, because a catalog that
 * merely lags the provider must never declare a stored model dead.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { GO_DEFAULT, goListing, isGoModel } from './opencode-go'
import { goAccountHome, accountEnv } from './accounts'
import { AcpPeer } from './acp'
import { resolveAgentBinary, spawnPath } from './agents'
import { ensureAgyKeychainSync } from './agy-keychain'
import { mantaHome, type AgentKind } from './bots'
import { loadClaudeAgentSdk } from './claude-sdk'
import {
  catalogModels,
  parseAgyModelListing,
  parseClaudeModelInfo,
  parseCodexModelRow,
  type ModelOption
} from './models'

export type ModelListSource = 'live' | 'catalog' | 'session'

export interface ResolvedModels {
  models: ModelOption[]
  source: ModelListSource
  probedAt: number
}

const CACHE_TTL_MS = 60_000
/** Live Codex / OpenCode Go lists are reused for 15 minutes (#106). */
export const MODEL_CACHE_LONG_TTL_MS = 15 * 60_000
const PROBE_TIMEOUT_MS = 15_000
const MODEL_PAGE_LIMIT = 100
const MAX_MODEL_PAGES = 20

const cache = new Map<string, ResolvedModels>()
const inflight = new Map<string, Promise<ResolvedModels>>()

function cacheKey(provider: AgentKind, account: string): string {
  return `${provider}:${account}`
}

/** How long a cached resolution stays reusable, by provider and source. */
export function modelCacheTtlMs(provider: AgentKind, source: ModelListSource): number {
  return (provider === 'codex' || provider === 'opencode-go') && source === 'live'
    ? MODEL_CACHE_LONG_TTL_MS
    : CACHE_TTL_MS
}

/** Whether a cached resolution is still inside its provider's TTL. */
export function isModelCacheFresh(
  provider: AgentKind,
  entry: Pick<ResolvedModels, 'source' | 'probedAt'>,
  now: number = Date.now()
): boolean {
  return now - entry.probedAt < modelCacheTtlMs(provider, entry.source)
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function killTree(child: ChildProcess): void {
  if (child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL')
      return
    } catch {
      // fall through to a direct kill
    }
  }
  child.kill('SIGKILL')
}

/** Ask a throwaway app-server for the account's Codex models. */
async function probeCodexModels(account: string): Promise<ModelOption[] | null> {
  const binary = resolveAgentBinary('codex')
  if (!binary) return null
  const child = spawn(binary, ['app-server'], {
    cwd: mantaHome(),
    env: { ...process.env, ...accountEnv('codex', account), PATH: spawnPath() },
    detached: true
  })
  child.stderr?.on('data', () => undefined)
  const peer = new AcpPeer(child, {
    onRequest: () => Promise.reject(new Error('The model probe answers no requests')),
    onNotification: () => undefined
  })
  try {
    await peer.call(
      'initialize',
      {
        clientInfo: { name: 'manta_desktop', title: 'Manta', version: '0.0.0' },
        capabilities: {
          experimentalApi: true,
          requestAttestation: false,
          mcpServerOpenaiFormElicitation: false,
          extensions: { 'openai/standard-form-input': {} }
        }
      },
      { timeoutMs: PROBE_TIMEOUT_MS }
    )
    peer.notify('initialized', undefined)
    const models: ModelOption[] = []
    const seen = new Set<string>()
    let cursor: string | null = null
    for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
      const result: unknown = await peer.call(
        'model/list',
        {
          limit: MODEL_PAGE_LIMIT,
          includeHidden: false,
          ...(cursor ? { cursor } : {})
        },
        { timeoutMs: PROBE_TIMEOUT_MS }
      )
      const record = isRecordValue(result) ? result : null
      const rows = Array.isArray(record?.['data']) ? (record['data'] as unknown[]) : []
      for (const row of rows) {
        const parsed = parseCodexModelRow(row)
        if (parsed && !seen.has(parsed.id)) {
          seen.add(parsed.id)
          models.push(parsed)
        }
      }
      const next = record?.['nextCursor']
      if (typeof next !== 'string' || !next || rows.length === 0) break
      cursor = next
    }
    return models.length > 0 ? models : null
  } catch {
    return null
  } finally {
    peer.close()
    killTree(child)
  }
}

/** Ask a throwaway SDK query for the account's Claude models. */
async function probeClaudeModels(account: string): Promise<ModelOption[] | null> {
  const binary = resolveAgentBinary('claude-code')
  if (!binary) return null
  let sdk: Awaited<ReturnType<typeof loadClaudeAgentSdk>>
  try {
    sdk = await loadClaudeAgentSdk()
  } catch {
    return null
  }
  // An async iterable that never yields: the query process starts
  // and answers control requests (supportedModels) without ever
  // receiving a user message, so the probe costs no turn.
  const prompt: AsyncIterable<never> = {
    [Symbol.asyncIterator](): AsyncIterator<never> {
      return {
        next: () => new Promise<IteratorResult<never>>(() => undefined),
        return: () => Promise.resolve({ done: true, value: undefined })
      }
    }
  }
  let query: ReturnType<typeof sdk.query> | null = null
  try {
    query = sdk.query({
      prompt: prompt as AsyncIterable<import('@anthropic-ai/claude-agent-sdk').SDKUserMessage>,
      options: {
        cwd: mantaHome(),
        env: { ...process.env, ...accountEnv('claude-code', account), PATH: spawnPath() },
        pathToClaudeCodeExecutable: binary
      }
    })
    const infos = await Promise.race([
      query.supportedModels(),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('supportedModels probe timed out')), PROBE_TIMEOUT_MS)
      )
    ])
    const models: ModelOption[] = []
    for (const info of infos) {
      const parsed = parseClaudeModelInfo(info)
      if (parsed) models.push(parsed)
    }
    return models.length > 0 ? models : null
  } catch {
    return null
  } finally {
    try {
      query?.close()
    } catch {
      // The probe is over either way.
    }
  }
}

/**
 * Ask the account's own `agy models` for its Antigravity models.
 * The account's login keychain is prepared first, exactly as before
 * a session spawn (batch Z): agy reads its credential from the
 * keychain under the account's HOME, and an unprepared home surfaces
 * a system dialog instead of a list. A preparation failure means no
 * list yet, never a spawn into the unprepared home.
 */
async function probeAgyModels(account: string): Promise<ModelOption[] | null> {
  const binary = resolveAgentBinary('antigravity')
  if (!binary) return null
  try {
    ensureAgyKeychainSync(account)
  } catch {
    return null
  }
  return new Promise<ModelOption[] | null>((resolve) => {
    const child = spawn(binary, ['models'], {
      cwd: mantaHome(),
      env: { ...process.env, ...accountEnv('antigravity', account), PATH: spawnPath() },
      detached: true
    })
    let stdout = ''
    let settled = false
    const finish = (value: ModelOption[] | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      killTree(child)
      finish(null)
    }, PROBE_TIMEOUT_MS)
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      if (stdout.length > 1_000_000) {
        killTree(child)
        finish(null)
      }
    })
    child.stderr?.on('data', () => undefined)
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      if (code !== 0) return finish(null)
      const models = parseAgyModelListing(stdout)
      finish(models.length > 0 ? models : null)
    })
  })
}

async function probe(provider: AgentKind, account: string): Promise<ResolvedModels> {
  if (provider === 'opencode-go') {
    const lines = await goListing(goAccountHome(account), ['models'])
    const models = lines.filter(isGoModel).map(id => ({ id, label: id, isDefault: id === GO_DEFAULT }))
    return { models, source: models.length ? 'live' : 'session', probedAt: Date.now() }
  }
  if (provider === 'antigravity') {
    const live = await probeAgyModels(account)
    if (live) return { models: live, source: 'live', probedAt: Date.now() }
    return { models: [], source: 'session', probedAt: Date.now() }
  }
  const live =
    provider === 'codex'
      ? await probeCodexModels(account)
      : await probeClaudeModels(account)
  if (live) return { models: live, source: 'live', probedAt: Date.now() }
  return { models: catalogModels(provider), source: 'catalog', probedAt: Date.now() }
}

/**
 * The account's models, live where the provider offers a list.
 * Fetched on demand and cached per provider+account (15 minutes
 * for a live Codex / OpenCode Go list, a minute otherwise — see
 * `modelCacheTtlMs`); concurrent callers share one probe. `force`
 * re-probes (the pickers' refresh paths).
 */
export function resolveAccountModels(
  provider: AgentKind,
  account: string,
  opts?: { force?: boolean }
): Promise<ResolvedModels> {
  const key = cacheKey(provider, account)
  const cached = cache.get(key)
  if (!opts?.force && cached && isModelCacheFresh(provider, cached)) {
    return Promise.resolve(cached)
  }
  const pending = inflight.get(key)
  if (pending && !opts?.force) return pending
  const run = probe(provider, account)
    .then((result) => {
      if (inflight.get(key) === run) cache.set(key, result)
      return result
    })
    .finally(() => {
      if (inflight.get(key) === run) inflight.delete(key)
    })
  inflight.set(key, run)
  return run
}

/**
 * The cached resolution, when one exists and is still fresh —
 * never probes. Session pre-flights read this: a send must not
 * block on a CLI spawn, so the unknown-model fallback only engages
 * for lists already known (and inside their TTL; the turn-start
 * unknown-model retry stays as the second line of defence).
 */
export function peekResolvedModels(provider: AgentKind, account: string): ResolvedModels | null {
  const cached = cache.get(cacheKey(provider, account)) ?? null
  return cached && isModelCacheFresh(provider, cached) ? cached : null
}

/** Drop a cached resolution (an account's login state changed). */
export function invalidateAccountModels(provider: AgentKind, account: string): void {
  inflight.delete(cacheKey(provider, account))
  cache.delete(cacheKey(provider, account))
}
