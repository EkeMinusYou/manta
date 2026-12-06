import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveAgentBinary, spawnPath } from './agents'
import { agentEnv, botDir, botWorkspaceDir, type BotDefinition } from './bots'

export type ApprovalDecision = 'allow' | 'deny'

export type SessionEvent =
  | { type: 'text'; text: string }
  | { type: 'turn_end' }
  | { type: 'error'; message: string }
  | { type: 'exit' }
  | {
      type: 'approval_request'
      requestId: string
      toolName: string
      summary: string
      detail: string
    }
  | { type: 'approval_resolved'; requestId: string; decision: ApprovalDecision | 'dismissed' }

type Emit = (event: SessionEvent) => void
type Listener = (botName: string, event: SessionEvent) => void

function baseEnv(bot: BotDefinition): NodeJS.ProcessEnv {
  return { ...process.env, ...agentEnv(bot), PATH: spawnPath() }
}

/** The bot's persona/memory files, used as instructions for its agent. */
function botInstructions(bot: BotDefinition): string {
  const dir = botDir(bot.name)
  const parts: string[] = []
  for (const file of ['SOUL.md', 'MEMORY.md']) {
    const path = join(dir, file)
    if (existsSync(path)) {
      const body = readFileSync(path, 'utf8').trim()
      if (body) parts.push(body)
    }
  }
  return parts.join('\n\n')
}

interface BotSession {
  send: (text: string) => void
  /** Answer a pending tool-approval request, when the agent supports it. */
  respondApproval?: (requestId: string, decision: ApprovalDecision) => void
  dispose: () => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One-line description of what a tool call wants to do, for the prompt UI. */
function approvalSummary(
  toolName: string,
  input: Record<string, unknown>,
  description?: string
): string {
  if (description) return description
  const pick = (key: string): string | null =>
    typeof input[key] === 'string' ? (input[key] as string) : null
  switch (toolName) {
    case 'Bash':
      return pick('command') ?? toolName
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return pick('file_path') ?? toolName
    case 'Glob':
    case 'Grep':
      return pick('pattern') ?? toolName
    case 'WebFetch':
      return pick('url') ?? toolName
    case 'WebSearch':
      return pick('query') ?? toolName
    default:
      return toolName
  }
}

/** The full tool input as pretty JSON, capped so the prompt stays readable. */
function approvalDetail(input: Record<string, unknown>): string {
  const text = JSON.stringify(input, null, 2)
  return text.length > 2000 ? text.slice(0, 2000) + '\n…' : text
}

/**
 * Claude Code runs as one long-lived process per bot, speaking stream-json.
 * The process cwd is the bot workspace and CLAUDE_CONFIG_DIR points at the
 * folder of the account assigned to the bot, so login state stays with the
 * account and sessions stay per bot.
 */
class ClaudeSession implements BotSession {
  private child: ChildProcess | null = null
  private buffer = ''
  /** requestId → the tool input as received, echoed back as updatedInput on allow. */
  private pendingApprovals = new Map<string, Record<string, unknown>>()

  constructor(
    private bot: BotDefinition,
    private emit: Emit
  ) {}

  private ensure(): ChildProcess | null {
    if (this.child && !this.child.killed) return this.child
    const binary = resolveAgentBinary('claude-code')
    if (!binary) {
      this.emit({ type: 'error', message: 'Claude Code (claude) was not found on this machine.' })
      this.emit({ type: 'turn_end' })
      return null
    }
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      this.bot.permissionMode === 'full' ? 'bypassPermissions' : 'default'
    ]
    if (this.bot.permissionMode !== 'full') {
      // Without this flag the CLI never emits can_use_tool control requests:
      // tools that resolve to "ask" are auto-denied instead. With it, the
      // permission decision is delegated to this host over stdin/stdout.
      args.push('--permission-prompt-tool', 'stdio')
    }
    const instructions = botInstructions(this.bot)
    if (instructions) args.push('--append-system-prompt', instructions)

    const child = spawn(binary, args, {
      cwd: botWorkspaceDir(this.bot.name),
      env: baseEnv(this.bot)
    })
    child.stdout?.on('data', (chunk: Buffer) => this.onData(chunk))
    child.on('error', (err) => {
      this.emit({ type: 'error', message: String(err) })
      this.emit({ type: 'turn_end' })
    })
    child.on('exit', () => {
      if (this.child === child) this.child = null
      for (const requestId of this.pendingApprovals.keys()) {
        this.emit({ type: 'approval_resolved', requestId, decision: 'dismissed' })
      }
      this.pendingApprovals.clear()
      this.emit({ type: 'exit' })
    })
    this.child = child
    return child
  }

  private writeLine(value: unknown): void {
    this.child?.stdin?.write(JSON.stringify(value) + '\n')
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8')
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      if (line.trim()) this.handleLine(line)
      index = this.buffer.indexOf('\n')
    }
  }

  private handleLine(line: string): void {
    let msg: {
      type?: string
      request_id?: string
      request?: {
        subtype?: string
        tool_name?: string
        input?: unknown
        description?: string
      }
      event?: { type?: string; delta?: { type?: string; text?: string } }
      is_error?: boolean
      result?: unknown
    }
    try {
      msg = JSON.parse(line) as typeof msg
    } catch {
      return
    }
    if (msg.type === 'control_request') {
      this.handleControlRequest(msg.request_id, msg.request)
    } else if (msg.type === 'control_cancel_request') {
      // The CLI withdrew a request (e.g. the turn moved on): drop the prompt.
      if (typeof msg.request_id === 'string' && this.pendingApprovals.delete(msg.request_id)) {
        this.emit({ type: 'approval_resolved', requestId: msg.request_id, decision: 'dismissed' })
      }
    } else if (
      msg.type === 'stream_event' &&
      msg.event?.type === 'content_block_delta' &&
      msg.event.delta?.type === 'text_delta' &&
      typeof msg.event.delta.text === 'string'
    ) {
      this.emit({ type: 'text', text: msg.event.delta.text })
    } else if (msg.type === 'result') {
      if (msg.is_error) {
        this.emit({
          type: 'error',
          message: typeof msg.result === 'string' ? msg.result : 'The agent returned an error.'
        })
      }
      this.emit({ type: 'turn_end' })
    }
  }

  /**
   * The stream-json control protocol (Claude Code 2.1.x): the CLI sends
   * {"type":"control_request","request_id":…,"request":{"subtype":"can_use_tool",…}}
   * and blocks the tool call until the host answers with a control_response
   * echoing the same request_id. Every control request must be answered —
   * an unanswered one stalls the turn — so subtypes Manta does not handle
   * get an immediate error response instead of a prompt.
   */
  private handleControlRequest(
    requestId: string | undefined,
    request: { subtype?: string; tool_name?: string; input?: unknown; description?: string } | undefined
  ): void {
    if (typeof requestId !== 'string' || !requestId) return
    if (request?.subtype !== 'can_use_tool') {
      this.writeLine({
        type: 'control_response',
        response: {
          subtype: 'error',
          request_id: requestId,
          error: `Unsupported control request subtype: ${request?.subtype ?? 'unknown'}`
        }
      })
      return
    }
    const input = isRecord(request.input) ? request.input : {}
    this.pendingApprovals.set(requestId, input)
    const toolName =
      typeof request.tool_name === 'string' && request.tool_name ? request.tool_name : 'tool'
    this.emit({
      type: 'approval_request',
      requestId,
      toolName,
      summary: approvalSummary(
        toolName,
        input,
        typeof request.description === 'string' ? request.description : undefined
      ),
      detail: approvalDetail(input)
    })
  }

  /**
   * Answer a can_use_tool request. Allow must echo the tool input back as
   * updatedInput (the CLI rejects a bare {"behavior":"allow"}); deny must
   * carry a message, which becomes the tool's error result.
   */
  respondApproval(requestId: string, decision: ApprovalDecision): void {
    const input = this.pendingApprovals.get(requestId)
    if (input === undefined) return
    this.pendingApprovals.delete(requestId)
    this.writeLine({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: requestId,
        response:
          decision === 'allow'
            ? { behavior: 'allow', updatedInput: input }
            : { behavior: 'deny', message: 'The user declined this tool call.' }
      }
    })
    this.emit({ type: 'approval_resolved', requestId, decision })
  }

  send(text: string): void {
    const child = this.ensure()
    if (!child) return
    this.writeLine({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text }] }
    })
  }

  dispose(): void {
    this.pendingApprovals.clear()
    this.child?.kill()
    this.child = null
  }
}

/**
 * Codex runs one `codex exec` process per turn; the thread id from the first
 * turn is resumed on later turns. CODEX_HOME points at the bot's account
 * folder. The bot's instructions are mirrored into the workspace AGENTS.md,
 * which Codex reads on its own.
 */
/** A Codex turn that produces nothing for this long is treated as stalled. */
const CODEX_TURN_TIMEOUT_MS = 120_000

class CodexSession implements BotSession {
  private threadId: string | null = null
  private running: ChildProcess | null = null
  private buffer = ''
  private sawTurnEnd = false
  private timer: NodeJS.Timeout | null = null

  constructor(
    private bot: BotDefinition,
    private emit: Emit
  ) {}

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private killTree(child: ChildProcess): void {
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

  send(text: string): void {
    const binary = resolveAgentBinary('codex')
    if (!binary) {
      this.emit({ type: 'error', message: 'Codex (codex) was not found on this machine.' })
      this.emit({ type: 'turn_end' })
      return
    }
    const workspace = botWorkspaceDir(this.bot.name)
    const instructions = botInstructions(this.bot)
    if (instructions) {
      writeFileSync(join(workspace, 'AGENTS.md'), instructions + '\n')
    }

    const args = ['exec']
    if (this.threadId) args.push('resume', this.threadId)
    args.push('--json', '--skip-git-repo-check')
    if (this.bot.permissionMode === 'full') {
      args.push('--dangerously-bypass-approvals-and-sandbox')
    } else {
      args.push('--sandbox', 'workspace-write')
    }
    if (!this.threadId) args.push('-C', workspace)
    args.push(text)

    this.buffer = ''
    this.sawTurnEnd = false
    const child = spawn(binary, args, {
      cwd: workspace,
      env: baseEnv(this.bot),
      detached: true
    })
    this.running = child
    // An unauthenticated Codex can stall for minutes instead of failing, so a
    // turn gets a hard limit: kill the whole process tree and surface it.
    this.clearTimer()
    this.timer = setTimeout(() => {
      if (this.running === child && !this.sawTurnEnd) {
        this.sawTurnEnd = true
        this.killTree(child)
        this.emit({
          type: 'error',
          message:
            'Codex did not respond in time and the turn was stopped. ' +
            'If this bot has not been logged in to Codex yet, that is the likely cause.'
        })
        this.emit({ type: 'turn_end' })
      }
    }, CODEX_TURN_TIMEOUT_MS)
    child.stdout?.on('data', (chunk: Buffer) => this.onData(chunk))
    child.on('error', (err) => {
      this.clearTimer()
      this.emit({ type: 'error', message: String(err) })
      this.emit({ type: 'turn_end' })
    })
    child.on('exit', (code) => {
      this.clearTimer()
      if (this.running === child) this.running = null
      if (!this.sawTurnEnd) {
        if (code !== 0) {
          this.emit({ type: 'error', message: `Codex exited with code ${code ?? 'unknown'}.` })
        }
        this.emit({ type: 'turn_end' })
      }
    })
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8')
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      if (line.trim()) this.handleLine(line)
      index = this.buffer.indexOf('\n')
    }
  }

  private handleLine(line: string): void {
    let msg: {
      type?: string
      thread_id?: string
      item?: { type?: string; text?: string }
      message?: string
    }
    try {
      msg = JSON.parse(line) as typeof msg
    } catch {
      return
    }
    if (msg.type === 'thread.started' && typeof msg.thread_id === 'string') {
      this.threadId = msg.thread_id
    } else if (msg.type === 'item.completed' && msg.item?.type === 'agent_message') {
      if (typeof msg.item.text === 'string' && msg.item.text) {
        this.emit({ type: 'text', text: msg.item.text })
      }
    } else if (msg.type === 'turn.completed') {
      this.sawTurnEnd = true
      this.clearTimer()
      this.emit({ type: 'turn_end' })
    } else if (msg.type === 'error' && typeof msg.message === 'string') {
      this.emit({ type: 'error', message: msg.message })
    }
  }

  dispose(): void {
    this.clearTimer()
    if (this.running) this.killTree(this.running)
    this.running = null
  }
}

export class SessionManager {
  private sessions = new Map<string, BotSession>()

  constructor(private listener: Listener) {}

  send(bot: BotDefinition, text: string): void {
    let session = this.sessions.get(bot.name)
    if (!session) {
      const emit: Emit = (event) => this.listener(bot.name, event)
      session =
        bot.agent === 'claude-code' ? new ClaudeSession(bot, emit) : new CodexSession(bot, emit)
      this.sessions.set(bot.name, session)
    }
    session.send(text)
  }

  /**
   * Forward an approval decision to the bot's session. Only Claude Code
   * sessions implement it: Codex runs one `codex exec` per turn with
   * --sandbox workspace-write in ask mode and has no interactive approval
   * channel, so a decision for a Codex bot is a no-op by design.
   */
  respondApproval(bot: BotDefinition, requestId: string, decision: ApprovalDecision): void {
    this.sessions.get(bot.name)?.respondApproval?.(requestId, decision)
  }

  /**
   * Drop one bot's live session. Used when the bot's account changes: the
   * running agent still carries the old account's environment, so the next
   * message must respawn it against the new account.
   */
  disposeBot(botName: string): void {
    const session = this.sessions.get(botName)
    if (!session) return
    session.dispose()
    this.sessions.delete(botName)
  }

  disposeAll(): void {
    for (const session of this.sessions.values()) session.dispose()
    this.sessions.clear()
  }
}
