import { t } from './i18n'
import { readKeychainPassword } from './keychain'

/**
 * Project environment & secrets (batch L, docs finding F8). Orca lets
 * a project declare the environment its agents run with — literal
 * values plus secrets resolved at launch from a credential source —
 * and injects them into the child process environment only
 * (credentials/project-secrets/project-secret-resolver.ts,
 * project-runtime-secret-env.ts). Manta's shape: the declarations
 * live on the bot's project registration (bots.ts ProjectRef), and
 * resolution happens in the worker run path (workers.ts) — the only
 * place Manta runs agent processes inside a project.
 *
 * Sources, Orca's set vs Manta's:
 * - **literal env values** on the registration: implemented (these
 *   are configuration, not secrets — they may be shown in the UI).
 * - **macOS Keychain**: implemented. A secret declaration names a
 *   Keychain service (+ optional account); the value is read with
 *   the owner's login keychain at run start and injected into the
 *   child's env. This is Orca's "host vault" role — the one source
 *   that exists on the owner's Mac by construction.
 * - **AWS Secrets Manager / 1Password**: NOT implemented, recorded:
 *   both need a second credential plane (an AWS profile / a 1Password
 *   service account) that Manta's accounts deliberately do not hold,
 *   and neither exists on the owner's machine today. The declaration
 *   shape leaves room to add them behind the same resolver.
 *
 * The secrecy contract: values are read in main, placed in the
 * spawned process's env, and never written anywhere else — not into
 * journals, task records, prompts, logs, or the registration itself
 * (the registration stores only the declaration). A reserved name
 * (PATH, HOME, the provider-routing variables, …) is refused
 * outright, following Orca's reserved-name guard: a project must not
 * be able to reroute a worker's binary lookup or its provider.
 */

/** One secret a project declares: a name plus where its value lives. */
export interface ProjectSecretDeclaration {
  /** The environment variable name the value is injected as. */
  name: string
  /** macOS Keychain service holding the value. */
  keychainService: string
  /** Keychain account, when the item is keyed by one. */
  keychainAccount?: string
  /**
   * A required secret that cannot be resolved fails the run before
   * anything spawns; an optional one is skipped with a note.
   */
  required?: boolean
}

/** A registered project (bots.ts ProjectRef), the parts this module reads. */
export interface ProjectEnvSource {
  env?: Record<string, string>
  secrets?: ProjectSecretDeclaration[]
}

export interface ResolvedProjectEnv {
  /** The environment additions for the child process. */
  env: Record<string, string>
  /** Human notes about what was skipped (never contains values). */
  notes: string[]
}

/**
 * Names a project may never set (Orca's reserved set in
 * project-runtime-secret-env.ts): binary lookup, the shell, loader
 * and runtime knobs, proxies, and the provider-routing variables an
 * account's own environment owns.
 */
const RESERVED_ENV_NAMES = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'PWD',
  'OLDPWD',
  'TMPDIR',
  'NODE_OPTIONS',
  'ELECTRON_RUN_AS_NODE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'no_proxy',
  'ANTHROPIC_BASE_URL',
  'OPENAI_BASE_URL',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME'
])

const RESERVED_ENV_PREFIXES = ['ORCA_', 'MANTA_', 'LD_', 'DYLD_', 'ELECTRON_', 'NPM_CONFIG_']

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export function isReservedEnvName(name: string): boolean {
  if (RESERVED_ENV_NAMES.has(name)) return true
  return RESERVED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))
}

/**
 * Validate a registration's env/secret declarations (bots.ts calls
 * this when projects are saved). Throws with the owner's language.
 */
export function assertProjectEnvShape(source: ProjectEnvSource): void {
  for (const name of Object.keys(source.env ?? {})) {
    if (!ENV_NAME_RE.test(name)) {
      throw new Error(t('環境変数名が不正です: {name}', { name: name }))
    }
    if (isReservedEnvName(name)) {
      throw new Error(t('環境変数 {name} は予約されているためプロジェクトでは設定できません。', { name: name }))
    }
  }
  for (const secret of source.secrets ?? []) {
    if (!ENV_NAME_RE.test(secret.name)) {
      throw new Error(t('環境変数名が不正です: {name}', { name: secret.name }))
    }
    if (isReservedEnvName(secret.name)) {
      throw new Error(t('環境変数 {name} は予約されているためプロジェクトでは設定できません。', { name: secret.name }))
    }
    if (!secret.keychainService.trim()) {
      throw new Error(t('シークレット {name} のキーチェーンサービス名が必要です。', { name: secret.name }))
    }
  }
}

type SecretReader = (service: string, account: string) => Promise<string | null>

let secretReader: SecretReader = (service, account) =>
  readKeychainPassword(service, account)

/** Test seam (drivers): replace the Keychain reader. */
export function setProjectSecretReader(next: SecretReader | null): void {
  secretReader =
    next ?? ((service, account) => readKeychainPassword(service, account))
}

/**
 * Resolve a project's environment for one worker run: literal values
 * first, then Keychain secrets (a secret wins over a literal of the
 * same name). A required secret that cannot be read fails the run;
 * an optional one is skipped with a note. Values exist only in the
 * returned map, which the caller puts into the child's env and drops.
 */
export async function resolveProjectEnv(
  source: ProjectEnvSource
): Promise<ResolvedProjectEnv> {
  const env: Record<string, string> = { ...(source.env ?? {}) }
  const notes: string[] = []
  for (const secret of source.secrets ?? []) {
    let value: string | null = null
    let failure: string | null = null
    try {
      value = await secretReader(secret.keychainService, secret.keychainAccount ?? '')
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (value === null || value === '') {
      if (secret.required) {
        throw new Error(
          t('プロジェクトの必須シークレット {name} をキーチェーンから読めませんでした{value}。実行を中止しました。', { name: secret.name, value: failure ? t('（{failure}）', { failure }) : t('（項目がありません）') })
        )
      }
      notes.push(
        t('シークレット {name} はキーチェーンに無かったため渡しませんでした。', { name: secret.name })
      )
      continue
    }
    env[secret.name] = value
  }
  return { env, notes }
}
