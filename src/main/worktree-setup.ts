import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Stats
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { seatbeltProfile, workspacePathGuards } from './seatbelt-profile'

/**
 * The owner-configured per-project worktree setup (issue #70).
 *
 * Orca 1.4.214 runs a repository's own `orca.yaml` scripts.setup (and
 * local Hooks) when it cuts a worktree, with optional sequencing. Manta
 * adopts the repository-originated command only behind its trust gate
 * (issue #97, repo-setup.ts): the worktree file's trimmed content is
 * SHA-256 hashed and runs host-side only when the hash matches the
 * approval the owner recorded against the project, re-confirmed on
 * any change. An untrusted checkout never gains host execution by
 * being cloned. The owner's own command (`setupCommand` in
 * projects.ts, default empty) still wins when set, so an owner
 * configured `npm ci` runs exactly as before. Either way the command
 * runs only against the fresh worktree it was resolved for, once per
 * successful command and worktree identity.
 *
 * Isolation: the command runs under Seatbelt with writes confined to
 * the worktree, a scratch temp, and a persistent per-project cache
 * home (npm/pnpm/yarn caches survive across worktrees, so dependency
 * fetch is shared instead of repeated). External read grants are excluded
 * from networked setup. No project env, no declared secrets,
 * no MANTA_* CLI environment, and no network credentials are passed.
 * Network itself is allowed for the setup run only — dependency
 * fetch is its purpose, and the owner authored the command — while
 * the ordinary workspace shell stays offline. If the sandbox cannot
 * start, setup fails closed (the task fails); it never falls back to
 * an unsandboxed run.
 */

export interface SetupRunRequest {
  command: string
  workdir: string
  cacheHome: string
  scratch: string
}

export interface SetupRunResult {
  code: number | null
  output: string
  timedOut?: boolean
}

export type SetupRunner = (request: SetupRunRequest) => Promise<SetupRunResult>

export interface SetupMarker {
  commandHash: string
  status: 'running' | 'done' | 'failed'
  at: string
  code?: number | null
  /** Where the command came from: the owner's setting or an approved repository script (#97). */
  source?: SetupSource
}

export type SetupSource = 'owner' | 'repo'

export type SetupOutcome =
  | { status: 'skipped' }
  | { status: 'already-done'; source: SetupSource }
  | { status: 'ran'; source: SetupSource }

/**
 * A setup run that did not complete (#97 result display): the exit
 * or timeout reason plus a sanitized output tail, so the task
 * card and the journal can say WHY it failed. The tail rides the
 * error only — the marker on disk never stores output.
 */
export class WorktreeSetupError extends Error {
  readonly code: number | null
  readonly timedOut: boolean
  readonly source: SetupSource
  readonly outputTail: string
  constructor(args: {
    code: number | null
    timedOut: boolean
    source: SetupSource
    outputTail: string
  }) {
    const why = args.timedOut ? 'timed out' : `exit ${args.code ?? 'signal'}`
    super(
      `Worktree setup failed (${why})` +
      (args.outputTail ? `:\n${args.outputTail}` : '')
    )
    this.name = 'WorktreeSetupError'
    this.code = args.code
    this.timedOut = args.timedOut
    this.source = args.source
    this.outputTail = args.outputTail
  }
}

const ERROR_TAIL_CAP = 1600

/** The failure tail worth showing: no ANSI/control bytes, no token-shaped runs, capped. */
export function setupOutputTail(text: string): string {
  const stripped = text
    // eslint-disable-next-line no-control-regex -- ANSI CSI sequences are ESC-led.
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\b(?:ghp|gho|github_pat)_[A-Za-z0-9_]{8,}/g, '[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/(Bearer|token|secret|password)\s*[:=]\s*\S+/gi, '$1=[redacted]')
  const trimmed = stripped.trim()
  return trimmed.length > ERROR_TAIL_CAP ? trimmed.slice(-ERROR_TAIL_CAP) : trimmed
}

const DEFAULT_TIMEOUT_MS = 10 * 60_000
const OUTPUT_TAIL_CAP = 64_000
const MARKER_NAME = 'manta-setup.json'

export function setupCommandHash(command: string): string {
  return createHash('sha256').update(command).digest('hex')
}

function mantaHomeDir(): string {
  return process.env['MANTA_HOME'] ?? join(homedir(), '.manta')
}

/**
 * The shape every Manta linked worktree's administration directory
 * has: `<repo>/.git/worktrees/<workdir basename>`. The marker must
 * never be written wherever a hostile `.git` pointer claims the
 * administration directory is, so anything else is refused.
 */
export function isSetupGitDir(gitDir: string, workdir: string): boolean {
  const parts = gitDir.split('/').filter(Boolean)
  const dotGit = parts.lastIndexOf('.git')
  return dotGit >= 0 && parts.length === dotGit + 3 &&
    parts[dotGit + 1] === 'worktrees' && parts[dotGit + 2] === basename(workdir)
}

/**
 * The git administration directory for a linked worktree, parsed from
 * its `.git` file. Returns null for a plain folder, a main checkout,
 * or a pointer that does not land on the linked-worktree shape —
 * setup is defined for real worker worktrees only.
 */
export function setupGitDir(workdir: string): string | null {
  const dotGit = join(workdir, '.git')
  let stat: Stats
  try {
    stat = lstatSync(dotGit)
  } catch {
    return null
  }
  if (!stat.isFile()) return null
  try {
    const text = readFileSync(dotGit, 'utf8').trim()
    if (!text.startsWith('gitdir: ')) return null
    const target = text.slice('gitdir: '.length).trim()
    if (!target) return null
    const gitDir = realpathSync.native(resolve(workdir, target))
    return isSetupGitDir(gitDir, workdir) && statSync(gitDir).isDirectory() ? gitDir : null
  } catch {
    return null
  }
}

function readSetupMarker(gitDir: string): SetupMarker | null {
  const file = join(gitDir, MARKER_NAME)
  if (!existsSync(file)) return null
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8192) throw new Error()
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as SetupMarker
    if (typeof parsed.commandHash !== 'string' || !/^[0-9a-f]{64}$/.test(parsed.commandHash) ||
        (parsed.status !== 'done' && parsed.status !== 'failed' && parsed.status !== 'running')) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function setupSatisfied(marker: SetupMarker | null, command: string): boolean {
  return marker !== null && marker.status === 'done' &&
    marker.commandHash === setupCommandHash(command)
}

function writeSetupMarker(gitDir: string, marker: SetupMarker): void {
  const file = join(gitDir, MARKER_NAME)
  const tmp = file + '.tmp-' + randomUUID()
  writeFileSync(tmp, JSON.stringify(marker) + '\n', { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
}

function tailOutput(text: string): string {
  return text.length > OUTPUT_TAIL_CAP ? text.slice(-OUTPUT_TAIL_CAP) : text
}

const defaultRunner: SetupRunner = ({ command, workdir, cacheHome, scratch }) => {
  return new Promise<SetupRunResult>((resolvePromise) => {
    if (/[\0\n\r]/.test(workdir) || /[\0\n\r]/.test(cacheHome) || /[\0\n\r]/.test(scratch)) {
      throw new Error('Worktree setup: unsafe path.')
    }
    const { guards } = workspacePathGuards([workdir, cacheHome])
    const profile = seatbeltProfile({
      allowNetwork: true,
      allowSymlinkCreate: true,
      cacheWrite: true
    }) + '(deny file-read* file-write* file-map-executable (literal (string-append (param "TEMP") "/setup.sb")))\n' +
      guards.join('\n')
    const policyFile = join(scratch, 'setup.sb')
    writeFileSync(policyFile, profile, { mode: 0o600, flag: 'wx' })
    // pnpm 12.29 uses XDG_RUNTIME_DIR (not TMPDIR) for both locks.
    // Share it across this project's installs only. Use a distinct
    // files-format store so existing SQLite stores stay untouched.
    const args = [
      '-i',
      'PATH=/opt/homebrew/bin:/usr/bin:/bin',
      'HOME=' + cacheHome,
      'TMPDIR=' + scratch,
      'XDG_RUNTIME_DIR=' + cacheHome,
      'PNPM_CONFIG_STORE_INDEX_FORMAT=files',
      'PNPM_CONFIG_STORE_DIR=' + join(cacheHome, 'pnpm-files'),
      'XDG_CACHE_HOME=' + join(cacheHome, '.cache'),
      'npm_config_cache=' + join(cacheHome, '.npm'),
      'OPENSSL_CONF=/dev/null',
      // Homebrew Node otherwise needs a host PEM outside the sandbox.
      // Keep TLS verification enabled with Node's bundled public roots.
      'NODE_OPTIONS=--use-bundled-ca',
      '/usr/bin/sandbox-exec',
      '-D', 'ROOT=' + workdir,
      '-D', 'TEMP=' + scratch,
      '-D', 'BASE=' + cacheHome,
      '-D', 'CACHE=' + cacheHome,
      '-f', policyFile,
      '/bin/sh', '-ec', command
    ]
    let output = ''
    let timedOut = false
    const child = spawn('/usr/bin/env', args, {
      cwd: workdir,
      env: {},
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const collect = (chunk: Buffer) => {
      output = tailOutput(output + chunk.toString('utf8'))
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }
    }, DEFAULT_TIMEOUT_MS)
    child.once('error', (err) => {
      clearTimeout(timer)
      resolvePromise({ code: null, output: tailOutput(output + String(err)) })
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ code, output, ...(timedOut ? { timedOut: true } : {}) })
    })
  })
}

/**
 * Run the project's setup command for `workdir` unless this exact
 * command already completed here. Throws (failing the task before
 * the agent starts) on any setup failure; the next task on the same
 * worktree retries, because a failed/running marker never satisfies.
 */
export async function ensureWorktreeSetup(
  project: { ref: string; setupCommand?: string; source?: SetupSource },
  workdir: string,
  deps: { verifiedDir: string; run?: SetupRunner }
): Promise<SetupOutcome> {
  const source: SetupSource = project.source ?? 'owner'
  const command = project.setupCommand?.trim()
  if (!command) return { status: 'skipped' }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(project.ref)) {
    throw new Error('Worktree setup: invalid project.')
  }
  let workdirReal: string
  try {
    workdirReal = realpathSync.native(workdir)
    if (workdirReal !== workdir || !statSync(workdirReal).isDirectory() ||
        lstatSync(workdirReal).isSymbolicLink()) {
      throw new Error('Worktree setup: unsafe worktree.')
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Worktree setup:')) throw err
    throw new Error('Worktree setup: unsafe worktree.')
  }
  const gitDir = setupGitDir(workdirReal)
  if (!gitDir || gitDir !== deps.verifiedDir) {
    throw new Error('Worktree setup: not a linked worktree.')
  }
  if (setupSatisfied(readSetupMarker(gitDir), command)) {
    return { status: 'already-done', source }
  }
  const projectDir = join(mantaHomeDir(), 'projects', project.ref)
  const cacheHome = join(projectDir, 'setup-cache')
  const hostRoot = realpathSync.native(mantaHomeDir())
  const projects = join(hostRoot, 'projects')
  for (const path of [projects, projectDir, cacheHome]) {
    if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
    if (realpathSync.native(path) !== path || !lstatSync(path).isDirectory()) {
      throw new Error('Worktree setup: unsafe cache path.')
    }
  }
  const scratch = mkdtempSync(join(realpathSync.native(tmpdir()), 'manta-setup-'))
  const hash = setupCommandHash(command)
  try {
    writeSetupMarker(gitDir, { commandHash: hash, status: 'running', source, at: new Date().toISOString() })
    const run = deps.run ?? defaultRunner
    const result = await run({
      command,
      workdir: workdirReal,
      cacheHome,
      scratch
    })
    if (result.timedOut || result.code !== 0) {
      writeSetupMarker(gitDir, {
        commandHash: hash,
        status: 'failed',
        source,
        at: new Date().toISOString(),
        code: result.code
      })
      throw new WorktreeSetupError({
        code: result.code,
        timedOut: result.timedOut === true,
        source,
        outputTail: setupOutputTail(result.output)
      })
    }
    writeSetupMarker(gitDir, {
      commandHash: hash,
      status: 'done',
      source,
      at: new Date().toISOString(),
      code: 0
    })
    return { status: 'ran', source }
  } finally {
    try { rmSync(scratch, { recursive: true, force: true }) } catch { /* scratch cleanup is best-effort */ }
  }
}
