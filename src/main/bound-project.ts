import type { BotDefinition } from './bots'
import {
  resolveProjectEnv,
  type ProjectEnvSource,
  type ProjectSecretDeclaration
} from './project-env'
import { resolveBoundProject } from './projects'

/**
 * The bound project's reach into the bot's OWN sessions (batch BX —
 * Orca's bot-project-runtime-env.ts, adapted to Manta's stores).
 *
 * Orca resolves a bot session's project context through
 * resolveProjectRuntimeContext with a bot principal: the project's
 * literal envVars always ride; its declared secrets ride only for
 * names the bot's projectSecretGrants names, promoted to required —
 * resolution fails closed when a granted secret is unavailable. The
 * project's member repos join the bot's effective skill repos
 * (skills.ts carries that half). MCP servers and an instructions
 * path also travel Orca's resolver; Manta does not port those two:
 * project MCP servers would widen the bot's tool set from a folder
 * registration (Manta's tools are the bot's own list plus the host
 * toggle, batch K), and a registry project has no instructions
 * field — the bot's instructions are its own home files. Both
 * absences are recorded in BENCHMARK §82.
 *
 * Manta's adaptation of the owner-turn rule: Orca resolves granted
 * secrets only on owner turns (its session env pass runs with
 * isOwnerTurn: false, so a standing session's env never carries
 * them). Manta's only front door is the owner's chat UI and its
 * sessions are standing processes whose env is fixed at spawn, so
 * the grant list is the gate and the resolved env rides every bot
 * session launch (home, side chats, groups, host turns) — never a
 * worker's: workers resolve the dispatch project's FULL declaration
 * set in the worker run path, as they always have (project-env.ts).
 *
 * The launch cache: two of the three providers spawn synchronously
 * (Codex app-server, agy ACP), so sessions.ts merges the cached
 * resolution from baseEnv and the manager primes the cache when a
 * session is created; Claude's launch is async and awaits the prime,
 * failing the launch when a granted secret cannot be read (the fail
 * -closed half). A prime failure leaves the literals in place for
 * the synchronous spawns and records the error on the entry.
 */

/** The env source a bot's own sessions resolve from its binding. */
export function boundSessionEnvSource(bot: BotDefinition): ProjectEnvSource {
  const bound = resolveBoundProject(bot)
  if (!bound) return {}
  const grants = new Set(bot.boundProjectSecretGrants ?? [])
  const secrets: ProjectSecretDeclaration[] = (bound.secrets ?? [])
    .filter((secret) => grants.has(secret.name))
    .map((secret) => ({ ...secret, required: true }))
  return {
    ...(bound.env ? { env: bound.env } : {}),
    ...(secrets.length > 0 ? { secrets } : {})
  }
}

/**
 * Resolve the bound project's env for one of the bot's own session
 * launches (Orca's resolveBotSessionEnv): literals plus the granted
 * secrets. Throws when a granted secret cannot be read — a granted
 * secret is required (Orca's promotion), so the launch fails closed
 * rather than running without what the owner granted.
 */
export async function resolveBoundSessionEnv(
  bot: BotDefinition
): Promise<Record<string, string>> {
  const source = boundSessionEnvSource(bot)
  if (!source.env && !source.secrets) return {}
  const resolved = await resolveProjectEnv(source)
  return resolved.env
}

interface BoundEnvEntry {
  fingerprint: string
  /** Literals immediately; granted secrets join when the prime lands. */
  env: Record<string, string>
  /** The prime's failure, when the last resolution failed. */
  error: string | null
  prime: Promise<void> | null
}

const cache = new Map<string, BoundEnvEntry>()

function fingerprint(bot: BotDefinition): string {
  const bound = resolveBoundProject(bot)
  if (!bound) return 'unbound'
  return JSON.stringify({
    ref: bound.ref,
    env: bound.env ?? null,
    secrets: bound.secrets ?? null,
    grants: bot.boundProjectSecretGrants ?? []
  })
}

/**
 * The bound env a session launch merges, synchronously: the bound
 * project's literals are always current (the registry read is
 * synchronous); granted secrets join once the prime for the current
 * fingerprint has landed. A stale fingerprint re-primes in the
 * background.
 */
export function boundSessionEnvCached(bot: BotDefinition): Record<string, string> {
  const fp = fingerprint(bot)
  const entry = cache.get(bot.name)
  if (entry && entry.fingerprint === fp) return entry.env
  const bound = resolveBoundProject(bot)
  const fresh: BoundEnvEntry = {
    fingerprint: fp,
    env: { ...(bound?.env ?? {}) },
    error: null,
    prime: null
  }
  cache.set(bot.name, fresh)
  void primeBoundSessionEnv(bot).catch(() => undefined)
  return fresh.env
}

/**
 * Resolve (or re-resolve) the bot's bound env into the launch cache
 * and return the full env. Rejects when a granted secret cannot be
 * read; the cache keeps the literals and records the error either
 * way. Concurrent primes for one fingerprint share one resolution.
 */
export function primeBoundSessionEnv(
  bot: BotDefinition
): Promise<Record<string, string>> {
  const fp = fingerprint(bot)
  let entry = cache.get(bot.name)
  if (!entry || entry.fingerprint !== fp) {
    const bound = resolveBoundProject(bot)
    entry = {
      fingerprint: fp,
      env: { ...(bound?.env ?? {}) },
      error: null,
      prime: null
    }
    cache.set(bot.name, entry)
  }
  if (!entry.prime) {
    const current = entry
    const prime = (async () => {
      try {
        const env = await resolveBoundSessionEnv(bot)
        if (cache.get(bot.name) === current) {
          current.env = env
          current.error = null
        }
      } catch (err) {
        if (cache.get(bot.name) === current) {
          current.error = err instanceof Error ? err.message : String(err)
        }
        throw err
      }
    })()
    current.prime = prime
    // A failed prime does not latch: the next explicit prime (a
    // Claude launch) retries the read, while the synchronous cache
    // readers keep the literals and never spin on the failure.
    prime.catch(() => {
      if (current.prime === prime) current.prime = null
    })
  }
  const prime = entry.prime
  if (!prime) return Promise.resolve(entry.env)
  return prime.then(() => entry.env)
}

/** The last prime failure for a bot's binding, when one is recorded. */
export function boundSessionEnvError(bot: BotDefinition): string | null {
  const entry = cache.get(bot.name)
  if (!entry || entry.fingerprint !== fingerprint(bot)) return null
  return entry.error
}

/** Drop a bot's cached bound env (its record is gone or rewritten). */
export function forgetBoundSessionEnv(botName: string): void {
  cache.delete(botName)
}
