import { existsSync, readdirSync } from 'node:fs'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import {
  MAX_PROJECT_NAME_LENGTH,
  findProjectByPath,
  projectsDir,
  slugifyProjectBase
} from './projects'
import {
  compileGlobSegment,
  compilePathSegments,
  globSegmentMatches,
  pathSegmentsMatch,
  toWildmatchBytes,
  type GlobSegment
} from './project-scan-glob'

/**
 * Folder bulk import for the project registry (batch BV; owner
 * decision 2026-12-12 「フォルダから一括登録を入れる」): scan one
 * folder for the git repositories nested inside it, so the owner can
 * register them all at once instead of folder by folder.
 *
 * The scan semantics are Orca's (project-groups/nested-repo-discovery
 * + nested-repo-scan-rules, MIT): filesystem .git marker detection —
 * never a git spawn per directory — breadth-first traversal with a
 * depth cap and a repo cap, the hardcoded skip sets, inherited
 * .gitignore rules, and the depth-0 survival rule (a repo directly
 * under the picked folder is marker-checked even when the folder's
 * .gitignore ignores it, so a root `/*` cannot hide the very repos
 * the owner pointed at; an ignored non-repo folder is still never
 * walked). Deliberate non-ports are recorded in BENCHMARK §81:
 * Orca's selected-path git discovery (GIT_DIR/GIT_CONFIG env and the
 * Windows/WSL git-environment routing — Manta is a local macOS host
 * with neither premise), its progress/abort plumbing (the IPC is a
 * single request/response), and its selectedPathKind split (a picked
 * folder that IS a repo comes back as the depth-0 candidate instead).
 */

export interface RepoScanOptions {
  maxDepth?: number
  maxRepos?: number
  timeoutMs?: number | null
}

export interface RepoScanCandidate {
  /** Absolute path of the repository folder. */
  path: string
  /** The folder's base name — the label shown and stored on import. */
  displayName: string
  /**
   * The registry slug this candidate takes on import, computed with
   * BT's allocation rules against the registry as it stands plus the
   * candidates ahead of it in this same scan. For an already
   * registered candidate this is the existing entry's slug.
   */
  suggestedName: string
  /** 0 for the picked folder itself, 1 for its children, and so on. */
  depth: number
  /** The folder is already in the registry (by exact path, BT's rule). */
  alreadyRegistered: boolean
  /** The existing entry's slug, when alreadyRegistered. */
  registeredName?: string
}

export interface FolderScanResult {
  rootPath: string
  /** The picked folder is itself a git repository. */
  rootIsRepo: boolean
  candidates: RepoScanCandidate[]
  /** The repo cap stopped the scan; the list may be incomplete. */
  truncated: boolean
  timedOut: boolean
  durationMs: number
  maxDepth: number
  maxRepos: number
}

interface NormalizedScanOptions {
  maxDepth: number
  maxRepos: number
  timeoutMs: number | null
}

const DEFAULT_MAX_DEPTH = 3
const DEFAULT_MAX_REPOS = 100

const SKIPPED_DIRS = new Set([
  'node_modules',
  '.next',
  'dist',
  'build',
  '.cache',
  'vendor',
  '__pycache__',
  '.turbo',
  '.parcel-cache'
])

const VCS_METADATA_DIRS = new Set(['.git', '.svn', '.hg', '.jj', '.sl', '.repo', 'CVS'])

/** Orca's normalizeNestedRepoScanOptions, unchanged. */
export function normalizeScanOptions(options: unknown): NormalizedScanOptions {
  const raw =
    options && typeof options === 'object' ? (options as RepoScanOptions) : {}
  return {
    maxDepth:
      typeof raw.maxDepth === 'number' && Number.isFinite(raw.maxDepth)
        ? Math.max(1, Math.min(8, Math.floor(raw.maxDepth)))
        : DEFAULT_MAX_DEPTH,
    maxRepos:
      typeof raw.maxRepos === 'number' && Number.isFinite(raw.maxRepos)
        ? Math.max(1, Math.min(500, Math.floor(raw.maxRepos)))
        : DEFAULT_MAX_REPOS,
    timeoutMs:
      raw.timeoutMs === null
        ? null
        : typeof raw.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs)
          ? Math.max(500, Math.min(30_000, Math.floor(raw.timeoutMs)))
          : null
  }
}

/** Orca's shouldSkipNestedRepoDirectory, unchanged. */
export function shouldSkipScanDirectory(name: string, depth: number): boolean {
  if (VCS_METADATA_DIRS.has(name)) {
    return true
  }
  if (SKIPPED_DIRS.has(name)) {
    return true
  }
  return depth > 0 && name.startsWith('.')
}

interface IgnoreRule {
  pattern: string
  segmentPatterns: GlobSegment[]
  memoizePathWalk: boolean
  negate: boolean
  basenameOnly: boolean
  baseSegments: string[]
}

interface TraversalFolder {
  path: string
  depth: number
  segments: string[]
  ignoreRules: IgnoreRule[]
}

interface ScanDirectoryEntry {
  name: string
  isDirectory: boolean
  isSymlink?: boolean
}

function parseGitignoreRules(content: string, baseSegments: string[]): IgnoreRule[] {
  return content
    .split(/\r?\n/)
    .map((rawLine) => rawLine.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const negate = line.startsWith('!')
      const unprefixed = negate ? line.slice(1) : line
      const anchored = unprefixed.startsWith('/')
      const pattern = toWildmatchBytes(unprefixed.replace(/^\/+/, '').replace(/\/+$/, ''))
      const basenameOnly = !anchored && !pattern.includes('/')
      const segmentPatterns = basenameOnly
        ? [compileGlobSegment(pattern)]
        : compilePathSegments(pattern)
      return {
        pattern,
        segmentPatterns,
        // Multiple ** segments can revisit pattern/candidate pairs exponentially.
        memoizePathWalk: segmentPatterns.filter((segment) => segment === '**').length > 1,
        negate,
        basenameOnly,
        baseSegments
      }
    })
    .filter((rule) => rule.pattern.length > 0)
}

/** Orca's isIgnoredNestedRepoDirectory, unchanged. */
export function isIgnoredScanDirectory(
  name: string,
  segments: string[],
  rules: IgnoreRule[]
): boolean {
  let ignored = false
  const matchSegments = rules.length > 0 ? segments.map(toWildmatchBytes) : segments
  for (const rule of rules) {
    if (segments.length <= rule.baseSegments.length) {
      continue
    }
    // A rule without a slash tests only this folder's name: the scan never walks ignored folders.
    const matches = rule.basenameOnly
      ? globSegmentMatches(rule.segmentPatterns[0], matchSegments.at(-1) ?? '')
      : pathSegmentsMatch(
          rule.segmentPatterns,
          matchSegments.slice(rule.baseSegments.length),
          rule.memoizePathWalk
        )
    if (matches) {
      ignored = !rule.negate
    }
  }
  return ignored || shouldSkipScanDirectory(name, segments.length - 1)
}

async function readScanGitignoreRules(args: {
  folderPath: string
  entries: ScanDirectoryEntry[]
  baseSegments: string[]
}): Promise<IgnoreRule[]> {
  if (!args.entries.some((entry) => entry.name === '.gitignore')) {
    return []
  }
  try {
    const content = await readFile(join(args.folderPath, '.gitignore'), 'utf8')
    return parseGitignoreRules(content, args.baseSegments)
  } catch {
    return []
  }
}

/**
 * Orca's probeGitMarkers reduced to its verdict: a directory counts
 * as a repository when it carries a .git directory, a .git file
 * (linked worktrees and submodules point through one), or the bare
 * repository shape (HEAD + objects/ + refs/). Filesystem only.
 */
async function hasGitMarker(dirPath: string): Promise<boolean> {
  const readMarker = async (name: string) => {
    const path = join(dirPath, name)
    try {
      const entry = await lstat(path)
      // A symlinked marker resolves to its target; a broken link is no marker.
      return entry.isSymbolicLink() ? await stat(path).catch(() => null) : entry
    } catch {
      return null
    }
  }
  const marker = await readMarker('.git')
  if (marker?.isDirectory() === true || marker?.isFile() === true) {
    return true
  }
  const [head, objects, refs] = await Promise.all(
    ['HEAD', 'objects', 'refs'].map(readMarker)
  )
  return (
    head?.isFile() === true &&
    objects?.isDirectory() === true &&
    refs?.isDirectory() === true
  )
}

async function readDirectory(dirPath: string): Promise<ScanDirectoryEntry[]> {
  // Dirents avoid per-child stat and prevent symlink traversal outside the selected folder.
  const entries = await readdir(dirPath, { withFileTypes: true })
  return entries.map((entry) => ({
    name: entry.name,
    isDirectory: entry.isDirectory(),
    isSymlink: entry.isSymbolicLink()
  }))
}

/**
 * allocateProjectName against a name set (the registry's folders as
 * they stand, plus the names this scan has already handed out), so a
 * previewed suggestion is the name the import will actually take.
 */
function suggestProjectName(base: string, taken: Set<string>): string {
  const stem = base || 'project'
  if (!taken.has(stem)) return stem
  for (let suffix = 2; ; suffix++) {
    const candidate = `${stem}-${suffix}`.slice(0, MAX_PROJECT_NAME_LENGTH)
    if (!taken.has(candidate)) return candidate
  }
}

export async function scanFolderForRepos(
  rootPath: string,
  options?: RepoScanOptions
): Promise<FolderScanResult> {
  const startedAt = Date.now()
  const normalized = normalizeScanOptions(options)
  const root = typeof rootPath === 'string' ? rootPath.trim() : ''
  if (!root || !isAbsolute(root)) {
    throw new Error(`Project path must be absolute: ${rootPath ?? ''}`)
  }
  let rootStat
  try {
    rootStat = await stat(root)
  } catch {
    throw new Error(`Project folder does not exist: ${root}`)
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`Project path is not a folder: ${root}`)
  }

  const found: { path: string; displayName: string; depth: number }[] = []
  let truncated = false
  let timedOut = false
  let rootIsRepo = false

  if (await hasGitMarker(root)) {
    // The picked folder is itself a repository: it is the one
    // candidate, and the scan never descends into it (Orca returns
    // the folder as a git_repo selection at this point).
    rootIsRepo = true
    found.push({ path: root, displayName: basename(root), depth: 0 })
  } else {
    const foldersToTraverse: (TraversalFolder | undefined)[] = [
      { path: root, depth: 0, segments: [], ignoreRules: [] }
    ]
    let nextFolderIndex = 0
    while (nextFolderIndex < foldersToTraverse.length) {
      if (found.length >= normalized.maxRepos) {
        truncated = true
        break
      }
      if (normalized.timeoutMs !== null && Date.now() - startedAt > normalized.timeoutMs) {
        timedOut = true
        break
      }
      const currentFolder = foldersToTraverse[nextFolderIndex++]!
      // Release processed paths and inherited ignore rules before the next filesystem await.
      foldersToTraverse[nextFolderIndex - 1] = undefined
      if (nextFolderIndex >= 64 && nextFolderIndex * 2 >= foldersToTraverse.length) {
        foldersToTraverse.splice(0, nextFolderIndex)
        nextFolderIndex = 0
      }
      if (currentFolder.depth > normalized.maxDepth) {
        continue
      }

      let entries: ScanDirectoryEntry[]
      try {
        entries = await readDirectory(currentFolder.path)
      } catch {
        continue
      }
      const currentIgnoreRules = [
        ...currentFolder.ignoreRules,
        ...(await readScanGitignoreRules({
          folderPath: currentFolder.path,
          entries,
          baseSegments: currentFolder.segments
        }))
      ]

      const dirs = entries
        .filter((entry) => entry.isDirectory && !entry.isSymlink)
        .sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of dirs) {
        const name = entry.name
        if (found.length >= normalized.maxRepos) {
          truncated = true
          break
        }
        if (normalized.timeoutMs !== null && Date.now() - startedAt > normalized.timeoutMs) {
          timedOut = true
          break
        }
        const childSegments = [...currentFolder.segments, name]
        const isIgnored = isIgnoredScanDirectory(name, childSegments, currentIgnoreRules)
        if (isIgnored && (currentFolder.depth > 0 || shouldSkipScanDirectory(name, 0))) {
          continue
        }
        const childPath = join(currentFolder.path, name)
        // Filesystem markers avoid per-directory Git spawns; depth-0 repos survive root .gitignore `/*` rules.
        const childHasGitMarker = await hasGitMarker(childPath)
        if (childHasGitMarker) {
          found.push({
            path: childPath,
            displayName: basename(childPath),
            depth: currentFolder.depth + 1
          })
          // Hide submodule-style descendants until a surface supports selecting them.
          continue
        }
        if (isIgnored) {
          continue
        }
        // Breadth-first traversal spends the bounded scan on nearby siblings before deep branches.
        if (currentFolder.depth < normalized.maxDepth) {
          foldersToTraverse.push({
            path: childPath,
            depth: currentFolder.depth + 1,
            segments: childSegments,
            ignoreRules: currentIgnoreRules
          })
        }
      }
    }
  }

  // Dress the raw finds: registry state and the slug each candidate
  // will take, allocated in scan order over the registry's folders.
  const taken = new Set<string>()
  const registryDir = projectsDir()
  if (existsSync(registryDir)) {
    for (const entry of readdirSync(registryDir, { withFileTypes: true })) {
      if (entry.isDirectory()) taken.add(entry.name)
    }
  }
  const candidates: RepoScanCandidate[] = found.map((repo) => {
    const existing = findProjectByPath(repo.path)
    if (existing) {
      return {
        ...repo,
        suggestedName: existing.name,
        alreadyRegistered: true,
        registeredName: existing.name
      }
    }
    const suggestedName = suggestProjectName(
      slugifyProjectBase(repo.displayName),
      taken
    )
    taken.add(suggestedName)
    return { ...repo, suggestedName, alreadyRegistered: false }
  })

  return {
    rootPath: root,
    rootIsRepo,
    candidates,
    truncated,
    timedOut,
    durationMs: Date.now() - startedAt,
    maxDepth: normalized.maxDepth,
    maxRepos: normalized.maxRepos
  }
}
