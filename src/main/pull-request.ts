// Host-side GitHub pull-request creation for a worker task (#105).
//
// The worker never touches GitHub credentials, the host repository's
// remote configuration, or a branch name of its choosing: it may
// only ask for a pull request (title/body/draft/files) through the
// dedicated workspace MCP tool, and the host — this module, running
// in the main process with the owner's own `git`/`gh` auth —
// verifies the requester task's dedicated worktree and branch, the
// target repository (parsed from the main checkout's own `origin`,
// never from the request), and the eligible change set, then does
// the host commit (worker-git.ts's ticket, the same selection the
// local-commit path uses), a plain fast-forward-only push of the
// dedicated branch, and `gh pr create`. Main is never pushed to,
// force push and merge are not offered, and a retry after any
// failure re-checks GitHub for an existing PR for the branch before
// creating another one — the duplicate-prevention ledger below is
// only the in-process shortcut, `gh pr view` is the authority.
//
// Approval: when the task's own brief (from the owner, by the host's
// record — never a bot/worker relay) explicitly requests a pull
// request, creation proceeds without a second prompt. Any other
// request parks on the normal worker approval card first. The
// wording check is the closed grammar of
// integration-authorization.ts applied to PR creation: negations,
// questions, quotations and conditionals never qualify.
//
// The port (host) interface is injected so the simulation suite
// exercises every outcome — normal, permission denied, target
// mismatch, push failure, ambiguous create — without a network, a
// remote, or real credentials. The production port
// (hostPullRequestPort) is the only place that spawns git/gh.

import { execFile } from 'node:child_process'
import { accessSync, constants, mkdirSync, unlinkSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import type { Scope, WorkerChangePreview, WorkerChangesTicket } from './worker-git'

const execute = promisify(execFile)

// ---------------------------------------------------------------------------
// Explicit-request grammar (owner wording recorded by the host)
// ---------------------------------------------------------------------------

const PR_REQUEST_PATTERNS: RegExp[] = [
  // Japanese: PR / プルリクエスト named with a creation verb, either order.
  /(?:プルリクエスト|ＰＲ|\bPR\b)[^\n。]{0,24}(?:を作成|を作って|を作成して|を作り|を出して|を出す|を上げて|をあげて|を開いて|を起ち上げて|を立ち上げて)/i,
  /(?:を作成|作って|出して|上げて|開いて)[^\n。]{0,24}(?:プルリクエスト|ＰＲ|\bPR\b)/i,
  // English equivalents.
  /\b(?:create|open|make|submit)\s+(?:a\s+)?(?:pull\s+request|\bPR\b)\b/i,
  /\bpull\s+request\s+for\s+(?:this|the)\b/i
]

const PR_NEGATION_PATTERN = /(?:しない|しないで|するな|しないこと|してない|していない|ないで|できません|できない|しなくて|やめて|やめる|キャンセル|保留|まだ[^。\n]*(?:PR|プルリクエスト|作成)|(?:PR|プルリクエスト)[^。\n]*(?:まだ|いらない|不要))/
const PR_CONDITIONAL_PATTERN = /(?:たら|れば|場合は|場合に|予定|検討|つもり)/
const PR_QUOTE_PATTERN = /[「」『』]/
const PR_QUOTE_PREFIX_PATTERN = /^\s*(?:>|"|“|'|`)/

/**
 * Whether one standalone owner message explicitly requests pull
 * request creation. A closed request grammar over the owner's
 * wording — imperative/request forms naming a pull request itself —
 * not a semantic guess: questions, negations, quotations,
 * conditionals and implementation-only briefs never match, and fall
 * back to the normal approval card.
 */
export function isExplicitPullRequestRequest(text: string): boolean {
  const value = text.trim()
  if (!value) return false
  if (value.includes('?') || value.includes('？')) return false
  if (/か\s*[。．.]?\s*$/.test(value)) return false
  if (PR_NEGATION_PATTERN.test(value)) return false
  if (PR_CONDITIONAL_PATTERN.test(value)) return false
  if (PR_QUOTE_PATTERN.test(value) || PR_QUOTE_PREFIX_PATTERN.test(value)) return false
  if (value.split('\n').some((line) => /^\s*>/.test(line))) return false
  return PR_REQUEST_PATTERNS.some((pattern) => pattern.test(value))
}

// ---------------------------------------------------------------------------
// Request shape: the worker supplies content, never a target
// ---------------------------------------------------------------------------

export interface PullRequestInput {
  title?: string
  body?: string
  draft?: boolean
  files?: string[]
}

export type PullRequestErrorCode =
  | 'invalid_request'
  | 'permission_denied'
  | 'target_mismatch'
  | 'blocked_files'
  | 'no_changes'
  | 'push_failed'
  | 'pr_create_failed'

export class PullRequestError extends Error {
  constructor(
    readonly code: PullRequestErrorCode,
    readonly stage: string,
    message: string
  ) {
    super(message)
    this.name = 'PullRequestError'
  }
}

const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/

function cleanField(value: unknown, name: string, max: number, multiline = false): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new PullRequestError('invalid_request', 'validation', `${name} must be a string.`)
  const trimmed = value.trim()
  if (value.length > max || CONTROL.test(value) || (!multiline && /[\n\r]/.test(value)))
    throw new PullRequestError('invalid_request', 'validation', `${name} is invalid or too long.`)
  return trimmed || undefined
}

/**
 * Validate the only thing a worker may supply: a title, a body, a
 * draft flag and an optional exact file selection. A repository,
 * branch, base, remote or any other field is a target the host
 * never takes from the request — its presence is an invalid
 * request, reported as such instead of being honoured or ignored.
 */
export function parsePullRequestInput(raw: unknown): PullRequestInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new PullRequestError('invalid_request', 'validation', 'Pull request input must be an object.')
  const record = raw as Record<string, unknown>
  const extras = Object.keys(record).filter((key) => !['title', 'body', 'draft', 'files'].includes(key))
  if (extras.length > 0) {
    const named = extras.filter((key) => /^[A-Za-z0-9_-]{1,32}$/.test(key))
    throw new PullRequestError('invalid_request', 'validation',
      'Unsupported pull request fields are never taken from the request' +
      (named.length ? ': ' + named.join(', ') : '') + '. The repository, branch and base are resolved by the host.')
  }
  const title = cleanField(record['title'], 'title', 256)
  if (title && (title.startsWith('-') || title.startsWith('#')))
    throw new PullRequestError('invalid_request', 'validation', 'title is invalid.')
  const body = cleanField(record['body'], 'body', 20_000, true)
  let draft: boolean | undefined
  if (record['draft'] !== undefined) {
    if (typeof record['draft'] !== 'boolean')
      throw new PullRequestError('invalid_request', 'validation', 'draft must be a boolean.')
    draft = record['draft']
  }
  let files: string[] | undefined
  if (record['files'] !== undefined) {
    const value = record['files']
    if (!Array.isArray(value) || value.length === 0 || value.length > 64 ||
      !value.every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 512 && !CONTROL.test(entry)) ||
      new Set(value).size !== value.length)
      throw new PullRequestError('invalid_request', 'validation', 'files must be up to 64 unique relative paths.')
    files = [...value]
  }
  return { title, body, draft, files }
}

/** `owner/repo` for a github.com remote URL; null for anything else. */
export function parseGitHubRepoSlug(remote: string): string | null {
  const value = remote.trim()
  const match =
    /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(value) ||
    /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(value) ||
    /^ssh:\/\/git@github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(value)
  if (!match) return null
  const [, owner, repo] = match
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner)) return null
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..' || repo.endsWith('.git')) return null
  return `${owner}/${repo}`
}

/**
 * The single push destination must be exactly the fetch repository:
 * zero or multiple pushurls, or one pointing elsewhere, are a
 * target mismatch — publication goes to one known place only.
 */
export function singlePushSlug(pushUrls: string[], fetchSlug: string): string | null {
  if (pushUrls.length !== 1) return null
  const slug = parseGitHubRepoSlug(pushUrls[0]!)
  return slug && slug.toLowerCase() === fetchSlug.toLowerCase() ? fetchSlug : null
}

/** `{ number, url }` for a pull-request URL of exactly this repo; null otherwise. */
export function parsePullRequestUrl(url: string, repo: string): { number: number; url: string } | null {
  const match = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)$/.exec(url.trim())
  if (!match) return null
  const slug = `${match[1]}/${match[2]}`
  if (slug.toLowerCase() !== repo.toLowerCase()) return null
  const number = Number(match[3])
  if (!Number.isSafeInteger(number) || number <= 0) return null
  return { number, url: `https://github.com/${match[1]}/${match[2]}/pull/${number}` }
}

// ---------------------------------------------------------------------------
// The host port and the creation flow
// ---------------------------------------------------------------------------

export interface PullRequestTarget { repo: string; branch: string; base: string; baseSha: string }

export interface ExistingPullRequest {
  number: number
  url: string
  state: string
  draft: boolean
  title: string
}

export interface PullRequestHost {
  target(): Promise<PullRequestTarget>
  preview(files?: string[]): Promise<WorkerChangePreview>
  commit(message: string, files: string[] | undefined): Promise<{ sha: string | null; files: string[]; blocked: { reason: string; files: string[] }[] }>
  headSubject(): Promise<string>
  /** The dedicated branch's current head, for the post-approval check. */
  headSha(): Promise<string>
  /** The branch side of sha must carry a substantive tree diff from
   * its common ancestor with the approved base snapshot, with no
   * merge commits on the branch side (#131). The base snapshot need
   * not be an ancestor of sha: when only the base advanced past the
   * fork point, the common ancestor is that fork point and the
   * branch-side diff is judged from there. Throws
   * PullRequestError('no_changes', …) when that diff is empty. */
  checkHistory(sha: string, baseSha: string): Promise<void>
  /** Push exactly this sha to the dedicated branch ref — never a
   * moving branch name, never force. */
  push(sha: string): Promise<void>
  findPr(repo: string, branch: string): Promise<ExistingPullRequest | null>
  createPr(args: { repo: string; branch: string; base: string; title: string; body: string; draft: boolean }): Promise<{ url: string }>
}

export interface PullRequestApprovalPreview {
  repo: string
  branch: string
  base: string
  title: string
  draft: boolean
  files: string[]
  aheadSha: string
}

export interface PullRequestContext {
  /** The host-recorded dedicated branch this task owns. */
  branch: string
  /** The owner's own brief explicitly requested a pull request. */
  explicit: boolean
  active(): boolean
  approve?(preview: PullRequestApprovalPreview): Promise<boolean>
  recordPr?(url: string): boolean
}

export type PullRequestResult =
  | {
      ok: true
      created: boolean
      duplicate: boolean
      url: string
      number: number
      repo: string
      branch: string
      base: string
      sha: string
      title: string
      draft: boolean
      itemLinked: boolean
      /** Pre-existing paths at task start that stayed excluded (#146),
       * named so an implicit creation never silently leaves previous
       * work behind. Absent when there were none. */
      preExisting?: string[]
    }
  | {
      ok: false
      code: PullRequestErrorCode
      stage: string
      message: string
      blocked?: { reason: string; files: string[] }[]
    }

function failure(error: PullRequestError): PullRequestResult {
  return { ok: false, code: error.code, stage: error.stage, message: error.message }
}

function blockedFailure(stage: string, blocked: { reason: string; files: string[] }[]): PullRequestResult {
  return {
    ok: false,
    code: 'blocked_files',
    stage,
    message: 'Some selected files cannot be included; nothing was pushed or created.',
    blocked
  }
}

// One in-flight creation per dedicated branch, and the completed
// creations of this process keyed by branch+sha. Both are shortcuts:
// the authoritative duplicate check is `gh pr view` before create
// (and again after an ambiguous create failure).
const inFlight = new Map<string, Promise<PullRequestResult>>()
const completed = new Map<string, Extract<PullRequestResult, { ok: true }>>()

/**
 * Create (or find) the pull request for this task's dedicated
 * branch. Never throws: every outcome is the structured result the
 * MCP tool returns to the worker.
 */
export async function createPullRequest(
  host: PullRequestHost,
  ctx: PullRequestContext,
  rawInput: unknown
): Promise<PullRequestResult> {
  let input: PullRequestInput
  try {
    input = parsePullRequestInput(rawInput)
  } catch (error) {
    return failure(error instanceof PullRequestError ? error
      : new PullRequestError('invalid_request', 'validation', 'Invalid pull request input.'))
  }
  const running = inFlight.get(ctx.branch)
  if (running) return running
  const run = executePullRequest(host, ctx, input)
  inFlight.set(ctx.branch, run)
  try {
    return await run
  } finally {
    if (inFlight.get(ctx.branch) === run) inFlight.delete(ctx.branch)
  }
}

async function executePullRequest(
  host: PullRequestHost,
  ctx: PullRequestContext,
  input: PullRequestInput
): Promise<PullRequestResult> {
  try {
    if (!ctx.active()) throw new PullRequestError('permission_denied', 'active', 'This task is no longer active.')
    let target: PullRequestTarget
    try {
      target = await host.target()
    } catch (error) {
      if (error instanceof PullRequestError) throw error
      throw new PullRequestError('target_mismatch', 'verify', 'The dedicated worktree or its repository could not be verified.')
    }
    if (target.branch !== ctx.branch || !parseGitHubRepoSlug('https://github.com/' + target.repo) ||
      parseGitHubRepoSlug('https://github.com/' + target.repo)!.toLowerCase() !== target.repo.toLowerCase() ||
      target.base === target.branch || !target.base || CONTROL.test(target.base) ||
      !/^[0-9a-f]{40,64}$/.test(target.baseSha ?? ''))
      throw new PullRequestError('target_mismatch', 'verify', 'The request does not match this task\'s dedicated branch and repository.')
    const { repo, branch, base } = target

    let preview: WorkerChangePreview
    try {
      preview = await host.preview(input.files)
    } catch (error) {
      if (error instanceof PullRequestError) throw error
      throw new PullRequestError('target_mismatch', 'verify', 'The dedicated worktree changed or could not be verified.')
    }
    if (preview.blocked.length > 0) return blockedFailure('selection', preview.blocked)
    const pendingFiles = preview.files
    const preExisting = preview.preExisting ?? []

    // The ledger is consulted before the changes gate (#131): a
    // retry from a resumed task — whose start head already contains
    // the branch commits — must re-find the PR this process created
    // for exactly this head instead of failing as "no changes".
    const ledgerKey = repo.toLowerCase() + '#' + branch
    const ledgered = completed.get(ledgerKey)
    if (ledgered && pendingFiles.length === 0 && ledgered.sha === preview.head) {
      const itemLinked = ledgered.itemLinked || recordSafely(ctx, ledgered.url)
      return { ...ledgered, duplicate: true, itemLinked,
        ...(preExisting.length ? { preExisting } : {}) }
    }

    // (#131) preview.ahead is relative to this task's start head, so
    // commits a previous task left on the dedicated branch never
    // make it true in a follow-up task; it must not gate PR creation.
    // With nothing pending, the gate is the substantive diff from
    // the common ancestor of the approved base snapshot and the
    // branch head — judged before approval, so an empty diff (the
    // branch has not diverged from the base, or its commits net to
    // no tree change) never reaches the owner or GitHub.
    if (pendingFiles.length === 0) {
      try {
        await host.checkHistory(preview.head, target.baseSha)
      } catch (error) {
        if (error instanceof PullRequestError) throw error
        throw new PullRequestError('target_mismatch', 'history', 'The dedicated branch could not be checked against the approved base.')
      }
    }

    let title = input.title
    if (!title && pendingFiles.length === 0) {
      try { title = (await host.headSubject()).trim() || undefined } catch { /* fall through */ }
    }
    title ??= `Changes on ${branch}`
    const draft = input.draft ?? false

    // The host commit (if any) happens before approval so the owner
    // approves the exact sha that will be published. A refusal at
    // this point leaves the commit local on the dedicated branch —
    // nothing is pushed or created.
    let sha = preview.head
    let committedFiles = pendingFiles
    if (pendingFiles.length > 0) {
      let outcome: Awaited<ReturnType<PullRequestHost['commit']>>
      try {
        outcome = await host.commit(title, input.files)
      } catch (error) {
        if (error instanceof PullRequestError) throw error
        throw new PullRequestError('target_mismatch', 'verify', 'The dedicated worktree changed before the host commit.')
      }
      if (outcome.blocked.length > 0) return blockedFailure('commit', outcome.blocked)
      if (!outcome.sha)
        throw new PullRequestError('pr_create_failed', 'commit', 'The host commit could not be created.')
      sha = outcome.sha
      committedFiles = outcome.files
    }
    if (!/^[0-9a-f]{40,64}$/.test(sha))
      throw new PullRequestError('target_mismatch', 'verify', 'The dedicated branch head is not a verified commit.')

    if (!ctx.explicit) {
      let approved = false
      try {
        approved = !!ctx.approve && await ctx.approve({
          repo, branch, base, title, draft, files: committedFiles, aheadSha: sha
        })
      } catch {
        approved = false
      }
      if (!approved)
        throw new PullRequestError('permission_denied', 'approval',
          'Pull request creation needs the owner\'s approval for this task (the brief did not explicitly request one).')
    }

    // Post-approval reconciliation (#105 continuation): the target,
    // branch and head must be exactly what was approved. Any
    // replacement after approval — a moved head, a changed remote
    // slug (including a changed/multiple push destination, which
    // target() re-resolves), or rewritten/extra history — refuses
    // before anything is pushed.
    if (!ctx.active()) throw new PullRequestError('permission_denied', 'active', 'This task is no longer active.')
    let retarget: PullRequestTarget
    try {
      retarget = await host.target()
    } catch (error) {
      if (error instanceof PullRequestError) throw error
      throw new PullRequestError('target_mismatch', 'verify', 'The publication target changed after approval.')
    }
    let currentHead: string
    try {
      currentHead = (await host.headSha()).trim()
    } catch (error) {
      if (error instanceof PullRequestError) throw error
      throw new PullRequestError('target_mismatch', 'verify', 'The dedicated branch head changed after approval.')
    }
    if (retarget.repo.toLowerCase() !== repo.toLowerCase() || retarget.branch !== branch || retarget.base !== base ||
      currentHead !== sha)
      throw new PullRequestError('target_mismatch', 'verify',
        'The repository, branch or head changed after approval; nothing was pushed. Call again to re-preview and re-approve.')
    try {
      await host.checkHistory(sha, target.baseSha)
    } catch (error) {
      if (error instanceof PullRequestError) throw error
      throw new PullRequestError('target_mismatch', 'history',
        'The approved commits do not have a clean history from their common ancestor with the approved base.')
    }

    try {
      await host.push(sha)
    } catch (error) {
      if (error instanceof PullRequestError) throw error
      throw new PullRequestError('push_failed', 'push', 'Pushing the dedicated branch failed; retrying is safe (no force update is used).')
    }

    const succeed = (found: { number: number; url: string }, created: boolean, isDraft: boolean, foundTitle?: string): PullRequestResult => {
      const itemLinked = recordSafely(ctx, found.url)
      const result: Extract<PullRequestResult, { ok: true }> = {
        ok: true, created, duplicate: !created, url: found.url, number: found.number,
        repo, branch, base, sha, title: foundTitle || title, draft: isDraft, itemLinked,
        ...(preExisting.length ? { preExisting } : {})
      }
      completed.set(ledgerKey, result)
      return result
    }

    let existing: ExistingPullRequest | null = null
    try {
      existing = await host.findPr(repo, branch)
    } catch (error) {
      // A missing/unavailable gh fails the create identically; a
      // transient lookup failure must not block a first creation —
      // GitHub itself rejects a duplicate head, and the re-check
      // below then finds the existing PR.
      if (error instanceof PullRequestError && error.code === 'permission_denied') throw error
      existing = null
    }
    if (existing) {
      const parsed = parsePullRequestUrl(existing.url, repo)
      if (parsed && existing.state.toUpperCase() === 'OPEN')
        return succeed(parsed, false, existing.draft, existing.title)
    }

    let createdUrl: string
    try {
      const created = await host.createPr({ repo, branch, base, title, body: input.body ?? '', draft })
      createdUrl = created.url
    } catch (error) {
      if (error instanceof PullRequestError && error.code === 'permission_denied') throw error
      // Ambiguous failure: the create may have succeeded before the
      // transport failed. Look again before reporting failure, so a
      // retry (or this response) never doubles the PR.
      let again: ExistingPullRequest | null = null
      try { again = await host.findPr(repo, branch) } catch { /* reported below */ }
      if (again) {
        const parsed = parsePullRequestUrl(again.url, repo)
        if (parsed && again.state.toUpperCase() === 'OPEN') return succeed(parsed, false, again.draft, again.title)
      }
      if (error instanceof PullRequestError) throw error
      throw new PullRequestError('pr_create_failed', 'create', 'GitHub did not create the pull request.')
    }
    const parsed = parsePullRequestUrl(createdUrl, repo)
    if (!parsed)
      throw new PullRequestError('pr_create_failed', 'create', 'GitHub returned an unexpected pull request URL.')
    return succeed(parsed, true, draft)
  } catch (error) {
    return failure(error instanceof PullRequestError ? error
      : new PullRequestError('pr_create_failed', 'internal', 'Pull request creation failed.'))
  }
}

function recordSafely(ctx: PullRequestContext, url: string): boolean {
  try {
    return !!ctx.recordPr?.(url)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// The endpoint: a per-task Unix socket between the workspace MCP
// launcher (trusted host code, outside Seatbelt) and this process.
// The launcher carries only the socket path and a one-task token;
// credentials never enter it — git/gh run here, in the main process.
// ---------------------------------------------------------------------------

export interface PullRequestEndpoint {
  socketPath: string
  token: string
  close(): Promise<void>
}

export function servePullRequestEndpoint(
  dir: string,
  handler: (input: unknown) => Promise<PullRequestResult>
): PullRequestEndpoint {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const token = randomUUID()
  const socketPath = join(dir, 'pr-' + randomUUID().slice(0, 8) + '.sock')
  const sockets = new Set<Socket>()
  const server: Server = createServer((socket) => {
    sockets.add(socket)
    socket.setEncoding('utf8')
    let buffer = ''
    // Line protocol: the first line presents the one-task token, each
    // following line is one JSON request ({input}). The token travels
    // as a bare line, never as a named field in the launcher string.
    let authenticated = false
    let refused = false
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (line.trim()) {
          if (!authenticated && !refused) {
            if (line.trim() === token) authenticated = true
            else {
              refused = true
              void writeResult(socket, {
                ok: false, code: 'permission_denied', stage: 'endpoint',
                message: 'Unknown pull request endpoint token.'
              })
            }
          } else if (authenticated) void respond(socket, line)
        }
        index = buffer.indexOf('\n')
      }
    })
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => sockets.delete(socket))
  })
  async function writeResult(socket: Socket, result: PullRequestResult): Promise<void> {
    if (!socket.destroyed) socket.write(JSON.stringify(result) + '\n')
  }
  async function respond(socket: Socket, line: string): Promise<void> {
    let result: PullRequestResult
    try {
      const request = JSON.parse(line) as { input?: unknown }
      result = await handler(request.input)
    } catch {
      result = { ok: false, code: 'pr_create_failed', stage: 'endpoint', message: 'Pull request creation failed.' }
    }
    await writeResult(socket, result)
  }
  // A listen failure (unwritable socket dir) must never crash the
  // host: the endpoint simply never answers, and the launcher's
  // structured failure tells the worker to continue without a PR.
  server.on('error', () => {})
  server.listen(socketPath)
  return {
    socketPath,
    token,
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy()
      server.close(() => {
        try { unlinkSync(socketPath) } catch { /* already gone */ }
        resolve()
      })
      // A server that never finished listening still settles.
      setTimeout(resolve, 1000).unref?.()
    })
  }
}

// ---------------------------------------------------------------------------
// The production port: fixed binaries, host credentials, fixed args.
// ---------------------------------------------------------------------------

const GH_CANDIDATES = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh']

function resolveGh(): string | null {
  for (const candidate of GH_CANDIDATES) {
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch { /* try the next fixed location */ }
  }
  return null
}

function scrubbedGitEnv(): NodeJS.ProcessEnv {
  return {
    PATH: '/usr/bin:/bin', LC_ALL: 'C', HOME: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_LITERAL_PATHSPECS: '1'
  }
}

function hostAuthEnv(): NodeJS.ProcessEnv {
  // Push/gh authenticate as the owner (their global config, credential
  // helper and ssh-agent), exactly as the owner's terminal would.
  // Values are inherited, never read or logged by this module, and
  // repo-local Git overrides are neutralized at the call sites.
  return {
    PATH: '/usr/bin:/bin:/opt/homebrew/bin', LC_ALL: 'C',
    HOME: process.env.HOME ?? '', GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1',
    ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {})
  }
}

const AUTH_FAILURE = /permission denied|authentication failed|401|403|login|gh auth|host key verification|could not read from remote/i

export function hostPullRequestPort(scope: Scope, ticket: WorkerChangesTicket, active: () => boolean = () => true): PullRequestHost {
  async function gitRead(args: string[]): Promise<string> {
    return (await execute('/usr/bin/git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', scope.root, ...args],
      { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, env: scrubbedGitEnv() })).stdout
  }
  async function ticketCall<T>(run: () => Promise<T>, stage: string): Promise<T> {
    try {
      return await run()
    } catch (error) {
      const text = error instanceof Error ? error.message : ''
      if (/grant|revoked/i.test(text))
        throw new PullRequestError('permission_denied', 'grant', 'The owner\'s file grant for this task changed or was revoked.')
      throw new PullRequestError('target_mismatch', stage, 'The dedicated worktree could not be verified.')
    }
  }
  return {
    async target() {
      let remote: string
      try {
        remote = (await gitRead(['remote', 'get-url', 'origin'])).trim()
      } catch {
        throw new PullRequestError('target_mismatch', 'verify', 'The repository has no origin remote.')
      }
      const repo = parseGitHubRepoSlug(remote)
      if (!repo)
        throw new PullRequestError('target_mismatch', 'verify', 'The repository\'s origin is not a github.com repository.')
      // Exactly one push destination, and it must be that repository:
      // a second pushurl or a divergent one refuses publication.
      let pushUrls: string[]
      try {
        pushUrls = (await gitRead(['remote', 'get-url', '--push', '--all', 'origin']))
          .split('\n').map((line) => line.trim()).filter(Boolean)
      } catch {
        throw new PullRequestError('target_mismatch', 'verify', 'The repository\'s push destination could not be verified.')
      }
      if (!singlePushSlug(pushUrls, repo))
        throw new PullRequestError('target_mismatch', 'verify',
          'The repository must have exactly one push destination, matching its origin.')
      let base: string | undefined
      try {
        const head = (await gitRead(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim()
        if (head.startsWith('origin/')) base = head.slice('origin/'.length)
      } catch { /* fall through to the main probe */ }
      if (!base) {
        try {
          await gitRead(['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main'])
          base = 'main'
        } catch {
          try {
            await gitRead(['rev-parse', '--verify', '--quiet', 'refs/heads/main'])
            base = 'main'
          } catch { /* unresolved below */ }
        }
      }
      if (!base)
        throw new PullRequestError('target_mismatch', 'verify', 'The repository\'s base branch could not be determined.')
      let baseSha: string | undefined
      for (const ref of ['refs/remotes/origin/' + base, 'refs/heads/' + base]) {
        try {
          baseSha = (await gitRead(['rev-parse', '--verify', ref + '^{commit}'])).trim()
          break
        } catch { /* try the next ref shape */ }
      }
      if (!baseSha || !/^[0-9a-f]{40,64}$/.test(baseSha))
        throw new PullRequestError('target_mismatch', 'verify', 'The repository\'s base branch could not be resolved.')
      return { repo, branch: scope.branch, base, baseSha }
    },
    preview: (files) => ticketCall(() => ticket.preview(files), 'verify'),
    commit: (message, files) => ticketCall(() => ticket.commit(message, files, active), 'verify'),
    async headSubject() {
      return (await gitRead(['log', '-1', '--format=%s', scope.branch])).trim()
    },
    async headSha() {
      return (await gitRead(['rev-parse', '--verify', 'refs/heads/' + scope.branch + '^{commit}'])).trim()
    },
    async checkHistory(sha, baseSha) {
      // (#131) Judge the branch side from the common ancestor of the
      // base snapshot and sha — the same three-dot diff GitHub shows
      // for the PR. The base tip itself need not be an ancestor of
      // sha: when only the base advanced (behind > 0, ahead from the
      // fork point unchanged), merge-base still names the fork point
      // and the branch-side commits/diff are measured from there.
      // An empty branch side (no commits, or commits whose trees net
      // to the common ancestor) is not a merge-base failure but a
      // substantive no-changes result.
      let mergeBase: string
      let commits: number
      let merges: number
      let changedFiles: number
      try {
        mergeBase = (await gitRead(['merge-base', baseSha, sha])).trim()
        if (!/^[0-9a-f]{40,64}$/.test(mergeBase)) throw new Error('no common ancestor')
        commits = Number((await gitRead(['rev-list', '--count', mergeBase + '..' + sha])).trim())
        merges = Number((await gitRead(['rev-list', '--merges', '--count', mergeBase + '..' + sha])).trim())
        changedFiles = (await gitRead(['diff', '--name-only', '--no-renames',
          '--no-ext-diff', '--no-textconv', mergeBase, sha]))
          .split('\n').filter((line) => line.trim()).length
      } catch {
        throw new PullRequestError('target_mismatch', 'history', 'The approved commits could not be checked against the approved base.')
      }
      if (!Number.isSafeInteger(commits) || !Number.isSafeInteger(merges) || merges !== 0)
        throw new PullRequestError('target_mismatch', 'history',
          'The approved commits are not a linear descendant of their common ancestor with the approved base; nothing was pushed.')
      if (commits === 0 || changedFiles === 0)
        throw new PullRequestError('no_changes', 'history',
          'The dedicated branch has no substantive changes from its common ancestor with the base branch.')
    },
    async push(sha) {
      try {
        // Fixed sha -> dedicated ref only: the branch name alone is
        // never trusted at push time, and no force flag exists here.
        await execute('/usr/bin/git',
          ['-c', 'core.hooksPath=/dev/null', '-C', scope.root, 'push', 'origin', sha + ':refs/heads/' + scope.branch],
          { encoding: 'buffer', timeout: 180_000, maxBuffer: 1024 * 1024, env: hostAuthEnv() })
      } catch (error) {
        const stderr = String((error as { stderr?: unknown })?.stderr ?? '')
        if (AUTH_FAILURE.test(stderr) || AUTH_FAILURE.test(error instanceof Error ? error.message : ''))
          throw new PullRequestError('permission_denied', 'push', 'Pushing the dedicated branch was refused (host GitHub credentials).')
        throw new PullRequestError('push_failed', 'push', 'Pushing the dedicated branch failed; retrying is safe (no force update is used).')
      }
    },
    async findPr(repo, branch) {
      const gh = resolveGh()
      if (!gh) throw new PullRequestError('permission_denied', 'gh', 'The GitHub CLI (gh) is not available on the host.')
      let stdout: string
      try {
        stdout = (await execute(gh, ['pr', 'view', branch, '--repo', repo, '--json', 'number,url,state,isDraft,title'],
          { encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024, env: hostAuthEnv() })).stdout
      } catch (error) {
        const stderr = String((error as { stderr?: unknown })?.stderr ?? '')
        if (AUTH_FAILURE.test(stderr))
          throw new PullRequestError('permission_denied', 'gh', 'GitHub authentication failed on the host (gh).')
        return null
      }
      try {
        const parsed = JSON.parse(stdout) as Record<string, unknown>
        if (typeof parsed['number'] !== 'number' || typeof parsed['url'] !== 'string' ||
          typeof parsed['state'] !== 'string' || typeof parsed['isDraft'] !== 'boolean')
          return null
        return {
          number: parsed['number'],
          url: parsed['url'],
          state: parsed['state'],
          draft: parsed['isDraft'],
          title: typeof parsed['title'] === 'string' ? parsed['title'] : ''
        }
      } catch {
        return null
      }
    },
    async createPr({ repo, branch, base, title, body, draft }) {
      const gh = resolveGh()
      if (!gh) throw new PullRequestError('permission_denied', 'gh', 'The GitHub CLI (gh) is not available on the host.')
      const args = ['pr', 'create', '--repo', repo, '--base', base, '--head', branch, '--title', title, '--body-file', '-']
      if (draft) args.push('--draft')
      let stdout: string
      try {
        const run = execute(gh, args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 1024 * 1024, env: hostAuthEnv() })
        run.child.stdin?.on('error', () => {})
        run.child.stdin?.end(body)
        stdout = (await run).stdout
      } catch (error) {
        const stderr = String((error as { stderr?: unknown })?.stderr ?? '')
        if (AUTH_FAILURE.test(stderr) || AUTH_FAILURE.test(error instanceof Error ? error.message : ''))
          throw new PullRequestError('permission_denied', 'gh', 'GitHub authentication failed on the host (gh).')
        throw new PullRequestError('pr_create_failed', 'create', 'GitHub did not create the pull request.')
      }
      const url = stdout.trim().split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? ''
      return { url }
    }
  }
}
