import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { accountDir } from './accounts'

/**
 * A login keychain of the account's own (batch Z), verified by a
 * probe item rather than by password-unlock (batch AA).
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
 *   prompts without adding a boundary.
 *
 * Readiness is a PROBE, not the unlock (batch AA). Batch Z verified
 * preparation by unlocking with the stored password as its last
 * step; on the owner's Mac, fresh pairs — keychain and password
 * created together, in-app — still failed the login gate somewhere
 * after create-keychain (2026-12-07 evening: two fresh accounts, the
 * catalog refusal at sign-in). Control experiments from non-Aqua
 * contexts cannot settle whether password-unlock works: creating a
 * keychain and adding/finding an item succeeds within the creating
 * session, while unlock-by-password afterwards fails even with the
 * identical password in every non-app context probed. So
 * preparation now stores a Manta-owned probe item in the keychain
 * (`security add-generic-password -s manta-probe`) at creation, and
 * readiness at every preparation is the probe being readable
 * (`find-generic-password -s manta-probe -w`): a readable probe
 * proves the keychain exists, is the usable default, and is
 * unlocked — and unlock is skipped entirely. Only when the probe
 * cannot be read does preparation fall back to
 * `security unlock-keychain` with the stored password and re-probe.
 *
 * Self-heal (batch AA): when the unlock fails AND the keychain
 * holds no "antigravity" item, the pair is provably useless — a
 * keychain Manta created whose password no longer opens it and
 * which holds no credential — so preparation deletes the keychain
 * and the password file and recreates the pair, once, then
 * re-verifies by probe. If the keychain DOES hold an antigravity
 * item it is never deleted: the failure surfaces instead. This is
 * the owner's prototype rule — destructive repair of broken local
 * data over compatibility shims — bounded to data that is provably
 * Manta's own and empty of credentials.
 *
 * Every preparation attempt is recorded in
 * <account>/keychain-prep.log (JSON lines: timestamp, step id, exit
 * code, first stderr line — the password and every other secret are
 * redacted and never written; arguments are never logged). The log
 * is the diagnostic surface for exactly the question this batch
 * could not answer from outside the app: whether the in-app unlock
 * works. It is capped (the newest tail is kept).
 *
 * Every `security` invocation runs with the account folder as the
 * process HOME, so it can only ever act on the account's own
 * keychain — never the owner's real one. The env is built here, from
 * the account dir, and asserted before each call; there is no code
 * path that falls back to the real HOME or the real keychain. If
 * preparation fails, the caller surfaces that (login.ts / sessions.ts
 * / workers.ts, through the catalog, naming the failed step) instead
 * of letting agy run into the raw system dialog.
 *
 * Deleting an account needs nothing here: the keychain and its
 * password live inside the account folder and are removed with it
 * (unlike Claude's items, which live in the real keychain scoped by
 * a path hash — see deleteAccount in accounts.ts).
 */

const KEYCHAIN_RELATIVE = join('Library', 'Keychains', 'login.keychain-db')
const PASSWORD_FILE = 'keychain-password'
const PREP_LOG_FILE = 'keychain-prep.log'
const PREP_LOG_CAP_BYTES = 128 * 1024
const SECURITY_TIMEOUT_MS = 10_000
/** The keychain item Manta owns and reads back as its readiness probe. */
const PROBE_SERVICE = 'manta-probe'
/** The keychain item agy itself owns; its presence forbids self-heal deletion. */
const AGY_SERVICE = 'antigravity'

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

/** The per-account preparation log (batch AA): step outcomes, never secrets. */
export function agyKeychainPrepLogPath(accountName: string): string {
  return join(accountDir('antigravity', accountName), PREP_LOG_FILE)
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

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? ''
}

/** Remove every occurrence of a secret from a text destined for the log or an error. */
function redact(text: string, secret: string): string {
  return secret ? text.split(secret).join('<redacted>') : text
}

/**
 * One preparation context: everything a run of the plan needs,
 * including its diagnostic log. The log records step outcomes only —
 * step id, exit code, the first stderr line (redacted) — never an
 * argument, so no secret can reach it; the password is still passed
 * for redaction as a second line of defence.
 */
interface PrepContext {
  accountName: string
  home: string
  keychainPath: string
  password: string
  env: NodeJS.ProcessEnv
}

function makeContext(accountName: string): PrepContext {
  const home = accountDir('antigravity', accountName)
  const password = readOrCreatePassword(accountName)
  const env = accountKeychainEnv(home)
  assertAccountKeychainEnv(home, env)
  return { accountName, home, keychainPath: agyKeychainPath(accountName), password, env }
}

function logPrep(ctx: PrepContext, step: string, result?: SecurityResult, note?: string): void {
  try {
    const entry: Record<string, unknown> = {
      ts: new Date().toISOString(),
      account: ctx.accountName,
      step
    }
    if (result) {
      entry['code'] = result.code
      const stderr = redact(firstLine(result.stderr), ctx.password)
      if (stderr) entry['stderr'] = stderr
    }
    if (note) entry['note'] = note
    const file = agyKeychainPrepLogPath(ctx.accountName)
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, JSON.stringify(entry) + '\n')
    trimPrepLog(file)
  } catch {
    // The log is a diagnostic surface, never a reason to fail a
    // preparation that is otherwise succeeding.
  }
}

/** Keep the newest tail of the prep log once it passes the cap. */
function trimPrepLog(file: string): void {
  try {
    const size = statSync(file).size
    if (size <= PREP_LOG_CAP_BYTES) return
    const text = readFileSync(file, 'utf8')
    const tail = text.slice(-Math.floor(PREP_LOG_CAP_BYTES / 2))
    const boundary = tail.indexOf('\n')
    writeFileSync(file, boundary >= 0 ? tail.slice(boundary + 1) : tail)
  } catch {
    // Same rule as the writer: logging never breaks preparation.
  }
}

function stepFailure(step: string, result: SecurityResult, password: string): AgyKeychainError {
  const detail =
    redact(firstLine(result.stderr), password) || `security exited with ${result.code}`
  return new AgyKeychainError(step, detail)
}

/**
 * Whether a step's failure is still a success in substance: a
 * create-keychain that lost the race against a parallel preparation
 * (the keychain now exists, made with the same single-winner stored
 * password — see readOrCreatePassword).
 */
function createTolerated(keychainPath: string): boolean {
  return existsSync(keychainPath)
}

/**
 * The readiness probe: Manta's own item readable from the account
 * keychain. The item's account attribute is the fixed probe name,
 * never the account's name (batch AB): the sign-in byte scan
 * (agyKeychainHoldsAgyItem) reads agy's item by its metadata bytes,
 * and an account name written into this item could collide with
 * that scan — an account literally named "antigravity" would put
 * the scan's needle into its own keychain file. A probe item from
 * an older Manta (account attribute = the account name) simply
 * misses the read below and is joined by a fixed-attribute one.
 */
function probeArgs(ctx: PrepContext): string[] {
  return [
    'find-generic-password',
    '-s',
    PROBE_SERVICE,
    '-a',
    PROBE_SERVICE,
    '-w',
    ctx.keychainPath
  ]
}

function probeAddArgs(ctx: PrepContext, value: string): string[] {
  return [
    'add-generic-password',
    '-s',
    PROBE_SERVICE,
    '-a',
    PROBE_SERVICE,
    '-w',
    value,
    '-U',
    ctx.keychainPath
  ]
}

/**
 * The self-heal guard: does this keychain hold agy's credential
 * item? Asked only after an unlock failure — which means the
 * keychain may be LOCKED, and a locked keychain makes
 * `security find-generic-password` fail indistinguishably from
 * "item not found" (both are plain errors), so the CLI cannot
 * answer this question safely: answering "absent" from a locked
 * keychain would delete a real credential. The reliable probe is
 * the keychain file itself: item metadata (service names) is
 * stored in cleartext in the keychain database — only the secret
 * values are encrypted — so the service name's byte sequence is
 * present in the file iff an item carries it. The scan reads only
 * the account's own keychain file, and it errs on the side of
 * "present" (any occurrence counts), which is the safe direction:
 * presence forbids deletion.
 */
function keychainFileHoldsAgyItem(keychainPath: string): boolean {
  try {
    return readFileSync(keychainPath).includes(Buffer.from(AGY_SERVICE, 'utf8'))
  } catch {
    return false
  }
}

function keychainHoldsAgyItem(ctx: PrepContext): boolean {
  return keychainFileHoldsAgyItem(ctx.keychainPath)
}

/**
 * Whether the account keychain holds agy's credential item — the
 * sign-in signal of the keychain flow (batch AB). The current agy
 * sign-in (ACP --login) stores its credential ONLY in this
 * keychain; the token file auth.ts originally judged by belongs to
 * the older paste-code flow and is never written anymore
 * (real-machine proof 2026-12-07 21:12: agy's log records the
 * completed authentication and the keychain holds the item, while
 * .gemini/antigravity-cli/ has no token file). The probe is the
 * batch AA byte scan: a pure file read of the account's own
 * keychain — no `security` invocation, so it can never raise the
 * system dialog, works whether the keychain is locked or not
 * (metadata is cleartext), and answers false when the keychain is
 * absent. It never throws.
 * One recorded residue: a keychain prepared by batch AA carries a
 * probe item whose account attribute is the account's name, so for
 * an account named with "antigravity" in it that probe alone puts
 * the needle in the file until the pair is recreated; batch AB's
 * probe items use a fixed attribute (see probeArgs), so keychains
 * prepared from here on are unambiguous.
 */
export function agyKeychainHoldsAgyItem(accountName: string): boolean {
  if (!appliesHere()) return false
  return keychainFileHoldsAgyItem(agyKeychainPath(accountName))
}

/** errSecItemNotFound, as the `security` CLI's exit code. */
const ITEM_NOT_FOUND = 44

/**
 * Decode a keychain secret value to the credential contents it
 * carries (Orca's decodeAntigravityKeychainValue,
 * src/main/antigravity/native-credential-codec.ts in the Orca
 * clone — Orca is MIT, see THIRD-PARTY-NOTICES.md): agy is a Go
 * program storing through go-keyring, whose macOS values may be
 * wrapped as `go-keyring-base64:<base64>` or
 * `go-keyring-encoded:<hex>`; an unwrapped value is the contents
 * itself. Returns null when a wrapped value does not decode.
 */
export function decodeAgyKeychainValue(value: string): string | null {
  const trimmed = value.trim()
  try {
    if (trimmed.startsWith('go-keyring-base64:')) {
      const encoded = trimmed.slice('go-keyring-base64:'.length)
      if (!encoded) return null
      const bytes = Buffer.from(encoded, 'base64')
      if (bytes.toString('base64') !== encoded) return null
      return bytes.toString('utf8')
    }
    if (trimmed.startsWith('go-keyring-encoded:')) {
      const encoded = trimmed.slice('go-keyring-encoded:'.length)
      if (!/^(?:[\da-f]{2})+$/i.test(encoded)) return null
      return Buffer.from(encoded, 'hex').toString('utf8')
    }
  } catch {
    return null
  }
  return trimmed
}

/**
 * The credential contents agy stored in the account keychain, or:
 * - null: no keychain credential (no keychain, or no item in it);
 * - undefined: the store could not be read (preparation failed, or
 *   the secret read failed), so no judgement is possible from it.
 *
 * The read is deliberately conservative, because it runs on
 * display paths (the account identity): the byte scan answers the
 * common no-item case without spawning anything; when an item is
 * present, the AA preparation runs first — it leaves the keychain
 * unlocked and probe-verified — and only then is the secret read,
 * so the read itself never meets a locked keychain and never
 * raises the system dialog. A preparation failure answers
 * undefined instead of attempting a raw read that could prompt.
 * The item's target is Orca's native one (native-macos-
 * credentials.ts): service 'gemini', account 'antigravity' — the
 * names go-keyring writes for agy. The secret value itself is
 * returned to the caller (auth.ts) for its identity projection
 * only; it is never logged here (the runner's arguments are not
 * logged either — the prep log records steps, and this read is not
 * a preparation step).
 */
export async function readAgyKeychainCredential(
  accountName: string
): Promise<string | null | undefined> {
  if (!appliesHere()) return null
  const keychainPath = agyKeychainPath(accountName)
  if (!existsSync(keychainPath)) return null
  if (!keychainFileHoldsAgyItem(keychainPath)) return null
  try {
    await ensureAgyKeychain(accountName)
  } catch {
    return undefined
  }
  const home = accountDir('antigravity', accountName)
  const env = accountKeychainEnv(home)
  assertAccountKeychainEnv(home, env)
  const result = await runner(
    ['find-generic-password', '-s', 'gemini', '-a', AGY_SERVICE, '-w', keychainPath],
    env
  )
  if (result.code === ITEM_NOT_FOUND) return null
  if (result.code !== 0) return undefined
  // A malformed wrapped value is a store that cannot be read as a
  // credential — undefined, not the empty-handed null.
  return decodeAgyKeychainValue(result.stdout) ?? undefined
}

/** Record the self-heal guard's verdict in the prep log. */
function logAgyProbe(ctx: PrepContext, present: boolean): void {
  logPrep(
    ctx,
    'probe-antigravity',
    { code: present ? 0 : 44, stdout: '', stderr: '' },
    present ? 'antigravity item present in the keychain file' : 'no antigravity item in the keychain file'
  )
}

/** Delete a provably useless pair (self-heal): the keychain and its password file. */
function deletePair(ctx: PrepContext): void {
  rmSync(ctx.keychainPath, { force: true })
  rmSync(agyKeychainPasswordPath(ctx.accountName), { force: true })
}

const inFlight = new Map<string, Promise<void>>()

/**
 * Prepare the account's keychain (async): create it when missing,
 * make it the default for the account HOME, apply the no-auto-lock
 * settings, and verify readiness by probe — storing the probe item
 * on a fresh keychain, and falling back to password-unlock (then
 * self-heal, once, for an empty mismatched pair) only when the
 * probe cannot be read. Idempotent — safe before every launch;
 * concurrent calls for one account share one preparation. A no-op
 * off macOS (agy's keychain store is a macOS shape). Throws
 * AgyKeychainError on the first failing step.
 */
export function ensureAgyKeychain(accountName: string): Promise<void> {
  if (!appliesHere()) return Promise.resolve()
  const pending = inFlight.get(accountName)
  if (pending) return pending
  const run = prepareAsync(accountName, false)
  inFlight.set(accountName, run)
  void run.then(
    () => inFlight.delete(accountName),
    () => inFlight.delete(accountName)
  )
  return run
}

async function prepareAsync(accountName: string, healed: boolean): Promise<void> {
  const ctx = makeContext(accountName)
  logPrep(ctx, 'begin', undefined, healed ? 'retry after self-heal' : undefined)

  const run = async (step: string, args: string[]): Promise<SecurityResult> => {
    const result = await runner(args, ctx.env)
    logPrep(ctx, step, result)
    return result
  }
  const must = async (step: string, args: string[]): Promise<void> => {
    const result = await run(step, args)
    if (result.code !== 0) throw stepFailure(step, result, ctx.password)
  }

  if (!existsSync(ctx.keychainPath)) {
    mkdirSync(dirname(ctx.keychainPath), { recursive: true })
    const result = await run('create-keychain', [
      'create-keychain',
      '-p',
      ctx.password,
      ctx.keychainPath
    ])
    if (result.code !== 0 && !createTolerated(ctx.keychainPath)) {
      throw stepFailure('create-keychain', result, ctx.password)
    }
  }
  await must('default-keychain', ['default-keychain', '-s', ctx.keychainPath])
  await must('set-keychain-settings', ['set-keychain-settings', ctx.keychainPath])

  // Readiness by probe. A readable probe settles everything; the
  // unlock is not attempted (see the module comment).
  let probe = await run('probe-read', probeArgs(ctx))
  if (probe.code !== 0) {
    // An unlocked keychain without the probe yet (freshly created,
    // or prepared by an older Manta) accepts the item directly.
    const add = await run('probe-add', probeAddArgs(ctx, randomBytes(24).toString('base64url')))
    if (add.code === 0) probe = await run('probe-read', probeArgs(ctx))
  }
  if (probe.code !== 0) {
    const unlock = await run('unlock-keychain', [
      'unlock-keychain',
      '-p',
      ctx.password,
      ctx.keychainPath
    ])
    if (unlock.code === 0) {
      probe = await run('probe-read', probeArgs(ctx))
      if (probe.code !== 0) {
        const add = await run(
          'probe-add',
          probeAddArgs(ctx, randomBytes(24).toString('base64url'))
        )
        if (add.code === 0) probe = await run('probe-read', probeArgs(ctx))
      }
      if (probe.code !== 0) throw stepFailure('probe-read', probe, ctx.password)
    } else {
      // The stored password does not open this keychain. Heal only
      // a pair that is provably useless: no antigravity item inside
      // (file-metadata probe — a locked keychain cannot be asked
      // through the security CLI, see keychainHoldsAgyItem).
      const holdsAgy = keychainHoldsAgyItem(ctx)
      logAgyProbe(ctx, holdsAgy)
      if (!holdsAgy && !healed) {
        logPrep(ctx, 'self-heal', undefined, 'unlock failed and no antigravity item; recreating the pair')
        deletePair(ctx)
        return prepareAsync(accountName, true)
      }
      throw stepFailure('unlock-keychain', unlock, ctx.password)
    }
  }
  logPrep(ctx, 'done')
}

/**
 * The synchronous twin of ensureAgyKeychain, for launch sites that
 * spawn in a synchronous flow (the ACP session's ensure()). Same
 * plan, same probe, same self-heal, same log.
 */
export function ensureAgyKeychainSync(accountName: string): void {
  if (!appliesHere()) return
  prepareSync(accountName, false)
}

function prepareSync(accountName: string, healed: boolean): void {
  const ctx = makeContext(accountName)
  logPrep(ctx, 'begin', undefined, healed ? 'retry after self-heal' : undefined)

  const run = (step: string, args: string[]): SecurityResult => {
    const result = runnerSync(args, ctx.env)
    logPrep(ctx, step, result)
    return result
  }
  const must = (step: string, args: string[]): void => {
    const result = run(step, args)
    if (result.code !== 0) throw stepFailure(step, result, ctx.password)
  }

  if (!existsSync(ctx.keychainPath)) {
    mkdirSync(dirname(ctx.keychainPath), { recursive: true })
    const result = run('create-keychain', [
      'create-keychain',
      '-p',
      ctx.password,
      ctx.keychainPath
    ])
    if (result.code !== 0 && !createTolerated(ctx.keychainPath)) {
      throw stepFailure('create-keychain', result, ctx.password)
    }
  }
  must('default-keychain', ['default-keychain', '-s', ctx.keychainPath])
  must('set-keychain-settings', ['set-keychain-settings', ctx.keychainPath])

  let probe = run('probe-read', probeArgs(ctx))
  if (probe.code !== 0) {
    const add = run('probe-add', probeAddArgs(ctx, randomBytes(24).toString('base64url')))
    if (add.code === 0) probe = run('probe-read', probeArgs(ctx))
  }
  if (probe.code !== 0) {
    const unlock = run('unlock-keychain', [
      'unlock-keychain',
      '-p',
      ctx.password,
      ctx.keychainPath
    ])
    if (unlock.code === 0) {
      probe = run('probe-read', probeArgs(ctx))
      if (probe.code !== 0) {
        const add = run('probe-add', probeAddArgs(ctx, randomBytes(24).toString('base64url')))
        if (add.code === 0) probe = run('probe-read', probeArgs(ctx))
      }
      if (probe.code !== 0) throw stepFailure('probe-read', probe, ctx.password)
    } else {
      const holdsAgy = keychainHoldsAgyItem(ctx)
      logAgyProbe(ctx, holdsAgy)
      if (!holdsAgy && !healed) {
        logPrep(ctx, 'self-heal', undefined, 'unlock failed and no antigravity item; recreating the pair')
        deletePair(ctx)
        prepareSync(accountName, true)
        return
      }
      throw stepFailure('unlock-keychain', unlock, ctx.password)
    }
  }
  logPrep(ctx, 'done')
}
