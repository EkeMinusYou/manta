import { spawn, type ChildProcess } from 'node:child_process'
import { shell } from 'electron'
import { accountDir, accountEnv } from './accounts'
import { resolveAgentBinary, spawnPath } from './agents'
import { getLoginStatus, type LoginStatus } from './auth'
import type { AgentKind, BotDefinition } from './bots'
import { PtySession } from './pty'

export type LoginEvent =
  | { type: 'output'; text: string }
  /** Raw terminal output (ANSI escapes intact) — Antigravity's PTY login only. */
  | { type: 'pty_output'; text: string }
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
  // agy has no login subcommand: launching it bare IS the sign-in flow.
  // It never reaches this table — start() routes antigravity to the
  // PTY path (startPty), because bare agy refuses to run without a
  // terminal (probed on the real machine 2026-12-06: bubbletea fails
  // with "could not open TTY: open /dev/tty"). The entry stays so the
  // record remains exhaustive.
  antigravity: []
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
 * (the pipe flow strips escapes up front; the PTY flow strips a shadow
 * copy — the terminal itself needs the raw bytes). A rolling tail keeps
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
 * Antigravity is the one exception to the pipe transport: bare `agy`
 * refuses to run without a terminal (bubbletea opens /dev/tty), so its
 * sign-in runs under a pseudo-terminal instead (see pty.ts and
 * startPty below). The renderer shows a real terminal for it; output,
 * URL surfacing, cancel, and the end-of-run status re-judgement behave
 * exactly as above.
 *
 * Manta never sees or stores the credentials themselves: the CLI writes
 * them, Manta only watches for their arrival via getLoginStatus. PTY
 * output is streamed to the renderer for display only — it is never
 * written to a file or a journal (a sign-in screen can show codes).
 */
export class LoginManager {
  private processes = new Map<string, ChildProcess>()
  private ptySessions = new Map<string, PtySession>()
  private cancelled = new Set<string>()

  constructor(private emit: (target: LoginTarget, event: LoginEvent) => void) {}

  isRunning(target: LoginTarget): boolean {
    const key = loginKey(target)
    return this.processes.has(key) || this.ptySessions.has(key)
  }

  start(target: LoginTarget): void {
    const key = loginKey(target)
    if (this.processes.has(key) || this.ptySessions.has(key)) return
    const binary = resolveAgentBinary(target.provider)
    if (!binary) {
      this.emit(target, {
        type: 'done',
        ok: false,
        status: getLoginStatus(target.provider, target.name),
        message: `${AGENT_LABEL[target.provider]} was not found on this machine, so the login cannot start.`
      })
      return
    }
    this.cancelled.delete(key)
    if (target.provider === 'antigravity') {
      this.startPty(target, binary)
      return
    }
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
      const status = getLoginStatus(target.provider, target.name)
      const wasCancelled = this.cancelled.delete(key)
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

  /**
   * Antigravity sign-in under a pseudo-terminal (see pty.ts for the
   * mechanism). Bare `agy` runs with HOME pinned to the account folder,
   * exactly like the pipe flow pins the other providers' config homes;
   * the only difference is the transport. Terminal output streams to
   * the renderer raw (`pty_output`); URL detection runs on an
   * ANSI-stripped shadow of the same stream, and the run settles —
   * status re-judged from the account folder — when the process exits.
   */
  private startPty(target: LoginTarget, binary: string): void {
    const key = loginKey(target)
    const scanner = new UrlScanner((url) => {
      this.emit(target, { type: 'url', url })
      if (!isLocalUrl(url)) void shell.openExternal(url)
    })
    let settled = false
    const finish = (failureMessage: string): void => {
      if (settled) return
      settled = true
      this.ptySessions.delete(key)
      const status = getLoginStatus(target.provider, target.name)
      const wasCancelled = this.cancelled.delete(key)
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
    }
    let session: PtySession
    try {
      session = PtySession.spawn(
        {
          command: binary,
          args: [],
          cwd: accountDir(target.provider, target.name),
          env: { ...process.env, PATH: spawnPath(), ...accountEnv(target.provider, target.name) },
          cols: 80,
          rows: 24
        },
        (text) => {
          this.emit(target, { type: 'pty_output', text })
          scanner.feed(text.replace(ANSI_RE, ''))
        },
        (info) => {
          finish(
            info.code === null
              ? `ログインを開始できませんでした: ${info.stderrTail.trim() || 'PTY の起動に失敗しました'}`
              : info.code === 0
                ? 'ログインは完了しませんでした。もう一度お試しください。'
                : 'ログインが途中で終わりました。もう一度お試しください。'
          )
        }
      )
    } catch (error) {
      finish(`ログインを開始できませんでした: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    this.ptySessions.set(key, session)
  }

  /** Shortcut: log in to the account the given bot is assigned to. */
  startForBot(bot: BotDefinition): void {
    this.start({ provider: bot.agent, name: bot.account })
  }

  /** Write a line (e.g. a pasted authorization code) to the login process. */
  sendInput(target: LoginTarget, text: string): void {
    this.processes.get(loginKey(target))?.stdin?.write(text + '\n')
  }

  /** Forward terminal input (keystrokes, pastes) to a PTY login, verbatim. */
  sendPtyInput(target: LoginTarget, data: string): void {
    this.ptySessions.get(loginKey(target))?.write(data)
  }

  /** Forward a terminal resize to a PTY login. */
  resizePty(target: LoginTarget, cols: number, rows: number): void {
    this.ptySessions.get(loginKey(target))?.resize(cols, rows)
  }

  cancel(target: LoginTarget): void {
    const key = loginKey(target)
    const session = this.ptySessions.get(key)
    if (session) {
      this.cancelled.add(key)
      session.kill()
      return
    }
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
    for (const [key, session] of this.ptySessions) {
      this.cancelled.add(key)
      session.kill()
    }
    this.ptySessions.clear()
  }
}
