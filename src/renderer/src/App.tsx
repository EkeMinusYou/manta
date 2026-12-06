import { useCallback, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Clock,
  FileText,
  Globe,
  Info,
  Loader2,
  MessageCircleQuestionMark,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  ShieldQuestion,
  Square,
  SquareTerminal,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Button } from '@renderer/components/ui/button'
import { SecuritySurface } from '@renderer/components/ui/security-surface'
import { cn } from '@renderer/lib/class-names'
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
      /** System lines that report an error outside a classified turn failure. */
      tone?: 'error'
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

function systemItem(text: string, tone?: 'error'): ChatItem {
  return { kind: 'message', role: 'system', text, ...(tone ? { tone } : {}) }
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
 * The kind-specific next step inside a failed turn's notice row
 * (BENCHMARK §2, audit G8), rendered in Orca's notice anatomy: the
 * guidance copy is Manta's content; the in-row recovery action is
 * Orca's pattern. Guidance only: nothing here retries the turn or
 * switches the account — signing in again is the owner's click on the
 * button, and the account switch stays the header's manual select,
 * exactly as the copy says.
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
        <div className="failure-guidance flex flex-col items-start gap-2">
          <span>
            ログインが切れているようです。この Bot のアカウント（{props.account}）でログインし直してください。
          </span>
          <Button size="xs" onClick={props.onLogin} disabled={props.loginActive}>
            {props.loginActive ? 'ログイン中…' : 'ログインし直す'}
          </Button>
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
        <div className="failure-guidance flex flex-col items-start gap-1.5">
          <span>エージェントのプロセスが異常終了しました。</span>
          {failure.detail && (
            <details>
              <summary className="cursor-pointer text-xs font-medium text-chat-foreground hover:underline">
                最後の出力（stderr）
              </summary>
              <pre className="scrollbar-sleek mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code text-chat-foreground">
                {failure.detail}
              </pre>
            </details>
          )}
        </div>
      )
    default:
      return null
  }
}

/** The notice-row icon + tone for a classified failure (Orca's tone mapping). */
function failureNotice(failure: FailureInfo): {
  Icon: typeof AlertCircle
  className: string
} {
  switch (failure.kind) {
    case 'usage_limit':
    case 'rate_limit':
      return { Icon: AlertTriangle, className: 'text-chat-warning' }
    case 'unknown':
      return { Icon: Info, className: 'text-chat-foreground-faint' }
    default:
      return { Icon: AlertCircle, className: 'text-destructive' }
  }
}

function appendSystem(list: ChatItem[], text: string, tone?: 'error'): ChatItem[] {
  return [...list, systemItem(text, tone)]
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

  return <div className="login-terminal mt-2" ref={hostRef} />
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
    <div className="login-panel rounded-xl border border-border bg-card p-3">
      <div className="flex items-center gap-1.5">
        <span className="login-panel-title min-w-0 flex-1 truncate text-sm font-medium text-card-foreground">
          {run.active
            ? `ログイン中（${agentLabel(target.provider)} / ${target.name}）… ブラウザでサインインしてください`
            : `ログインは終了しました（${agentLabel(target.provider)} / ${target.name}）`}
        </span>
        {run.active && run.url && (
          <Button size="xs" variant="ghost" asChild>
            <a href={run.url} target="_blank" rel="noreferrer">
              ブラウザを開く
            </a>
          </Button>
        )}
        {run.active ? (
          <Button size="xs" variant="secondary" onClick={() => props.onCancel(target)}>
            キャンセル
          </Button>
        ) : (
          <Button size="xs" variant="secondary" onClick={() => props.onDismiss(target)}>
            閉じる
          </Button>
        )}
      </div>
      {target.provider === 'antigravity' ? (
        <LoginTerminal target={target} onData={props.onPtyData} onResize={props.onPtyResize} />
      ) : (
        run.output && (
          <pre className="login-output scrollbar-sleek mt-2 max-h-48 overflow-auto font-mono text-chat-code break-words whitespace-pre-wrap text-chat-foreground">
            {run.output}
          </pre>
        )
      )}
      {target.provider !== 'antigravity' && run.active && (
        <div className="mt-2 flex items-center gap-2">
          <input
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
          <Button size="sm" onClick={() => props.onSend(target)} disabled={!props.code.trim()}>
            送信
          </Button>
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
 * An AskUserQuestion prompt in the composer slot, in Orca's question
 * card anatomy: one question at a time — a single-select choice
 * advances to the next question, multi-select and free text move with
 * the footer button. The answers payload is unchanged (answers keyed
 * by question text; a question left untouched is absent, the
 * protocol's own convention); スキップ sends whatever is answered so
 * far, or dismisses the prompt when nothing is.
 */
function QuestionPanel(props: {
  pending: PendingQuestion
  onAnswer: (requestId: string, answers: QuestionAnswers) => void
  onDismiss: (requestId: string) => void
}): React.JSX.Element {
  const { pending } = props
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState<Record<number, string[]>>({})
  const [texts, setTexts] = useState<Record<number, string>>({})
  const question = pending.questions[index]
  const isLast = index >= pending.questions.length - 1

  const isAnswered = (i: number): boolean =>
    (selected[i] ?? []).length > 0 || (texts[i] ?? '').trim() !== ''

  const answeredCount = pending.questions.filter((_, i) => isAnswered(i)).length

  const toggle = (label: string): void => {
    if (!question) return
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
    if (!question.multiSelect && !isLast) {
      setIndex((current) => Math.min(current + 1, pending.questions.length - 1))
    }
  }

  const submit = (): void => {
    const answers: QuestionAnswers = {}
    pending.questions.forEach((q, i) => {
      const chosen = (selected[i] ?? []).filter((label) =>
        q.options.some((option) => option.label === label)
      )
      const other = (texts[i] ?? '').trim()
      if (q.multiSelect) {
        const values = [...chosen, ...(other ? [other] : [])]
        if (values.length > 0) answers[q.question] = values
      } else {
        const value = other || chosen[0]
        if (value) answers[q.question] = value
      }
    })
    if (Object.keys(answers).length === 0) {
      props.onDismiss(pending.requestId)
      return
    }
    props.onAnswer(pending.requestId, answers)
  }

  const confirm = (): void => {
    if (!isLast) {
      setIndex((current) => Math.min(current + 1, pending.questions.length - 1))
      return
    }
    submit()
  }

  if (!question) return <></>

  return (
    <div className="question-panel rounded-xl border border-primary/28 bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] shadow-sm">
      <div className="flex min-h-9 items-start gap-1.5 bg-primary/9 py-2 pr-1.5 pl-3.5">
        <MessageCircleQuestionMark className="mt-0.75 size-3.5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          {question.header && (
            <div className="text-xs text-muted-foreground">{question.header}</div>
          )}
          <div className="text-sm font-medium text-chat-foreground-strong">
            {question.question}
            {question.multiSelect && (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                （複数選択可）
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          aria-label="質問を閉じる"
          title="質問を閉じる"
          onClick={() => props.onDismiss(pending.requestId)}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="flex flex-col gap-1.5 px-3.5 pt-2.5 pb-1">
        {question.options.map((option, optionIndex) => {
          const active = (selected[index] ?? []).includes(option.label)
          return (
            <button
              key={option.label}
              type="button"
              className={cn(
                'question-option flex items-start gap-2.5 rounded-[10px] px-3 py-2.5 text-left',
                active
                  ? 'bg-accent ring-[1.5px] ring-foreground/45 ring-inset'
                  : 'bg-foreground/5 hover:bg-foreground/[0.08]'
              )}
              onClick={() => toggle(option.label)}
              title={option.description}
            >
              <span
                className={cn(
                  'flex size-5.5 shrink-0 items-center justify-center rounded-md text-xs font-semibold',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-chat-composer-surface text-foreground ring-1 ring-question-option-border ring-inset'
                )}
              >
                {active ? <Check className="size-3.5" /> : optionIndex + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground">
                  {option.label}
                </span>
                {option.description && (
                  <span className="question-option-desc block text-[13px] text-muted-foreground">
                    {option.description}
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>
      <div className="px-3.5 pt-1.5">
        <input
          className="question-other h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          value={texts[index] ?? ''}
          onChange={(e) => setTexts((prev) => ({ ...prev, [index]: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isAnswered(index)) {
              e.preventDefault()
              confirm()
            }
          }}
          placeholder="その他の回答（自由入力）"
        />
      </div>
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-3.5">
        {index > 0 ? (
          <button
            type="button"
            onClick={() => setIndex((current) => Math.max(current - 1, 0))}
            className="inline-flex h-8 items-center gap-0.5 rounded-lg px-3 text-[13px] font-semibold text-muted-foreground hover:bg-foreground/5"
          >
            <ChevronLeft className="size-4" />
            戻る
          </button>
        ) : (
          <span />
        )}
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground">
          {index + 1} / {pending.questions.length}
        </span>
        <Button size="sm" variant="outline" onClick={submit}>
          {answeredCount === 0 ? 'スキップ' : '回答を送信'}
        </Button>
        <Button size="sm" onClick={confirm} disabled={!isAnswered(index)}>
          {isLast ? '確認' : '次へ'}
        </Button>
      </div>
    </div>
  )
}

/** Orca's tool-line iconography: the tool family picks the glyph. */
function toolIcon(tool: string): typeof Wrench {
  const name = tool.toLowerCase()
  if (
    name.includes('bash') ||
    name.includes('shell') ||
    name.includes('terminal') ||
    name.includes('command') ||
    name.includes('exec')
  ) {
    return SquareTerminal
  }
  if (name.includes('edit') || name.includes('write') || name.includes('patch')) {
    return Pencil
  }
  if (name.includes('search') || name.includes('grep') || name.includes('find')) {
    return Search
  }
  if (name.includes('fetch') || name.includes('web') || name.includes('url')) {
    return Globe
  }
  if (name.includes('read') || name.includes('file')) {
    return FileText
  }
  return Wrench
}

/**
 * One tool call as Orca's tool line: a category icon with the run state
 * as a corner badge, the tool name, and the one-line summary. The
 * capped input/output sits behind the row's expand toggle.
 */
function ToolRow(props: { item: ToolItem; onToggle: () => void }): React.JSX.Element {
  const { item } = props
  const Icon = toolIcon(item.tool)
  return (
    <div className={cn('tool-row', item.state)}>
      <button
        type="button"
        className="tool-row-head group/tool-line flex min-h-6.5 w-full items-center gap-2 rounded-md text-left font-sans text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none disabled:cursor-default"
        onClick={props.onToggle}
        disabled={!item.detail}
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <Icon
            className="size-3.5 text-chat-foreground-faint transition-colors group-hover/tool-line:text-chat-foreground"
            strokeWidth={1.75}
          />
          {item.state === 'running' && (
            <Loader2 className="absolute -right-1 -bottom-1 size-2 animate-spin text-chat-foreground-faint" />
          )}
          {item.state === 'failed' && (
            <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
              <X className="size-1.5 text-white" strokeWidth={3.5} />
            </span>
          )}
          {item.state === 'completed' && (
            <span className="absolute -right-1 -bottom-1 size-2 rounded-full bg-status-success ring-1 ring-chat-canvas" />
          )}
        </span>
        <span className="shrink-0 font-medium text-chat-foreground-faint transition-colors group-hover/tool-line:text-chat-foreground">
          {item.tool}
        </span>
        <span className="min-w-0 flex-1 truncate text-chat-foreground-faint">
          {item.summary}
        </span>
        {item.detail &&
          (item.open ? (
            <ChevronDown className="size-3.5 shrink-0 text-chat-foreground-faint" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-chat-foreground-faint" />
          ))}
      </button>
      {item.open && item.detail && (
        <pre className="tool-detail scrollbar-sleek mt-0.5 max-h-64 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code break-words whitespace-pre-wrap text-chat-foreground">
          {item.detail}
        </pre>
      )}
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
 * One worker dispatch as an Orca event row in the chat (map adaptation
 * A6): a one-line summary — who ran what where, with the run state as
 * the icon's corner badge — and the details panel (task, placement,
 * result) always open under it, as Manta's cards have always shown.
 * A worktree dispatch keeps its worktree until the owner discards it
 * here.
 */
function WorkerCard(props: {
  dispatch: DispatchSummary
  onDiscard: (dispatchId: string) => void
}): React.JSX.Element {
  const { dispatch } = props
  const statusLabel =
    dispatch.status === 'running'
      ? '実行中'
      : dispatch.status === 'failed'
        ? '失敗'
        : '完了'
  return (
    <div
      className={cn(
        'worker-card group/event-row relative flex min-h-6 items-start gap-1.5 font-sans text-sm leading-relaxed text-chat-foreground-faint',
        dispatch.status
      )}
    >
      <span className="relative mt-[3px] flex size-3.5 shrink-0 items-center justify-center">
        <Bot className="size-3.5" />
        {dispatch.status === 'running' && (
          <Loader2 className="absolute -right-1 -bottom-1 size-2 animate-spin" />
        )}
        {dispatch.status === 'failed' && (
          <span className="absolute -right-1 -bottom-1 flex size-2 items-center justify-center rounded-full bg-destructive">
            <X className="size-1.5 text-white" strokeWidth={3.5} />
          </span>
        )}
        {dispatch.status === 'done' && (
          <span className="absolute -right-1 -bottom-1 size-2 rounded-full bg-status-success ring-1 ring-chat-canvas" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate">
          ワーカー「{dispatch.workerName}」 · {dispatch.projectName} — {statusLabel}
        </div>
        <div className="mt-0.5 mb-1 rounded-[10px] bg-foreground/[0.035] px-2 pt-1.5 pb-2">
          <div className="break-words whitespace-pre-wrap text-chat-foreground">
            {dispatch.task}
          </div>
          <div className="mt-1 text-xs break-words text-chat-foreground-faint">
            {agentLabel(dispatch.agent)} · アカウント {dispatch.account} · 作業場所{' '}
            {dispatch.workdir}
            {dispatch.branch ? ` · ブランチ ${dispatch.branch}` : ''}
            {dispatch.effectivePlacement === 'worktree' && dispatch.placement === 'current'
              ? ' · リポジトリのためワークツリーで実行'
              : ''}
          </div>
          {dispatch.status === 'done' && dispatch.resultText && (
            <div className="mt-2 text-chat-foreground">
              <MarkdownMessage text={dispatch.resultText} />
              {dispatch.resultTruncated && dispatch.resultFile && (
                <div className="mt-1 text-xs text-chat-foreground-faint">
                  結果が長いため省略されました。全文： {dispatch.resultFile}
                </div>
              )}
            </div>
          )}
          {dispatch.status === 'done' && !dispatch.resultText && (
            <div className="mt-1 text-xs text-chat-foreground-faint">
              （出力はありませんでした）
            </div>
          )}
          {dispatch.status === 'failed' && (
            <div className="mt-1 text-destructive">
              {dispatch.errorMessage ?? 'ワーカーが失敗しました。'}
              {dispatch.failure?.kind === 'not_authenticated' && (
                <div className="mt-1 text-xs text-chat-foreground-faint">
                  ワーカーのアカウント（{dispatch.account}）が未ログインのようです。
                  アカウント欄からログインしてください。
                </div>
              )}
            </div>
          )}
          {dispatch.effectivePlacement === 'worktree' && (
            <div className="mt-2 flex items-center gap-2">
              {dispatch.discarded ? (
                <span className="text-xs text-chat-foreground-faint">
                  ワークツリーは破棄済みです
                </span>
              ) : (
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-muted-foreground"
                  disabled={dispatch.status === 'running'}
                  title="ワークツリーとブランチを削除します（変更は失われます）"
                  onClick={() => props.onDiscard(dispatch.id)}
                >
                  <Trash2 className="size-3" />
                  ワークツリーを破棄
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * A system line as Orca's notice row: a tone icon and the text, with a
 * failed turn's row lifted into the bordered notice box that carries
 * the failure guidance.
 */
function SystemRow(props: {
  item: Extract<ChatItem, { kind: 'message' }>
  failureGuidance: React.ReactNode
}): React.JSX.Element {
  const { item } = props
  const notice = item.failure
    ? failureNotice(item.failure)
    : item.tone === 'error'
      ? { Icon: AlertCircle, className: 'text-destructive' }
      : { Icon: Info, className: 'text-chat-foreground-faint' }
  const Icon = notice.Icon
  const body = (
    <>
      <Icon className={cn('mt-0.5 size-4 shrink-0', notice.className)} />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="break-words whitespace-pre-wrap">{item.text}</div>
        {props.failureGuidance}
      </div>
    </>
  )
  if (item.failure) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-border bg-muted/20 p-3 text-sm text-chat-foreground">
        {body}
      </div>
    )
  }
  return (
    <div className="flex items-start gap-2 text-sm text-chat-foreground">{body}</div>
  )
}

/** A bot's last-activity age, Orca's compact relative form. */
function relativeAge(at: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - at) / 1000))
  if (seconds < 60) return '今'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}分`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}時間`
  return `${Math.floor(hours / 24)}日`
}

type BotAttention = 'approval' | 'question' | 'auth' | null

/**
 * One bot in the sidebar, on Orca's worktree-card surface (map
 * adaptation A1: the card tokens carry a bot row — avatar tile,
 * typography-carried state, a corner needs-attention badge on the
 * avatar, and a relative age). The activity line is Manta's own
 * summary of what the bot needs or is doing.
 */
function BotRow(props: {
  bot: BotSummary
  selected: boolean
  unread: boolean
  busy: boolean
  attention: BotAttention
  activity: string
  age: string
  onSelect: () => void
}): React.JSX.Element {
  const { bot } = props
  return (
    <button
      type="button"
      onClick={props.onSelect}
      data-worktree-card-surface=""
      {...(props.selected ? { 'data-worktree-card-active': 'primary' as const } : {})}
      className={cn(
        'bot-item relative ml-1 flex w-[calc(100%-4px)] cursor-pointer items-start overflow-hidden rounded-lg border border-transparent pr-1.5 text-left outline-none select-none',
        !props.selected && 'worktree-sidebar-card-hover',
        bot.paused && 'opacity-60'
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 pt-1.25 pb-1.25 pl-1.25">
        <span className="relative shrink-0">
          <span className="flex size-8 items-center justify-center rounded-md bg-muted text-[13px] font-medium text-foreground/70">
            {bot.name.slice(0, 1).toUpperCase()}
          </span>
          {props.attention && (
            <span className="absolute -right-[3px] -bottom-[3px] flex size-3.5 items-center justify-center rounded-full bg-worktree-sidebar">
              {props.attention === 'approval' && (
                <ShieldQuestion className="size-3 text-agent-question" />
              )}
              {props.attention === 'question' && (
                <CircleHelp className="size-3 text-agent-question" />
              )}
              {props.attention === 'auth' && (
                <CircleAlert className="size-3 text-destructive" />
              )}
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                'min-w-0 truncate text-[13px] leading-5',
                props.unread
                  ? 'font-semibold text-foreground'
                  : 'font-normal text-foreground/80'
              )}
            >
              {bot.name}
            </span>
            {props.busy && (
              <span
                className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-agent-working/35 border-t-agent-working"
                role="img"
                aria-label="作業中"
              />
            )}
          </span>
          <span className="truncate text-xs leading-4 text-muted-foreground">
            {props.activity}
          </span>
        </span>
      </span>
      {props.age && (
        <span className="shrink-0 pt-2.5 pr-0.5 text-3xs leading-none text-muted-foreground tabular-nums">
          {props.age}
        </span>
      )}
    </button>
  )
}

/** Shared field styling for the sidebar/settings forms (native controls). */
const fieldClass =
  'h-8 min-w-0 rounded-md border border-input bg-transparent px-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'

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
  /** Bots with unseen activity, for the sidebar's unread weight. */
  const [unread, setUnread] = useState<Record<string, boolean>>({})
  /** Last session/worker activity per bot, for the sidebar's age. */
  const [lastActivity, setLastActivity] = useState<Record<string, number>>({})
  /** Approval cards whose detail block is expanded, by request id. */
  const [approvalDetailsOpen, setApprovalDetailsOpen] = useState<Record<string, boolean>>(
    {}
  )
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** Whether the transcript follows new content (Orca's scroll-follow). */
  const followRef = useRef(true)
  /** Set by a wheel/touch scroll-up gesture just before its scroll event. */
  const scrollUpGestureRef = useRef(false)
  const [showJump, setShowJump] = useState(false)
  const selectedRef = useRef<string | null>(null)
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
      setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
      if (botName !== selectedRef.current) {
        setUnread((prev) => ({ ...prev, [botName]: true }))
      }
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
      setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
      const notable =
        event.type === 'text' ||
        event.type === 'turn_end' ||
        event.type === 'error' ||
        event.type === 'approval_request' ||
        event.type === 'question_request'
      if (notable && botName !== selectedRef.current) {
        setUnread((prev) => ({ ...prev, [botName]: true }))
      }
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

  selectedRef.current = selected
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

  // Scroll-follow (Orca's policy): new content pulls the transcript to
  // the bottom only while the reader is already there; scrolling up
  // detaches and offers the jump-to-latest pill instead.
  useEffect(() => {
    const el = scrollRef.current
    if (el && followRef.current) el.scrollTop = el.scrollHeight
  }, [currentMessages, currentBusy, currentDispatches, currentApprovals])

  const handleScroll = (): void => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    // Detach only on a reader's scroll-up gesture: layout shifts (the
    // dock growing or shrinking, the browser clamping scrollTop) fire
    // scroll events too, and those must not break the follow.
    if (scrollUpGestureRef.current && distance > 4) {
      followRef.current = false
    } else if (distance <= 4) {
      followRef.current = true
    }
    scrollUpGestureRef.current = false
    setShowJump(!followRef.current && distance > 48)
  }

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
    // A freshly opened conversation starts followed, at its latest line,
    // and its sidebar row is read by definition.
    followRef.current = true
    setShowJump(false)
    if (selectedName) {
      setUnread((prev) => {
        if (!prev[selectedName]) return prev
        const next = { ...prev }
        delete next[selectedName]
        return next
      })
    }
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
    setLastActivity((prev) => ({ ...prev, [botName]: Date.now() }))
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

  /** The sidebar row's needs-attention badge, most urgent first. */
  const botAttention = (bot: BotSummary): BotAttention => {
    if ((approvals[bot.name] ?? []).length > 0) return 'approval'
    if ((questions[bot.name] ?? []).length > 0) return 'question'
    if (!bot.loginStatus.loggedIn) return 'auth'
    return null
  }

  /** The sidebar row's one-line state summary under the bot's name. */
  const botActivity = (bot: BotSummary): string => {
    if ((approvals[bot.name] ?? []).length > 0) return '承認待ちです'
    if ((questions[bot.name] ?? []).length > 0) return '回答待ちです'
    if (busy[bot.name]) return '作業中…'
    if (bot.paused) return '一時停止中'
    if (!bot.loginStatus.loggedIn) return '未ログイン'
    return bot.identity?.email ?? `${agentLabel(bot.agent)} · ${bot.account}`
  }

  const currentQuestion = currentQuestions[0] ?? null

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <aside className="sidebar flex w-60 shrink-0 flex-col border-r border-border bg-worktree-sidebar">
        <div className="flex h-11 shrink-0 items-center px-3">
          <span className="text-[13px] font-semibold text-foreground">Manta</span>
        </div>
        <div className="bot-sidebar-scrollbar min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          <div className="flex h-8 items-center px-2">
            <span className="text-xs font-semibold text-muted-foreground/80">Bots</span>
          </div>
          {bots.map((bot) => (
            <BotRow
              key={bot.name}
              bot={bot}
              selected={bot.name === selected}
              unread={unread[bot.name] ?? false}
              busy={busy[bot.name] ?? false}
              attention={botAttention(bot)}
              activity={botActivity(bot)}
              age={lastActivity[bot.name] ? relativeAge(lastActivity[bot.name]!) : ''}
              onSelect={() => setSelected(bot.name)}
            />
          ))}
          {bots.length === 0 && (
            <div className="bot-list-empty px-2 py-1 text-xs text-muted-foreground">
              No bots yet
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="new-bot-button mt-1 w-full justify-start text-muted-foreground"
            onClick={() => setShowForm((v) => !v)}
          >
            <Plus className="size-4" />
            New bot
          </Button>
          {showForm && (
            <div className="bot-form mx-1 mt-1 flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
              <input
                className={cn(fieldClass, 'w-full')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="bot-name"
                autoFocus
              />
              <select
                className={cn(fieldClass, 'w-full')}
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
              <select
                className={cn(fieldClass, 'w-full')}
                value={effectiveAccountChoice}
                onChange={(e) => setAccountChoice(e.target.value)}
              >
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
                  className={cn(fieldClass, 'w-full')}
                  value={newAccountName}
                  onChange={(e) => setNewAccountName(e.target.value)}
                  placeholder="new-account-name"
                />
              )}
              <select
                className={cn(fieldClass, 'w-full')}
                value={permissionMode}
                onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
              >
                <option value="ask">Ask for approval</option>
                <option value="full">Full access</option>
              </select>
              <textarea
                className="min-w-0 w-full resize-none rounded-md border border-input bg-transparent px-2.5 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="目的（任意）：この Bot が何をするか一文で"
                rows={2}
              />
              {error && <div className="form-error text-xs text-destructive">{error}</div>}
              <Button
                size="sm"
                className="w-full"
                onClick={() => void handleCreate()}
                disabled={!name.trim() || !createAccountName}
              >
                Create
              </Button>
            </div>
          )}
          <div className="mt-3 flex h-8 items-center px-2">
            <span className="text-xs font-semibold text-muted-foreground/80">Accounts</span>
          </div>
          <div className="flex flex-col gap-1">
            {accounts.map((account) => {
              const target: LoginTarget = { provider: account.provider, name: account.name }
              const run = loginRuns[loginKeyOf(target)]
              return (
                <div
                  key={loginKeyOf(target)}
                  className={cn(
                    'account-item group ml-1 flex w-[calc(100%-4px)] flex-col gap-1.5 rounded-md border px-2.5 py-2',
                    account.loginStatus.loggedIn
                      ? 'border-border bg-card/40'
                      : 'border-destructive/50 bg-destructive/5'
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-medium text-foreground/70">
                      {account.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] leading-4 font-medium text-foreground">
                      {account.name}
                      <span className="font-normal text-muted-foreground">
                        {' '}
                        · {agentLabel(account.provider)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-accent hover:text-foreground"
                      title="アカウントを削除"
                      onClick={() => void handleDeleteAccount(account)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs leading-4 text-muted-foreground">
                      {account.loginStatus.loggedIn
                        ? account.identity
                          ? `${account.identity.email}${account.identity.organizationName ? ` · ${account.identity.organizationName}` : ''}`
                          : 'ログイン済み'
                        : '未ログイン'}
                    </span>
                    <Button
                      size="xs"
                      variant="secondary"
                      className="shrink-0"
                      onClick={() => void handleAccountLogin(account)}
                      disabled={run?.active ?? false}
                    >
                      {run?.active
                        ? 'ログイン中…'
                        : account.loginStatus.loggedIn
                          ? 'ログインし直す'
                          : 'ログインする'}
                    </Button>
                  </div>
                </div>
              )
            })}
            {accounts.length === 0 && (
              <div className="bot-list-empty px-2 py-1 text-xs text-muted-foreground">
                No accounts yet
              </div>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="new-bot-button mt-1 w-full justify-start text-muted-foreground"
            onClick={() => setShowAccountForm((v) => !v)}
          >
            <Plus className="size-4" />
            New account
          </Button>
          {showAccountForm && (
            <div className="bot-form mx-1 mt-1 flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
              <input
                className={cn(fieldClass, 'w-full')}
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                placeholder="account-name"
                autoFocus
              />
              <select
                className={cn(fieldClass, 'w-full')}
                value={accountProvider}
                onChange={(e) => setAccountProvider(e.target.value as AgentKind)}
              >
                <option value="claude-code">Claude Code</option>
                <option value="codex">Codex</option>
                <option value="antigravity">Antigravity</option>
              </select>
              {accountError && (
                <div className="form-error text-xs text-destructive">{accountError}</div>
              )}
              <Button
                size="sm"
                className="w-full"
                onClick={() => void handleCreateAccount()}
                disabled={!accountName.trim()}
              >
                Add account
              </Button>
            </div>
          )}
          {accountError && !showAccountForm && (
            <div className="form-error px-2 pt-1 text-xs text-destructive">{accountError}</div>
          )}
          <div className="mt-2 flex flex-col gap-2">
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
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col bg-chat-canvas">
        {current ? (
          <>
            <div className="chat-header flex h-11 shrink-0 items-center gap-2 border-b border-border bg-background px-3">
              <span className="truncate text-[13px] font-semibold text-foreground">
                {current.name}
              </span>
              <span className="hidden truncate text-xs text-muted-foreground lg:inline">
                {agentLabel(current.agent)} ·{' '}
                {current.permissionMode === 'ask' ? 'Ask for approval' : 'Full access'}
                {current.model ? ` · ${current.model}` : ''}
                {current.paused ? ' · 一時停止中' : ''}
              </span>
              <select
                className="h-7 max-w-36 shrink-0 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:border-ring"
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
              <span className="flex-1" />
              {current.loginStatus.loggedIn ? (
                <span className="flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
                  <ShieldCheck className="size-3.5 text-status-success" />
                  ログイン済み{current.identity ? `（${current.identity.email}）` : ''}
                </span>
              ) : (
                <span className="flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-destructive">
                  <CircleAlert className="size-3.5" />
                  未ログイン
                </span>
              )}
              <Button
                size="xs"
                variant="secondary"
                onClick={() => void handleLogin()}
                disabled={currentLogin?.active ?? false}
              >
                {currentLogin?.active
                  ? 'ログイン中…'
                  : current.loginStatus.loggedIn
                    ? 'ログインし直す'
                    : 'ログインする'}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => void refresh()}
                title="ログイン状態を再確認する"
              >
                再確認
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setShowSettings((v) => !v)}
                title="この Bot の設定"
              >
                設定
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setShowDispatch((v) => !v)}
                title="この Bot のワーカーにプロジェクト作業を依頼する"
              >
                ワーカーに依頼
              </Button>
            </div>
            {showSettings && (
              <div className="settings-panel scrollbar-sleek max-h-[55%] shrink-0 overflow-y-auto border-b border-border bg-background">
                <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2 px-[5px] py-3">
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground">
                      名前
                    </span>
                    <input
                      className={cn(fieldClass, 'flex-1')}
                      value={settingsName}
                      onChange={(e) => setSettingsName(e.target.value)}
                      placeholder="bot-name"
                    />
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleRename()}
                      disabled={
                        !settingsName.trim() || settingsName.trim() === current.name
                      }
                    >
                      名前を変更
                    </Button>
                  </div>
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground">
                      モデル
                    </span>
                    <input
                      className={cn(fieldClass, 'flex-1')}
                      value={settingsModel}
                      onChange={(e) => setSettingsModel(e.target.value)}
                      placeholder="デフォルト（エージェント標準）"
                    />
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleSaveModel()}
                      disabled={settingsModel.trim() === (current.model ?? '')}
                    >
                      保存
                    </Button>
                  </div>
                  <div className="settings-note text-xs leading-relaxed text-muted-foreground">
                    モデルは次にエージェントを起動するときから適用されます（空欄でデフォルト）。
                  </div>
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground">
                      一時停止
                    </span>
                    <span className="settings-state min-w-0 flex-1 text-[13px] break-words text-foreground">
                      {current.paused ? '一時停止中（送信は拒否されます）' : '稼働中'}
                    </span>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleTogglePaused()}
                    >
                      {current.paused ? '再開する' : '一時停止する'}
                    </Button>
                  </div>
                  <div className="settings-section mt-2 text-xs font-semibold text-muted-foreground/80">
                    プロジェクト
                  </div>
                  {current.projects.map((project) => (
                    <div key={project.path} className="settings-row flex items-center gap-2">
                      <span className="settings-label w-16 shrink-0 truncate text-xs font-medium text-muted-foreground">
                        {project.name}
                      </span>
                      <span className="settings-state min-w-0 flex-1 text-[13px] break-words text-foreground">
                        {project.kind === 'git' ? 'Git' : 'フォルダ'} · {project.path}
                        {current.defaultProject === project.path ? ' · 既定' : ''}
                      </span>
                      {current.defaultProject !== project.path && (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => void handleSetDefaultProject(project.path)}
                        >
                          既定にする
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() => void handleRemoveProject(project.path)}
                      >
                        削除
                      </Button>
                    </div>
                  ))}
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground">
                      追加
                    </span>
                    <input
                      className={cn(fieldClass, 'flex-1')}
                      value={projectPath}
                      onChange={(e) => setProjectPath(e.target.value)}
                      placeholder="/Users/you/src/project"
                    />
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleAddProject()}
                      disabled={!projectPath.trim()}
                    >
                      プロジェクトを追加
                    </Button>
                  </div>
                  <div className="settings-section mt-2 text-xs font-semibold text-muted-foreground/80">
                    ワーカー
                  </div>
                  {current.workers.map((worker) => (
                    <div key={worker.name} className="settings-row flex items-center gap-2">
                      <span className="settings-label w-16 shrink-0 truncate text-xs font-medium text-muted-foreground">
                        {worker.name}
                      </span>
                      <span className="settings-state min-w-0 flex-1 text-[13px] break-words text-foreground">
                        {agentLabel(worker.agent)} · {worker.account} ·{' '}
                        {worker.permissionMode === 'full' ? 'Full access' : 'Ask'} ·{' '}
                        {placementLabel(worker.placement)}
                        {worker.model ? ` · ${worker.model}` : ''}
                      </span>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() => void handleRemoveWorker(worker.name)}
                      >
                        削除
                      </Button>
                    </div>
                  ))}
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground">
                      追加
                    </span>
                    <input
                      className={cn(fieldClass, 'flex-1')}
                      value={workerName}
                      onChange={(e) => setWorkerName(e.target.value)}
                      placeholder="worker-name"
                    />
                    <select
                      className={cn(fieldClass, 'shrink-0')}
                      value={workerAgent}
                      onChange={(e) => setWorkerAgent(e.target.value as AgentKind)}
                    >
                      <option value="claude-code">Claude Code</option>
                      <option value="codex">Codex</option>
                      <option value="antigravity">Antigravity</option>
                    </select>
                    <select
                      className={cn(fieldClass, 'shrink-0')}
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
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground" />
                    <input
                      className={cn(fieldClass, 'flex-1')}
                      value={workerModel}
                      onChange={(e) => setWorkerModel(e.target.value)}
                      placeholder="モデル（任意）"
                    />
                    <select
                      className={cn(fieldClass, 'shrink-0')}
                      value={workerPermission}
                      onChange={(e) =>
                        setWorkerPermission(e.target.value as PermissionMode)
                      }
                    >
                      <option value="ask">Ask（無人時は自動拒否）</option>
                      <option value="full">Full access</option>
                    </select>
                    <select
                      className={cn(fieldClass, 'shrink-0')}
                      value={workerPlacement}
                      onChange={(e) =>
                        setWorkerPlacement(e.target.value as WorkerPlacement)
                      }
                    >
                      <option value="new-top-level">ワークツリー（ホスト管理）</option>
                      <option value="new-child">Bot ホーム配下にワークツリー</option>
                      <option value="current">そのフォルダで実行</option>
                    </select>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleAddWorker()}
                      disabled={!workerName.trim() || !effectiveWorkerAccount}
                    >
                      ワーカーを追加
                    </Button>
                  </div>
                  <div className="settings-note text-xs leading-relaxed text-muted-foreground">
                    ワーカーは Bot と別のエージェント・アカウントで動けます。Git
                    リポジトリでは常に新しいワークツリーで作業し、フォルダではそのまま作業します。
                  </div>
                  <div className="settings-section mt-2 text-xs font-semibold text-muted-foreground/80">
                    スケジュール
                  </div>
                  {currentSchedules.map((schedule) => (
                    <div key={schedule.id} className="settings-row flex items-center gap-2">
                      <span className="settings-label w-16 shrink-0 truncate text-xs font-medium text-muted-foreground">
                        {schedule.name}
                      </span>
                      <span className="settings-state min-w-0 flex-1 text-[13px] break-words text-foreground">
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
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() => void handleToggleSchedule(schedule.id)}
                      >
                        {schedule.enabled ? '無効にする' : '有効にする'}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-muted-foreground"
                        onClick={() => void handleRemoveSchedule(schedule.id)}
                      >
                        削除
                      </Button>
                    </div>
                  ))}
                  {currentSchedules.map((schedule) => (
                    <div
                      key={`prompt-${schedule.id}`}
                      className="settings-note text-xs leading-relaxed text-muted-foreground"
                    >
                      {schedule.name}：{schedule.prompt}
                    </div>
                  ))}
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground">
                      追加
                    </span>
                    <input
                      className={cn(fieldClass, 'flex-1')}
                      value={schedName}
                      onChange={(e) => setSchedName(e.target.value)}
                      placeholder="schedule-name"
                    />
                    <select
                      className={cn(fieldClass, 'shrink-0')}
                      value={schedKind}
                      onChange={(e) =>
                        setSchedKind(e.target.value as ScheduleTrigger['kind'])
                      }
                    >
                      <option value="interval">間隔</option>
                      <option value="daily">毎日</option>
                      <option value="weekly">毎週</option>
                      <option value="once">一回限り</option>
                    </select>
                    {schedKind === 'interval' && (
                      <>
                        <input
                          className={cn(fieldClass, 'w-20 shrink-0')}
                          value={schedInterval}
                          onChange={(e) => setSchedInterval(e.target.value)}
                          placeholder="分"
                          inputMode="numeric"
                        />
                        <span className="settings-state text-[13px] text-foreground">
                          分ごと
                        </span>
                      </>
                    )}
                    {(schedKind === 'daily' || schedKind === 'weekly') && (
                      <input
                        className={cn(fieldClass, 'shrink-0')}
                        type="time"
                        value={schedTime}
                        onChange={(e) => setSchedTime(e.target.value)}
                      />
                    )}
                    {schedKind === 'weekly' && (
                      <select
                        className={cn(fieldClass, 'shrink-0')}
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
                        className={cn(fieldClass, 'shrink-0')}
                        type="datetime-local"
                        value={schedOnceAt}
                        onChange={(e) => setSchedOnceAt(e.target.value)}
                      />
                    )}
                  </div>
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground" />
                    <input
                      className={cn(fieldClass, 'flex-1')}
                      value={schedPrompt}
                      onChange={(e) => setSchedPrompt(e.target.value)}
                      placeholder="実行するプロンプト"
                    />
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleAddSchedule()}
                      disabled={!schedName.trim() || !schedPrompt.trim()}
                    >
                      スケジュールを追加
                    </Button>
                  </div>
                  <div className="settings-note text-xs leading-relaxed text-muted-foreground">
                    スケジュールの時刻になると、その Bot
                    のチャットにプロンプトが送られます。実行中は通常の送信と同じくキューに入り、一時停止中の
                    Bot では実行されずスキップが記録されます。アプリを閉じていた間の分は取り戻さず、次回から再開します。
                  </div>
                  <div className="settings-row flex items-center gap-2">
                    <span className="settings-label w-16 shrink-0 text-xs font-medium text-muted-foreground">
                      削除
                    </span>
                    {!deleteConfirm ? (
                      <Button
                        size="xs"
                        variant="destructive"
                        onClick={() => setDeleteConfirm(true)}
                      >
                        Bot を削除
                      </Button>
                    ) : (
                      <>
                        <span className="settings-state min-w-0 flex-1 text-[13px] break-words text-foreground">
                          フォルダは Manta の trash
                          へ移動し、一覧から消えます。アカウントは削除されません。
                        </span>
                        <Button
                          size="xs"
                          variant="destructive"
                          onClick={() => void handleDeleteBot()}
                        >
                          本当に削除する
                        </Button>
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => setDeleteConfirm(false)}
                        >
                          やめる
                        </Button>
                      </>
                    )}
                  </div>
                  {settingsError && (
                    <div className="form-error text-xs text-destructive">{settingsError}</div>
                  )}
                </div>
              </div>
            )}
            <div className="relative min-h-0 flex-1">
              <div
                ref={scrollRef}
                onScroll={handleScroll}
                onWheel={(e) => {
                  if (e.deltaY < 0) scrollUpGestureRef.current = true
                }}
                onTouchMove={() => {
                  scrollUpGestureRef.current = true
                }}
                className="scrollbar-sleek h-full overflow-y-auto"
              >
                <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5 px-[5px] pt-4 pb-6">
                  {currentMessages.length === 0 && (
                    <div className="chat-empty flex flex-col items-center gap-1 py-16 text-center">
                      <p className="text-sm text-chat-foreground">
                        Say something to {current.name}.
                      </p>
                      <p className="text-[13px] text-chat-foreground-faint">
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
                          onDiscard={(dispatchId) =>
                            void handleDiscardDispatch(dispatchId)
                          }
                        />
                      ) : (
                        <div
                          key={`worker-${item.dispatchId}`}
                          className="worker-card flex min-h-6 items-center gap-1.5 font-sans text-sm text-chat-foreground-faint"
                        >
                          ワーカーの記録を読み込んでいます…
                        </div>
                      )
                    ) : item.role === 'user' ? (
                      <div key={index} className="flex w-full justify-end">
                        <div className="min-w-0 max-w-[80%] rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-sm text-chat-foreground-strong">
                          {item.scheduleName && (
                            <div className="message-schedule mb-1 flex items-center gap-1 text-xs text-chat-foreground-faint">
                              <Clock className="size-3" />
                              スケジュール「{item.scheduleName}」
                            </div>
                          )}
                          <div className="break-words whitespace-pre-wrap">{item.text}</div>
                        </div>
                      </div>
                    ) : item.role === 'assistant' ? (
                      <div
                        key={index}
                        className="group relative max-w-full text-sm leading-relaxed text-chat-foreground select-text"
                      >
                        {item.text ? (
                          <MarkdownMessage text={item.text} />
                        ) : currentBusy ? (
                          <span className="text-chat-foreground-faint">…</span>
                        ) : null}
                      </div>
                    ) : (
                      <SystemRow
                        key={index}
                        item={item}
                        failureGuidance={
                          item.failure && current ? (
                            <FailureGuidance
                              failure={item.failure}
                              agent={current.agent}
                              account={current.account}
                              loginActive={currentLogin?.active ?? false}
                              onLogin={() => void handleLogin()}
                            />
                          ) : null
                        }
                      />
                    )
                  )}
                  {currentApprovals.map((approval) => (
                    <SecuritySurface key={approval.requestId}>
                      <div className="approval-panel rounded-lg border border-border bg-card dark:border-foreground/10 dark:bg-[color-mix(in_srgb,var(--foreground)_4.5%,var(--card))]">
                        <div className="flex flex-col gap-1.5 px-2.5 pt-1.5 pb-2">
                          <div className="flex items-start gap-1.5">
                            <ShieldQuestion className="mt-[5px] size-3.5 shrink-0 text-chat-foreground-faint" />
                            <span className="min-w-0 flex-1 text-sm leading-relaxed font-medium text-chat-foreground">
                              ツールの使用許可：{approval.toolName}
                            </span>
                          </div>
                          <div className="pl-5 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-chat-foreground">
                            {approval.summary}
                          </div>
                          {approval.alwaysAllowLabel && (
                            <div className="pl-5 text-xs text-chat-foreground-faint">
                              常に許可の範囲：{approval.alwaysAllowLabel}
                            </div>
                          )}
                          {approval.detail && approval.detail !== '{}' && (
                            <div className="pl-5">
                              <button
                                type="button"
                                className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-chat-foreground-faint hover:bg-chat-foreground/5"
                                onClick={() =>
                                  setApprovalDetailsOpen((prev) => ({
                                    ...prev,
                                    [approval.requestId]: !prev[approval.requestId]
                                  }))
                                }
                              >
                                詳細
                                <ChevronDown
                                  className={cn(
                                    'size-3.5 transition-transform',
                                    approvalDetailsOpen[approval.requestId] &&
                                      '-rotate-180'
                                  )}
                                />
                              </button>
                              {approvalDetailsOpen[approval.requestId] && (
                                <pre className="scrollbar-sleek mt-1 max-h-64 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-chat-code break-words whitespace-pre-wrap text-chat-foreground">
                                  {approval.detail}
                                </pre>
                              )}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-5">
                            <Button
                              size="xs"
                              onClick={() =>
                                void handleApproval(approval.requestId, 'allow')
                              }
                            >
                              許可
                            </Button>
                            {approval.alwaysAllowLabel && (
                              <Button
                                size="xs"
                                className="bg-chat-foreground/5 text-foreground shadow-none hover:bg-chat-foreground/10"
                                onClick={() =>
                                  void handleApproval(approval.requestId, 'allow_always')
                                }
                              >
                                常に許可
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              className="text-muted-foreground"
                              onClick={() =>
                                void handleApproval(approval.requestId, 'deny')
                              }
                            >
                              拒否
                            </Button>
                          </div>
                        </div>
                      </div>
                    </SecuritySurface>
                  ))}
                </div>
              </div>
              {showJump && (
                <button
                  type="button"
                  aria-label="最新のメッセージへ"
                  title="最新のメッセージへ"
                  onClick={() => {
                    const el = scrollRef.current
                    if (el) {
                      followRef.current = true
                      el.scrollTop = el.scrollHeight
                      setShowJump(false)
                    }
                  }}
                  className="absolute right-4 bottom-3 flex size-8 items-center justify-center rounded-full border border-border bg-popover/80 text-popover-foreground shadow-md backdrop-blur hover:bg-popover"
                >
                  <ArrowDown className="size-4" />
                </button>
              )}
            </div>
            <div className="shrink-0 pb-3">
              <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2 px-[5px]">
                {currentRules.length > 0 && (
                  <div className="rules-bar flex flex-wrap items-center gap-1.5 px-1">
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <ShieldCheck className="size-3.5" />
                      常に許可
                    </span>
                    {currentRules.map((rule, index) => (
                      <span
                        key={index}
                        className="rule-chip flex h-6 items-center gap-1 rounded-full bg-foreground/5 pr-1 pl-2.5 text-xs text-foreground"
                      >
                        <span className="rule-text">{permissionRuleLabel(rule)}</span>
                        <button
                          type="button"
                          className="rule-revoke flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                          title="このルールを取り消す"
                          onClick={() => void handleRevokeRule(index)}
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {currentQueue.items.length > 0 && (
                  <div className="queued-bar flex flex-col gap-0.5 rounded-xl border border-border bg-card p-1.5">
                    {currentQueue.items.map((text, index) => (
                      <div
                        key={index}
                        className="flex items-center gap-2 rounded-lg px-2 py-1 text-[13px]"
                      >
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {currentQueue.held ? '保留中' : '送信待ち'}
                        </span>
                        <span className="queued-text min-w-0 flex-1 truncate text-foreground">
                          {text}
                        </span>
                        <button
                          type="button"
                          className="queued-remove flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                          title="キューから取り除く"
                          onClick={() => void handleRemoveQueued(index)}
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ))}
                    {currentQueue.held && (
                      <div className="flex justify-end px-1 pt-0.5">
                        <Button size="xs" onClick={() => void handleReleaseQueue()}>
                          キューを送信
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {current.paused && (
                  <div className="paused-banner flex items-center gap-2 rounded-xl border border-chat-warning/40 bg-chat-warning/10 px-3 py-2 text-[13px] text-foreground">
                    <span className="min-w-0 flex-1">
                      この Bot は一時停止中です。送信は拒否されます。
                    </span>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleTogglePaused()}
                    >
                      再開する
                    </Button>
                  </div>
                )}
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
                {showDispatch && (
                  <div className="dispatch-panel rounded-xl border border-border bg-card p-3">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 text-sm font-medium text-card-foreground">
                        ワーカーに作業を依頼
                      </span>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => setShowDispatch(false)}
                      >
                        閉じる
                      </Button>
                    </div>
                    {current.workers.length === 0 || current.projects.length === 0 ? (
                      <div className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        依頼にはワーカーとプロジェクトが必要です。「設定」から
                        プロジェクトとワーカーを追加してください。
                      </div>
                    ) : (
                      <>
                        <div className="mt-2.5 flex gap-2">
                          <select
                            className={cn(fieldClass, 'flex-1')}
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
                            className={cn(fieldClass, 'flex-1')}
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
                          className="mt-2 w-full resize-none rounded-md border border-input bg-transparent px-2.5 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          value={dispatchTask}
                          onChange={(e) => setDispatchTask(e.target.value)}
                          placeholder="ワーカーへの作業内容（例： README の誤字を直して）"
                          rows={3}
                          autoFocus
                        />
                        {dispatchError && (
                          <div className="form-error mt-2 text-xs text-destructive">
                            {dispatchError}
                          </div>
                        )}
                        <div className="mt-2 flex items-center gap-2">
                          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                            Git リポジトリでは新しいワークツリーで作業します。結果は
                            このチャットに戻ります。
                          </span>
                          <Button
                            size="sm"
                            onClick={() => void handleDispatch()}
                            disabled={!dispatchTask.trim()}
                          >
                            依頼する
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                {currentQuestion ? (
                  <QuestionPanel
                    key={currentQuestion.requestId}
                    pending={currentQuestion}
                    onAnswer={(requestId, answers) =>
                      void handleAnswerQuestion(requestId, answers)
                    }
                    onDismiss={(requestId) => void handleDismissQuestion(requestId)}
                  />
                ) : (
                  <div className="composer rounded-xl border border-chat-composer-border bg-chat-composer-surface p-1.5 shadow-xs">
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
                      className="scrollbar-sleek max-h-[8lh] min-h-12 w-full resize-none bg-transparent px-2 pt-1.5 text-sm text-chat-foreground-strong outline-none placeholder:text-chat-foreground-faint disabled:opacity-60"
                    />
                    <div className="flex items-center gap-1.5 px-0.5 pt-0.5">
                      <span className="flex shrink-0 items-center rounded-full bg-foreground/5 px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                        {current.permissionMode === 'ask'
                          ? 'Ask for approval'
                          : 'Full access'}
                      </span>
                      <span className="flex-1" />
                      {currentBusy && (
                        <Button
                          size="icon-round"
                          variant="secondary"
                          aria-label="停止"
                          title="停止"
                          onClick={() => void handleStop()}
                        >
                          <Square className="size-3.5 fill-current" />
                        </Button>
                      )}
                      <Button
                        size="icon-round"
                        variant={currentBusy ? 'secondary' : 'default'}
                        aria-label="送信"
                        title="送信"
                        onClick={() => void handleSend()}
                        disabled={!draft.trim() || current.paused}
                      >
                        <ArrowUp className="size-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
            <p className="text-sm text-chat-foreground">Bots you create will live here.</p>
            <p className="text-[13px] text-chat-foreground-faint">
              Each bot gets its own folder and memory, and an account it may use.
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
