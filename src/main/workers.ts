import { execFile, spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { accountEnv, writeJsonFileAtomic } from './accounts'
import { AcpPeer, AcpRpcError } from './acp'
import { loadClaudeAgentSdk, type ClaudeAgentSdkModule } from './claude-sdk'
import { resolveAgentBinary, spawnPath } from './agents'
import {
  botDir,
  getBot,
  getBotById,
  mantaHome,
  type AgentKind,
  type BotDefinition,
  type PermissionMode,
  type WorkerDefinition,
  type WorkerPlacement
} from './bots'
import {
  classifyAgyNotice,
  classifyCrash,
  classifyFailureText,
  classifySpawnError,
  isAgyFailureNotice,
  type FailureInfo
} from './failures'
import { appendJournal, JournalIntegrityError, type JournalMessage } from './journal'

/**
 * Journal a worker line, honouring the journal's integrity contract:
 * when the conversation journal is unreadable, appendJournal refuses
 * and the worker flow carries on without the line (the dispatch record
 * and the live event still carry the outcome; the refusal itself is
 * surfaced by the session side and by the journal's load marker).
 */
function journalWorkerLine(botName: string, entry: JournalMessage): void {
  try {
    appendJournal(botName, entry)
  } catch (error) {
    if (!(error instanceof JournalIntegrityError)) throw error
  }
}

/**
 * Workers and orchestration (DESIGN.md §7, BENCHMARK §4).
 *
 * A bot never works inside a project itself: the owner dispatches a task
 * from the bot's chat to one of the bot's worker definitions, and the
 * host runs it. A worker is its own one-shot agent run — its own agent
 * kind and account (which may differ from the bot's), physically
 * separated the same way, in an execution context the host prepares:
 *
 * - a git project → a FRESH worktree on a new branch (under the host's
 *   worktree area, or under the bot's home for `new-child` placement);
 * - a plain folder → the folder itself, in place.
 *
 * The bot's conversational session classes are NOT reused for the run:
 * they are bound to the bot's home, persona preamble and provider
 * session handles, and a worker run must touch none of those. Each
 * runner below is a one-shot process modeled on its session class's
 * wire shapes (spawn arguments, stream parsing), sharing the pieces
 * that are genuinely common: the ACP peer, the failure classifiers,
 * and the account environment.
 *
 * Dispatch in v1 is UI-driven. Orca's bots dispatch by running a CLI
 * (`ORCA orchestration worker-start …`) as their own tool; Manta has no
 * agent-callable surface yet, so the owner dispatches from the chat and
 * the result returns into the same chat. The agent-callable path (a
 * `manta worker-start` CLI in Orca's shape) is the documented next
 * step in BENCHMARK §4 — not faked here.
 *
 * Workers run unattended: there is no interactive approval channel in
 * v1. A worker definition's `ask` mode therefore means each provider's
 * unattended-ask behavior — Claude's `--permission-mode default`
 * without a prompt tool (tools that resolve to "ask" are auto-denied
 * by the CLI, the same fact the bot sessions document), Codex's
 * `--sandbox workspace-write`, and for agy an ACP request_permission
 * answered `cancelled`. `full` is each provider's full bypass.
 */

export type DispatchStatus = 'running' | 'done' | 'failed'

export interface DispatchRecord {
  id: string
  /** The dispatching bot's stable UUID: the identity that survives a rename. */
  botId: string
  botName: string
  workerName: string
  agent: AgentKind
  /** The account the worker ran on (its own, not necessarily the bot's). */
  account: string
  projectPath: string
  projectName: string
  /** The placement the worker definition asked for. */
  placement: WorkerPlacement
  /** Where the worker actually ran. */
  effectivePlacement: 'worktree' | 'current'
  /** The folder the worker ran in (the worktree, or the project itself). */
  workdir: string
  /** The worktree's branch, when a worktree was cut. */
  branch?: string
  /** The repository the worktree was cut from, when a worktree was cut. */
  repoRoot?: string
  task: string
  status: DispatchStatus
  createdAt: string
  finishedAt?: string
  /** The worker's final output, when short enough to keep inline. */
  result?: string
  /** File holding the full final output, when it was too long to inline. */
  resultFile?: string
  /** Headline of what went wrong, when status is 'failed'. */
  errorMessage?: string
  /** The classified failure kind, when status is 'failed'. */
  failure?: FailureInfo
  /** The worktree was discarded (removed, its branch deleted). */
  discarded?: boolean
}

/** A dispatch record dressed for the renderer, with the text to show. */
export interface DispatchSummary extends DispatchRecord {
  /** The result text to display (from the record or its result file). */
  resultText: string
  /** The display text was cut at the display cap; the full text is in resultFile. */
  resultTruncated: boolean
}

type DispatchListener = (botName: string, dispatch: DispatchSummary) => void

/** Results up to this length live inline in the record and the journal. */
const RESULT_INLINE_CAP = 4000
/** The chat card shows at most this much of a result; the rest is in the file. */
const RESULT_DISPLAY_CAP = 20_000
/** A worker run is stopped after this long (see the header note). */
const WORKER_TIMEOUT_MS = 30 * 60 * 1000
/** ACP open/option calls get Orca's 30-second bound; the prompt itself does not. */
const ACP_OPEN_TIMEOUT_MS = 30_000
/** A task is one dispatch's spec, not a document. */
const TASK_MAX_LENGTH = 20_000

export function dispatchesDir(botName: string): string {
  return join(botDir(botName), 'dispatches')
}

function dispatchPath(botName: string, id: string): string {
  return join(dispatchesDir(botName), `${id}.json`)
}

function resultPath(botName: string, id: string): string {
  return join(dispatchesDir(botName), `${id}.result.md`)
}

/** Where `new-top-level` worktrees live: the host's worktree area, keyed by bot UUID. */
function topLevelWorktreeDir(botId: string, id: string): string {
  return join(mantaHome(), 'worktrees', botId, id)
}

/** Where `new-child` worktrees live: under the dispatching bot's home. */
function childWorktreeDir(botName: string, id: string): string {
  return join(botDir(botName), 'worktrees', id)
}

function newDispatchId(): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const random = Math.floor(Math.random() * 0xffff)
    .toString(16)
    .padStart(4, '0')
  return `w-${stamp}-${random}`
}

function currentBotName(record: DispatchRecord): string {
  if (record.botId) {
    const bot = getBotById(record.botId)
    if (bot) record.botName = bot.name
  }
  return record.botName
}

function writeRecord(record: DispatchRecord): void {
  const botName = currentBotName(record)
  mkdirSync(dispatchesDir(botName), { recursive: true })
  writeJsonFileAtomic(dispatchPath(botName, record.id), record)
}

function isDispatchRecord(value: unknown): value is DispatchRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record['id'] === 'string' &&
    (record['botId'] === undefined || typeof record['botId'] === 'string') &&
    typeof record['botName'] === 'string' &&
    typeof record['task'] === 'string' &&
    (record['status'] === 'running' ||
      record['status'] === 'done' ||
      record['status'] === 'failed')
  )
}

function readRecord(botName: string, id: string): DispatchRecord | null {
  const path = dispatchPath(botName, id)
  if (!existsSync(path)) return null
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return isDispatchRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function toSummary(record: DispatchRecord): DispatchSummary {
  let text = record.result ?? ''
  if (!text && record.resultFile && existsSync(record.resultFile)) {
    try {
      text = readFileSync(record.resultFile, 'utf8')
    } catch {
      text = ''
    }
  }
  const truncated = text.length > RESULT_DISPLAY_CAP
  return {
    ...record,
    resultText: truncated ? text.slice(0, RESULT_DISPLAY_CAP) : text,
    resultTruncated: truncated
  }
}

const execFileAsync = promisify(execFile)

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    maxBuffer: 4 * 1024 * 1024
  })
  return stdout
}

/** The top level of the git repository a folder belongs to, or null. */
async function gitRepoRoot(path: string): Promise<string | null> {
  try {
    const out = await git(path, ['rev-parse', '--show-toplevel'])
    return out.trim() || null
  } catch {
    return null
  }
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

/** A worker run's failure: a headline plus its classification. */
class WorkerFailure extends Error {
  constructor(
    message: string,
    readonly failure: FailureInfo
  ) {
    super(message)
    this.name = 'WorkerFailure'
  }
}

interface RunOptions {
  agent: AgentKind
  account: string
  model: string | null
  permissionMode: PermissionMode
  cwd: string
  task: string
  /** Reports the run's child process (and its end) to the manager. */
  onChild?: (child: ChildProcess | null) => void
}

function runEnv(opts: RunOptions): NodeJS.ProcessEnv {
  return { ...process.env, ...accountEnv(opts.agent, opts.account), PATH: spawnPath() }
}

interface ChildWatch {
  child: ChildProcess | null
  timedOut: boolean
  timer: NodeJS.Timeout | null
}

/**
 * Arm the run's safety timeout: when it fires, the flag is set (so the
 * runner's own exit handling reports the timeout, not a crash) and the
 * process tree is killed.
 */
function armTimeout(watch: ChildWatch): void {
  watch.timer = setTimeout(() => {
    watch.timedOut = true
    if (watch.child) killTree(watch.child)
  }, WORKER_TIMEOUT_MS)
}

function timeoutFailure(): WorkerFailure {
  return new WorkerFailure(
    `Worker timed out after ${WORKER_TIMEOUT_MS / 60000} minutes and was stopped.`,
    { kind: 'unknown' }
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// ---------------------------------------------------------------------------
// One-shot provider runners. Each resolves with the worker's final
// output text and rejects with a WorkerFailure.
// ---------------------------------------------------------------------------

/**
 * One worker run of Claude Code, through the Claude Agent SDK — the
 * same transport the bot sessions use, in its one-shot form (a string
 * prompt; the SDK closes stdin after the turn and the process exits).
 * The run's own child stays visible to the manager through
 * spawnClaudeCodeProcess: Manta spawns it detached, as the hand-rolled
 * runner did, so the manager's timeout and dispose paths keep killing
 * the whole process tree via onChild. No canUseTool is passed: a
 * worker in ask mode gets the same auto-deny for ask-tools the
 * print-mode runner produced without a permission prompt tool.
 */
async function runClaudeOnce(opts: RunOptions): Promise<string> {
  const binary = resolveAgentBinary('claude-code')
  if (!binary) {
    throw new WorkerFailure('Claude Code (claude) was not found on this machine.', {
      kind: 'cli_missing'
    })
  }
  let sdk: ClaudeAgentSdkModule
  try {
    sdk = await loadClaudeAgentSdk()
  } catch (err) {
    throw new WorkerFailure(
      `Claude Agent SDK failed to load: ${err instanceof Error ? err.message : String(err)}`,
      classifySpawnError(err instanceof Error ? err : new Error(String(err)))
    )
  }
  const watch: ChildWatch = { child: null, timedOut: false, timer: null }
  armTimeout(watch)
  let stderrTail = ''
  let sawMessage = false
  let resultSeen = false
  let resultError = false
  let resultText = ''
  const textParts: string[] = []
  let transportError: Error | null = null
  try {
    const query = sdk.query({
      prompt: opts.task,
      options: {
        cwd: opts.cwd,
        env: runEnv(opts),
        pathToClaudeCodeExecutable: binary,
        ...(opts.model ? { model: opts.model } : {}),
        ...(opts.permissionMode === 'full'
          ? { extraArgs: { 'dangerously-skip-permissions': null } }
          : { permissionMode: 'default' as const }),
        spawnClaudeCodeProcess: (spawnOptions) => {
          const child = spawn(spawnOptions.command, [...spawnOptions.args], {
            cwd: spawnOptions.cwd,
            env: spawnOptions.env,
            detached: true,
            signal: spawnOptions.signal
          })
          watch.child = child
          opts.onChild?.(child)
          child.stderr?.on('data', (chunk: Buffer) => {
            stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1000)
          })
          return child
        }
      }
    })
    for await (const msg of query) {
      sawMessage = true
      if (msg.type === 'assistant' && Array.isArray(msg.message.content)) {
        for (const block of msg.message.content) {
          if (block.type === 'text' && typeof block.text === 'string') {
            textParts.push(block.text)
          }
        }
      } else if (msg.type === 'result') {
        resultSeen = true
        resultError = msg.is_error === true
        resultText =
          msg.subtype === 'success'
            ? typeof msg.result === 'string'
              ? msg.result
              : ''
            : msg.errors.filter((line) => line.trim()).join('\n')
      }
    }
  } catch (err) {
    transportError = err instanceof Error ? err : new Error(String(err))
  } finally {
    if (watch.timer) clearTimeout(watch.timer)
    opts.onChild?.(null)
  }
  if (watch.timedOut) throw timeoutFailure()
  if (resultSeen && !resultError) return resultText || textParts.join('')
  if (resultSeen && resultError) {
    const text = resultText || textParts.join('')
    throw new WorkerFailure(text || 'Claude Code reported an error.', classifyFailureText(text))
  }
  if (transportError && !sawMessage) {
    // The query died before the CLI produced anything: it never
    // started, so this is the spawn-error path, not a crash.
    throw new WorkerFailure(transportError.message, classifySpawnError(transportError))
  }
  const tail = stderrTail.trim()
  throw new WorkerFailure('Claude Code process exited unexpectedly.', {
    ...classifyCrash(tail),
    ...(tail ? { detail: tail } : {})
  })
}

function runCodexOnce(opts: RunOptions): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const binary = resolveAgentBinary('codex')
    if (!binary) {
      reject(new WorkerFailure('Codex (codex) was not found on this machine.', { kind: 'cli_missing' }))
      return
    }
    const args = ['exec', '--json', '--skip-git-repo-check']
    if (opts.permissionMode === 'full') {
      args.push('--dangerously-bypass-approvals-and-sandbox')
    } else {
      args.push('--sandbox', 'workspace-write')
    }
    if (opts.model) args.push('--model', opts.model)
    args.push('-C', opts.cwd, opts.task)
    const watch: ChildWatch = { child: null, timedOut: false, timer: null }
    const child = spawn(binary, args, { cwd: opts.cwd, env: runEnv(opts), detached: true })
    watch.child = child
    opts.onChild?.(child)
    armTimeout(watch)
    let buffer = ''
    let stderrTail = ''
    let settled = false
    let turnCompleted = false
    let failedText: string | null = null
    let heldError: string | null = null
    const messages: string[] = []
    const settle = (fn: () => void): void => {
      if (settled) return
      settled = true
      if (watch.timer) clearTimeout(watch.timer)
      opts.onChild?.(null)
      fn()
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
        if (!line.trim()) continue
        let msg: Record<string, unknown>
        try {
          const parsed: unknown = JSON.parse(line)
          if (!isRecord(parsed)) continue
          msg = parsed
        } catch {
          continue
        }
        if (msg['type'] === 'item.completed' && isRecord(msg['item'])) {
          const item = msg['item']
          if (item['type'] === 'agent_message' && typeof item['text'] === 'string') {
            messages.push(item['text'])
          }
        } else if (msg['type'] === 'turn.failed') {
          const error = msg['error']
          failedText =
            isRecord(error) && typeof error['message'] === 'string'
              ? error['message']
              : 'Codex turn failed.'
        } else if (msg['type'] === 'error') {
          // A mid-turn error line is not necessarily the end (the bot
          // session holds it the same way); turn.failed or the exit
          // decides.
          if (typeof msg['message'] === 'string') heldError = msg['message']
        } else if (msg['type'] === 'turn.completed') {
          turnCompleted = true
        }
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1000)
    })
    child.on('error', (err) => {
      settle(() => {
        if (watch.timedOut) reject(timeoutFailure())
        else reject(new WorkerFailure(String(err), classifySpawnError(err)))
      })
    })
    child.on('exit', (code) => {
      settle(() => {
        if (watch.timedOut) {
          reject(timeoutFailure())
        } else if (failedText !== null) {
          reject(new WorkerFailure(failedText, classifyFailureText(failedText)))
        } else if (turnCompleted || code === 0) {
          resolve(messages.length > 0 ? messages[messages.length - 1]! : '')
        } else {
          const tail = (stderrTail || heldError || '').trim()
          reject(
            new WorkerFailure(
              `Codex process exited unexpectedly (code ${code ?? 'unknown'}).`,
              { ...classifyCrash(tail), ...(tail ? { detail: tail } : {}) }
            )
          )
        }
      })
    })
  })
}

async function runAgyOnce(opts: RunOptions): Promise<string> {
  const binary = resolveAgentBinary('antigravity')
  if (!binary) {
    throw new WorkerFailure('Antigravity CLI (agy) was not found on this machine.', {
      kind: 'cli_missing'
    })
  }
  const args = ['acp']
  if (opts.permissionMode === 'full') args.push('--dangerously-skip-permissions')
  const watch: ChildWatch = { child: null, timedOut: false, timer: null }
  const child = spawn(binary, args, { cwd: opts.cwd, env: runEnv(opts), detached: true })
  watch.child = child
  opts.onChild?.(child)
  armTimeout(watch)
  let stderrTail = ''
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1000)
  })
  let text = ''
  let peer: AcpPeer | null = null
  // A dead child closes the peer, so a call waiting on it settles
  // instead of hanging until the timeout (the bot session wires the
  // same on its exit path).
  child.on('exit', () => {
    peer?.close()
  })
  const stopChild = (): void => {
    peer?.close()
    if (!child.killed) killTree(child)
  }
  try {
    peer = new AcpPeer(child, {
      onRequest: async (method, params) => {
        if (method === 'session/request_permission') {
          // No interactive approvals for workers in v1: ask mode is
          // answered `cancelled`. In full mode the launch flag should
          // keep requests from arriving at all; if one does, answer
          // with its allow-once option, the way the bot session does.
          if (opts.permissionMode === 'full' && isRecord(params)) {
            const options = params['options']
            if (Array.isArray(options)) {
              for (const option of options) {
                if (
                  isRecord(option) &&
                  option['kind'] === 'allow_once' &&
                  typeof option['optionId'] === 'string'
                ) {
                  return { outcome: { outcome: 'selected', optionId: option['optionId'] } }
                }
              }
            }
          }
          return { outcome: { outcome: 'cancelled' } }
        }
        throw new AcpRpcError(-32601, `Method not implemented by Manta workers: ${method}`)
      },
      onNotification: (method, params) => {
        if (method !== 'session/update' || !isRecord(params)) return
        const update = params['update']
        if (!isRecord(update)) return
        if (update['sessionUpdate'] === 'agent_message_chunk' && isRecord(update['content'])) {
          const content = update['content']
          if (content['type'] === 'text' && typeof content['text'] === 'string') {
            text += content['text']
          }
        }
      }
    })
    await peer.call(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'Manta', version: '1' }
      },
      { timeoutMs: ACP_OPEN_TIMEOUT_MS }
    )
    const opened = await peer.call(
      'session/new',
      { cwd: opts.cwd, mcpServers: [] },
      { timeoutMs: ACP_OPEN_TIMEOUT_MS }
    )
    const sessionId =
      isRecord(opened) && typeof opened['sessionId'] === 'string' ? opened['sessionId'] : null
    if (!sessionId) {
      throw new WorkerFailure('Antigravity did not return a session id.', { kind: 'unknown' })
    }
    if (opts.model) {
      // A model the agent refuses must not cost the run (the bot
      // session says so in the chat; a worker has no chat of its own,
      // so it just continues on the default).
      try {
        await peer.call(
          'session/set_model',
          { sessionId, modelId: opts.model },
          { timeoutMs: ACP_OPEN_TIMEOUT_MS }
        )
      } catch {
        // Continue on the agent's default model.
      }
    }
    const prompted = await peer.call('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: opts.task }]
    })
    if (watch.timedOut) throw timeoutFailure()
    const stopReason =
      isRecord(prompted) && typeof prompted['stopReason'] === 'string'
        ? prompted['stopReason']
        : null
    if (stopReason === 'refusal') {
      throw new WorkerFailure('Antigravity refused the task.', { kind: 'unknown' })
    }
    if (isAgyFailureNotice(text)) {
      const classified = classifyAgyNotice(text)
      throw new WorkerFailure(classified.message, classified.failure)
    }
    return text
  } catch (err) {
    if (err instanceof WorkerFailure) throw err
    if (watch.timedOut) throw timeoutFailure()
    if (err instanceof AcpRpcError && err.code === -32000) {
      // Authentication failures arrive as this code with the dialect's
      // wording; the text classifier reads it.
      if (/authentication required/i.test(err.message)) {
        throw new WorkerFailure(err.message, classifyFailureText(err.message))
      }
    }
    const tail = stderrTail.trim()
    throw new WorkerFailure(
      err instanceof Error ? err.message : String(err),
      { ...classifyCrash(tail || (err instanceof Error ? err.message : '')), ...(tail ? { detail: tail } : {}) }
    )
  } finally {
    if (watch.timer) clearTimeout(watch.timer)
    opts.onChild?.(null)
    stopChild()
  }
}

function runWorkerOnce(opts: RunOptions): Promise<string> {
  switch (opts.agent) {
    case 'claude-code':
      return runClaudeOnce(opts)
    case 'codex':
      return runCodexOnce(opts)
    case 'antigravity':
      return runAgyOnce(opts)
  }
}

// ---------------------------------------------------------------------------
// The manager: dispatch records, execution contexts, results.
// ---------------------------------------------------------------------------

export class WorkerManager {
  /** Live runs, keyed `<botName>/<id>` — a record not here is not running. */
  private live = new Set<string>()
  /** The child process of each live run, so app quit can stop them. */
  private children = new Map<string, ChildProcess>()

  constructor(private listener: DispatchListener) {}

  private key(botName: string, id: string): string {
    return `${botName}/${id}`
  }

  private emit(record: DispatchRecord): void {
    this.listener(record.botName, toSummary(record))
  }

  /**
   * Dispatch a task to one of a bot's workers on one of its registered
   * projects. Validation throws synchronously (unknown worker/project,
   * empty task); the run itself proceeds in the background and reports
   * through the listener and the bot's journal.
   */
  dispatch(bot: BotDefinition, workerName: string, projectPath: string, task: string): DispatchSummary {
    const worker = bot.workers.find((candidate) => candidate.name === workerName)
    if (!worker) throw new Error(`Unknown worker: ${workerName}`)
    const project = bot.projects.find((candidate) => candidate.path === projectPath)
    if (!project) throw new Error(`Project is not registered for this bot: ${projectPath}`)
    const spec = task.trim()
    if (!spec) throw new Error('A task is required.')
    if (spec.length > TASK_MAX_LENGTH) {
      throw new Error(`Task is too long (up to ${TASK_MAX_LENGTH} characters).`)
    }
    const record: DispatchRecord = {
      id: newDispatchId(),
      botId: bot.id,
      botName: bot.name,
      workerName: worker.name,
      agent: worker.agent,
      account: worker.account,
      projectPath: project.path,
      projectName: project.name,
      placement: worker.placement,
      effectivePlacement: 'current',
      workdir: project.path,
      task: spec,
      status: 'running',
      createdAt: new Date().toISOString()
    }
    writeRecord(record)
    journalWorkerLine(bot.name, {
      role: 'worker',
      text: spec,
      dispatchId: record.id,
      workerStatus: 'running',
      at: record.createdAt
    })
    this.live.add(this.key(bot.name, record.id))
    this.emit(record)
    void this.run(bot, worker, record)
    return toSummary(record)
  }

  /** Prepare the execution context, run the worker, settle the record. */
  private async run(bot: BotDefinition, worker: WorkerDefinition, record: DispatchRecord): Promise<void> {
    try {
      const root = await gitRepoRoot(record.projectPath)
      if (root) {
        // Repository work always cuts a fresh worktree (DESIGN.md §7).
        // `current` cannot take effect for a repository; it resolves to
        // new-top-level, and the record keeps both the requested and
        // the effective placement.
        const child = worker.placement === 'new-child'
        const base = child
          ? join(botDir(bot.name), 'worktrees')
          : join(mantaHome(), 'worktrees', bot.id)
        mkdirSync(base, { recursive: true })
        const workdir = join(base, record.id)
        const branch = `manta/${bot.name}/${record.id}`
        await git(root, ['worktree', 'add', '-b', branch, workdir, 'HEAD'])
        record.workdir = workdir
        record.branch = branch
        record.repoRoot = root
        record.effectivePlacement = 'worktree'
        writeRecord(record)
        this.emit(record)
      }
      const text = await runWorkerOnce({
        agent: worker.agent,
        account: worker.account,
        model: worker.model,
        permissionMode: worker.permissionMode,
        cwd: record.workdir,
        task: record.task,
        onChild: (child) => {
          if (child) this.children.set(this.key(bot.name, record.id), child)
          else this.children.delete(this.key(bot.name, record.id))
        }
      })
      record.status = 'done'
      record.finishedAt = new Date().toISOString()
      const result = text.trim()
      if (result.length <= RESULT_INLINE_CAP) {
        record.result = result
      } else {
        const file = resultPath(bot.name, record.id)
        writeFileSync(file, result + '\n')
        record.resultFile = file
      }
      writeRecord(record)
      journalWorkerLine(bot.name, {
        role: 'worker',
        text:
          result.length <= RESULT_INLINE_CAP
            ? result
            : `結果が長いためファイルに保存されました: ${record.resultFile}`,
        dispatchId: record.id,
        workerStatus: 'done',
        at: record.finishedAt
      })
    } catch (err) {
      record.status = 'failed'
      record.finishedAt = new Date().toISOString()
      if (err instanceof WorkerFailure) {
        record.errorMessage = err.message
        record.failure = err.failure
      } else {
        record.errorMessage = err instanceof Error ? err.message : String(err)
        record.failure = { kind: 'unknown' }
      }
      writeRecord(record)
      journalWorkerLine(bot.name, {
        role: 'worker',
        text: record.errorMessage,
        dispatchId: record.id,
        workerStatus: 'failed',
        at: record.finishedAt
      })
    } finally {
      this.live.delete(this.key(bot.name, record.id))
      this.emit(record)
    }
  }

  /**
   * All of a bot's dispatch records, oldest first. A record still
   * marked `running` that this process is not running was interrupted
   * by an app restart: it is settled as failed, once, so the chat does
   * not show a worker running forever.
   */
  listDispatches(botName: string): DispatchSummary[] {
    const dir = dispatchesDir(botName)
    if (!existsSync(dir)) return []
    const records: DispatchRecord[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const record = readRecord(botName, entry.name.slice(0, -'.json'.length))
      if (!record) continue
      const owner = getBot(botName)
      const matches = record.botId
        ? owner !== null && record.botId === owner.id
        : record.botName === botName
      if (matches) records.push(record)
    }
    records.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    for (const record of records) {
      if (record.status === 'running' && !this.live.has(this.key(botName, record.id))) {
        record.status = 'failed'
        record.finishedAt = new Date().toISOString()
        record.errorMessage = 'アプリの再起動で中断されました。'
        record.failure = { kind: 'unknown' }
        writeRecord(record)
        journalWorkerLine(botName, {
          role: 'worker',
          text: record.errorMessage,
          dispatchId: record.id,
          workerStatus: 'failed',
          at: record.finishedAt
        })
        this.emit(record)
      }
    }
    return records.map(toSummary)
  }

  /**
   * Discard a dispatch's worktree: remove it and delete its branch.
   * The record stays (marked discarded) — the history of what ran is
   * the bot's either way. Never merges anything. A dispatch that ran
   * in place has no worktree to discard and is refused.
   */
  async discard(botName: string, id: string): Promise<DispatchSummary> {
    const record = readRecord(botName, id)
    if (!record) throw new Error(`Unknown dispatch: ${id}`)
    if (record.effectivePlacement !== 'worktree' || !record.repoRoot) {
      throw new Error('This dispatch ran in the project folder itself; there is no worktree to discard.')
    }
    if (record.discarded) return toSummary(record)
    if (this.live.has(this.key(botName, id))) {
      throw new Error('The worker is still running; wait for it to finish before discarding.')
    }
    try {
      await git(record.repoRoot, ['worktree', 'remove', '--force', record.workdir])
    } catch {
      // Already gone (removed by hand, or the repo moved): the branch
      // cleanup below still applies, and the discard still records.
    }
    if (record.branch) {
      try {
        await git(record.repoRoot, ['branch', '-D', record.branch])
      } catch {
        // A branch that is already gone needs nothing.
      }
    }
    record.discarded = true
    writeRecord(record)
    this.emit(record)
    return toSummary(record)
  }

  /** Kill live runs' process trees at app quit; records settle on next launch. */
  disposeAll(): void {
    for (const child of this.children.values()) killTree(child)
    this.children.clear()
    this.live.clear()
  }
}
