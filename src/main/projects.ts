import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, parse } from 'node:path'
import { rmSync } from 'node:fs'
import { writeJsonFileAtomic } from './accounts'
import {
  assertProjectEnvShape,
  type ProjectSecretDeclaration
} from './project-env'

/**
 * Projects are first-class in Manta (DESIGN.md §6, batch BT — owner
 * decision 2026-12-12): the app manages a host-level registry of
 * project folders under ~/.manta/projects/<name>/project.json. This
 * mirrors the accounts model exactly (accounts.ts): registration
 * happens once on the host, and there is no global "active project"
 * pointer.
 *
 * A bot carries exactly ONE project setting (batch BX — owner
 * decision 2026-12-12 08:34, unifying the BT reference list away):
 * its bound project, a registry slug in bot.json's `boundProject`.
 * The binding is Orca's bot.projectId shape: the bound project's env
 * and skills reach the bot's own sessions (bound-project.ts), its
 * declared secrets only under per-bot grants, and workers dispatch
 * to the bound project and nowhere else. BT's accessible-projects
 * list was abolished the same day it was reconsidered: with a
 * full-access agent the list was a ledger, not a boundary, so one
 * setting suffices (DESIGN §6).
 *
 * This module depends on bots.ts for nothing at runtime (types only,
 * and not even those): bot folders are read straight from disk, the
 * way accounts.ts reads them for referencingBots.
 */

/**
 * What a registered project folder is, detected at registration and
 * again at dispatch (a folder can gain or lose its .git in between):
 * a git repository (or a folder inside one) gets worktrees; a plain
 * folder is worked in place.
 */
export type ProjectKind = 'git' | 'folder'

/** One host-registry project, as stored in project.json. */
export interface HostProject {
  /**
   * The slug identifier: the folder name under ~/.manta/projects/
   * and the key every bot reference uses. Like an account name, it
   * never changes after creation — renaming is a display-label edit
   * (see displayName), never a folder move or a reference rewrite.
   */
  name: string
  /**
   * The owner's display label (accounts' displayName rule, batch W):
   * pure presentation; absent = surfaces show the slug.
   */
  displayName?: string
  /** Absolute path of the project folder. */
  path: string
  /** Detected at save time; dispatch re-detects before choosing a worktree. */
  kind: ProjectKind
  /**
   * Environment the project's worker runs carry (batch L, F8;
   * project-env.ts): literal values, injected into the worker
   * process env at run start. Configuration, not secrets.
   */
  env?: Record<string, string>
  /**
   * Secret declarations (batch L, F8): names whose VALUES live in
   * the macOS Keychain and are resolved in main at run start. Only
   * the declaration is stored here — never a value.
   */
  secrets?: ProjectSecretDeclaration[]
  /**
   * The project's icon key (batch R; Orca's §18 `repoIcon`): one of
   * the renderer's preset glyph keys, or absent for the default
   * folder glyph. A presentation fact only.
   */
  icon?: string
  /**
   * The project's badge color (batch R; Orca's §18 `badgeColor`): a
   * CSS color for the project row's tile, or absent for the default.
   */
  color?: string
  /**
   * The base ref worker worktrees are cut from (batch R; Orca's §18
   * `worktreeBaseRef`): a branch/tag/commit the project's workers
   * start from, or absent for the project's current HEAD.
   */
  worktreeBaseRef?: string
  /**
   * The owner-configured worktree setup command (issue #70): a shell
   * command the HOST runs inside a fresh worker worktree before the
   * agent starts, and waits for. Absent = no setup (the default).
   * Only the owner's project-settings edit can set this. When set,
   * it takes precedence over any repository script (#97): the
   * owner's command is the only setup that runs. Executed
   * sandboxed, without project secrets, in worktree-setup.ts.
   */
  setupCommand?: string
  /**
   * The owner's recorded approval of a repository-originated setup
   * script (issue #97): the SHA-256 of the trimmed
   * `orca.yaml` `scripts.setup` content the owner reviewed in
   * project settings, bound to this project. Only a worktree
   * script hashing to exactly this value may run (repo-setup.ts,
   * modelled on Orca's checkCreatedWorktreeSetupTrust); any
   * change is a mismatch until the owner re-approves. Absent =
   * nothing repository-originated runs.
   */
  repoSetupTrust?: { contentHash: string; approvedAt: string }
  /**
   * Owner-configured external READ-ONLY directories (issue #70):
   * absolute canonical folders a Workspace-access OpenCode Go run may
   * read/list/glob/grep but never write. Absent = none. Ask runs
   * still confirm each external access individually. Entries stored
   * here are NEVER promoted to writable by the host: making one
   * writable is only ever the owner's explicit registration under
   * externalDirs (issue #99, which withdrew #70's read-only-only
   * requirement for NEW registrations without upgrading old ones).
   */
  externalReadDirs?: string[]
  /**
   * Owner-configured external WRITABLE directories (issue #99):
   * absolute canonical folders the owner explicitly registered for
   * this project. A Workspace-access run treats each exactly like
   * its own workspace root — read/list/glob/grep/write/edit/shell
   * with the same secret, link, .git and network restrictions — so
   * `git pull` is as impossible there as in the workspace itself.
   * Absent = none. Ask/full runs keep their existing behaviour.
   */
  externalDirs?: string[]
  /**
   * Stored external entries that are NOT effective (issue #99):
   * computed at read time from the raw record so the settings UI can
   * show each rejected entry and why, instead of the entry silently
   * vanishing. Never persisted — updateProject strips it on write.
   */
  externalDirIssues?: ExternalDirIssue[]
  createdAt: string
}

/** One stored external-directory entry that did not take effect. */
export interface ExternalDirIssue {
  /** The entry as stored (or its string form for malformed entries). */
  path: string
  /** Which of the project's two external lists it came from. */
  list: 'readOnly' | 'writable'
  /** Why it is rejected (English, main-side wording like other errors). */
  reason: string
}

/** A registry project plus the bots referencing it, as shown in the UI. */
export interface ProjectSummary extends HostProject {
  referencingBots: string[]
}

/**
 * A registry project resolved through one bot's references — the
 * shape worker dispatch, the session instructions and the settings
 * surfaces consume. `name` is the display label; `ref` is the slug
 * references and defaults are stored by.
 */
export interface ProjectRef {
  ref: string
  path: string
  name: string
  kind: ProjectKind
  env?: Record<string, string>
  secrets?: ProjectSecretDeclaration[]
  icon?: string
  color?: string
  worktreeBaseRef?: string
  setupCommand?: string
  /** The approved repository-setup hash, when one is recorded (#97). */
  approvedRepoSetupHash?: string
  externalReadDirs?: string[]
  externalDirs?: string[]
  externalDirIssues?: ExternalDirIssue[]
}

export interface CreateProjectInput {
  path: string
  /** Display label to store; the slug is allocated from it / the path. */
  displayName?: string
}

export interface UpdateProjectPatch {
  displayName?: string | null
  path?: string
  env?: Record<string, string>
  secrets?: ProjectSecretDeclaration[]
  icon?: string
  color?: string
  worktreeBaseRef?: string
  setupCommand?: string
  externalReadDirs?: string[]
  externalDirs?: string[]
}

/** Caps for the owner-configured setup command (issue #70). */
export const MAX_SETUP_COMMAND_LENGTH = 4000
/** Caps for the owner-configured external read-only directories. */
export const MAX_EXTERNAL_READ_DIRS = 16

/** C0/DEL controls other than tab/LF/CR (the no-control-regex rule's shape). */
function hasSetupControl(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) return true
  }
  return false
}

/** One external directory's verdict: canonical path, or why not (issue #99). */
type ExternalDirVerdict =
  | { ok: true; path: string }
  | { ok: false; reason: string }

const SECRET_SEGMENT_RE =
  /(?:^|\/)\.(?:ssh|aws|gnupg|config|docker|opencode|codex|claude|kube|azure|git)(?:\/|$)/i

/**
 * One external directory, canonicalized, or the reason it is not an
 * existing folder the owner may grant: absolute, must exist, never
 * the filesystem root, the home folder itself or an ancestor of it,
 * a protected configuration segment, or anything inside/above
 * Manta's own home (accounts and bot stores stay out). The same
 * classifier backs save-time rejection (specific message), read-back
 * normalization (invalid entries dropped, as before) and the
 * settings surface's rejected-entry list, so what the owner is told
 * at save time is exactly what would take effect. A trailing slash
 * is tolerated; reaching the folder through a symlink is not — the
 * reason names the canonical folder to enter instead.
 */
function classifyExternalDir(raw: unknown): ExternalDirVerdict {
  if (typeof raw !== 'string') return { ok: false, reason: 'not a path string' }
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, reason: 'path is empty' }
  if (trimmed.length > 512) {
    return { ok: false, reason: 'path is too long (at most 512 characters)' }
  }
  if (!isAbsolute(trimmed)) return { ok: false, reason: 'path must be absolute' }
  if (/[\n\r]/.test(trimmed) || trimmed.includes('\0')) {
    return { ok: false, reason: 'path contains control characters' }
  }
  const entered = trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed
  let canonical: string
  try {
    canonical = realpathSync.native(entered)
  } catch {
    return { ok: false, reason: 'folder does not exist or cannot be read' }
  }
  let isDir: boolean
  try {
    isDir = statSync(canonical).isDirectory()
  } catch {
    return { ok: false, reason: 'folder does not exist or cannot be read' }
  }
  if (!isDir) return { ok: false, reason: 'path is not a folder' }
  if (canonical !== entered) {
    return {
      ok: false,
      reason: `resolves through a link to ${canonical}; enter that folder directly`
    }
  }
  if (canonical === parse(canonical).root) {
    return { ok: false, reason: 'the filesystem root cannot be registered' }
  }
  if (SECRET_SEGMENT_RE.test(canonical)) {
    return {
      ok: false,
      reason: 'inside a protected configuration folder (.ssh, .aws, .config, …)'
    }
  }
  let homeReal = homedir()
  try { homeReal = realpathSync.native(homedir()) } catch { /* lexical fallback */ }
  if (canonical === homeReal) {
    return { ok: false, reason: 'the home folder cannot be registered' }
  }
  if (homeReal.startsWith(canonical + '/')) {
    return { ok: false, reason: 'an ancestor of the home folder cannot be registered' }
  }
  let manhomeReal = mantaHome()
  try { manhomeReal = realpathSync.native(mantaHome()) } catch { /* lexical fallback */ }
  if (canonical === manhomeReal || canonical.startsWith(manhomeReal + '/')) {
    return { ok: false, reason: "inside Manta's own data folder" }
  }
  if (manhomeReal.startsWith(canonical + '/')) {
    return { ok: false, reason: "contains Manta's own data folder" }
  }
  return { ok: true, path: canonical }
}

/**
 * One external list, read back: valid canonical folders only, in
 * stored order, capped and deduped as before. Every rejected entry
 * is also recorded (when `issues` is given) so the settings surface
 * can show it with its reason instead of dropping it silently.
 */
function normalizeExternalDirList(
  raw: unknown,
  list: ExternalDirIssue['list'],
  issues?: ExternalDirIssue[]
): string[] | undefined {
  if (raw === undefined) return undefined
  const shown = (entry: unknown): string =>
    typeof entry === 'string' ? entry : String(entry)
  if (!Array.isArray(raw)) {
    issues?.push({ path: shown(raw), list, reason: 'not a list of folders' })
    return undefined
  }
  const dirs: string[] = []
  for (const entry of raw) {
    const verdict = classifyExternalDir(entry)
    if (!verdict.ok) {
      issues?.push({ path: shown(entry), list, reason: verdict.reason })
    } else if (dirs.includes(verdict.path)) {
      issues?.push({ path: shown(entry), list, reason: 'duplicate entry' })
    } else if (dirs.length >= MAX_EXTERNAL_READ_DIRS) {
      issues?.push({
        path: shown(entry),
        list,
        reason: `more than ${MAX_EXTERNAL_READ_DIRS} directories`
      })
    } else {
      dirs.push(verdict.path)
    }
  }
  return dirs.length > 0 ? dirs : undefined
}

/** External read-only directories, read back: valid canonical folders only. */
export function normalizeExternalReadDirs(
  raw: unknown
): string[] | undefined {
  return normalizeExternalDirList(raw, 'readOnly')
}

/** A recorded repository-setup approval, read back: a SHA-256 hash with its approval time, else absent. */
export function normalizeRepoSetupTrust(
  raw: unknown
): { contentHash: string; approvedAt: string } | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const contentHash = record['contentHash']
  const approvedAt = record['approvedAt']
  if (typeof contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(contentHash) ||
      typeof approvedAt !== 'string' || !approvedAt) {
    return undefined
  }
  return { contentHash, approvedAt }
}

/** The setup command, read back: trimmed non-empty within the cap, else absent. */
export function normalizeSetupCommand(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_SETUP_COMMAND_LENGTH || hasSetupControl(trimmed)) {
    return undefined
  }
  return trimmed
}

function mantaHome(): string {
  return process.env['MANTA_HOME'] ?? join(homedir(), '.manta')
}

export function projectsDir(): string {
  return join(mantaHome(), 'projects')
}

export function projectDir(name: string): string {
  return join(projectsDir(), name)
}

// Project names keep the accounts slug rule: a project name IS a
// folder name under ~/.manta/projects/ and an identifier picked from
// lists — never a display string. Display freedom lives in
// displayName, exactly as it does for accounts (batch W).
export const MAX_PROJECT_NAME_LENGTH = 64
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/

export function isValidProjectName(name: string): boolean {
  return name.length <= MAX_PROJECT_NAME_LENGTH && NAME_RE.test(name)
}

/** Orca's display-name cap, shared with accounts (batch W). */
export const MAX_PROJECT_DISPLAY_NAME_LENGTH = 120

/**
 * Normalize an owner-typed display label (the accounts rule):
 * trim; blank clears the label (null); over the cap is an error.
 */
export function normalizeProjectDisplayName(
  input: string | null | undefined
): string | null {
  const trimmed = (input ?? '').trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_PROJECT_DISPLAY_NAME_LENGTH) {
    throw new Error(
      `Project display names can be at most ${MAX_PROJECT_DISPLAY_NAME_LENGTH} characters.`
    )
  }
  return trimmed
}

/** The name surfaces show for a project: its label when set, else its slug. */
export function projectDisplayLabel(project: HostProject): string {
  return project.displayName ?? project.name
}

function projectFile(name: string): string {
  return join(projectDir(name), 'project.json')
}

function readProjectRecord(name: string): HostProject | null {
  const file = projectFile(name)
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as HostProject
    if (parsed.name !== name) return null
    if (typeof parsed.path !== 'string' || !parsed.path) return null
    return parsed
  } catch {
    return null
  }
}

// Suggestion lookup must not stat or resolve external read-only directories.
export function setupSuggestionRoot(name: string): string | null {
  if (typeof name !== 'string' || !isValidProjectName(name)) return null
  const project = readProjectRecord(name)
  return project?.kind === 'git' && !project.setupCommand && isAbsolute(project.path)
    ? project.path : null
}

function readProject(name: string): HostProject | null {
  const parsed = readProjectRecord(name)
  if (!parsed) return null
  try {
    const project: HostProject = {
      ...parsed,
      kind: parsed.kind === 'git' ? 'git' : 'folder',
      ...(parsed.env ? { env: normalizeProjectEnv(parsed.env) } : {}),
      ...(parsed.secrets
        ? { secrets: normalizeProjectSecrets(parsed.secrets) }
        : {})
    }
    const setupCommand = normalizeSetupCommand(parsed.setupCommand)
    if (setupCommand) project.setupCommand = setupCommand
    else delete project.setupCommand
    const repoSetupTrust = normalizeRepoSetupTrust(parsed.repoSetupTrust)
    if (repoSetupTrust) project.repoSetupTrust = repoSetupTrust
    else delete project.repoSetupTrust
    const issues: ExternalDirIssue[] = []
    const externalReadDirs = normalizeExternalDirList(
      parsed.externalReadDirs,
      'readOnly',
      issues
    )
    if (externalReadDirs) project.externalReadDirs = externalReadDirs
    else delete project.externalReadDirs
    const externalDirs = normalizeExternalDirList(
      parsed.externalDirs,
      'writable',
      issues
    )
    if (externalDirs) project.externalDirs = externalDirs
    else delete project.externalDirs
    if (issues.length > 0) project.externalDirIssues = issues
    else delete project.externalDirIssues
    return project
  } catch {
    return null
  }
}

export function getProject(name: string): HostProject | null {
  return readProject(name)
}

export function projectExists(name: string): boolean {
  return readProject(name) !== null
}

export function listProjects(): HostProject[] {
  const dir = projectsDir()
  if (!existsSync(dir)) return []
  const projects: HostProject[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const project = readProject(entry.name)
    if (project) projects.push(project)
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name))
}

/** A project's literal env map, read back: string values only, empty = absent. */
export function normalizeProjectEnv(
  raw: unknown
): Record<string, string> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined
  }
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') env[key] = value
  }
  return Object.keys(env).length > 0 ? env : undefined
}

/** A project's secret declarations, read back (declarations only, never values). */
export function normalizeProjectSecrets(
  raw: unknown
): ProjectSecretDeclaration[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const secrets: ProjectSecretDeclaration[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      continue
    }
    const record = entry as Record<string, unknown>
    const name = record['name']
    const service = record['keychainService']
    if (typeof name !== 'string' || !name) continue
    if (typeof service !== 'string' || !service) continue
    const account = record['keychainAccount']
    secrets.push({
      name,
      keychainService: service,
      ...(typeof account === 'string' && account
        ? { keychainAccount: account }
        : {}),
      ...(record['required'] === true ? { required: true } : {})
    })
  }
  return secrets.length > 0 ? secrets : undefined
}

/**
 * Whether a folder is a git repository (or inside one), asked of git
 * itself at registration time. Dispatch asks again — a folder can gain
 * or lose its .git after it was registered.
 */
export function detectProjectKind(path: string): ProjectKind {
  try {
    execFileSync('git', ['-C', path, 'rev-parse', '--git-dir'], {
      stdio: 'ignore'
    })
    return 'git'
  } catch {
    return 'folder'
  }
}

/** Validate a project folder path the way registration always has. */
function assertProjectPath(path: string): string {
  const trimmed = typeof path === 'string' ? path.trim() : ''
  if (!trimmed || !isAbsolute(trimmed)) {
    throw new Error(`Project path must be absolute: ${path ?? ''}`)
  }
  let stat
  try {
    stat = statSync(trimmed)
  } catch {
    throw new Error(`Project folder does not exist: ${trimmed}`)
  }
  if (!stat.isDirectory()) {
    throw new Error(`Project path is not a folder: ${trimmed}`)
  }
  return trimmed
}

/**
 * The deterministic slug base for a display string: lowercase, runs
 * of non [a-z0-9] collapse to one hyphen, edges trimmed. An empty
 * result (a fully non-Latin name, say) falls back to 'project' at
 * allocation time, not here.
 */
export function slugifyProjectBase(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_PROJECT_NAME_LENGTH)
    .replace(/-+$/g, '')
}

/**
 * The next free project slug for a base (accounts' allocateAccountName
 * pattern): the base first, then -2, -3, ... while a folder with that
 * name exists. A name is taken when its folder exists at all.
 */
export function allocateProjectName(base: string): string {
  const stem = base || 'project'
  if (!existsSync(projectDir(stem))) return stem
  for (let suffix = 2; ; suffix++) {
    const candidate = `${stem}-${suffix}`.slice(0, MAX_PROJECT_NAME_LENGTH)
    if (!existsSync(projectDir(candidate))) return candidate
  }
}

/** The registry entry for a folder path, when one is registered. */
export function findProjectByPath(path: string): HostProject | null {
  return listProjects().find((project) => project.path === path) ?? null
}

export function createProject(input: CreateProjectInput): HostProject {
  const path = assertProjectPath(input.path)
  const existing = findProjectByPath(path)
  if (existing) {
    throw new Error(
      `Project folder is already registered: ${existing.name} (${path})`
    )
  }
  const label = normalizeProjectDisplayName(input.displayName)
  const base =
    slugifyProjectBase(label ?? '') || slugifyProjectBase(basename(path))
  const name = allocateProjectName(base)
  const project: HostProject = {
    name,
    ...(label && label !== name ? { displayName: label } : {}),
    path,
    kind: detectProjectKind(path),
    createdAt: new Date().toISOString()
  }
  mkdirSync(projectDir(name), { recursive: true })
  writeJsonFileAtomic(projectFile(name), project)
  return project
}

/** One path's outcome in a bulk import (batch BV). */
export interface ProjectImportResultEntry {
  path: string
  status: 'imported' | 'already-registered' | 'failed'
  /** The registry slug, for imported and already-registered entries. */
  name?: string
  /** Why the registration failed, for failed entries. */
  error?: string
}

/**
 * Register a batch of folders at once (batch BV's folder import):
 * each path goes through createProject itself, so the registry's
 * rules — absolute existing folder, dedupe by path, slug allocation
 * from the folder's base name — are the single-add rules unchanged.
 * A path already in the registry is reported, never re-registered;
 * one path's failure never stops the rest. Imported entries are
 * ordinary registry entries afterwards.
 */
export function importProjects(paths: string[]): ProjectImportResultEntry[] {
  const results: ProjectImportResultEntry[] = []
  for (const raw of Array.isArray(paths) ? paths : []) {
    const path = typeof raw === 'string' ? raw.trim() : ''
    if (!path) continue
    const existing = findProjectByPath(path)
    if (existing) {
      results.push({ path, status: 'already-registered', name: existing.name })
      continue
    }
    try {
      const project = createProject({ path, displayName: basename(path) })
      results.push({ path, status: 'imported', name: project.name })
    } catch (err) {
      results.push({
        path,
        status: 'failed',
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }
  return results
}

/** A folder path's canonical form for overlap comparisons (lexical when unreadable). */
function canonicalPath(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** Whether two canonical folders are equal or one contains the other. */
function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/')
}

/**
 * Merge a patch into a registry record. A path change re-detects the
 * kind and must not collide with another entry's folder — the
 * registry is the one place a moved folder is fixed for every
 * referencing bot at once. Env/secret shapes are validated here, at
 * save time, the way bot-side registration validated them before.
 */
export function updateProject(
  name: string,
  patch: UpdateProjectPatch
): HostProject {
  const project = readProject(name)
  if (!project) throw new Error(`Unknown project: ${name}`)
  const updated: HostProject = { ...project }
  // Read-computed diagnostics are a view, never part of the record.
  delete updated.externalDirIssues
  if (patch.displayName !== undefined) {
    const label = normalizeProjectDisplayName(patch.displayName)
    if (label === null || label === name) delete updated.displayName
    else updated.displayName = label
  }
  if (patch.path !== undefined) {
    const path = assertProjectPath(patch.path)
    const clash = findProjectByPath(path)
    if (clash && clash.name !== name) {
      throw new Error(
        `Project folder is already registered: ${clash.name} (${path})`
      )
    }
    updated.path = path
    updated.kind = detectProjectKind(path)
  }
  if (patch.env !== undefined) {
    const env = normalizeProjectEnv(patch.env)
    if (env) updated.env = env
    else delete updated.env
  }
  if (patch.secrets !== undefined) {
    const secrets = normalizeProjectSecrets(
      patch.secrets.map((secret) => ({ ...secret }))
    )
    if (secrets) updated.secrets = secrets
    else delete updated.secrets
  }
  if (patch.icon !== undefined) {
    if (patch.icon) updated.icon = patch.icon
    else delete updated.icon
  }
  if (patch.color !== undefined) {
    if (patch.color) updated.color = patch.color
    else delete updated.color
  }
  if (patch.worktreeBaseRef !== undefined) {
    const baseRef = patch.worktreeBaseRef.trim()
    if (baseRef) updated.worktreeBaseRef = baseRef
    else delete updated.worktreeBaseRef
  }
  if (patch.setupCommand !== undefined) {
    if (typeof patch.setupCommand !== 'string' ||
        patch.setupCommand.length > MAX_SETUP_COMMAND_LENGTH ||
        hasSetupControl(patch.setupCommand)) {
      throw new Error(
        `Worktree setup command must be at most ${MAX_SETUP_COMMAND_LENGTH} characters without control characters.`
      )
    }
    const setupCommand = normalizeSetupCommand(patch.setupCommand)
    if (setupCommand) updated.setupCommand = setupCommand
    else delete updated.setupCommand
  }
  // External lists (issue #99): each entry is classified as at
  // read-back, and NEW entries are additionally refused when they
  // overlap this project, another registered project, or an
  // already-registered external folder — a grant for one project
  // must never quietly include another project's tree. Entries
  // that already take effect under the same list are grandfathered
  // exactly as stored (existing settings keep working untouched);
  // putting a folder into the OTHER list is never grandfathered,
  // so a read-only registration is promoted only by removing it
  // there and registering it as writable explicitly.
  const validateExternalList = (
    list: ExternalDirIssue['list'],
    entries: string[]
  ): string[] => {
    const label =
      list === 'readOnly'
        ? 'External read-only directory'
        : 'External writable directory'
    if (entries.length > MAX_EXTERNAL_READ_DIRS) {
      throw new Error(
        `${label}s can number at most ${MAX_EXTERNAL_READ_DIRS}.`
      )
    }
    const existingSame = new Set(
      list === 'readOnly'
        ? project.externalReadDirs ?? []
        : project.externalDirs ?? []
    )
    const existingOther = new Set(
      list === 'readOnly'
        ? project.externalDirs ?? []
        : project.externalReadDirs ?? []
    )
    const ownPath = canonicalPath(updated.path)
    const others = listProjects()
      .filter((other) => other.name !== name)
      .map((other) => ({ name: other.name, path: canonicalPath(other.path) }))
    const dirs: string[] = []
    for (const entry of entries) {
      const verdict = classifyExternalDir(entry)
      if (!verdict.ok) {
        throw new Error(`${label} is rejected: ${entry} (${verdict.reason})`)
      }
      if (dirs.includes(verdict.path)) continue
      if (!existingSame.has(verdict.path)) {
        if (existingOther.has(verdict.path)) {
          throw new Error(
            `${label} is rejected: ${entry} (already registered in the other external list; remove it there first)`
          )
        }
        if (pathsOverlap(verdict.path, ownPath)) {
          throw new Error(
            `${label} is rejected: ${entry} (overlaps this project's folder ${updated.path}; the workspace root already covers it)`
          )
        }
        for (const other of others) {
          if (pathsOverlap(verdict.path, other.path)) {
            throw new Error(
              `${label} is rejected: ${entry} (overlaps project ${other.name}; register folders under their own project)`
            )
          }
        }
        for (const existing of [...existingSame, ...existingOther]) {
          if (pathsOverlap(verdict.path, existing)) {
            throw new Error(
              `${label} is rejected: ${entry} (overlaps the already registered external directory ${existing})`
            )
          }
        }
      }
      dirs.push(verdict.path)
    }
    return dirs
  }
  if (patch.externalReadDirs !== undefined) {
    if (!Array.isArray(patch.externalReadDirs)) {
      throw new Error(
        `External read-only directories can number at most ${MAX_EXTERNAL_READ_DIRS}.`
      )
    }
    const dirs = validateExternalList('readOnly', patch.externalReadDirs)
    if (dirs.length > 0) updated.externalReadDirs = dirs
    else delete updated.externalReadDirs
  }
  if (patch.externalDirs !== undefined) {
    if (!Array.isArray(patch.externalDirs)) {
      throw new Error(
        `External writable directories can number at most ${MAX_EXTERNAL_READ_DIRS}.`
      )
    }
    const dirs = validateExternalList('writable', patch.externalDirs)
    if (dirs.length > 0) updated.externalDirs = dirs
    else delete updated.externalDirs
  }
  // Lists this patch did not touch keep their RAW stored entries
  // (issue #99): an unrelated settings save must not silently
  // discard unresolved entries the owner has not dealt with yet —
  // they stay visible with their reasons until an explicit external
  // list edit (the editor's add/remove, or removing an invalid
  // entry, which sends both lists) replaces them.
  const rawRecord = readProjectRecord(name)
  if (patch.externalReadDirs === undefined) {
    if (rawRecord && 'externalReadDirs' in rawRecord) {
      updated.externalReadDirs = rawRecord.externalReadDirs
    } else {
      delete updated.externalReadDirs
    }
  }
  if (patch.externalDirs === undefined) {
    if (rawRecord && 'externalDirs' in rawRecord) {
      updated.externalDirs = rawRecord.externalDirs
    } else {
      delete updated.externalDirs
    }
  }
  assertProjectEnvShape(updated)
  writeJsonFileAtomic(projectFile(name), updated)
  return updated
}

/**
 * Set or clear a project's display label. Only the record's
 * displayName field changes — the folder, the slug and every bot
 * reference stay exactly as they were (the accounts rename rule).
 */
/**
 * Record (or clear, with null) a project's repository-setup
 * approval (#97). The hash always comes from a host-side read of
 * the project folder (repo-setup.ts); this only persists it.
 */
export function setProjectRepoSetupTrust(
  name: string,
  trust: { contentHash: string; approvedAt: string } | null
): HostProject {
  const project = readProject(name)
  if (!project) throw new Error(`Unknown project: ${name}`)
  if (trust) {
    if (!/^[0-9a-f]{64}$/.test(trust.contentHash)) {
      throw new Error('Invalid repository setup hash.')
    }
    project.repoSetupTrust = {
      contentHash: trust.contentHash,
      approvedAt: trust.approvedAt || new Date().toISOString()
    }
  } else {
    delete project.repoSetupTrust
  }
  // Trust changes leave both raw external lists intact, including unresolved entries.
  const stored = readProjectRecord(name)
  if (!stored) throw new Error(`Unknown project: ${name}`)
  delete stored.externalDirIssues
  if (project.repoSetupTrust) stored.repoSetupTrust = project.repoSetupTrust
  else delete stored.repoSetupTrust
  writeJsonFileAtomic(projectFile(name), stored)
  return project
}

export function setProjectDisplayName(
  name: string,
  input: string | null | undefined
): HostProject | null {
  const project = readProject(name)
  if (!project) return null
  return updateProject(name, { displayName: input ?? null })
}

/**
 * Names of the bots that depend on this project: bound to it (batch
 * BX — the bot's one project setting), or holding one of its folders
 * as a manual skill link (BN-4's skillProjects store paths). Read
 * straight from the bot folders so this module needs no runtime
 * import from bots.ts (accounts.ts referencingBots, same shape).
 * Deletion refuses while this list is non-empty.
 */
export function referencingBots(name: string): string[] {
  const project = readProject(name)
  const dir = join(mantaHome(), 'bots')
  if (!existsSync(dir)) return []
  const names: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      const parsed = JSON.parse(
        readFileSync(join(dir, entry.name, 'bot.json'), 'utf8')
      ) as { boundProject?: unknown; skillProjects?: unknown }
      const bound = parsed.boundProject === name
      const skillLinked =
        project !== null &&
        Array.isArray(parsed.skillProjects) &&
        parsed.skillProjects.some((path) => path === project.path)
      if (bound || skillLinked) {
        names.push(entry.name)
      }
    } catch {
      // An unreadable bot.json cannot be shown to depend on the project.
    }
  }
  return names.sort()
}

export function deleteProject(name: string): void {
  if (!projectExists(name)) {
    throw new Error(`Unknown project: ${name}`)
  }
  const users = referencingBots(name)
  if (users.length > 0) {
    throw new Error(
      `Project ${name} is still referenced by bot(s): ${users.join(', ')}`
    )
  }
  rmSync(projectDir(name), { recursive: true, force: true })
}

/** A registry record dressed as the resolved shape consumers take. */
export function projectRefOf(project: HostProject): ProjectRef {
  return {
    ref: project.name,
    path: project.path,
    name: projectDisplayLabel(project),
    kind: project.kind,
    ...(project.env ? { env: project.env } : {}),
    ...(project.secrets ? { secrets: project.secrets } : {}),
    ...(project.icon ? { icon: project.icon } : {}),
    ...(project.color ? { color: project.color } : {}),
    ...(project.worktreeBaseRef
      ? { worktreeBaseRef: project.worktreeBaseRef }
      : {}),
    ...(project.setupCommand ? { setupCommand: project.setupCommand } : {}),
    ...(project.repoSetupTrust
      ? { approvedRepoSetupHash: project.repoSetupTrust.contentHash }
      : {}),
    ...(project.externalReadDirs
      ? { externalReadDirs: project.externalReadDirs }
      : {}),
    ...(project.externalDirs ? { externalDirs: project.externalDirs } : {}),
    ...(project.externalDirIssues
      ? { externalDirIssues: project.externalDirIssues }
      : {})
  }
}

/**
 * A bot's bound project, resolved through the registry (batch BX).
 * A binding whose registry entry is gone resolves to nothing — the
 * bot reads as unbound rather than crashing every surface that
 * names its project, the way a missing account folder reads as
 * signed out.
 */
export function resolveBoundProject(bot: {
  boundProject?: unknown
}): ProjectRef | null {
  const slug = bot.boundProject
  if (typeof slug !== 'string' || !slug) return null
  const project = readProject(slug)
  return project ? projectRefOf(project) : null
}

export interface ProjectMigrationSummary {
  botsRewritten: number
  projectsCreated: number
  /** Slugs that needed a numeric suffix because the base was taken by another path. */
  suffixed: string[]
}

/** One legacy embedded project entry (bot.json before batch BT). */
interface LegacyProjectEntry {
  path: string
  name?: string
  env?: Record<string, string>
  secrets?: ProjectSecretDeclaration[]
  icon?: string
  color?: string
  worktreeBaseRef?: string
}

function legacyEntry(raw: unknown): LegacyProjectEntry | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const record = raw as Record<string, unknown>
  const path = record['path']
  if (typeof path !== 'string' || !path) return null
  const name = record['name']
  const icon = record['icon']
  const color = record['color']
  const baseRef = record['worktreeBaseRef']
  const env = normalizeProjectEnv(record['env'])
  const secrets = normalizeProjectSecrets(record['secrets'])
  return {
    path,
    ...(typeof name === 'string' && name.trim() ? { name } : {}),
    ...(env ? { env } : {}),
    ...(secrets ? { secrets } : {}),
    ...(typeof icon === 'string' && icon ? { icon } : {}),
    ...(typeof color === 'string' && color ? { color } : {}),
    ...(typeof baseRef === 'string' && baseRef.trim()
      ? { worktreeBaseRef: baseRef.trim() }
      : {})
  }
}

/**
 * One-time destructive migration (batch BT; the AO rewrite pattern —
 * no read path branches on the old shape afterwards, and later runs
 * find nothing to do). Every bot's embedded project records are
 * hoisted into the host registry:
 *
 * - Dedupe is by folder path, across all bots: one registry entry
 *   per path, however many bots embedded it. The first bot in folder
 *   order supplies the entry's fields (env, secrets, display); a
 *   registry entry that already exists for the path wins over all of
 *   them.
 * - The slug comes from the embedded display name (or the folder's
 *   base name), slugified; a base already taken by a DIFFERENT path
 *   takes the next numeric suffix (recorded in the summary). The
 *   display name is preserved as the entry's label whenever it is
 *   not the slug itself.
 * - Each bot's record is rewritten to reference names, in its own
 *   order; its default (a path) maps to that path's entry, falling
 *   back to the first reference — the fallback readBot always used.
 *
 * Bot records are read and written as raw JSON so every other field
 * survives byte-equivalent, the way AO's rewrite treated worker
 * files. Runs at boot before anything reads a bot (index.ts).
 */
export function migrateEmbeddedProjects(): ProjectMigrationSummary {
  const summary: ProjectMigrationSummary = {
    botsRewritten: 0,
    projectsCreated: 0,
    suffixed: []
  }
  const dir = join(mantaHome(), 'bots')
  if (!existsSync(dir)) return summary
  // Path → slug, seeded from the registry as it already stands.
  const slugByPath = new Map<string, string>()
  for (const project of listProjects()) {
    slugByPath.set(project.path, project.name)
  }
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  for (const folder of folders) {
    const file = join(dir, folder, 'bot.json')
    if (!existsSync(file)) continue
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<
        string,
        unknown
      >
    } catch {
      continue
    }
    const rawProjects = parsed['projects']
    if (!Array.isArray(rawProjects)) continue
    if (rawProjects.every((entry) => typeof entry === 'string')) continue
    const refs: string[] = []
    for (const raw of rawProjects) {
      if (typeof raw === 'string') {
        // A mixed record (hand-edited): a string is already a
        // reference and stands as written.
        if (raw && !refs.includes(raw)) refs.push(raw)
        continue
      }
      const entry = legacyEntry(raw)
      if (!entry) continue
      let slug = slugByPath.get(entry.path)
      if (!slug) {
        const base =
          slugifyProjectBase(entry.name ?? '') ||
          slugifyProjectBase(basename(entry.path))
        slug = allocateProjectName(base)
        if (slug !== (base || 'project')) summary.suffixed.push(slug)
        const label =
          entry.name && entry.name !== slug
            ? entry.name.length > MAX_PROJECT_DISPLAY_NAME_LENGTH
              ? entry.name.slice(0, MAX_PROJECT_DISPLAY_NAME_LENGTH)
              : entry.name
            : null
        const project: HostProject = {
          name: slug,
          ...(label ? { displayName: label } : {}),
          path: entry.path,
          kind: detectProjectKind(entry.path),
          ...(entry.env ? { env: entry.env } : {}),
          ...(entry.secrets ? { secrets: entry.secrets } : {}),
          ...(entry.icon ? { icon: entry.icon } : {}),
          ...(entry.color ? { color: entry.color } : {}),
          ...(entry.worktreeBaseRef
            ? { worktreeBaseRef: entry.worktreeBaseRef }
            : {}),
          createdAt: new Date().toISOString()
        }
        mkdirSync(projectDir(slug), { recursive: true })
        writeJsonFileAtomic(projectFile(slug), project)
        slugByPath.set(entry.path, slug)
        summary.projectsCreated += 1
      }
      if (!refs.includes(slug)) refs.push(slug)
    }
    const rawDefault = parsed['defaultProject']
    let nextDefault: string | null = null
    if (typeof rawDefault === 'string' && rawDefault) {
      nextDefault =
        slugByPath.get(rawDefault) ??
        (refs.includes(rawDefault) ? rawDefault : null) ??
        refs[0] ??
        null
    } else {
      nextDefault = refs[0] ?? null
    }
    parsed['projects'] = refs
    parsed['defaultProject'] = nextDefault
    writeJsonFileAtomic(file, parsed)
    summary.botsRewritten += 1
  }
  return summary
}

export interface BindingMigrationSummary {
  botsRewritten: number
  /** Bots whose binding came from their default reference. */
  fromDefault: number
  /** Bots whose binding came from their first reference. */
  fromFirstReference: number
  /** Bots left unbound (no usable reference). */
  unbound: number
}

/**
 * One-time destructive migration (batch BX; the BT/AO rewrite
 * pattern — no read path branches on the old shape afterwards, and
 * later runs find nothing to do). BT's per-bot reference LIST
 * (`projects[]` + `defaultProject`) is abolished in favor of the
 * single binding: each bot's bound project becomes its default
 * reference, falling back to its first reference — in both cases
 * only when the slug still names a registry entry — and the list
 * fields are dropped from bot.json. Runs at boot after
 * migrateEmbeddedProjects (which guarantees the list, when present,
 * is slugs), before anything reads a bot (index.ts). Bot records
 * are read and written as raw JSON so every other field survives
 * byte-equivalent.
 */
export function migrateBotProjectBindings(): BindingMigrationSummary {
  const summary: BindingMigrationSummary = {
    botsRewritten: 0,
    fromDefault: 0,
    fromFirstReference: 0,
    unbound: 0
  }
  const dir = join(mantaHome(), 'bots')
  if (!existsSync(dir)) return summary
  const usable = (value: unknown): string | null =>
    typeof value === 'string' && value && readProject(value) ? value : null
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  for (const folder of folders) {
    const file = join(dir, folder, 'bot.json')
    if (!existsSync(file)) continue
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<
        string,
        unknown
      >
    } catch {
      continue
    }
    // Only a record still carrying the abolished list fields is
    // rewritten. A record without them — already unified, or older
    // than the list itself — reads its binding (or its absence)
    // through readBotFolder's defaults and is left byte-exact.
    const hasList = 'projects' in parsed || 'defaultProject' in parsed
    if (!hasList) continue
    let bound = usable(parsed['boundProject'])
    if (!bound) {
      bound = usable(parsed['defaultProject'])
      if (bound) summary.fromDefault += 1
    }
    if (!bound && Array.isArray(parsed['projects'])) {
      for (const ref of parsed['projects']) {
        bound = usable(ref)
        if (bound) {
          summary.fromFirstReference += 1
          break
        }
      }
    }
    if (!bound) summary.unbound += 1
    delete parsed['projects']
    delete parsed['defaultProject']
    parsed['boundProject'] = bound
    if (!Array.isArray(parsed['boundProjectSecretGrants'])) {
      parsed['boundProjectSecretGrants'] = []
    }
    writeJsonFileAtomic(file, parsed)
    summary.botsRewritten += 1
  }
  return summary
}
