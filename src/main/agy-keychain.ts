import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { accountDir } from './accounts'

/**
 * A login keychain of the account's own (batch Z).
 *
 * Why this exists: agy keeps its OAuth credential in the macOS
 * Keychain (the item named "antigravity"), and macOS resolves the
 * login keychain under $HOME/Library/Keychains/. Manta pins agy's
 * HOME to the account folder (accounts.ts accountEnv — the physical
 * separation invariant), where no keychain exists, so the first
 * sign-in met the system dialog "Keychain Not Found — A keychain
 * cannot be found to store 'antigravity'" with a "Reset To Defaults"
 * button (owner-hit, screenshot-verified 2026-12-07). A system dialog
 * must never be the setup path: Manta prepares the keychain itself,
 * inside the account home, before agy can ask for one.
 *
 * Orca does none of this — it has no keychain-management calls at
 * all, and its agy accounts ride the owner's real login under the
 * real HOME (its CLI only notes that reading agy's login "may wait
 * on a macOS keychain dialog", src/cli/accounts/
 * antigravity-account-commands.ts in the Orca clone). Copying that
 * would put an account's credential in the owner's real login
 * keychain, shared by every account — exactly what the separation
 * invariant exists to prevent. The deviation is recorded in
 * BENCHMARK §25.
 *
 * What preparation is, per Antigravity account:
 * - a login keychain at <account>/Library/Keychains/login.keychain-db,
 *   created with `security create-keychain` under a per-account
 *   generated password;
 * - that password stored as data at <account>/keychain-password,
 *   mode 0600. The account folder is already the credential store by
 *   design (Codex's auth.json and Claude's .credentials.json live
 *   there as plain files), so the password file sits inside the same
 *   trust boundary as the credential it unlocks; sealing it with the
 *   OS keyring would only move the dependency to the owner's real
 *   keychain. It is never logged, never journaled, never included in
 *   an error message;
 * - the keychain made the default for that HOME
 *   (`security default-keychain -s`) — agy stores into the default
 *   keychain, so an existing-but-not-default keychain would still
 *   end at the dialog;
 * - keychain settings applied with no lock flags
 *   (`security set-keychain-settings`): no auto-lock timeout and no
 *   lock-on-sleep. A resident bot host cannot have its credential
 *   store lock itself mid-work — the unlock prompts that followed
 *   would be the dialog problem returning through another door, and
 *   the password file beside the keychain means auto-lock would add
 *   prompts without adding a boundary;
 * - before every launch, `security unlock-keychain` with the stored
 *   password (a no-op when already unlocked).
 *
 * Every `security` invocation runs with the account folder as the
 * process HOME, so it can only ever act on the account's own
 * keychain — never the owner's real one. The env is built here, from
 * the account dir, and asserted before each call; there is no code
 * path that falls back to the real HOME or the real keychain. If
 * preparation fails, the caller surfaces that (login.ts / sessions.ts
 * / workers.ts, through the catalog) instead of letting agy run into
 * the raw system dialog.
 *
 * Deleting an account needs nothing here: the keychain and its
 * password live inside the account folder and are removed with it
 * (unlike Claude's items, which live in the real keychain scoped by
 * a path hash — see deleteAccount in accounts.ts).
 */

const KEYCHAIN_RELATIVE = join('Library', 'Keychains', 'login.keychain-db')
const PASSWORD_FILE = 'keychain-password'
const SECURITY_TIMEOUT_MS = 10_000

/** A preparation step failed. The message names the step and the tool's own words — never the password. */
export class AgyKeychainError extends Error {
  constructor(
    readonly step: string,
    detail: string
  ) {
    super(`Antigravity keychain preparation failed at ${step}: ${detail}`)
    this.name = 'AgyKeychainError'
  }
}

export interface SecurityResult {
  code: number
  stdout: string
  stderr: string
}

export type SecurityRunner = (
  args: string[],
  env: NodeJS.ProcessEnv
) => Promise<SecurityResult>
export type SecurityRunnerSync = (
  args: string[],
  env: NodeJS.ProcessEnv
) => SecurityResult

function resultFromError(error: unknown): SecurityResult {
  const record = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown
    status?: unknown
    stdout?: unknown
    stderr?: unknown
  }
  const code =
    typeof record.code === 'number'
      ? record.code
      : typeof record.status === 'number'
        ? record.status
        : 1
  return {
    code,
    stdout: record.stdout == null ? '' : String(record.stdout),
    stderr: record.stderr == null ? '' : String(record.stderr)
  }
}

const defaultRunner: SecurityRunner = (args, env) =>
  new Promise((resolve) => {
    execFile(
      'security',
      args,
      { env, timeout: SECURITY_TIMEOUT_MS },
      (error, stdout, stderr) => {
        if (error) {
          resolve({
            ...resultFromError(error),
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? '')
          })
          return
        }
        resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) })
      }
    )
  })

const defaultRunnerSync: SecurityRunnerSync = (args, env) => {
  try {
    const stdout = execFileSync('security', args, {
      env,
      timeout: SECURITY_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    return { code: 0, stdout: stdout.toString(), stderr: '' }
  } catch (error) {
    return resultFromError(error)
  }
}

let runner: SecurityRunner = defaultRunner
let runnerSync: SecurityRunnerSync = defaultRunnerSync

/** Test seam (drivers): replace the async `security` invocation. */
export function setAgySecurityRunner(next: SecurityRunner | null): void {
  runner = next ?? defaultRunner
}

/** Test seam (drivers): replace the sync `security` invocation. */
export function setAgySecurityRunnerSync(next: SecurityRunnerSync | null): void {
  runnerSync = next ?? defaultRunnerSync
}

let platformOverride: string | null = null

/** Test seam (drivers): the host platform the preparation applies to. */
export function setAgyKeychainPlatformForTest(platform: string | null): void {
  platformOverride = platform
}

function appliesHere(): boolean {
  return (platformOverride ?? process.platform) === 'darwin'
}

/** The login keychain path inside an Antigravity account home. */
export function agyKeychainPath(accountName: string): string {
  return join(accountDir('antigravity', accountName), KEYCHAIN_RELATIVE)
}

/** The file holding the account keychain's password (mode 0600). */
export function agyKeychainPasswordPath(accountName: string): string {
  return join(accountDir('antigravity', accountName), PASSWORD_FILE)
}

/** The environment a `security` call for this account runs under: the host env with HOME pinned to the account folder. */
export function accountKeychainEnv(accountHome: string): NodeJS.ProcessEnv {
  return { ...process.env, HOME: accountHome }
}

/**
 * The env guard: a `security` call may only ever run with the account
 * folder as HOME. Anything else would act on the owner's real
 * keychain, which the separation invariant forbids — fail loudly
 * instead of drifting there.
 */
export function assertAccountKeychainEnv(accountHome: string, env: NodeJS.ProcessEnv): void {
  if (env['HOME'] !== accountHome) {
    throw new AgyKeychainError(
      'env',
      'refusing to run security without the account folder as HOME'
    )
  }
}

/** The stored keychain password, generating and storing one (0600) when none exists yet. */
function readOrCreatePassword(accountName: string): string {
  const file = agyKeychainPasswordPath(accountName)
  // Single-winner generation: the password file is created with the
  // exclusive flag, so two preparations racing (creation-time and
  // launch-time) can never mint different passwords for one keychain —
  // the loser of the race reads the winner's password back.
  for (let attempt = 0; attempt < 10; attempt++) {
    if (existsSync(file)) {
      const stored = readFileSync(file, 'utf8').trim()
      if (stored) return stored
      continue // A concurrent creator is mid-write; read again.
    }
    const generated = randomBytes(24).toString('base64url')
    mkdirSync(dirname(file), { recursive: true })
    try {
      writeFileSync(file, generated + '\n', { mode: 0o600, flag: 'wx' })
      chmodSync(file, 0o600)
      return generated
    } catch (error) {
      if ((error as { code?: unknown }).code === 'EEXIST') continue
      throw error
    }
  }
  const stored = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  if (stored) return stored
  throw new AgyKeychainError('password', 'could not create the keychain password file')
}

interface PrepPlan {
  home: string
  keychainPath: string
  steps: { id: string; args: string[] }[]
}

function planPreparation(accountName: string): PrepPlan {
  const home = accountDir('antigravity', accountName)
  const keychainPath = agyKeychainPath(accountName)
  const password = readOrCreatePassword(accountName)
  const create = !existsSync(keychainPath)
  if (create) mkdirSync(dirname(keychainPath), { recursive: true })
  const steps: { id: string; args: string[] }[] = []
  if (create) {
    steps.push({
      id: 'create-keychain',
      args: ['create-keychain', '-p', password, keychainPath]
    })
  }
  steps.push({ id: 'default-keychain', args: ['default-keychain', '-s', keychainPath] })
  steps.push({ id: 'set-keychain-settings', args: ['set-keychain-settings', keychainPath] })
  steps.push({
    id: 'unlock-keychain',
    args: ['unlock-keychain', '-p', password, keychainPath]
  })
  return { home, keychainPath, steps }
}

function stepFailure(step: string, result: SecurityResult): AgyKeychainError {
  const detail =
    result.stderr.trim().split('\n')[0]?.trim() || `security exited with ${result.code}`
  return new AgyKeychainError(step, detail)
}

/**
 * Whether a step's failure is still a success in substance: a
 * create-keychain that lost the race against a parallel preparation
 * (the keychain now exists, made with the same single-winner stored
 * password — see readOrCreatePassword).
 */
function stepTolerated(step: string, keychainPath: string): boolean {
  return step === 'create-keychain' && existsSync(keychainPath)
}

const inFlight = new Map<string, Promise<void>>()

/**
 * Prepare the account's keychain: create it when missing, make it
 * the default for the account HOME, apply the no-auto-lock settings,
 * and unlock it. Idempotent — safe before every launch; concurrent
 * calls for one account share one preparation. A no-op off macOS
 * (agy's keychain store is a macOS shape). Throws AgyKeychainError
 * on the first failing step.
 */
export function ensureAgyKeychain(accountName: string): Promise<void> {
  if (!appliesHere()) return Promise.resolve()
  const pending = inFlight.get(accountName)
  if (pending) return pending
  const run = (async () => {
    const plan = planPreparation(accountName)
    const env = accountKeychainEnv(plan.home)
    assertAccountKeychainEnv(plan.home, env)
    for (const step of plan.steps) {
      const result = await runner(step.args, env)
      if (result.code !== 0) {
        if (stepTolerated(step.id, plan.keychainPath)) continue
        throw stepFailure(step.id, result)
      }
    }
  })()
  inFlight.set(accountName, run)
  void run.then(
    () => inFlight.delete(accountName),
    () => inFlight.delete(accountName)
  )
  return run
}

/**
 * The synchronous twin of ensureAgyKeychain, for launch sites that
 * spawn in a synchronous flow (the ACP session's ensure()). Same
 * plan, same guard, same failures.
 */
export function ensureAgyKeychainSync(accountName: string): void {
  if (!appliesHere()) return
  const plan = planPreparation(accountName)
  const env = accountKeychainEnv(plan.home)
  assertAccountKeychainEnv(plan.home, env)
  for (const step of plan.steps) {
    const result = runnerSync(step.args, env)
    if (result.code !== 0) {
      if (stepTolerated(step.id, plan.keychainPath)) continue
      throw stepFailure(step.id, result)
    }
  }
}
