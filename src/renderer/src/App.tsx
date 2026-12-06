import { useCallback, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import type {
  AccountSummary,
  AgentKind,
  ApprovalDecision,
  BotSummary,
  DispatchSummary,
  FailureInfo,
  JournalMessage,
  LoginTarget,
  PermissionMode,
  PermissionRule,
  QuestionAnswers,
  QuestionPrompt,
  ScheduleInput,
  ScheduleSummary,
  ScheduleTrigger,
  WorkerPlacement
} from './types'

/** One row of the chat: a message bubble, or a tool call's activity row. */
type ChatItem =
  | {
      kind: 'message'
      role: 'user' | 'assistant' | 'system'
      text: string
      /** System lines for a failed turn: the classified failure, when any. */
      failure?: FailureInfo
      /** User lines fired by a schedule: the schedule's display name. */
      scheduleName?: string
    }
  | {
      kind: 'tool'
      id: string
      tool: string
      summary: string
      detail?: string
      state: 'running' | 'completed' | 'failed'
      open: boolean
    }
  | {
      /**
       * A worker dispatch card. The card's data lives in the dispatches
       * state (loaded from the main process's records and kept current
       * by worker events); the chat item only marks where in the
       * conversation the dispatch belongs.
       */
      kind: 'worker'
      dispatchId: string
    }

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

function systemItem(text: string): ChatItem {
  return { kind: 'message', role: 'system', text }
}

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']

/** A schedule's trigger as one human line (e.g. 毎日 09:00). */
function scheduleTriggerLabel(trigger: ScheduleTrigger): string {
  switch (trigger.kind) {
    case 'interval':
      return trigger.everyMinutes % 60 === 0
        ? `${trigger.everyMinutes / 60}時間ごと`
        : `${trigger.everyMinutes}分ごと`
    case 'daily':
      return `毎日 ${trigger.time}`
    case 'weekly':
      return `毎週${WEEKDAY_LABELS[trigger.dayOfWeek] ?? '?'}曜 ${trigger.time}`
    case 'once':
      return `${formatDateTime(trigger.at)} に1回`
  }
}

/** A run status as the settings list shows it. */
function scheduleStatusLabel(schedule: ScheduleSummary): string {
  switch (schedule.lastRunStatus) {
    case 'running':
      return '実行中'
    case 'done':
      return '完了'
    case 'failed':
      return '失敗'
    case 'skipped-paused':
      return '一時停止のためスキップ'
    case 'skipped-missed':
      return 'アプリ停止中に経過'
    default:
      return '未実行'
  }
}

/** An ISO timestamp in the reader's clock, with its date. */
function formatDateTime(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  return new Intl.DateTimeFormat('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(at)
}

/** A usage limit's reset in the reader's clock: the time alone today, else with its date. */
function formatResetAt(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const sameDay = at.toDateString() === new Date().toDateString()
  return new Intl.DateTimeFormat('ja-JP', sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }
  ).format(at)
}

/**
 * The kind-specific next step under a failed turn's system line
 * (BENCHMARK §2, audit G8). Guidance only: nothing here retries the
 * turn or switches the account — signing in again is the owner's click
 * on the button, and the account switch stays the header's manual
 * select, exactly as the copy says.
 */
function FailureGuidance(props: {
  failure: FailureInfo
  agent: AgentKind
  account: string
  loginActive: boolean
  onLogin: () => void
}): React.JSX.Element | null {
  const { failure } = props
  switch (failure.kind) {
    case 'not_authenticated':
      return (
        <div className="failure-guidance">
          <span>
            ログインが切れているようです。この Bot のアカウント（{props.account}）でログインし直してください。
          </span>
          <button
            className="header-button"
            onClick={props.onLogin}
            disabled={props.loginActive}
          >
            {props.loginActive ? 'ログイン中…' : 'ログインし直す'}
          </button>
        </div>
      )
    case 'usage_limit':
      return (
        <div className="failure-guidance">
          <span>
            利用上限に達しました。
            {failure.resetsAt
              ? `${formatResetAt(failure.resetsAt)} ごろリセットされます。リセット後にメッセージを送ると続けられます。`
              : 'リセット後にメッセージを送ると続けられます。'}
            急ぐ場合は、上のアカウント切替で別のアカウントに切り替えることもできます（自動では切り替わりません）。
          </span>
        </div>
      )
    case 'rate_limit':
      return (
        <div className="failure-guidance">
          <span>
            短時間にリクエストが集中し、レート制限にかかりました。少し待ってから送り直してください。
          </span>
        </div>
      )
    case 'cli_missing':
      return (
        <div className="failure-guidance">
          <span>
            {agentLabel(props.agent)} の CLI がこのマシンに見つかりません。インストールしてから送り直してください。
          </span>
        </div>
      )
    case 'crashed':
      return (
        <div className="failure-guidance">
          <span>エージェントのプロセスが異常終了しました。</span>
          {failure.detail && (
            <details className="failure-detail">
              <summary>最後の出力（stderr）</summary>
              <pre>{failure.detail}</pre>
            </details>
          )}
        </div>
      )
    default:
      return null
  }
}

function appendSystem(list: ChatItem[], text: string): ChatItem[] {
  return [...list, systemItem(text)]
}

/**
 * A turn that ends (or a process that exits) with a tool row still marked
 * running means the call's result never arrived; show it as failed rather
 * than spinning forever.
 */
function closeRunningTools(list: ChatItem[]): ChatItem[] {
  if (!list.some((item) => item.kind === 'tool' && item.state === 'running')) return list
  return list.map((item) =>
    item.kind === 'tool' && item.state === 'running' ? { ...item, state: 'failed' } : item
  )
}

interface PendingApproval {
  requestId: string
  toolName: string
  summary: string
  detail: string
  /** Scope label for the 常に許可 action, when the prompt offers one. */
  alwaysAllowLabel?: string
}

interface PendingQuestion {
  requestId: string
  questions: QuestionPrompt[]
}

/** One-line scope label for a stored always-allow rule. */
function permissionRuleLabel(rule: PermissionRule): string {
  return rule.ruleContent ? `${rule.toolName}: ${rule.ruleContent}` : `${rule.toolName}（全体）`
}

interface LoginRun {
  target: LoginTarget
  active: boolean
  output: string
  url: string | null
}

const NEW_ACCOUNT = '__new__'

function agentLabel(kind: AgentKind): string {
  switch (kind) {
    case 'claude-code':
      return 'Claude Code'
    case 'codex':
      return 'Codex'
    case 'antigravity':
      return 'Antigravity'
  }
}

function loginKeyOf(target: LoginTarget): string {
  return `${target.provider}/${target.name}`
}

// PTY login output (Antigravity) is high-frequency terminal data, so it
// bypasses React state entirely: chunks accumulate in a per-account
// buffer and flow straight to the mounted terminal component, which
// also replays the buffer when it (re)mounts — switching bots away and
// back keeps the sign-in screen. The buffer is a display convenience
// only; nothing is persisted anywhere.
const ptyBuffers = new Map<string, string>()
const ptyListeners = new Map<string, Set<(text: string) => void>>()
const PTY_BUFFER_CAP = 200_000

function feedPtyOutput(key: string, text: string): void {
  ptyBuffers.set(key, ((ptyBuffers.get(key) ?? '') + text).slice(-PTY_BUFFER_CAP))
  const listeners = ptyListeners.get(key)
  if (listeners) {
    for (const listener of [...listeners]) listener(text)
  }
}

function subscribePtyOutput(key: string, listener: (text: string) => void): () => void {
  let set = ptyListeners.get(key)
  if (!set) {
    set = new Set()
    ptyListeners.set(key, set)
  }
  set.add(listener)
  return () => {
    set.delete(listener)
  }
}

function clearPtyOutput(key: string): void {
  ptyBuffers.delete(key)
}

/**
 * The terminal view for Antigravity's PTY sign-in. xterm.js interprets
 * the TUI's escape sequences (the pipe providers' plain <pre> would show
 * them as garbage); keystrokes and pastes go back verbatim, resizes are
 * forwarded so the TUI redraws at the panel's real size, and links the
 * TUI paints are clickable (WebLinksAddon → window.open → the app's
 * external-open handler), with the panel's ブラウザを開く button as the
 * non-terminal alternative.
 */
function LoginTerminal(props: {
  target: LoginTarget
  onData: (target: LoginTarget, data: string) => void
  onResize: (target: LoginTarget, cols: number, rows: number) => void
}): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const propsRef = useRef(props)
  propsRef.current = props

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: 'Menlo, Consolas, "Liberation Mono", monospace',
      theme: { background: '#14161a', foreground: '#e6e6e6' }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        window.open(uri, '_blank')
      })
    )
    term.open(host)
    fit.fit()
    const target = propsRef.current.target
    const key = loginKeyOf(target)
    const buffered = ptyBuffers.get(key)
    if (buffered) term.write(buffered)
    const unsubscribe = subscribePtyOutput(key, (text) => term.write(text))
    const dataSub = term.onData((data) => propsRef.current.onData(propsRef.current.target, data))
    const resizeSub = term.onResize(({ cols, rows }) =>
      propsRef.current.onResize(propsRef.current.target, cols, rows)
    )
    // The session spawns at 80x24; report the fitted size once up front
    // (onResize also fires for every later fit).
    propsRef.current.onResize(target, term.cols, term.rows)
    const observer = new ResizeObserver(() => fit.fit())
    observer.observe(host)
    return () => {
      observer.disconnect()
      unsubscribe()
      dataSub.dispose()
      resizeSub.dispose()
      term.dispose()
    }
    // One terminal per mounted panel; the target never changes under a
    // mounted panel (panels are keyed by login target).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div className="login-terminal" ref={hostRef} />
}

function LoginPanel(props: {
  run: LoginRun
  code: string
  onCodeChange: (value: string) => void
  onSend: (target: LoginTarget) => void
  onCancel: (target: LoginTarget) => void
  onDismiss: (target: LoginTarget) => void
  onPtyData: (target: LoginTarget, data: string) => void
  onPtyResize: (target: LoginTarget, cols: number, rows: number) => void
}): React.JSX.Element {
  const { run } = props
  const target = run.target
  return (
    <div className="login-panel">
      <div className="login-panel-head">
        <span className="login-panel-title">
          {run.active
            ? `ログイン中（${agentLabel(target.provider)} / ${target.name}）… ブラウザでサインインしてください`
            : `ログインは終了しました（${agentLabel(target.provider)} / ${target.name}）`}
        </span>
        <span className="chat-header-spacer" />
        {run.active && run.url && (
          <a
            className="header-button login-open-link"
            href={run.url}
            target="_blank"
            rel="noreferrer"
          >
            ブラウザを開く
          </a>
        )}
        {run.active ? (
          <button className="header-button" onClick={() => props.onCancel(target)}>
            キャンセル
          </button>
        ) : (
          <button className="header-button" onClick={() => props.onDismiss(target)}>
            閉じる
          </button>
        )}
      </div>
      {target.provider === 'antigravity' ? (
        <LoginTerminal target={target} onData={props.onPtyData} onResize={props.onPtyResize} />
      ) : (
        run.output && <pre className="login-output">{run.output}</pre>
      )}
      {target.provider !== 'antigravity' && run.active && (
        <div className="login-input-row">
          <input
            value={props.code}
            onChange={(e) => props.onCodeChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                props.onSend(target)
              }
            }}
            placeholder="コードの入力を求められたら、ここに貼り付けて送信"
          />
          <button
            className="header-button"
            onClick={() => props.onSend(target)}
            disabled={!props.code.trim()}
          >
            送信
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Assistant replies render as Markdown (react-markdown + remark-gfm, the
 * same stack Orca uses). Raw HTML in the reply is never rendered as HTML
 * and link URLs go through react-markdown's protocol sanitization, so an
 * agent's output cannot inject markup into the window; links open
 * externally like the login panel's.
 */
function MarkdownMessage(props: { text: string }): React.JSX.Element {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          )
        }}
      >
        {props.text}
      </ReactMarkdown>
    </div>
  )
}

/**
 * An AskUserQuestion prompt: each question with its options as toggle
 * buttons (single- or multi-select per the payload) plus a free-text
 * field for an answer the options do not cover. Submitting sends the
 * answers keyed by question text; a question left untouched is skipped
 * (absent from the answers, the protocol's own convention), and
 * スキップ dismisses the whole prompt without answering.
 */
function QuestionPanel(props: {
  pending: PendingQuestion
  onAnswer: (requestId: string, answers: QuestionAnswers) => void
  onDismiss: (requestId: string) => void
}): React.JSX.Element {
  const { pending } = props
  const [selected, setSelected] = useState<Record<number, string[]>>({})
  const [texts, setTexts] = useState<Record<number, string>>({})

  const toggle = (index: number, question: QuestionPrompt, label: string): void => {
    setSelected((prev) => {
      const current = prev[index] ?? []
      const next = question.multiSelect
        ? current.includes(label)
          ? current.filter((value) => value !== label)
          : [...current, label]
        : current.includes(label)
          ? []
          : [label]
      return { ...prev, [index]: next }
    })
  }

  const answeredCount = pending.questions.filter(
    (question, index) =>
      (selected[index] ?? []).length > 0 || (texts[index] ?? '').trim() !== ''
  ).length

  const submit = (): void => {
    const answers: QuestionAnswers = {}
    pending.questions.forEach((question, index) => {
      const chosen = (selected[index] ?? []).filter((label) =>
        question.options.some((option) => option.label === label)
      )
      const other = (texts[index] ?? '').trim()
      if (question.multiSelect) {
        const values = [...chosen, ...(other ? [other] : [])]
        if (values.length > 0) answers[question.question] = values
      } else {
        const value = other || chosen[0]
        if (value) answers[question.question] = value
      }
    })
    if (Object.keys(answers).length === 0) {
      props.onDismiss(pending.requestId)
      return
    }
    props.onAnswer(pending.requestId, answers)
  }

  return (
    <div className="question-panel">
      <div className="approval-head">
        <span className="approval-title">エージェントからの質問</span>
        <span className="chat-header-spacer" />
        <button
          className="header-button"
          onClick={submit}
          disabled={answeredCount === 0}
        >
          回答を送信
        </button>
        <button
          className="header-button"
          onClick={() => props.onDismiss(pending.requestId)}
        >
          スキップ
        </button>
      </div>
      {pending.questions.map((question, index) => (
        <div key={index} className="question-block">
          <div className="question-text">
            {question.header && <span className="question-header">{question.header}</span>}
            {question.question}
            {question.multiSelect && <span className="question-multi">（複数選択可）</span>}
          </div>
          <div className="question-options">
            {question.options.map((option) => {
              const active = (selected[index] ?? []).includes(option.label)
              return (
                <button
                  key={option.label}
                  className={active ? 'question-option selected' : 'question-option'}
                  onClick={() => toggle(index, question, option.label)}
                  title={option.description}
                >
                  {option.label}
                  {option.description && (
                    <span className="question-option-desc">{option.description}</span>
                  )}
                </button>
              )
            })}
          </div>
          <input
            className="question-other"
            value={texts[index] ?? ''}
            onChange={(e) => setTexts((prev) => ({ ...prev, [index]: e.target.value }))}
            placeholder="その他の回答（自由入力）"
          />
        </div>
      ))}
    </div>
  )
}

/**
 * One tool call as a compact row: state mark, tool name, one-line summary.
 * The capped input/output sits behind the row's expand toggle.
 */
function ToolRow(props: { item: ToolItem; onToggle: () => void }): React.JSX.Element {
  const { item } = props
  const mark = item.state === 'running' ? '…' : item.state === 'failed' ? '✗' : '✓'
  return (
    <div className={`tool-row ${item.state}`}>
      <button className="tool-row-head" onClick={props.onToggle} disabled={!item.detail}>
        <span className="tool-state">{mark}</span>
        <span className="tool-name">{item.tool}</span>
        <span className="tool-summary">{item.summary}</span>
        {item.detail && <span className="tool-chevron">{item.open ? '▾' : '▸'}</span>}
      </button>
      {item.open && item.detail && <pre className="tool-detail">{item.detail}</pre>}
    </div>
  )
}

function placementLabel(placement: WorkerPlacement): string {
  switch (placement) {
    case 'current':
      return 'そのフォルダで実行'
    case 'new-child':
      return 'Bot ホーム配下にワークツリー'
    case 'new-top-level':
      return 'ワークツリー（ホスト管理）'
  }
}

/**
 * One worker dispatch as a card in the chat: who ran what where, its
 * status, and — when done — the worker's final output. A worktree
 * dispatch keeps its worktree until the owner discards it here.
 */
function WorkerCard(props: {
  dispatch: DispatchSummary
  onDiscard: (dispatchId: string) => void
}): React.JSX.Element {
  const { dispatch } = props
  const mark =
    dispatch.status === 'running' ? '…' : dispatch.status === 'failed' ? '✗' : '✓'
  const statusLabel =
    dispatch.status === 'running'
      ? '実行中'
      : dispatch.status === 'failed'
        ? '失敗'
        : '完了'
  return (
    <div className={`worker-card ${dispatch.status}`}>
      <div className="worker-card-head">
        <span className="tool-state">{mark}</span>
        <span className="worker-card-title">
          ワーカー「{dispatch.workerName}」 · {dispatch.projectName}
        </span>
        <span className="worker-card-status">{statusLabel}</span>
      </div>
      <div className="worker-card-task">{dispatch.task}</div>
      <div className="worker-card-meta">
        {agentLabel(dispatch.agent)} · アカウント {dispatch.account} · 作業場所{' '}
        {dispatch.workdir}
        {dispatch.branch ? ` · ブランチ ${dispatch.branch}` : ''}
        {dispatch.effectivePlacement === 'worktree' && dispatch.placement === 'current'
          ? ' · リポジトリのためワークツリーで実行'
          : ''}
      </div>
      {dispatch.status === 'done' && dispatch.resultText && (
        <div className="worker-card-result">
          <MarkdownMessage text={dispatch.resultText} />
          {dispatch.resultTruncated && dispatch.resultFile && (
            <div className="worker-card-note">
              結果が長いため省略されました。全文： {dispatch.resultFile}
            </div>
          )}
        </div>
      )}
      {dispatch.status === 'done' && !dispatch.resultText && (
        <div className="worker-card-note">（出力はありませんでした）</div>
      )}
      {dispatch.status === 'failed' && (
        <div className="worker-card-error">
          {dispatch.errorMessage ?? 'ワーカーが失敗しました。'}
          {dispatch.failure?.kind === 'not_authenticated' && (
            <div className="worker-card-note">
              ワーカーのアカウント（{dispatch.account}）が未ログインのようです。
              アカウント欄からログインしてください。
            </div>
          )}
        </div>
      )}
      {dispatch.effectivePlacement === 'worktree' && (
        <div className="worker-card-actions">
          {dispatch.discarded ? (
            <span className="worker-card-note">ワークツリーは破棄済みです</span>
          ) : (
            <button
              className="header-button"
              disabled={dispatch.status === 'running'}
              title="ワークツリーとブランチを削除します（変更は失われます）"
              onClick={() => props.onDiscard(dispatch.id)}
            >
              ワークツリーを破棄
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default function App(): React.JSX.Element {
  const [bots, setBots] = useState<BotSummary[]>([])
  const [accounts, setAccounts] = useState<AccountSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [agent, setAgent] = useState<AgentKind>('claude-code')
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('ask')
  const [purpose, setPurpose] = useState('')
  /** The per-bot settings surface (rename / model / pause / delete). */
  const [showSettings, setShowSettings] = useState(false)
  const [settingsName, setSettingsName] = useState('')
  const [settingsModel, setSettingsModel] = useState('')
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [accountChoice, setAccountChoice] = useState<string>(NEW_ACCOUNT)
  const [newAccountName, setNewAccountName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [showAccountForm, setShowAccountForm] = useState(false)
  const [accountName, setAccountName] = useState('')
  const [accountProvider, setAccountProvider] = useState<AgentKind>('claude-code')
  const [accountError, setAccountError] = useState<string | null>(null)
  const [messages, setMessages] = useState<Record<string, ChatItem[]>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  /** Send-queue snapshots from the main process, per bot. */
  const [queues, setQueues] = useState<Record<string, { items: string[]; held: boolean }>>(
    {}
  )
  const [loginRuns, setLoginRuns] = useState<Record<string, LoginRun>>({})
  const [loginCode, setLoginCode] = useState('')
  const [approvals, setApprovals] = useState<Record<string, PendingApproval[]>>({})
  const [questions, setQuestions] = useState<Record<string, PendingQuestion[]>>({})
  /** Stored always-allow rules per bot, for the rules bar. */
  const [rules, setRules] = useState<Record<string, PermissionRule[]>>({})
  /** Worker dispatch records per bot, for the chat's worker cards. */
  const [dispatches, setDispatches] = useState<Record<string, DispatchSummary[]>>({})
  /** The dispatch form (from the chat, to one of the bot's workers). */
  const [showDispatch, setShowDispatch] = useState(false)
  const [dispatchWorker, setDispatchWorker] = useState('')
  const [dispatchProject, setDispatchProject] = useState('')
  const [dispatchTask, setDispatchTask] = useState('')
  const [dispatchError, setDispatchError] = useState<string | null>(null)
  /** Schedules per bot, loaded from the main process like dispatches. */
  const [schedules, setSchedules] = useState<Record<string, ScheduleSummary[]>>({})
  /** The settings surface's schedule-add form state. */
  const [schedName, setSchedName] = useState('')
  const [schedPrompt, setSchedPrompt] = useState('')
  const [schedKind, setSchedKind] = useState<ScheduleTrigger['kind']>('daily')
  const [schedInterval, setSchedInterval] = useState('60')
  const [schedTime, setSchedTime] = useState('09:00')
  const [schedDay, setSchedDay] = useState('1')
  const [schedOnceAt, setSchedOnceAt] = useState('')
  /** The settings surface's project/worker editing state. */
  const [projectPath, setProjectPath] = useState('')
  const [workerName, setWorkerName] = useState('')
  const [workerAgent, setWorkerAgent] = useState<AgentKind>('claude-code')
  const [workerAccount, setWorkerAccount] = useState('')
  const [workerModel, setWorkerModel] = useState('')
  const [workerPermission, setWorkerPermission] = useState<PermissionMode>('ask')
  const [workerPlacement, setWorkerPlacement] = useState<WorkerPlacement>('new-top-level')
  const [draft, setDraft] = useState('')
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const botsRef = useRef<BotSummary[]>([])
  /** Bots whose persisted history has already been loaded into memory. */
  const historyLoadedRef = useRef<Set<string>>(new Set())

  const refresh = useCallback(async () => {
    const [botList, accountList] = await Promise.all([
      window.manta.listBots(),
      window.manta.listAccounts()
    ])
    botsRef.current = botList
    setBots(botList)
    setAccounts(accountList)
    // Keep the selection while its bot exists; after a deletion it falls
    // back to the first remaining bot instead of pointing at a ghost.
    setSelected((current) =>
      current && botList.some((bot) => bot.name === current)
        ? current
        : (botList[0]?.name ?? null)
    )
    // The stored always-allow rules, for the rules bar. A failed load
    // just leaves the bar showing what it already has.
    for (const bot of botList) {
      try {
        const botRules = await window.manta.getPermissionRules(bot.name)
        setRules((prev) => ({ ...prev, [bot.name]: botRules }))
      } catch {
        // Rules are a convenience display; the main process enforces them.
      }
    }
    // The bot's worker dispatch records, for the worker cards. Loaded
    // on every refresh (records change outside session events too —
    // e.g. a stale run settled at startup); live updates arrive as
    // worker events between refreshes.
    for (const bot of botList) {
      try {
        const list = await window.manta.listDispatches(bot.name)
        setDispatches((prev) => ({ ...prev, [bot.name]: list }))
      } catch {
        // Cards are a convenience display; the records are in main.
      }
    }
    // The bot's schedules, for the settings section. The scheduler
    // fires outside session events, so — like dispatches — the list is
    // loaded on refresh and kept current by schedule events.
    for (const bot of botList) {
      try {
        const list = await window.manta.listSchedules(bot.name)
        setSchedules((prev) => ({ ...prev, [bot.name]: list }))
      } catch {
        // The section is a convenience display; the records are in main.
      }
    }
    // Load each bot's persisted conversation once. A bot that already has
    // in-memory messages (a live session this run) is left alone: those
    // messages are in the journal too, and replacing them would duplicate.
    for (const bot of botList) {
      if (historyLoadedRef.current.has(bot.name)) continue
      historyLoadedRef.current.add(bot.name)
      try {
        const history: JournalMessage[] = await window.manta.getHistory(bot.name)
        if (history.length > 0) {
          setMessages((prev) => {
            if ((prev[bot.name] ?? []).length > 0) return prev
            const items: ChatItem[] = []
            const seenDispatches = new Set<string>()
            history.forEach((entry, index) => {
              if (entry.role === 'tool') {
                items.push({
                  kind: 'tool',
                  id: `history-${index}`,
                  tool: entry.toolName ?? 'tool',
                  summary: entry.text,
                  state: entry.failed ? 'failed' : 'completed',
                  open: false
                })
              } else if (entry.role === 'worker') {
                // All journal lines of one dispatch fold into a single
                // card at the dispatch's position; the card's state
                // comes from the dispatch record.
                if (entry.dispatchId) {
                  if (seenDispatches.has(entry.dispatchId)) return
                  seenDispatches.add(entry.dispatchId)
                  items.push({ kind: 'worker', dispatchId: entry.dispatchId })
                } else {
                  items.push({ kind: 'message', role: 'system', text: entry.text })
                }
              } else {
                items.push({
                  kind: 'message',
                  role: entry.role,
                  text: entry.text,
                  ...(entry.scheduleName ? { scheduleName: entry.scheduleName } : {}),
                  ...(entry.failureKind
                    ? {
                        failure: {
                          kind: entry.failureKind,
                          ...(entry.failureResetsAt
                            ? { resetsAt: entry.failureResetsAt }
                            : {})
                        }
                      }
                    : {})
                })
              }
            })
            return { ...prev, [bot.name]: items }
          })
        }
      } catch {
        // History is a convenience; a failed load just starts the chat empty.
        historyLoadedRef.current.delete(bot.name)
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const off = window.manta.onWorkerEvent(({ botName, dispatch }) => {
      setDispatches((prev) => {
        const list = prev[botName] ?? []
        const index = list.findIndex((entry) => entry.id === dispatch.id)
        const next =
          index >= 0
            ? list.map((entry) => (entry.id === dispatch.id ? dispatch : entry))
            : [...list, dispatch]
        return { ...prev, [botName]: next }
      })
      // The card joins the chat at the end (a dispatch is always "now"
      // live); restored conversations place it from the journal.
      setMessages((prev) => {
        const items = prev[botName] ?? []
        if (items.some((item) => item.kind === 'worker' && item.dispatchId === dispatch.id)) {
          return prev
        }
        return {
          ...prev,
          [botName]: [...items, { kind: 'worker', dispatchId: dispatch.id }]
        }
      })
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onScheduleEvent(({ botName, schedules: list }) => {
      setSchedules((prev) => ({ ...prev, [botName]: list }))
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onSessionEvent(({ botName, event }) => {
      if (event.type === 'user_message') {
        // A message was dispatched to the agent (at once, or from the
        // queue): draw its bubble now, with the assistant placeholder the
        // streaming text fills in — the chat shows what the agent saw.
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...(prev[botName] ?? []),
            {
              kind: 'message',
              role: 'user',
              text: event.text,
              ...(event.scheduleName ? { scheduleName: event.scheduleName } : {})
            },
            { kind: 'message', role: 'assistant', text: '' }
          ]
        }))
        setBusy((prev) => ({ ...prev, [botName]: true }))
      } else if (event.type === 'queue') {
        setQueues((prev) => ({
          ...prev,
          [botName]: { items: event.items, held: event.held }
        }))
      } else if (event.type === 'text') {
        setMessages((prev) => {
          const list = [...(prev[botName] ?? [])]
          const last = list[list.length - 1]
          if (last && last.kind === 'message' && last.role === 'assistant') {
            list[list.length - 1] = { ...last, text: last.text + event.text }
          } else {
            list.push({ kind: 'message', role: 'assistant', text: event.text })
          }
          return { ...prev, [botName]: list }
        })
      } else if (event.type === 'tool') {
        setMessages((prev) => {
          const list = prev[botName] ?? []
          if (event.phase === 'start') {
            if (list.some((item) => item.kind === 'tool' && item.id === event.id)) {
              return prev
            }
            return {
              ...prev,
              [botName]: [
                ...list,
                {
                  kind: 'tool',
                  id: event.id,
                  tool: event.tool,
                  summary: event.summary,
                  detail: event.detail,
                  state: 'running',
                  open: false
                }
              ]
            }
          }
          let found = false
          const next = list.map((item) => {
            if (item.kind !== 'tool' || item.id !== event.id) return item
            found = true
            return {
              ...item,
              state: event.failed ? ('failed' as const) : ('completed' as const),
              detail: event.detail ?? item.detail
            }
          })
          if (!found) {
            next.push({
              kind: 'tool',
              id: event.id,
              tool: event.tool,
              summary: event.summary,
              detail: event.detail,
              state: event.failed ? 'failed' : 'completed',
              open: false
            })
          }
          return { ...prev, [botName]: next }
        })
      } else if (event.type === 'error') {
        setMessages((prev) => ({
          ...prev,
          [botName]: [
            ...closeRunningTools(prev[botName] ?? []),
            {
              kind: 'message',
              role: 'system',
              text: event.message,
              ...(event.failure ? { failure: event.failure } : {})
            }
          ]
        }))
        setBusy((prev) => ({ ...prev, [botName]: false }))
      } else if (event.type === 'notice') {
        setMessages((prev) => ({
          ...prev,
          [botName]: appendSystem(prev[botName] ?? [], event.message)
        }))
      } else if (event.type === 'approval_request') {
        setApprovals((prev) => {
          const list = prev[botName] ?? []
          if (list.some((item) => item.requestId === event.requestId)) return prev
          return {
            ...prev,
            [botName]: [
              ...list,
              {
                requestId: event.requestId,
                toolName: event.toolName,
                summary: event.summary,
                detail: event.detail,
                alwaysAllowLabel: event.alwaysAllowLabel
              }
            ]
          }
        })
      } else if (event.type === 'approval_resolved') {
        setApprovals((prev) => ({
          ...prev,
          [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== event.requestId)
        }))
      } else if (event.type === 'question_request') {
        setQuestions((prev) => {
          const list = prev[botName] ?? []
          if (list.some((item) => item.requestId === event.requestId)) return prev
          return {
            ...prev,
            [botName]: [...list, { requestId: event.requestId, questions: event.questions }]
          }
        })
      } else if (event.type === 'question_resolved') {
        setQuestions((prev) => ({
          ...prev,
          [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== event.requestId)
        }))
      } else if (event.type === 'permission_rules') {
        setRules((prev) => ({ ...prev, [botName]: event.rules }))
      } else if (event.type === 'turn_end') {
        setBusy((prev) => ({ ...prev, [botName]: false }))
        setMessages((prev) => ({
          ...prev,
          [botName]: closeRunningTools(prev[botName] ?? [])
        }))
      } else if (event.type === 'exit') {
        setBusy((prev) => ({ ...prev, [botName]: false }))
        setApprovals((prev) => ({ ...prev, [botName]: [] }))
        setQuestions((prev) => ({ ...prev, [botName]: [] }))
        setMessages((prev) => ({
          ...prev,
          [botName]: closeRunningTools(prev[botName] ?? [])
        }))
      }
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onLoginEvent(({ account, event }) => {
      const key = loginKeyOf(account)
      if (event.type === 'pty_output') {
        // Terminal data goes straight to the terminal component; it
        // must not churn React state at keystroke/redraw rates.
        feedPtyOutput(key, event.text)
      } else if (event.type === 'output') {
        setLoginRuns((prev) => {
          const run = prev[key] ?? { target: account, active: true, output: '', url: null }
          return {
            ...prev,
            [key]: { ...run, active: true, output: (run.output + event.text).slice(-8000) }
          }
        })
      } else if (event.type === 'url') {
        setLoginRuns((prev) => {
          const run = prev[key] ?? { target: account, active: true, output: '', url: null }
          return { ...prev, [key]: { ...run, url: event.url } }
        })
      } else if (event.type === 'done') {
        setLoginRuns((prev) => {
          const run = prev[key] ?? { target: account, active: false, output: '', url: null }
          return { ...prev, [key]: { ...run, active: false } }
        })
        // The result message goes to every bot that uses this account.
        const users = botsRef.current.filter(
          (bot) => bot.agent === account.provider && bot.account === account.name
        )
        if (users.length > 0) {
          setMessages((prev) => {
            const next = { ...prev }
            for (const bot of users) {
              next[bot.name] = appendSystem(next[bot.name] ?? [], event.message)
            }
            return next
          })
        }
        if (event.ok) void refresh()
      }
    })
    return off
  }, [refresh])

  const current = bots.find((bot) => bot.name === selected) ?? null
  const currentMessages = current ? (messages[current.name] ?? []) : []
  const currentBusy = current ? (busy[current.name] ?? false) : false
  const currentTarget: LoginTarget | null = current
    ? { provider: current.agent, name: current.account }
    : null
  const currentLogin = currentTarget ? (loginRuns[loginKeyOf(currentTarget)] ?? null) : null
  const currentApprovals = current ? (approvals[current.name] ?? []) : []
  const currentQuestions = current ? (questions[current.name] ?? []) : []
  const currentRules = current ? (rules[current.name] ?? []) : []
  const currentQueue = current
    ? (queues[current.name] ?? { items: [], held: false })
    : { items: [], held: false }
  const currentAccounts = current ? accounts.filter((a) => a.provider === current.agent) : []
  const currentDispatches = current ? (dispatches[current.name] ?? []) : []
  const dispatchById = new Map(currentDispatches.map((entry) => [entry.id, entry]))
  const currentSchedules = current ? (schedules[current.name] ?? []) : []
  /** The dispatch form's effective choices (fall back to the first option). */
  const effectiveDispatchWorker =
    current && current.workers.some((worker) => worker.name === dispatchWorker)
      ? dispatchWorker
      : (current?.workers[0]?.name ?? '')
  const effectiveDispatchProject =
    current && current.projects.some((project) => project.path === dispatchProject)
      ? dispatchProject
      : (current?.defaultProject ?? current?.projects[0]?.path ?? '')
  /** Accounts the worker form's agent can use, and its effective choice. */
  const workerAccounts = accounts.filter((account) => account.provider === workerAgent)
  const effectiveWorkerAccount = workerAccounts.some(
    (account) => account.name === workerAccount
  )
    ? workerAccount
    : (workerAccounts[0]?.name ?? '')

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [currentMessages, currentBusy, currentDispatches])

  // Opening a first-run bot's chat sends its creation kickoff. The main
  // process guards every repeat (paused, busy, already answered, both
  // sends spent), so firing this when the selection settles is safe —
  // and switching back to a bot whose first kickoff went unanswered is
  // what gives it its one retry.
  const selectedFirstRun = current?.firstRun ?? false
  const selectedName = current?.name ?? null
  useEffect(() => {
    if (selectedName && selectedFirstRun) {
      void window.manta.kickoffBot(selectedName)
    }
  }, [selectedName, selectedFirstRun])

  // The settings surface edits the selected bot; switching bots closes
  // it and re-seeds its fields, so a half-typed rename never leaks
  // across bots.
  useEffect(() => {
    setShowSettings(false)
    setDeleteConfirm(false)
    setSettingsError(null)
    setSettingsName(current?.name ?? '')
    setSettingsModel(current?.model ?? '')
    // Only the bot's identity reseeds the form, not its other fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedName])

  const agentAccounts = accounts.filter((a) => a.provider === agent)
  const effectiveAccountChoice =
    accountChoice === NEW_ACCOUNT || agentAccounts.some((a) => a.name === accountChoice)
      ? accountChoice
      : (agentAccounts[0]?.name ?? NEW_ACCOUNT)
  const createAccountName =
    effectiveAccountChoice === NEW_ACCOUNT ? newAccountName.trim() : effectiveAccountChoice

  const handleCreate = async (): Promise<void> => {
    setError(null)
    try {
      const bot = await window.manta.createBot({
        name: name.trim(),
        agent,
        permissionMode,
        account: createAccountName,
        ...(purpose.trim() ? { purpose: purpose.trim() } : {})
      })
      setName('')
      setNewAccountName('')
      setPurpose('')
      setShowForm(false)
      await refresh()
      setSelected(bot.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCreateAccount = async (): Promise<void> => {
    setAccountError(null)
    try {
      await window.manta.createAccount({
        provider: accountProvider,
        name: accountName.trim()
      })
      setAccountName('')
      setShowAccountForm(false)
      await refresh()
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDeleteAccount = async (account: AccountSummary): Promise<void> => {
    setAccountError(null)
    try {
      await window.manta.deleteAccount({ provider: account.provider, name: account.name })
      await refresh()
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : String(err))
    }
  }

  const beginLoginRun = (target: LoginTarget): void => {
    clearPtyOutput(loginKeyOf(target))
    setLoginRuns((prev) => ({
      ...prev,
      [loginKeyOf(target)]: { target, active: true, output: '', url: null }
    }))
  }

  const failLoginRun = (target: LoginTarget, message: string): void => {
    setLoginRuns((prev) => {
      const run = prev[loginKeyOf(target)]
      if (!run) return prev
      return { ...prev, [loginKeyOf(target)]: { ...run, active: false } }
    })
    const users = botsRef.current.filter(
      (bot) => bot.agent === target.provider && bot.account === target.name
    )
    if (users.length > 0) {
      setMessages((prev) => {
        const next = { ...prev }
        for (const bot of users) {
          next[bot.name] = appendSystem(next[bot.name] ?? [], message)
        }
        return next
      })
    }
  }

  const handleLogin = async (): Promise<void> => {
    if (!current || !currentTarget) return
    beginLoginRun(currentTarget)
    try {
      await window.manta.startLogin(current.name)
    } catch (err) {
      failLoginRun(currentTarget, err instanceof Error ? err.message : String(err))
    }
  }

  const handleAccountLogin = async (account: AccountSummary): Promise<void> => {
    const target: LoginTarget = { provider: account.provider, name: account.name }
    beginLoginRun(target)
    try {
      await window.manta.startAccountLogin(target)
    } catch (err) {
      failLoginRun(target, err instanceof Error ? err.message : String(err))
    }
  }

  const handleLoginCancel = async (target: LoginTarget): Promise<void> => {
    await window.manta.cancelAccountLogin(target)
  }

  const handleLoginInput = async (target: LoginTarget): Promise<void> => {
    if (!loginCode.trim()) return
    const code = loginCode
    setLoginCode('')
    await window.manta.sendAccountLoginInput(target, code)
  }

  const handleLoginPtyData = (target: LoginTarget, data: string): void => {
    void window.manta.sendAccountLoginPtyInput(target, data)
  }

  const handleLoginPtyResize = (target: LoginTarget, cols: number, rows: number): void => {
    void window.manta.resizeAccountLoginPty(target, cols, rows)
  }

  const dismissLogin = (target: LoginTarget): void => {
    const key = loginKeyOf(target)
    clearPtyOutput(key)
    setLoginRuns((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const handleSetAccount = async (accountName: string): Promise<void> => {
    if (!current || accountName === current.account) return
    const botName = current.name
    try {
      await window.manta.setBotAccount(botName, accountName)
      await refresh()
    } catch (err) {
      setMessages((prev) => ({
        ...prev,
        [botName]: appendSystem(
          prev[botName] ?? [],
          err instanceof Error ? err.message : String(err)
        )
      }))
    }
  }

  const settingsFail = (err: unknown): void => {
    setSettingsError(err instanceof Error ? err.message : String(err))
  }

  const handleRename = async (): Promise<void> => {
    if (!current) return
    const oldName = current.name
    const newName = settingsName.trim()
    if (!newName || newName === oldName) return
    setSettingsError(null)
    try {
      await window.manta.renameBot(oldName, newName)
      // In-memory chat state is keyed by name; the journal moved with
      // the folder, so dropping the old key and letting the new name's
      // history load restores the same conversation.
      historyLoadedRef.current.delete(newName)
      setMessages((prev) => {
        const next = { ...prev }
        delete next[oldName]
        return next
      })
      setSelected(newName)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleSaveModel = async (): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotModel(current.name, settingsModel.trim() || null)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleTogglePaused = async (): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotPaused(current.name, !current.paused)
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleDeleteBot = async (): Promise<void> => {
    if (!current) return
    const botName = current.name
    setSettingsError(null)
    try {
      await window.manta.deleteBot(botName)
      setShowSettings(false)
      setDeleteConfirm(false)
      historyLoadedRef.current.delete(botName)
      setMessages((prev) => {
        const next = { ...prev }
        delete next[botName]
        return next
      })
      // refresh() moves the selection to a remaining bot.
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleApproval = async (
    requestId: string,
    decision: ApprovalDecision
  ): Promise<void> => {
    if (!current) return
    const botName = current.name
    // Remove the prompt right away; the approval_resolved event would also
    // remove it, and the main process ignores a decision for a request that
    // is no longer pending.
    setApprovals((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.respondApproval(botName, requestId, decision)
  }

  const handleAnswerQuestion = async (
    requestId: string,
    answers: QuestionAnswers
  ): Promise<void> => {
    if (!current) return
    const botName = current.name
    setQuestions((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.respondQuestion(botName, requestId, answers)
  }

  const handleDismissQuestion = async (requestId: string): Promise<void> => {
    if (!current) return
    const botName = current.name
    setQuestions((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== requestId)
    }))
    await window.manta.dismissQuestion(botName, requestId)
  }

  const handleRevokeRule = async (index: number): Promise<void> => {
    if (!current) return
    const botName = current.name
    try {
      const next = await window.manta.revokePermissionRule(botName, index)
      setRules((prev) => ({ ...prev, [botName]: next }))
    } catch {
      // The bar keeps showing the last known list; the store is unchanged.
    }
  }

  const handleAddProject = async (): Promise<void> => {
    if (!current || !projectPath.trim()) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        [
          ...current.projects.map((project) => ({ path: project.path, name: project.name })),
          { path: projectPath.trim() }
        ],
        current.defaultProject
      )
      setProjectPath('')
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleRemoveProject = async (path: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        current.projects
          .filter((project) => project.path !== path)
          .map((project) => ({ path: project.path, name: project.name })),
        current.defaultProject === path ? null : current.defaultProject
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleSetDefaultProject = async (path: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotProjects(
        current.name,
        current.projects.map((project) => ({ path: project.path, name: project.name })),
        path
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleAddWorker = async (): Promise<void> => {
    if (!current || !workerName.trim()) return
    if (!effectiveWorkerAccount) {
      setSettingsError('ワーカーに使うアカウントがありません。先にアカウントを作成してください。')
      return
    }
    setSettingsError(null)
    try {
      await window.manta.setBotWorkers(current.name, [
        ...current.workers,
        {
          name: workerName.trim(),
          agent: workerAgent,
          account: effectiveWorkerAccount,
          model: workerModel.trim() || null,
          permissionMode: workerPermission,
          placement: workerPlacement
        }
      ])
      setWorkerName('')
      setWorkerModel('')
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleRemoveWorker = async (workerName: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await window.manta.setBotWorkers(
        current.name,
        current.workers.filter((worker) => worker.name !== workerName)
      )
      await refresh()
    } catch (err) {
      settingsFail(err)
    }
  }

  /** Replace the current bot's schedules wholesale (the settings form's model). */
  const saveSchedules = async (next: ScheduleInput[]): Promise<void> => {
    if (!current) return
    const botName = current.name
    const saved = await window.manta.setSchedules(botName, next)
    setSchedules((prev) => ({ ...prev, [botName]: saved }))
  }

  const scheduleToInput = (schedule: ScheduleSummary): ScheduleInput => ({
    id: schedule.id,
    name: schedule.name,
    prompt: schedule.prompt,
    trigger: schedule.trigger,
    enabled: schedule.enabled
  })

  const handleAddSchedule = async (): Promise<void> => {
    if (!current || !schedName.trim() || !schedPrompt.trim()) return
    setSettingsError(null)
    let trigger: ScheduleTrigger
    if (schedKind === 'interval') {
      const every = Number(schedInterval)
      if (!Number.isInteger(every) || every < 1) {
        setSettingsError('間隔は1以上の整数（分）で指定してください。')
        return
      }
      trigger = { kind: 'interval', everyMinutes: every }
    } else if (schedKind === 'daily') {
      trigger = { kind: 'daily', time: schedTime }
    } else if (schedKind === 'weekly') {
      trigger = { kind: 'weekly', dayOfWeek: Number(schedDay), time: schedTime }
    } else {
      if (!schedOnceAt) {
        setSettingsError('一回限りの実行日時を指定してください。')
        return
      }
      trigger = { kind: 'once', at: new Date(schedOnceAt).toISOString() }
    }
    try {
      await saveSchedules([
        ...currentSchedules.map(scheduleToInput),
        { name: schedName.trim(), prompt: schedPrompt, trigger, enabled: true }
      ])
      setSchedName('')
      setSchedPrompt('')
      setSchedOnceAt('')
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleRemoveSchedule = async (id: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await saveSchedules(
        currentSchedules.filter((schedule) => schedule.id !== id).map(scheduleToInput)
      )
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleToggleSchedule = async (id: string): Promise<void> => {
    if (!current) return
    setSettingsError(null)
    try {
      await saveSchedules(
        currentSchedules.map((schedule) =>
          schedule.id === id
            ? { ...scheduleToInput(schedule), enabled: !schedule.enabled }
            : scheduleToInput(schedule)
        )
      )
    } catch (err) {
      settingsFail(err)
    }
  }

  const handleDispatch = async (): Promise<void> => {
    if (!current || !effectiveDispatchWorker || !effectiveDispatchProject) return
    if (!dispatchTask.trim()) return
    setDispatchError(null)
    try {
      await window.manta.dispatchWorker(
        current.name,
        effectiveDispatchWorker,
        effectiveDispatchProject,
        dispatchTask
      )
      setDispatchTask('')
      setShowDispatch(false)
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDiscardDispatch = async (dispatchId: string): Promise<void> => {
    if (!current) return
    try {
      await window.manta.discardDispatch(current.name, dispatchId)
    } catch {
      // The card keeps its last known state; the record is unchanged.
    }
  }

  const handleSend = async (): Promise<void> => {
    if (!current || !draft.trim()) return
    const botName = current.name
    const text = draft
    setDraft('')
    // No optimistic bubble: the main process answers with a user_message
    // event when the message is actually dispatched, or a queue event
    // when it waits behind the running turn.
    try {
      await window.manta.sendMessage(botName, text)
    } catch (err) {
      setMessages((prev) => ({
        ...prev,
        [botName]: appendSystem(
          prev[botName] ?? [],
          err instanceof Error ? err.message : String(err)
        )
      }))
    }
  }

  const handleStop = async (): Promise<void> => {
    if (!current) return
    await window.manta.stopTurn(current.name)
  }

  const handleRemoveQueued = async (index: number): Promise<void> => {
    if (!current) return
    await window.manta.removeQueued(current.name, index)
  }

  const handleReleaseQueue = async (): Promise<void> => {
    if (!current) return
    await window.manta.releaseQueue(current.name)
  }

  const toggleTool = (botName: string, id: string): void => {
    setMessages((prev) => ({
      ...prev,
      [botName]: (prev[botName] ?? []).map((item) =>
        item.kind === 'tool' && item.id === id ? { ...item, open: !item.open } : item
      )
    }))
  }

  const sidebarLoginRuns = Object.values(loginRuns).filter(
    (run) => !currentTarget || loginKeyOf(run.target) !== loginKeyOf(currentTarget)
  )

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-title">Manta</div>
        <div className="bot-list">
          {bots.map((bot) => (
            <button
              key={bot.name}
              className={bot.name === selected ? 'bot-item selected' : 'bot-item'}
              onClick={() => setSelected(bot.name)}
            >
              <span className="bot-name-row">
                <span
                  className={
                    bot.loginStatus.loggedIn ? 'login-dot on' : 'login-dot off'
                  }
                  title={bot.loginStatus.loggedIn ? 'ログイン済み' : '未ログイン'}
                />
                <span className="bot-name">{bot.name}</span>
              </span>
              <span className="bot-agent">
                {agentLabel(bot.agent)} · {bot.account} ·{' '}
                {bot.loginStatus.loggedIn ? 'ログイン済み' : '未ログイン'}
                {bot.paused ? ' · 一時停止中' : ''}
              </span>
              {bot.identity && (
                <span className="bot-agent">{bot.identity.email}</span>
              )}
            </button>
          ))}
          {bots.length === 0 && <div className="bot-list-empty">No bots yet</div>}
        </div>
        <button className="new-bot-button" onClick={() => setShowForm((v) => !v)}>
          + New bot
        </button>
        {showForm && (
          <div className="bot-form">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="bot-name"
              autoFocus
            />
            <select
              value={agent}
              onChange={(e) => {
                setAgent(e.target.value as AgentKind)
                setAccountChoice(NEW_ACCOUNT)
              }}
            >
              <option value="claude-code">Claude Code</option>
              <option value="codex">Codex</option>
              <option value="antigravity">Antigravity</option>
            </select>
            <select value={effectiveAccountChoice} onChange={(e) => setAccountChoice(e.target.value)}>
              {agentAccounts.map((account) => (
                <option key={account.name} value={account.name}>
                  アカウント：{account.name}
                  {account.loginStatus.loggedIn ? '（ログイン済み）' : '（未ログイン）'}
                </option>
              ))}
              <option value={NEW_ACCOUNT}>アカウント：新規作成…</option>
            </select>
            {effectiveAccountChoice === NEW_ACCOUNT && (
              <input
                value={newAccountName}
                onChange={(e) => setNewAccountName(e.target.value)}
                placeholder="new-account-name"
              />
            )}
            <select
              value={permissionMode}
              onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
            >
              <option value="ask">Ask for approval</option>
              <option value="full">Full access</option>
            </select>
            <textarea
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="目的（任意）：この Bot が何をするか一文で"
              rows={2}
            />
            {error && <div className="form-error">{error}</div>}
            <button
              onClick={() => void handleCreate()}
              disabled={!name.trim() || !createAccountName}
            >
              Create
            </button>
          </div>
        )}
        <div className="accounts-section">
          <div className="section-title">Accounts</div>
          <div className="account-list">
            {accounts.map((account) => {
              const target: LoginTarget = { provider: account.provider, name: account.name }
              const run = loginRuns[loginKeyOf(target)]
              return (
                <div key={loginKeyOf(target)} className="account-item">
                  <span
                    className={account.loginStatus.loggedIn ? 'login-dot on' : 'login-dot off'}
                    title={account.loginStatus.loggedIn ? 'ログイン済み' : '未ログイン'}
                  />
                  <span className="account-name">{account.name}</span>
                  <span className="account-provider">{agentLabel(account.provider)}</span>
                  {account.identity && (
                    <span className="account-identity">
                      {account.identity.email}
                      {account.identity.organizationName
                        ? ` · ${account.identity.organizationName}`
                        : ''}
                    </span>
                  )}
                  <button
                    className="header-button account-action"
                    onClick={() => void handleAccountLogin(account)}
                    disabled={run?.active ?? false}
                  >
                    {run?.active
                      ? 'ログイン中…'
                      : account.loginStatus.loggedIn
                        ? 'ログインし直す'
                        : 'ログインする'}
                  </button>
                  <button
                    className="account-delete"
                    title="アカウントを削除"
                    onClick={() => void handleDeleteAccount(account)}
                  >
                    ×
                  </button>
                </div>
              )
            })}
            {accounts.length === 0 && <div className="bot-list-empty">No accounts yet</div>}
          </div>
          <button className="new-bot-button" onClick={() => setShowAccountForm((v) => !v)}>
            + New account
          </button>
          {showAccountForm && (
            <div className="bot-form">
              <input
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                placeholder="account-name"
                autoFocus
              />
              <select
                value={accountProvider}
                onChange={(e) => setAccountProvider(e.target.value as AgentKind)}
              >
                <option value="claude-code">Claude Code</option>
                <option value="codex">Codex</option>
                <option value="antigravity">Antigravity</option>
              </select>
              {accountError && <div className="form-error">{accountError}</div>}
              <button
                onClick={() => void handleCreateAccount()}
                disabled={!accountName.trim()}
              >
                Add account
              </button>
            </div>
          )}
          {accountError && !showAccountForm && (
            <div className="form-error">{accountError}</div>
          )}
          {sidebarLoginRuns.map((run) => (
            <LoginPanel
              key={loginKeyOf(run.target)}
              run={run}
              code={loginCode}
              onCodeChange={setLoginCode}
              onSend={(target) => void handleLoginInput(target)}
              onCancel={(target) => void handleLoginCancel(target)}
              onDismiss={dismissLogin}
              onPtyData={handleLoginPtyData}
              onPtyResize={handleLoginPtyResize}
            />
          ))}
        </div>
      </aside>
      <main className="chat">
        {current ? (
          <>
            <div className="chat-header">
              <span className="chat-bot-name">{current.name}</span>
              <span className="chat-bot-meta">
                {agentLabel(current.agent)} ·{' '}
                {current.permissionMode === 'ask' ? 'Ask for approval' : 'Full access'}
                {current.model ? ` · ${current.model}` : ''}
                {current.paused ? ' · 一時停止中' : ''}
              </span>
              <select
                className="header-select"
                value={current.account}
                onChange={(e) => void handleSetAccount(e.target.value)}
                title="この Bot が使うアカウント"
              >
                {currentAccounts.map((account) => (
                  <option key={account.name} value={account.name}>
                    {account.name}
                  </option>
                ))}
                {!currentAccounts.some((a) => a.name === current.account) && (
                  <option value={current.account}>{current.account}</option>
                )}
              </select>
              <span className="chat-header-spacer" />
              {current.loginStatus.loggedIn ? (
                <>
                  <span className="login-state on">
                    ログイン済み
                    {current.identity ? `（${current.identity.email}）` : ''}
                  </span>
                  <button
                    className="header-button"
                    onClick={() => void handleLogin()}
                    disabled={currentLogin?.active ?? false}
                  >
                    {currentLogin?.active ? 'ログイン中…' : 'ログインし直す'}
                  </button>
                </>
              ) : (
                <>
                  <span className="login-state off">未ログイン</span>
                  <button
                    className="header-button"
                    onClick={() => void handleLogin()}
                    disabled={currentLogin?.active ?? false}
                  >
                    {currentLogin?.active ? 'ログイン中…' : 'ログインする'}
                  </button>
                </>
              )}
              <button
                className="header-button"
                onClick={() => void refresh()}
                title="ログイン状態を再確認する"
              >
                再確認
              </button>
              <button
                className="header-button"
                onClick={() => setShowSettings((v) => !v)}
                title="この Bot の設定"
              >
                設定
              </button>
              <button
                className="header-button"
                onClick={() => setShowDispatch((v) => !v)}
                title="この Bot のワーカーにプロジェクト作業を依頼する"
              >
                ワーカーに依頼
              </button>
            </div>
            {showSettings && (
              <div className="settings-panel">
                <div className="settings-row">
                  <span className="settings-label">名前</span>
                  <input
                    value={settingsName}
                    onChange={(e) => setSettingsName(e.target.value)}
                    placeholder="bot-name"
                  />
                  <button
                    className="header-button"
                    onClick={() => void handleRename()}
                    disabled={
                      !settingsName.trim() || settingsName.trim() === current.name
                    }
                  >
                    名前を変更
                  </button>
                </div>
                <div className="settings-row">
                  <span className="settings-label">モデル</span>
                  <input
                    value={settingsModel}
                    onChange={(e) => setSettingsModel(e.target.value)}
                    placeholder="デフォルト（エージェント標準）"
                  />
                  <button
                    className="header-button"
                    onClick={() => void handleSaveModel()}
                    disabled={settingsModel.trim() === (current.model ?? '')}
                  >
                    保存
                  </button>
                </div>
                <div className="settings-note">
                  モデルは次にエージェントを起動するときから適用されます（空欄でデフォルト）。
                </div>
                <div className="settings-row">
                  <span className="settings-label">一時停止</span>
                  <span className="settings-state">
                    {current.paused ? '一時停止中（送信は拒否されます）' : '稼働中'}
                  </span>
                  <span className="chat-header-spacer" />
                  <button
                    className="header-button"
                    onClick={() => void handleTogglePaused()}
                  >
                    {current.paused ? '再開する' : '一時停止する'}
                  </button>
                </div>
                <div className="settings-section">プロジェクト</div>
                {current.projects.map((project) => (
                  <div key={project.path} className="settings-row">
                    <span className="settings-label">{project.name}</span>
                    <span className="settings-state">
                      {project.kind === 'git' ? 'Git' : 'フォルダ'} · {project.path}
                      {current.defaultProject === project.path ? ' · 既定' : ''}
                    </span>
                    <span className="chat-header-spacer" />
                    {current.defaultProject !== project.path && (
                      <button
                        className="header-button"
                        onClick={() => void handleSetDefaultProject(project.path)}
                      >
                        既定にする
                      </button>
                    )}
                    <button
                      className="header-button"
                      onClick={() => void handleRemoveProject(project.path)}
                    >
                      削除
                    </button>
                  </div>
                ))}
                <div className="settings-row">
                  <span className="settings-label">追加</span>
                  <input
                    value={projectPath}
                    onChange={(e) => setProjectPath(e.target.value)}
                    placeholder="/Users/you/src/project"
                  />
                  <button
                    className="header-button"
                    onClick={() => void handleAddProject()}
                    disabled={!projectPath.trim()}
                  >
                    プロジェクトを追加
                  </button>
                </div>
                <div className="settings-section">ワーカー</div>
                {current.workers.map((worker) => (
                  <div key={worker.name} className="settings-row">
                    <span className="settings-label">{worker.name}</span>
                    <span className="settings-state">
                      {agentLabel(worker.agent)} · {worker.account} ·{' '}
                      {worker.permissionMode === 'full' ? 'Full access' : 'Ask'} ·{' '}
                      {placementLabel(worker.placement)}
                      {worker.model ? ` · ${worker.model}` : ''}
                    </span>
                    <span className="chat-header-spacer" />
                    <button
                      className="header-button"
                      onClick={() => void handleRemoveWorker(worker.name)}
                    >
                      削除
                    </button>
                  </div>
                ))}
                <div className="settings-row">
                  <span className="settings-label">追加</span>
                  <input
                    value={workerName}
                    onChange={(e) => setWorkerName(e.target.value)}
                    placeholder="worker-name"
                  />
                  <select
                    value={workerAgent}
                    onChange={(e) => setWorkerAgent(e.target.value as AgentKind)}
                  >
                    <option value="claude-code">Claude Code</option>
                    <option value="codex">Codex</option>
                    <option value="antigravity">Antigravity</option>
                  </select>
                  <select
                    value={effectiveWorkerAccount}
                    onChange={(e) => setWorkerAccount(e.target.value)}
                  >
                    {workerAccounts.map((account) => (
                      <option key={account.name} value={account.name}>
                        {account.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="settings-row">
                  <span className="settings-label" />
                  <input
                    value={workerModel}
                    onChange={(e) => setWorkerModel(e.target.value)}
                    placeholder="モデル（任意）"
                  />
                  <select
                    value={workerPermission}
                    onChange={(e) => setWorkerPermission(e.target.value as PermissionMode)}
                  >
                    <option value="ask">Ask（無人時は自動拒否）</option>
                    <option value="full">Full access</option>
                  </select>
                  <select
                    value={workerPlacement}
                    onChange={(e) => setWorkerPlacement(e.target.value as WorkerPlacement)}
                  >
                    <option value="new-top-level">ワークツリー（ホスト管理）</option>
                    <option value="new-child">Bot ホーム配下にワークツリー</option>
                    <option value="current">そのフォルダで実行</option>
                  </select>
                  <button
                    className="header-button"
                    onClick={() => void handleAddWorker()}
                    disabled={!workerName.trim() || !effectiveWorkerAccount}
                  >
                    ワーカーを追加
                  </button>
                </div>
                <div className="settings-note">
                  ワーカーは Bot と別のエージェント・アカウントで動けます。Git
                  リポジトリでは常に新しいワークツリーで作業し、フォルダではそのまま作業します。
                </div>
                <div className="settings-section">スケジュール</div>
                {currentSchedules.map((schedule) => (
                  <div key={schedule.id} className="settings-row">
                    <span className="settings-label">{schedule.name}</span>
                    <span className="settings-state">
                      {scheduleTriggerLabel(schedule.trigger)} ·{' '}
                      {schedule.enabled ? '有効' : '無効'}
                      {' · '}前回：
                      {schedule.lastRunAt
                        ? `${formatDateTime(schedule.lastRunAt)}（${scheduleStatusLabel(schedule)}）`
                        : '未実行'}
                      {' · '}次回：
                      {schedule.enabled && schedule.nextRunAt
                        ? formatDateTime(schedule.nextRunAt)
                        : '—'}
                    </span>
                    <span className="chat-header-spacer" />
                    <button
                      className="header-button"
                      onClick={() => void handleToggleSchedule(schedule.id)}
                    >
                      {schedule.enabled ? '無効にする' : '有効にする'}
                    </button>
                    <button
                      className="header-button"
                      onClick={() => void handleRemoveSchedule(schedule.id)}
                    >
                      削除
                    </button>
                  </div>
                ))}
                {currentSchedules.map((schedule) => (
                  <div key={`prompt-${schedule.id}`} className="settings-note">
                    {schedule.name}：{schedule.prompt}
                  </div>
                ))}
                <div className="settings-row">
                  <span className="settings-label">追加</span>
                  <input
                    value={schedName}
                    onChange={(e) => setSchedName(e.target.value)}
                    placeholder="schedule-name"
                  />
                  <select
                    value={schedKind}
                    onChange={(e) => setSchedKind(e.target.value as ScheduleTrigger['kind'])}
                  >
                    <option value="interval">間隔</option>
                    <option value="daily">毎日</option>
                    <option value="weekly">毎週</option>
                    <option value="once">一回限り</option>
                  </select>
                  {schedKind === 'interval' && (
                    <>
                      <input
                        value={schedInterval}
                        onChange={(e) => setSchedInterval(e.target.value)}
                        placeholder="分"
                        inputMode="numeric"
                      />
                      <span className="settings-state">分ごと</span>
                    </>
                  )}
                  {(schedKind === 'daily' || schedKind === 'weekly') && (
                    <input
                      type="time"
                      value={schedTime}
                      onChange={(e) => setSchedTime(e.target.value)}
                    />
                  )}
                  {schedKind === 'weekly' && (
                    <select
                      value={schedDay}
                      onChange={(e) => setSchedDay(e.target.value)}
                    >
                      {WEEKDAY_LABELS.map((label, day) => (
                        <option key={day} value={day}>
                          {label}曜
                        </option>
                      ))}
                    </select>
                  )}
                  {schedKind === 'once' && (
                    <input
                      type="datetime-local"
                      value={schedOnceAt}
                      onChange={(e) => setSchedOnceAt(e.target.value)}
                    />
                  )}
                </div>
                <div className="settings-row">
                  <span className="settings-label" />
                  <input
                    value={schedPrompt}
                    onChange={(e) => setSchedPrompt(e.target.value)}
                    placeholder="実行するプロンプト"
                  />
                  <button
                    className="header-button"
                    onClick={() => void handleAddSchedule()}
                    disabled={!schedName.trim() || !schedPrompt.trim()}
                  >
                    スケジュールを追加
                  </button>
                </div>
                <div className="settings-note">
                  スケジュールの時刻になると、その Bot
                  のチャットにプロンプトが送られます。実行中は通常の送信と同じくキューに入り、一時停止中の
                  Bot では実行されずスキップが記録されます。アプリを閉じていた間の分は取り戻さず、次回から再開します。
                </div>
                <div className="settings-row">
                  <span className="settings-label">削除</span>
                  {!deleteConfirm ? (
                    <button
                      className="header-button danger"
                      onClick={() => setDeleteConfirm(true)}
                    >
                      Bot を削除
                    </button>
                  ) : (
                    <>
                      <span className="settings-state">
                        フォルダは Manta の trash
                        へ移動し、一覧から消えます。アカウントは削除されません。
                      </span>
                      <button
                        className="header-button danger"
                        onClick={() => void handleDeleteBot()}
                      >
                        本当に削除する
                      </button>
                      <button
                        className="header-button"
                        onClick={() => setDeleteConfirm(false)}
                      >
                        やめる
                      </button>
                    </>
                  )}
                </div>
                {settingsError && <div className="form-error">{settingsError}</div>}
              </div>
            )}
            <div className="messages">
              {currentMessages.length === 0 && (
                <div className="chat-empty">
                  <p>Say something to {current.name}.</p>
                  <p className="chat-empty-sub">
                    The agent runs in this bot&apos;s own folder, with the account
                    assigned to it.
                  </p>
                </div>
              )}
              {currentMessages.map((item, index) =>
                item.kind === 'tool' ? (
                  <ToolRow
                    key={item.id}
                    item={item}
                    onToggle={() => current && toggleTool(current.name, item.id)}
                  />
                ) : item.kind === 'worker' ? (
                  dispatchById.get(item.dispatchId) ? (
                    <WorkerCard
                      key={`worker-${item.dispatchId}`}
                      dispatch={dispatchById.get(item.dispatchId)!}
                      onDiscard={(dispatchId) => void handleDiscardDispatch(dispatchId)}
                    />
                  ) : (
                    <div key={`worker-${item.dispatchId}`} className="worker-card">
                      <div className="worker-card-task">ワーカーの記録を読み込んでいます…</div>
                    </div>
                  )
                ) : (
                  <div key={index} className={`message ${item.role}`}>
                    {item.scheduleName && (
                      <div className="message-schedule">
                        スケジュール「{item.scheduleName}」
                      </div>
                    )}
                    {item.role === 'assistant' && item.text ? (
                      <MarkdownMessage text={item.text} />
                    ) : (
                      item.text || (item.role === 'assistant' && currentBusy ? '…' : '')
                    )}
                    {item.role === 'system' && item.failure && current && (
                      <FailureGuidance
                        failure={item.failure}
                        agent={current.agent}
                        account={current.account}
                        loginActive={currentLogin?.active ?? false}
                        onLogin={() => void handleLogin()}
                      />
                    )}
                  </div>
                )
              )}
              <div ref={messagesEndRef} />
            </div>
            {currentRules.length > 0 && (
              <div className="rules-bar">
                <span className="rules-label">常に許可</span>
                {currentRules.map((rule, index) => (
                  <span key={index} className="rule-chip">
                    <span className="rule-text">{permissionRuleLabel(rule)}</span>
                    <button
                      className="rule-revoke"
                      title="このルールを取り消す"
                      onClick={() => void handleRevokeRule(index)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {currentApprovals.map((approval) => (
              <div key={approval.requestId} className="approval-panel">
                <div className="approval-head">
                  <span className="approval-title">
                    ツールの使用許可：{approval.toolName}
                  </span>
                  <span className="chat-header-spacer" />
                  <button
                    className="header-button"
                    onClick={() => void handleApproval(approval.requestId, 'allow')}
                  >
                    許可
                  </button>
                  {approval.alwaysAllowLabel && (
                    <button
                      className="header-button"
                      onClick={() =>
                        void handleApproval(approval.requestId, 'allow_always')
                      }
                    >
                      常に許可
                    </button>
                  )}
                  <button
                    className="header-button"
                    onClick={() => void handleApproval(approval.requestId, 'deny')}
                  >
                    拒否
                  </button>
                </div>
                <div className="approval-summary">{approval.summary}</div>
                {approval.alwaysAllowLabel && (
                  <div className="approval-scope">
                    常に許可の範囲：{approval.alwaysAllowLabel}
                  </div>
                )}
                {approval.detail && approval.detail !== '{}' && (
                  <pre className="approval-detail">{approval.detail}</pre>
                )}
              </div>
            ))}
            {currentQuestions.map((pending) => (
              <QuestionPanel
                key={pending.requestId}
                pending={pending}
                onAnswer={(requestId, answers) =>
                  void handleAnswerQuestion(requestId, answers)
                }
                onDismiss={(requestId) => void handleDismissQuestion(requestId)}
              />
            ))}
            {currentLogin && currentTarget && (
              <LoginPanel
                run={currentLogin}
                code={loginCode}
                onCodeChange={setLoginCode}
                onSend={(target) => void handleLoginInput(target)}
                onCancel={(target) => void handleLoginCancel(target)}
                onDismiss={dismissLogin}
                onPtyData={handleLoginPtyData}
                onPtyResize={handleLoginPtyResize}
              />
            )}
            {currentQueue.items.length > 0 && (
              <div className="queued-bar">
                {currentQueue.items.map((text, index) => (
                  <div key={index} className="queued-row">
                    <span className="queued-label">
                      {currentQueue.held ? '保留中' : '送信待ち'}
                    </span>
                    <span className="queued-text">{text}</span>
                    <button
                      className="queued-remove"
                      title="キューから取り除く"
                      onClick={() => void handleRemoveQueued(index)}
                    >
                      ×
                    </button>
                  </div>
                ))}
                {currentQueue.held && (
                  <button
                    className="header-button queued-release"
                    onClick={() => void handleReleaseQueue()}
                  >
                    キューを送信
                  </button>
                )}
              </div>
            )}
            {current.paused && (
              <div className="paused-banner">
                <span>この Bot は一時停止中です。送信は拒否されます。</span>
                <span className="chat-header-spacer" />
                <button
                  className="header-button"
                  onClick={() => void handleTogglePaused()}
                >
                  再開する
                </button>
              </div>
            )}
            {showDispatch && (
              <div className="dispatch-panel">
                <div className="dispatch-head">
                  <span className="approval-title">ワーカーに作業を依頼</span>
                  <span className="chat-header-spacer" />
                  <button
                    className="header-button"
                    onClick={() => setShowDispatch(false)}
                  >
                    閉じる
                  </button>
                </div>
                {current.workers.length === 0 || current.projects.length === 0 ? (
                  <div className="settings-note">
                    依頼にはワーカーとプロジェクトが必要です。「設定」から
                    プロジェクトとワーカーを追加してください。
                  </div>
                ) : (
                  <>
                    <div className="dispatch-row">
                      <select
                        value={effectiveDispatchWorker}
                        onChange={(e) => setDispatchWorker(e.target.value)}
                      >
                        {current.workers.map((worker) => (
                          <option key={worker.name} value={worker.name}>
                            {worker.name}（{agentLabel(worker.agent)} · {worker.account}）
                          </option>
                        ))}
                      </select>
                      <select
                        value={effectiveDispatchProject}
                        onChange={(e) => setDispatchProject(e.target.value)}
                      >
                        {current.projects.map((project) => (
                          <option key={project.path} value={project.path}>
                            {project.name}（{project.kind === 'git' ? 'Git' : 'フォルダ'}）
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      value={dispatchTask}
                      onChange={(e) => setDispatchTask(e.target.value)}
                      placeholder="ワーカーへの作業内容（例： README の誤字を直して）"
                      rows={3}
                      autoFocus
                    />
                    {dispatchError && <div className="form-error">{dispatchError}</div>}
                    <div className="dispatch-row">
                      <span className="settings-note">
                        Git リポジトリでは新しいワークツリーで作業します。結果は
                        このチャットに戻ります。
                      </span>
                      <span className="chat-header-spacer" />
                      <button
                        className="header-button"
                        onClick={() => void handleDispatch()}
                        disabled={!dispatchTask.trim()}
                      >
                        依頼する
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="composer">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
                placeholder={
                  current.paused
                    ? '一時停止中です'
                    : currentBusy
                      ? '応答中… 送信するとキューに入ります'
                      : `Message ${current.name}`
                }
                rows={2}
                disabled={current.paused}
              />
              {currentBusy && (
                <button className="stop-button" onClick={() => void handleStop()}>
                  Stop
                </button>
              )}
              <button
                onClick={() => void handleSend()}
                disabled={!draft.trim() || current.paused}
              >
                Send
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="chat-empty">
              <p>Bots you create will live here.</p>
              <p className="chat-empty-sub">
                Each bot gets its own folder and memory, and an account it may use.
              </p>
            </div>
            <div className="composer">
              <input disabled placeholder="Select a bot to start chatting" />
            </div>
          </>
        )}
      </main>
    </div>
  )
}
