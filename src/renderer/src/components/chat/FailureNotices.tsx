import { useEffect, useState } from 'react'
import { AlertCircle, AlertTriangle, Check, Clock, Info, MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import {
  usageLimitCopyText,
  usageLimitPhase,
  usageLimitWords,
  type UsageLimitAutoState
} from '@shared/usage-limit'
import { Button } from '@renderer/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { t as translate } from '@renderer/lib/i18n'
import type { AgentKind, FailureInfo } from '@renderer/types'
import { formatResetAt, formatTime } from '@renderer/lib/format-datetime'
import { agentLabel } from '@renderer/lib/agent-permissions'

/**
 * The kind-specific next step inside a failed turn's notice row
 * (BENCHMARK §2, audit G8), rendered in Orca's notice anatomy: the
 * guidance copy is Manta's content; the in-row recovery action is
 * Orca's pattern. Guidance only: nothing here retries the turn or
 * switches the account — signing in again is the owner's click on the
 * button, and the account switch stays the header's manual select,
 * exactly as the copy says.
 */
export function FailureGuidance(props: {
  failure: FailureInfo
  agent: AgentKind
  account: string
  /** The account as the owner names it (batch W): display label or slug. */
  accountLabel: string
  loginActive: boolean
  onLogin: () => void
}): React.JSX.Element | null {
  const { failure } = props
  switch (failure.kind) {
    case 'not_authenticated':
      return (
        <div className="failure-guidance flex flex-col items-start gap-2">
          <span>
            {translate('ログインが切れているようです。この Bot のアカウント（')}{props.accountLabel}{translate('）でログインし直してください。')}</span>
          <Button size="xs" onClick={props.onLogin} disabled={props.loginActive}>
            {props.loginActive ? translate('ログイン中…') : translate('ログインし直す')}
          </Button>
        </div>
      )
    case 'usage_limit':
      return (
        <div className="failure-guidance">
          <span>
            {translate('利用上限に達しました。')}{failure.resetsAt
              ? translate('{value} ごろリセットされます。リセット後にメッセージを送ると続けられます。', { value: formatResetAt(failure.resetsAt) })
              : translate('リセット後にメッセージを送ると続けられます。')}
            {translate('急ぐ場合は、上のアカウント切替で別のアカウントに切り替えることもできます（自動では切り替わりません）。')}</span>
        </div>
      )
    case 'rate_limit':
      return (
        <div className="failure-guidance">
          <span>
            {translate('短時間にリクエストが集中し、レート制限にかかりました。少し待ってから送り直してください。')}</span>
        </div>
      )
    case 'cli_missing':
      return (
        <div className="failure-guidance">
          <span>
            {agentLabel(props.agent)} {translate('の CLI がこのマシンに見つかりません。インストールしてから送り直してください。')}</span>
        </div>
      )
    case 'crashed':
      return (
        <div className="failure-guidance flex flex-col items-start gap-1.5">
          <span>{translate('エージェントのプロセスが異常終了しました。')}</span>
          {failure.detail && (
            <details>
              <summary className="cursor-pointer text-xs font-medium text-chat-foreground hover:underline">
                {translate('最後の出力（stderr）')}</summary>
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
export function failureNotice(failure: FailureInfo): {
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

/**
 * Orca's gauge-max icon (its GaugeMaxIcon in the usage-limit card),
 * reused verbatim (Orca is MIT): the dial whose needle is pinned.
 */
function GaugeMaxIcon(props: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={props.className}
    >
      <path d="M3.34 19a10 10 0 1 1 17.32 0" />
      <path d="m12 14 5-5" />
      <path d="M19 6l1.5-1.5" />
    </svg>
  )
}

/**
 * Batch BB (AZ-F1): the usage-limit dock card, Orca's
 * NativeChatUsageLimitCard shape — a frame joined to the composer
 * box below it, shown while the home conversation's latest turn
 * stopped at the agent's usage limit (the failures record is the
 * trigger; the transcript's own notice for that stop is suppressed
 * while the card shows). The right slot swaps by phase: the
 * auto-continue clock tool while waiting, the Continue button once
 * the reset has passed. Orca's account-switch slot, hand-off and
 * auto-continue settings have no Manta counterpart (BENCHMARK §53)
 * and are not faked; the "…" menu carries details / copy-error /
 * cancel.
 */
export function UsageLimitDockCard(props: {
  failure: FailureInfo
  agent: AgentKind
  message: string
  pendingContinue: { fireAt: string } | null
  continueCancelled: boolean
  onCancelAutoContinue: () => void
  onResumeAutoContinue: () => void
  onContinueNow: () => void
}): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  const [detailsOpen, setDetailsOpen] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const phase = usageLimitPhase(props.failure.resetsAt, now)
  const autoState: UsageLimitAutoState = props.pendingContinue
    ? 'scheduled'
    : props.continueCancelled
      ? 'cancelled'
      : 'none'
  const wordsInput = {
    phase,
    autoState,
    agentLabel: agentLabel(props.agent),
    resetsAt: props.failure.resetsAt,
    autoAt: props.pendingContinue?.fireAt,
    formatTime: formatResetAt,
    isToday: (iso: string) =>
      new Date(iso).toDateString() === new Date().toDateString(),
    t: translate
  }
  const words = usageLimitWords(wordsInput)
  const copyText = [usageLimitCopyText(wordsInput), props.message]
    .filter((part) => part.trim() !== '')
    .join('\n')
  const copyError = (): void => {
    try {
      void navigator.clipboard.writeText(copyText).then(undefined, () => {
        toast.error(translate('エラーをコピーできませんでした。'))
      })
    } catch {
      toast.error(translate('エラーをコピーできませんでした。'))
    }
  }
  return (
    <div className="usage-limit-dock -mb-2">
      <div className="rounded-t-xl border border-b-0 border-chat-composer-border bg-muted text-xs text-foreground">
        <div className="flex min-h-8 items-center gap-2 py-[5px] pr-2.5 pl-3.5">
          {phase === 'ready' ? (
            <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-500" />
          ) : (
            <GaugeMaxIcon className="size-3.5 shrink-0 text-chat-warning" />
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-semibold">{words.title}</span>
            {words.subline && (
              <span className="truncate text-muted-foreground tabular-nums">
                {words.subline}
              </span>
            )}
          </div>
          <span className="sr-only" role="status">
            {words.summary}
          </span>
          {phase === 'ready' ? (
            <button
              type="button"
              onClick={props.onContinueNow}
              title={translate('中断したところから続けるよう Agent に依頼します。上限がリセットされてから使ってください。')}
              className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              {translate('続行')}
            </button>
          ) : words.autoTool ? (
            <button
              type="button"
              aria-pressed={words.autoTool.pressed}
              aria-label={words.autoTool.label}
              title={words.autoTool.label}
              onClick={() =>
                words.autoTool?.action === 'cancel'
                  ? props.onCancelAutoContinue()
                  : props.onResumeAutoContinue()
              }
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
            >
              <Clock className="size-3.5" />
            </button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={translate('その他の操作')}
                title={translate('その他の操作')}
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
              >
                <MoreHorizontal className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {props.message && (
                <DropdownMenuItem onSelect={() => setDetailsOpen((v) => !v)}>
                  {detailsOpen
                    ? translate('詳細を非表示')
                    : translate('詳細を表示')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={copyError}>
                {translate('エラーをコピー')}
              </DropdownMenuItem>
              {words.menuCancelLabel && (
                <DropdownMenuItem onSelect={props.onCancelAutoContinue}>
                  {words.menuCancelLabel}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {detailsOpen && props.message && (
          <div className="border-t border-chat-composer-border px-3.5 py-2 break-words whitespace-pre-wrap text-muted-foreground">
            {props.message}
          </div>
        )}
      </div>
    </div>
  )
}
