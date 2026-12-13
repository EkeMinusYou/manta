import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import {
  getProject,
  isValidProjectName,
  setProjectRepoSetupTrust,
  type HostProject
} from './projects'
import { setupCommandHash } from './worktree-setup'

/**
 * Repository-originated worktree setup (issue #97), modelled on
 * Orca's `checkCreatedWorktreeSetupTrust`
 * (src/main/workspace-hooks/created-worktree-setup-trust.ts in
 * Orca 1.4.214+): the created worktree's own `orca.yaml`
 * `scripts.setup` is hashed (SHA-256 of the trimmed content, the
 * same digest Orca uses) and runs host-side only when that hash
 * matches an approval the owner recorded against the project.
 * A changed script is a different hash, so it needs a fresh
 * approval before anything from the repository runs — the same
 * re-hash-before-run rule Orca applies in
 * `runApprovedCreatedWorktreeSetup`.
 *
 * Manta adaptations, deliberately different from Orca:
 * - The owner's own `setupCommand` (issue #70) always wins. When
 *   it is set the repository file is not read for execution at
 *   all (Orca's local-command policy analogue), so an owner
 *   configured `npm ci` keeps working byte-for-byte.
 * - Orca lets the workspace open when setup is skipped and
 *   re-prompts in the client. A Manta dispatch is unattended
 *   host work: an unapproved or changed repository script fails
 *   the task closed with the reason (the task card and the
 *   journal carry it, and the ordinary resume/retry re-runs
 *   setup after approval) instead of starting the agent in an
 *   unprepared tree.
 * - Only `scripts.setup` is adopted. Orca's defaultTabs commands
 *   and other hooks have no host runner here and never run.
 *
 * The file is read with the setup suggestion's discipline
 * (setup-suggestion.ts): a bounded regular file with one hard
 * link, opened without following links, re-stat'ed on the open
 * handle. Anything the small extractor below cannot attribute
 * with certainty (anchors, flow mappings, duplicate keys,
 * multi-line quoted scalars) reads as `invalid` and never runs.
 * The extractor's output is exactly what is hashed, shown to
 * the owner, and (only after approval) executed.
 */

export type RepoSetupRead =
  | { status: 'none' }
  | { status: 'invalid'; reason: string }
  | { status: 'found'; command: string; contentHash: string }

export type RepoSetupSummary =
  | { status: 'none' }
  | { status: 'invalid' | 'unavailable' }
  | {
      status: 'found'
      command: string
      contentHash: string
      approval: 'approved' | 'unapproved' | 'changed'
      approvedContentHash?: string
    }

export type RepoSetupPlan =
  | { kind: 'not-configured' }
  | { kind: 'owner'; command: string }
  | { kind: 'repo'; command: string; contentHash: string }
  | {
      kind: 'mismatch'
      contentHash: string
      scriptContent: string
      approvedContentHash?: string
    }
  | { kind: 'invalid'; reason: string }

/** A worktree dispatch stopped before the agent starts (#97 trust gate). */
export class WorktreeSetupTrustError extends Error {
  readonly contentHash?: string
  constructor(message: string, contentHash?: string) {
    super(message)
    this.name = 'WorktreeSetupTrustError'
    this.contentHash = contentHash
  }
}

const MAX_FILE_BYTES = 64 * 1024
const MAX_COMMAND_LENGTH = 4000

/** Darwin's O_NOFOLLOW_ANY rejects a swapped parent link too. */
const noLinks = process.platform === 'darwin' ? 0x20000000 : constants.O_NOFOLLOW

function hasControl(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) return true
  }
  return false
}

function invalid(reason: string): RepoSetupRead {
  return { status: 'invalid', reason }
}

/**
 * Parse a double-quoted YAML scalar on one line. JSON.parse covers
 * the escape forms repositories actually use; anything it refuses
 * (YAML-only escapes, trailing junk) is invalid rather than guessed.
 */
function doubleQuoted(value: string): string | null {
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'string' ? parsed : null
  } catch {
    return null
  }
}

function singleQuoted(value: string): string | null {
  if (value.length < 2 || !value.endsWith("'")) return null
  const inner = value.slice(1, -1)
  if (/(^|[^'])'(?!')/.test(inner)) return null
  return inner.replace(/''/g, "'")
}

/**
 * Extract `scripts.setup` from orca.yaml text. Returns the command,
 * undefined when there is no setup entry, or null when the shape
 * cannot be attributed safely. Block scalars keep their lines;
 * folded scalars join wrapped lines with a space (the extracted
 * text is what gets hashed, shown and run, so the approximation
 * can never smuggle different bytes past the approval).
 */
export function extractRepoSetup(text: string): string | undefined | null {
  const lines = text.split(/\r\n|\r|\n/)
  let inScripts = false
  let setupIndent = -1
  let found: string | undefined
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (!inScripts) {
      if (/^scripts:[ \t]*(#.*)?$/.test(line)) {
        inScripts = true
        continue
      }
      // `scripts:` in any other form (anchor, flow mapping) makes
      // attribution unsafe if a setup entry rides along.
      if (/^scripts:/.test(line)) {
        if (/\bsetup\b/.test(line)) return null
        for (let j = i + 1; j < lines.length; j++) {
          if (/^\s+setup[ \t]*:/.test(lines[j] ?? '')) return null
          if (/^\S/.test(lines[j] ?? '')) break
        }
      }
      continue
    }
    if (!line.trim()) continue
    const indent = /^[ \t]*/.exec(line)?.[0].length ?? 0
    if (indent === 0) break
    if (setupIndent >= 0 && found !== undefined) return null
    const match = /^([ \t]*)setup[ \t]*:[ \t]*(.*)$/.exec(line)
    if (!match) continue
    if (found !== undefined) return null
    setupIndent = indent
    const raw = (match[2] ?? '').trim()
    if (!raw || raw.startsWith('#')) {
      found = ''
      continue
    }
    const block = /^([|>])([+-]?)[ \t]*(#.*)?$/.exec(raw)
    if (block) {
      const folded = block[1] === '>'
      const body: string[] = []
      let bodyIndent = -1
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] ?? ''
        if (!next.trim()) {
          body.push('')
          continue
        }
        const nextIndent = /^[ \t]*/.exec(next)?.[0].length ?? 0
        if (nextIndent <= setupIndent) {
          i = j - 1
          break
        }
        if (bodyIndent < 0) bodyIndent = nextIndent
        body.push(next.slice(Math.min(bodyIndent, nextIndent)))
        i = j
      }
      while (body.length > 0 && body[body.length - 1] === '') body.pop()
      found = folded
        ? body.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ')
        : body.join('\n')
      continue
    }
    if (raw.startsWith('"')) {
      const parsed = doubleQuoted(raw)
      if (parsed === null) return null
      found = parsed
      continue
    }
    if (raw.startsWith("'")) {
      const parsed = singleQuoted(raw)
      if (parsed === null) return null
      found = parsed
      continue
    }
    // Plain scalar: anchors, aliases, tags and flow collections
    // are never guessed at.
    if (/^[&*!|>[{]/.test(raw)) return null
    const commentAt = raw.indexOf(' #')
    const plain = (commentAt >= 0 ? raw.slice(0, commentAt) : raw).trim()
    if (!plain || /:\s/.test(plain) || plain.endsWith(':')) return null
    if (/^[&*!|>[{]/.test(plain)) return null
    found = plain
  }
  return found
}

/** The repository setup in one worktree (or checkout) root, host-read. */
export async function readRepoSetup(workdir: string): Promise<RepoSetupRead> {
  const path = join(workdir, 'orca.yaml')
  let stat
  try {
    stat = await lstat(path)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { status: 'none' }
      : invalid('orca.yaml could not be read.')
  }
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES) {
    return invalid('orca.yaml is not a bounded regular file.')
  }
  let handle
  try {
    handle = await open(path, constants.O_RDONLY | noLinks | constants.O_NONBLOCK)
    const current = await handle.stat()
    if (!current.isFile() || current.nlink !== 1 || current.dev !== stat.dev ||
        current.ino !== stat.ino || current.size !== stat.size) {
      return invalid('orca.yaml changed while it was being read.')
    }
    const bytes = Buffer.alloc(stat.size + 1)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    if (bytesRead !== stat.size) return invalid('orca.yaml changed while it was being read.')
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead))
    } catch {
      return invalid('orca.yaml is not UTF-8 text.')
    }
    const extracted = extractRepoSetup(text)
    if (extracted === null) return invalid('orca.yaml scripts.setup could not be verified safely.')
    const command = (extracted ?? '').trim()
    if (!command) return { status: 'none' }
    if (command.length > MAX_COMMAND_LENGTH || hasControl(command)) {
      return invalid('orca.yaml scripts.setup is too long or contains control characters.')
    }
    return { status: 'found', command, contentHash: setupCommandHash(command) }
  } catch {
    return invalid('orca.yaml could not be read safely.')
  } finally {
    await handle?.close().catch(() => {})
  }
}

/**
 * The trust check itself (the `checkCreatedWorktreeSetupTrust`
 * shape): the created worktree's content against the project's
 * recorded approval. Unlike Orca's older-client path, a missing
 * approval here is a mismatch, not permission: Manta dispatches
 * run unattended, so there is no client prompt upstream to have
 * approved the bytes unseen.
 */
export function checkRepoSetupTrust(
  approvedContentHash: string | undefined,
  read: RepoSetupRead
): RepoSetupPlan {
  if (read.status === 'none') return { kind: 'not-configured' }
  if (read.status === 'invalid') return { kind: 'invalid', reason: read.reason }
  if (approvedContentHash && approvedContentHash === read.contentHash) {
    return { kind: 'repo', command: read.command, contentHash: read.contentHash }
  }
  return {
    kind: 'mismatch',
    contentHash: read.contentHash,
    scriptContent: read.command,
    ...(approvedContentHash ? { approvedContentHash } : {})
  }
}

/**
 * Resolve the one setup a dispatch runs: the owner's command when
 * set (unchanged #70 behaviour), else the repository script only
 * when its hash matches the project's approval.
 */
export async function resolveWorktreeSetupPlan(
  project: { setupCommand?: string; approvedRepoSetupHash?: string },
  workdir: string
): Promise<RepoSetupPlan> {
  const owner = project.setupCommand?.trim()
  if (owner) return { kind: 'owner', command: owner }
  return checkRepoSetupTrust(project.approvedRepoSetupHash, await readRepoSetup(workdir))
}

function summarize(
  project: HostProject,
  read: RepoSetupRead
): RepoSetupSummary {
  if (read.status === 'none') return { status: 'none' }
  if (read.status === 'invalid') return { status: 'invalid' }
  const approved = project.repoSetupTrust?.contentHash
  return {
    status: 'found',
    command: read.command,
    contentHash: read.contentHash,
    approval: !approved
      ? 'unapproved'
      : approved === read.contentHash
        ? 'approved'
        : 'changed',
    ...(approved ? { approvedContentHash: approved } : {})
  }
}

/** The registered project folder's repository setup, for the settings surface. */
export async function repoSetupForProject(name: string): Promise<RepoSetupSummary> {
  if (typeof name !== 'string' || !isValidProjectName(name)) return { status: 'none' }
  const project = getProject(name)
  if (!project || project.kind !== 'git') return { status: 'none' }
  try {
    return summarize(project, await readRepoSetup(project.path))
  } catch {
    return { status: 'unavailable' }
  }
}

/**
 * Record the owner's approval of the repository script shown to
 * them. The displayed content's full hash is required: the file
 * is re-read here, on the host, and only an exact match is
 * stored — a script substituted between display and click, or a
 * missing/malformed hash, saves nothing and returns the latest
 * content for a fresh review. The dispatch-time check re-reads
 * the worktree copy again.
 */
export async function approveProjectRepoSetup(
  name: string,
  contentHash: string
): Promise<RepoSetupSummary> {
  if (typeof name !== 'string' || !isValidProjectName(name)) return { status: 'none' }
  const project = getProject(name)
  if (!project || project.kind !== 'git') return { status: 'none' }
  const read = await readRepoSetup(project.path)
  if (read.status !== 'found') return summarize(project, read)
  if (typeof contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(contentHash) ||
      contentHash !== read.contentHash) {
    return summarize(project, read)
  }
  const updated = setProjectRepoSetupTrust(name, {
    contentHash: read.contentHash,
    approvedAt: new Date().toISOString()
  })
  return summarize(updated, read)
}

/** Withdraw a project's repository-setup approval. */
export async function revokeProjectRepoSetup(name: string): Promise<RepoSetupSummary> {
  if (typeof name !== 'string' || !isValidProjectName(name)) return { status: 'none' }
  const project = getProject(name)
  if (!project || project.kind !== 'git') return { status: 'none' }
  const updated = setProjectRepoSetupTrust(name, null)
  return summarize(updated, await readRepoSetup(project.path))
}
