import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveAgentBinary, spawnPath } from './agents'
import { agentEnv, botDir, botWorkspaceDir, type BotDefinition } from './bots'

export type SessionEvent =
  | { type: 'text'; text: string }
  | { type: 'turn_end' }
  | { type: 'error'; message: string }
  | { type: 'exit' }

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
  dispose: () => void
}

/**
 * Claude Code runs as one long-lived process per bot, speaking stream-json.
 * The process cwd is the bot workspace and CLAUDE_CONFIG_DIR points at the
 * bot's own account folder, so sessions and login state stay per bot.
 */
class ClaudeSession implements BotSession {
  private child: ChildProcess | null = null
  private buffer = ''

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
      this.emit({ type: 'exit' })
    })
    this.child = child
    return child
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
      event?: { type?: string; delta?: { type?: string; text?: string } }
      is_error?: boolean
      result?: unknown
    }
    try {
      msg = JSON.parse(line) as typeof msg
    } catch {
      return
    }
    if (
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

  send(text: string): void {
    const child = this.ensure()
    if (!child) return
    const line =
      JSON.stringify({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text }] }
      }) + '\n'
    child.stdin?.write(line)
  }

  dispose(): void {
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

  disposeAll(): void {
    for (const session of this.sessions.values()) session.dispose()
    this.sessions.clear()
  }
}
