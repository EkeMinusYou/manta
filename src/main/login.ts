import { spawn, type ChildProcess } from 'node:child_process'
import { shell } from 'electron'
import { resolveAgentBinary, spawnPath } from './agents'
import { getLoginStatus, type LoginStatus } from './auth'
import { agentEnv, botWorkspaceDir, type AgentKind, type BotDefinition } from './bots'

export type LoginEvent =
  | { type: 'output'; text: string }
  | { type: 'url'; url: string }
  | { type: 'done'; ok: boolean; status: LoginStatus; message: string }

const LOGIN_ARGS: Record<AgentKind, string[]> = {
  'claude-code': ['auth', 'login'],
  codex: ['login']
}

const AGENT_LABEL: Record<AgentKind, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex'
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/g
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B\[[0-9;]*[A-Za-z]/g

function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '::1'
  } catch {
    return false
  }
}

/**
 * In-app login. The agent's own login command runs as a child process of
 * the main process, pinned to the bot's account folder (CLAUDE_CONFIG_DIR /
 * CODEX_HOME), and everything happens inside Manta — no Terminal window:
 *
 * - the CLI's output streams into the chat UI as it runs;
 * - the sign-in URL it prints is opened in the user's default browser (the
 *   OAuth step itself belongs to the browser, as it does in Orca);
 * - if the CLI asks for a pasted code, the user types it into the app and
 *   it is written to the process's stdin;
 * - when the process ends, the login state is re-judged from the credential
 *   files the CLI wrote into the bot's own account folder.
 *
 * Manta never sees or stores the credentials themselves: the CLI writes
 * them, Manta only watches for their arrival via getLoginStatus.
 */
export class LoginManager {
  private processes = new Map<string, ChildProcess>()
  private cancelled = new Set<string>()

  constructor(private emit: (botName: string, event: LoginEvent) => void) {}

  isRunning(botName: string): boolean {
    return this.processes.has(botName)
  }

  start(bot: BotDefinition): void {
    if (this.processes.has(bot.name)) return
    const binary = resolveAgentBinary(bot.agent)
    if (!binary) {
      this.emit(bot.name, {
        type: 'done',
        ok: false,
        status: getLoginStatus(bot.agent, bot.name),
        message: `${AGENT_LABEL[bot.agent]} was not found on this machine, so the login cannot start.`
      })
      return
    }
    this.cancelled.delete(bot.name)
    const proc = spawn(binary, LOGIN_ARGS[bot.agent], {
      cwd: botWorkspaceDir(bot.name),
      env: { ...process.env, PATH: spawnPath(), ...agentEnv(bot) },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.processes.set(bot.name, proc)

    const seenUrls = new Set<string>()
    let tail = ''
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString('utf8').replace(ANSI_RE, '')
      if (!text) return
      this.emit(bot.name, { type: 'output', text })
      // Keep a tail so a URL split across chunks is still found whole.
      tail = (tail + text).slice(-4096)
      for (const match of tail.matchAll(URL_RE)) {
        const url = match[0].replace(/[.,;]+$/, '')
        if (seenUrls.has(url)) continue
        seenUrls.add(url)
        this.emit(bot.name, { type: 'url', url })
        if (!isLocalUrl(url)) void shell.openExternal(url)
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)

    let settled = false
    const finish = (failureMessage: string): void => {
      if (settled) return
      settled = true
      this.processes.delete(bot.name)
      const status = getLoginStatus(bot.agent, bot.name)
      const wasCancelled = this.cancelled.delete(bot.name)
      this.emit(bot.name, {
        type: 'done',
        ok: status.loggedIn,
        status,
        message: status.loggedIn
          ? 'ログインできました。'
          : wasCancelled
            ? 'ログインをキャンセルしました。'
            : failureMessage
      })
    }
    proc.on('error', (error) => finish(`ログインを開始できませんでした: ${error.message}`))
    proc.on('close', (code) =>
      finish(
        code === 0
          ? 'ログインは完了しませんでした。もう一度お試しください。'
          : 'ログインが途中で終わりました。もう一度お試しください。'
      )
    )
  }

  /** Write a line (e.g. a pasted authorization code) to the login process. */
  sendInput(botName: string, text: string): void {
    this.processes.get(botName)?.stdin?.write(text + '\n')
  }

  cancel(botName: string): void {
    const proc = this.processes.get(botName)
    if (!proc) return
    this.cancelled.add(botName)
    proc.kill('SIGTERM')
    setTimeout(() => {
      if (this.processes.get(botName) === proc) proc.kill('SIGKILL')
    }, 3000).unref()
  }

  disposeAll(): void {
    for (const [name, proc] of this.processes) {
      this.cancelled.add(name)
      proc.kill('SIGTERM')
    }
    this.processes.clear()
  }
}
