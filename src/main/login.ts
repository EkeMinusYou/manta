import { GO_SYSTEM } from '../shared/opencode-account'
import { goMissingMessage, goLoginCommand } from './opencode-go'
import { invalidateAccountModels } from './model-resolution'
import { t } from './i18n'
import { spawn, type ChildProcess } from 'node:child_process'
import { shell } from 'electron'
import { accountDir, accountEnv, goAccountHome, markAccountAuthenticated } from './accounts'
import { getAgyAuth } from './agy-auth'
import { ensureAgyKeychain } from './agy-keychain'
import { agyKeychainFailureMessage } from './agy-keychain-message'
import { resolveAgentBinary, spawnPath } from './agents'
import {
  findDuplicateAccount,
  getLoginStatus,
  loginAuthChanged,
  readCredentialSnapshot,
  type LoginStatus
} from './auth'
import type { AgentKind, BotDefinition } from './bots'
import { sliceTailAtCodeUnitLimit } from './text-slice'

// The settings probe also works before a bot or managed account exists.
// A successful check never sends a shell command to the renderer.
export async function checkGoLogin(name: string): Promise<{ status: LoginStatus; message: string }> {
  const status = await getLoginStatus('opencode-go', name)
  invalidateAccountModels('opencode-go', name)
  if (status.loggedIn) return { status, message: '' }
  const binary = resolveAgentBinary('opencode-go')
  return { status, message: binary ? goLoginCommand(goAccountHome(name), binary) : goMissingMessage() }
}

export type LoginEvent =
  | { type: 'output'; text: string }
  | { type: 'url'; url: string }
  | { type: 'userCode'; code: string }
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
  // Orca signs Claude in with the claudeai flow explicitly
  // (`claude auth login --claudeai`); a bare `auth login` can stop at
  // the flow-choice prompt the pipe flow cannot answer.
  'claude-code': ['auth', 'login', '--claudeai'],
  codex: ['login'],
  // agy's sign-in is its ACP entry point with --login: probed on the
  // real machine 2026-12-06, `agy acp --login` runs over pipes — it
  // prints the Google sign-in URL and accepts the pasted code on
  // stdin. (Bare `agy`, the TUI, still needs a TTY — bubbletea fails
  // with "could not open TTY: open /dev/tty" — but it is never used
  // for login.)
  'opencode-go': [],
  antigravity: ['acp', '--login']
}

const AGENT_LABEL: Record<AgentKind, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  'opencode-go': 'OpenCode Go',
  antigravity: 'Antigravity'
}

/**
 * How long a login flow may run before the manager ends it and judges
 * what it left behind (Orca's per-provider login deadlines: Codex
 * 180s, Claude 600s; agy's flow deadline is 300s). Exported as a
 * mutable record so tests can shrink a deadline instead of waiting
 * one out; production code never writes it.
 */
export const LOGIN_DEADLINE_MS: Record<AgentKind, number> = {
  'claude-code': 600_000,
  codex: 180_000,
  'opencode-go': 0,
  antigravity: 300_000
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/g
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B\[[0-9;]*[A-Za-z]/g

/**
 * The Codex marker line after which the real sign-in URL appears
 * (Orca's codex-login-auth-url.ts): output before it (docs links,
 * help text) is never treated as the sign-in URL.
 */
const CODEX_URL_MARKER = 'navigate to this url to authenticate:'

/**
 * Whether a URL printed by a login flow is that provider's sign-in
 * URL — the only kind the flow publishes as a {type:'url'} event and
 * opens in the browser. Every other URL stays in the output text,
 * where the owner can still read it. The validators are Orca's:
 *
 * - Codex: host `auth.openai.com` (over https).
 * - Claude (isClaudeLocalSignInLink): https on claude.com / claude.ai
 *   whose `redirect_uri` is an http URL on localhost / 127.0.0.1 —
 *   the shape of the CLI's local-callback authorize link.
 * - Antigravity (agyLoginLink): origin https://accounts.google.com,
 *   path /o/oauth2/auth or /o/oauth2/v2/auth, no credentials or
 *   fragment in the URL, exactly one `response_type=code`, exactly
 *   one `redirect_uri` equal to agy's OAuth callback, and a `state`
 *   of 1–512 non-space characters.
 */
export function isSignInUrl(provider: AgentKind, url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  switch (provider) {
    case 'codex':
      return parsed.protocol === 'https:' && parsed.hostname === 'auth.openai.com'
    case 'claude-code': {
      if (parsed.protocol !== 'https:') return false
      if (parsed.hostname !== 'claude.com' && parsed.hostname !== 'claude.ai') return false
      const redirect = parsed.searchParams.get('redirect_uri')
      if (!redirect) return false
      try {
        const target = new URL(redirect)
        return (
          target.protocol === 'http:' &&
          (target.hostname === 'localhost' || target.hostname === '127.0.0.1')
        )
      } catch {
        return false
      }
    }
    case 'opencode-go':
      return false
    case 'antigravity': {
      if (parsed.origin !== 'https://accounts.google.com') return false
      if (parsed.pathname !== '/o/oauth2/auth' && parsed.pathname !== '/o/oauth2/v2/auth') {
        return false
      }
      if (parsed.username || parsed.password || parsed.hash) return false
      const responseTypes = parsed.searchParams.getAll('response_type')
      if (responseTypes.length !== 1 || responseTypes[0] !== 'code') return false
      const redirects = parsed.searchParams.getAll('redirect_uri')
      if (redirects.length !== 1 || redirects[0] !== 'https://antigravity.google/oauth-callback') {
        return false
      }
      const states = parsed.searchParams.getAll('state')
      if (states.length !== 1) return false
      const state = states[0] ?? ''
      return state.length >= 1 && state.length <= 512 && !/\s/.test(state)
    }
  }
}

const CODEX_DEVICE_CODE_MARKER = 'one-time code'

/**
 * A Codex device-auth prompt in a login run's output (batch BN-3):
 * a port of Orca's parseCodexDeviceAuthPrompt
 * (main/codex-accounts/login/codex-device-auth-prompt.ts, MIT).
 * Wait for a complete OpenAI device link and a code following its
 * marker. Manta's adaptation: the pipe flow strips ANSI escapes
 * before this sees the text, so no second strip; the URL is
 * validated by this module's own isSignInUrl. The code counts as
 * complete only when trailing whitespace follows it in the stream.
 */
export function parseCodexDeviceAuthPrompt(
  output: string
): { url: string; userCode: string } | null {
  const markerIndex = output.toLowerCase().indexOf(CODEX_DEVICE_CODE_MARKER)
  if (markerIndex === -1) {
    return null
  }
  const url = [...output.slice(0, markerIndex).matchAll(/https:\/\/\S+/g)]
    .map((match) => match[0].replace(/[.,;]+$/, ''))
    .find((candidate) => isSignInUrl('codex', candidate))
  const afterMarkerLine = output.slice(markerIndex).replace(/^[^\n]*\n/, '')
  // Trailing whitespace proves the streamed code is complete.
  const code = /^\s*([A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+)\s/.exec(afterMarkerLine)
  if (!url || !code || afterMarkerLine === output.slice(markerIndex)) {
    return null
  }
  return { url: new URL(url).toString(), userCode: code[1] }
}

/**
 * Finds sign-in URLs in a login run's output. Feed it ANSI-stripped text
 * (the pipe flow strips escapes up front). A rolling tail keeps
 * a URL that is split across chunks findable whole; a match that
 * reaches the very end of the buffered text is held for the next
 * chunk, so a URL is never published truncated (Orca waits for the
 * trailing whitespace for the same reason). For Codex nothing is
 * published before the marker line. Each validated URL is reported
 * once per run.
 */
class UrlScanner {
  private seen = new Set<string>()
  private tail = ''
  private markerSeen: boolean

  constructor(
    private provider: AgentKind,
    private onUrl: (url: string) => void
  ) {
    this.markerSeen = provider !== 'codex'
  }

  feed(text: string): void {
    this.tail = sliceTailAtCodeUnitLimit(this.tail + text, 8192)
    if (!this.markerSeen) {
      if (!this.tail.includes(CODEX_URL_MARKER)) return
      this.markerSeen = true
    }
    for (const match of this.tail.matchAll(URL_RE)) {
      const end = (match.index ?? 0) + match[0].length
      if (end >= this.tail.length) continue
      const url = match[0].replace(/[.,;]+$/, '')
      if (this.seen.has(url)) continue
      if (!isSignInUrl(this.provider, url)) continue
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
 * - the sign-in URL it prints is validated (isSignInUrl) and opened in
 *   the user's default browser (the OAuth step itself belongs to the
 *   browser, as it does in Orca) — other URLs stay in the output text;
 * - if the CLI asks for a pasted code, the user types it into the app and
 *   it is written to the process's stdin;
 * - the flow is bounded by a per-provider deadline (LOGIN_DEADLINE_MS);
 *   when it expires the process is ended and whatever it left behind
 *   is judged like any other ending;
 * - when the process ends, completion is judged the way Orca judges
 *   it: the account's credential bytes are snapshotted before the
 *   flow starts and compared at the end (auth.ts) — the flow counts
 *   as completed only when the account is signed in AND the
 *   credential actually changed. A flow that ends with the same
 *   credential it started with did not sign anything in, whatever
 *   the CLI printed; when a store cannot be read at all, presence is
 *   the fallback judgement. A completed login is stamped on the
 *   account record (lastAuthenticatedAt), and when another account
 *   record of the same provider proves to hold the same login, the
 *   completion message says so — the records themselves are the
 *   owner's and are left alone.
 *
 * All providers use this uniform pipe flow, Antigravity included: its
 * sign-in is `agy acp --login`, which — probed on the real machine
 * 2026-12-06 — runs over pipes, printing the Google sign-in URL and
 * accepting the pasted code on stdin. Bare `agy` (the TUI) still
 * needs a TTY, but it is never used for login. An Antigravity start
 * additionally waits for the account's own login keychain to be
 * prepared (agy-keychain.ts, batch Z) before anything spawns: agy's
 * credential lives in the macOS Keychain, and the account folder it
 * resolves under has to hold one first.
 *
 * Manta never sees or stores the credentials themselves: the CLI writes
 * them, Manta only watches for their arrival via getLoginStatus, and
 * the snapshot bytes live in memory for the length of one flow.
 */
export class LoginManager {
  private processes = new Map<string, ChildProcess>()
  private cancelled = new Set<string>()
  /**
   * Runs whose sign-in URL is published but NOT opened in the
   * browser (batch BN-3): the "copy a sign-in link" flow starts a
   * run only to harvest its URL for the clipboard.
   */
  private linkOnly = new Set<string>()
  /**
   * Antigravity targets whose keychain preparation is still running
   * (batch Z): the login process spawns only once the account's own
   * keychain exists and is unlocked, so a start during preparation is
   * a duplicate, and a cancel during it is honored when it lands.
   */
  private preparing = new Set<string>()
  private disposed = false

  constructor(private emit: (target: LoginTarget, event: LoginEvent) => void) {}

  isRunning(target: LoginTarget): boolean {
    const key = loginKey(target)
    return this.processes.has(key) || this.preparing.has(key)
  }

  start(target: LoginTarget, options?: { linkOnly?: boolean }): void {
    const key = loginKey(target)
    if (this.processes.has(key) || this.preparing.has(key)) return
    if (target.provider === 'opencode-go') {
      void checkGoLogin(target.name).then(({ status, message }) => {
        if (this.disposed) return
        if (status.loggedIn && target.name !== GO_SYSTEM) markAccountAuthenticated(target.provider, target.name)
        this.emit(target, { type: 'done', ok: status.loggedIn, status, message })
      }).catch(() => {
        if (!this.disposed) this.emit(target, {
          type: 'done', ok: false, status: { loggedIn: false }, message: t('認証を確認できませんでした')
        })
      })
      return
    }
    if (options?.linkOnly) this.linkOnly.add(key)
    // An agy account on an alternative sign-in method (batch L, F9)
    // has no browser flow to run: the API key is pasted in the panel
    // (saved sealed), and Agent Platform reads this Mac's ADC file.
    // Starting the Google flow for such an account would sign it
    // into the wrong thing, so the manager answers immediately with
    // the method's own status and where its sign-in lives.
    if (target.provider === 'antigravity') {
      const method = getAgyAuth(target.name)
      if (method && method.method !== 'google') {
        void getLoginStatus(target.provider, target.name).then((status) => {
          this.emit(target, {
            type: 'done',
            ok: status.loggedIn,
            status,
            message:
              method.method === 'gemini-api-key'
                ? status.loggedIn
                  ? t('Gemini API キーでサインインしています。')
                  : t('Gemini API キーが保存されていません。下の欄に貼り付けて保存してください。')
                : status.loggedIn
                  ? t('Google Agent Platform（この Mac の ADC）でサインインしています。')
                  : t('この Mac に ADC（application_default_credentials.json）が見つかりません。gcloud auth application-default login で用意してください。')
          })
        })
        return
      }
    }
    const binary = resolveAgentBinary(target.provider)
    if (!binary) {
      void getLoginStatus(target.provider, target.name).then((status) => {
        this.emit(target, {
          type: 'done',
          ok: false,
          status,
          message: t('{value} がこの Mac に見つからないため、ログインを開始できません。', { value: AGENT_LABEL[target.provider] })
        })
      })
      return
    }
    // Antigravity only: the account's own login keychain must exist
    // and be unlocked before agy starts (agy-keychain.ts, batch Z).
    // Without it, agy's first credential save meets the system
    // "Keychain Not Found" dialog — the flow must fail here, in the
    // owner's language, instead of spawning into that.
    if (target.provider === 'antigravity') {
      this.preparing.add(key)
      void ensureAgyKeychain(target.name).then(
        () => {
          this.preparing.delete(key)
          if (this.disposed) return
          if (this.cancelled.delete(key)) {
            void getLoginStatus(target.provider, target.name).then((status) => {
              this.emit(target, {
                type: 'done',
                ok: false,
                status,
                message: t('ログインをキャンセルしました。')
              })
            })
            return
          }
          this.spawnLogin(target, binary)
        },
        (error) => {
          this.preparing.delete(key)
          this.cancelled.delete(key)
          if (this.disposed) return
          void getLoginStatus(target.provider, target.name).then((status) => {
            this.emit(target, {
              type: 'done',
              ok: false,
              status,
              // The refusal names the preparation step that failed
              // (batch AA): the panel renders this line persistently,
              // and "try again later" alone could not distinguish a
              // create failure from an unlock failure.
              message: agyKeychainFailureMessage(error)
            })
          })
        }
      )
      return
    }
    this.spawnLogin(target, binary)
  }

  /** Spawn the login process and wire its judgement (see the class comment). */
  private spawnLogin(target: LoginTarget, binary: string): void {
    const key = loginKey(target)
    this.cancelled.delete(key)
    // The credential snapshot is taken before the process starts
    // (Orca snapshots before spawn): the completion judgement at the
    // end compares against exactly what was there when the flow began.
    const beforeSnapshot = readCredentialSnapshot(target.provider, target.name)
    const proc = spawn(binary, LOGIN_ARGS[target.provider], {
      cwd: accountDir(target.provider, target.name),
      env: { ...process.env, PATH: spawnPath(), ...accountEnv(target.provider, target.name) },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.processes.set(key, proc)

    const scanner = new UrlScanner(target.provider, (url) => {
      this.emit(target, { type: 'url', url })
      if (!this.linkOnly.has(key)) void shell.openExternal(url)
    })
    // A device-auth prompt's user code is published once per run
    // (batch BN-3): the scan accumulates the run's output because
    // the marker, the URL and the code can span chunks.
    let deviceText = ''
    let deviceCodeSent = false
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString('utf8').replace(ANSI_RE, '')
      if (!text) return
      this.emit(target, { type: 'output', text })
      scanner.feed(text)
      if (target.provider === 'codex' && !deviceCodeSent) {
        deviceText = sliceTailAtCodeUnitLimit(deviceText + text, 8192)
        const prompt = parseCodexDeviceAuthPrompt(deviceText)
        if (prompt) {
          deviceCodeSent = true
          this.emit(target, { type: 'userCode', code: prompt.userCode })
        }
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)

    let settled = false
    let timedOut = false
    const deadline = setTimeout(() => {
      timedOut = true
      if (this.processes.get(key) === proc) {
        proc.kill('SIGTERM')
        setTimeout(() => {
          if (this.processes.get(key) === proc) proc.kill('SIGKILL')
        }, 3000).unref()
      }
    }, LOGIN_DEADLINE_MS[target.provider])
    deadline.unref()

    const finish = (failureMessage: string): void => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      this.processes.delete(key)
      this.linkOnly.delete(key)
      const wasCancelled = this.cancelled.delete(key)
      // The judgement is async (the Claude snapshot may probe the
      // Keychain); the 'done' event simply lands when it resolves.
      void (async () => {
        const [status, before, after] = await Promise.all([
          getLoginStatus(target.provider, target.name),
          beforeSnapshot,
          readCredentialSnapshot(target.provider, target.name)
        ])
        // Completion needs a readable change when both snapshots are
        // readable; when a store cannot be read at all, presence is
        // the fallback (see the class comment). Judgement priority:
        // completed first — a credential that changed before a cancel
        // or a deadline still counts (Orca likewise refuses to treat
        // a changed credential as cancelled) — then cancelled, then
        // the deadline, then the flow's own failure.
        const provable = before !== undefined && after !== undefined
        const changed = provable ? loginAuthChanged(before, after) : false
        const completed = status.loggedIn && (!provable || changed)
        if (completed) {
          markAccountAuthenticated(target.provider, target.name)
          const duplicate = await findDuplicateAccount(target.provider, target.name)
          this.emit(target, {
            type: 'done',
            ok: true,
            status,
            message: duplicate
              ? t('ログインできました。ただし、同じログインがアカウント「{duplicate}」にも登録されています。', { duplicate: duplicate })
              : t('ログインできました。')
          })
          return
        }
        const unchanged = status.loggedIn && provable && !changed
        this.emit(target, {
          type: 'done',
          ok: false,
          status,
          message: unchanged
            ? t('ログイン情報が前回から変わっていなかったため、ログインは完了していません。')
            : wasCancelled
              ? t('ログインをキャンセルしました。')
              : timedOut
                ? t('ログインが時間内に終わりませんでした。もう一度お試しください。')
                : failureMessage
        })
      })()
    }
    proc.on('error', (error) => finish(t('ログインを開始できませんでした: {message}', { message: error.message })))
    proc.on('close', (code) =>
      finish(
        code === 0
          ? t('ログインは完了しませんでした。もう一度お試しください。')
          : t('ログインが途中で終わりました。もう一度お試しください。')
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
    // A cancel during keychain preparation (batch Z) has no process
    // to kill yet: the flag alone is the instruction, and the
    // preparation's continuation honors it instead of spawning.
    if (!proc && !this.preparing.has(key)) return
    this.cancelled.add(key)
    if (!proc) return
    proc.kill('SIGTERM')
    setTimeout(() => {
      if (this.processes.get(key) === proc) proc.kill('SIGKILL')
    }, 3000).unref()
  }

  disposeAll(): void {
    this.disposed = true
    for (const key of this.preparing) this.cancelled.add(key)
    for (const [key, proc] of this.processes) {
      this.cancelled.add(key)
      proc.kill('SIGTERM')
    }
    this.processes.clear()
  }
}
