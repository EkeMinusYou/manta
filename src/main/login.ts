import { spawn, type ChildProcess } from 'node:child_process'
import { shell } from 'electron'
import { accountDir, accountEnv } from './accounts'
import { resolveAgentBinary, spawnPath } from './agents'
import { getLoginStatus, type LoginStatus } from './auth'
import type { AgentKind, BotDefinition } from './bots'

export type LoginEvent =
  | { type: 'output'; text: string }
  | { type: 'url'; url: string }
  | { type: 'done'; ok: boolean; status: LoginStatus; message: string }

/**
 * A login run belongs to an account, not to a bot: accounts are first-class
 * and several bots may share one login. `name` is the account name and
 * `provider` its agent kind.
 */
export interface LoginTarget {
  provider: AgentKind
  name: string
}

export function loginKey(target: LoginTarget): string {
  return `${target.provider}/${target.name}`
}

const LOGIN_ARGS: Record<AgentKind, string[]> = {
  'claude-code': ['auth', 'login'],
  codex: ['login'],
  // agy's sign-in is its ACP entry point with --login: probed on the
  // real machine 2026-12-06, `agy acp --login` runs over pipes — it
  // prints the Google sign-in URL and accepts the pasted code on
  // stdin. (Bare `agy`, the TUI, still needs a TTY — bubbletea fails
  // with "could not open TTY: open /dev/tty" — but it is never used
  // for login.)
  antigravity: ['acp', '--login']
}

const AGENT_LABEL: Record<AgentKind, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity'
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
 * Finds sign-in URLs in a login run's output. Feed it ANSI-stripped text
 * (the pipe flow strips escapes up front). A rolling tail keeps
 * a URL that is split across chunks findable whole, and each URL is
 * reported once per run.
 */
class UrlScanner {
  private seen = new Set<string>()
  private tail = ''

  constructor(private onUrl: (url: string) => void) {}

  feed(text: string): void {
    this.tail = (this.tail + text).slice(-4096)
    for (const match of this.tail.matchAll(URL_RE)) {
      const url = match[0].replace(/[.,;]+$/, '')
      if (this.seen.has(url)) continue
      this.seen.add(url)
      this.onUrl(url)
    }
  }
}

/**
 * In-app login. The agent's own login command runs as a child process of
 * the main process, pinned to the account's folder (CLAUDE_CONFIG_DIR /
 * CODEX_HOME, or HOME itself for agy), and everything happens inside
 * Manta — no Terminal window:
 *
 * - the CLI's output streams into the UI as it runs;
 * - the sign-in URL it prints is opened in the user's default browser (the
 *   OAuth step itself belongs to the browser, as it does in Orca);
 * - if the CLI asks for a pasted code, the user types it into the app and
 *   it is written to the process's stdin;
 * - when the process ends, the login state is re-judged from the credential
 *   files the CLI wrote into the account's folder.
 *
 * All providers use this uniform pipe flow, Antigravity included: its
 * sign-in is `agy acp --login`, which — probed on the real machine
 * 2026-12-06 — runs over pipes, printing the Google sign-in URL and
 * accepting the pasted code on stdin. Bare `agy` (the TUI) still
 * needs a TTY, but it is never used for login.
 *
 * Manta never sees or stores the credentials themselves: the CLI writes
 * them, Manta only watches for their arrival via getLoginStatus.
 */
export class LoginManager {
  private processes = new Map<string, ChildProcess>()
  private cancelled = new Set<string>()

  constructor(private emit: (target: LoginTarget, event: LoginEvent) => void) {}

  isRunning(target: LoginTarget): boolean {
    const key = loginKey(target)
    return this.processes.has(key)
  }

  start(target: LoginTarget): void {
    const key = loginKey(target)
    if (this.processes.has(key)) return
    const binary = resolveAgentBinary(target.provider)
    if (!binary) {
      void getLoginStatus(target.provider, target.name).then((status) => {
        this.emit(target, {
          type: 'done',
          ok: false,
          status,
          message: `${AGENT_LABEL[target.provider]} was not found on this machine, so the login cannot start.`
        })
      })
      return
    }
    this.cancelled.delete(key)
    const proc = spawn(binary, LOGIN_ARGS[target.provider], {
      cwd: accountDir(target.provider, target.name),
      env: { ...process.env, PATH: spawnPath(), ...accountEnv(target.provider, target.name) },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.processes.set(key, proc)

    const scanner = new UrlScanner((url) => {
      this.emit(target, { type: 'url', url })
      if (!isLocalUrl(url)) void shell.openExternal(url)
    })
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString('utf8').replace(ANSI_RE, '')
      if (!text) return
      this.emit(target, { type: 'output', text })
      scanner.feed(text)
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)

    let settled = false
    const finish = (failureMessage: string): void => {
      if (settled) return
      settled = true
      this.processes.delete(key)
      const wasCancelled = this.cancelled.delete(key)
      // The re-judgement is async since the Claude judgement may probe
      // the Keychain; the 'done' event simply lands when it resolves.
      void getLoginStatus(target.provider, target.name).then((status) => {
        this.emit(target, {
          type: 'done',
          ok: status.loggedIn,
          status,
          message: status.loggedIn
            ? 'ログインできました。'
            : wasCancelled
              ? 'ログインをキャンセルしました。'
              : failureMessage
        })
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

  /** Shortcut: log in to the account the given bot is assigned to. */
  startForBot(bot: BotDefinition): void {
    this.start({ provider: bot.agent, name: bot.account })
  }

  /** Write a line (e.g. a pasted authorization code) to the login process. */
  sendInput(target: LoginTarget, text: string): void {
    this.processes.get(loginKey(target))?.stdin?.write(text + '\n')
  }

  cancel(target: LoginTarget): void {
    const key = loginKey(target)
    const proc = this.processes.get(key)
    if (!proc) return
    this.cancelled.add(key)
    proc.kill('SIGTERM')
    setTimeout(() => {
      if (this.processes.get(key) === proc) proc.kill('SIGKILL')
    }, 3000).unref()
  }

  disposeAll(): void {
    for (const [key, proc] of this.processes) {
      this.cancelled.add(key)
      proc.kill('SIGTERM')
    }
    this.processes.clear()
  }
}
