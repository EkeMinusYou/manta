import { t } from '../lib/i18n'
/*
 * A new bot's first screen (batch G, G5): Orca's BotFirstScreen —
 * who the bot is, then its setup as a checklist read from the
 * kickoff's own state: the agent CLI present, the account signed in,
 * the first message. A missing CLI is discovered here with an
 * install strip (Orca's NativeChatInstallStrip), not as a failed
 * first turn; a failed kickoff offers Try again (bots.kickoff.retry)
 * with toast feedback at the call site. Once the bot has answered
 * once, this screen never shows again — the parent derives that
 * from the journal, as Orca derives its steps from the first turn's
 * rows (shared/bots/bot-setup-steps).
 *
 * Batch AX (SW-17): the checklist is Orca's three steps — create,
 * start the agent, first message. Install and sign-in are not steps
 * of their own; they fold into "start" (their strips below the list
 * carry the actions, as Orca's notices do). The step states derive
 * from the shared setup facts (shared/bot-setup-progress), the same
 * facts the bot settings root's setup-progress header counts.
 */
import { botSetupFacts } from '@shared/bot-setup-progress'
import { Check, Circle, Loader2, RotateCcw, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { BotAvatar } from '@renderer/components/bot-avatar'
import { cn } from '@renderer/lib/class-names'
import type { AgentAvailability, BotSummary, FailureInfo } from '../types'

type StepState = 'pending' | 'running' | 'done' | 'failed'

function StepMark({ state }: { state: StepState }): React.JSX.Element {
  switch (state) {
    case 'done':
      return <Check className="size-3.5 text-chat-foreground-faint" />
    case 'running':
      return <Loader2 className="size-3.5 animate-spin text-chat-foreground-faint" />
    case 'failed':
      return <X className="size-3.5 text-destructive" />
    default:
      return <Circle className="size-3.5 text-chat-foreground-faint" />
  }
}

export function BotFirstScreen(props: {
  bot: BotSummary
  agentLabel: string
  /** The agent CLI's availability; null while the check is running. */
  availability: AgentAvailability | null
  installing: boolean
  installError: string | null
  onInstall: () => void
  /** Starts the bot's login run; its panel docks under the composer. */
  onLogin: () => void
  loginActive: boolean
  /** The kickoff turn is running. */
  busy: boolean
  /** The kickoff (or first turn) failed, with its classified guidance. */
  failure: { message: string; failure?: FailureInfo } | null
  onRetry: () => void
}): React.JSX.Element {
  const { bot } = props
  const installed = props.availability?.installed ?? null
  const loggedIn = bot.loginStatus.loggedIn
  const failed = props.failure !== null && !props.busy

  // The shared setup facts (batch AX): "start" folds the CLI and the
  // sign-in into one step — a missing CLI fails it (the install strip
  // below carries the fix), waiting on sign-in keeps it running (the
  // login strip carries the action), and once the kickoff is under
  // way the agent has started.
  const facts = botSetupFacts({
    cliInstalled: installed,
    signedIn: loggedIn,
    firstRun: bot.firstRun
  })
  const startState: StepState =
    facts.cliInstalled === null
      ? 'running'
      : !facts.cliInstalled
        ? 'failed'
        : !facts.signedIn
          ? 'running'
          : props.busy || failed
            ? 'done'
            : 'running'
  const replyState: StepState = props.busy
    ? 'running'
    : failed
      ? 'failed'
      : facts.signedIn && facts.cliInstalled
        ? 'running'
        : 'pending'

  const steps: Array<{
    id: string
    state: StepState
    label: string
    detail?: string
  }> = [
    { id: 'create', state: 'done', label: t('ボットを作成') },
    {
      id: 'start',
      state: startState,
      label: t('{agentLabel} を起動', { agentLabel: props.agentLabel }),
      detail:
        installed === false
          ? t('{agentLabel} の CLI がこの Mac に見つかりません。', { agentLabel: props.agentLabel })
          : installed && !loggedIn
            ? t('アカウント「{account}」はまだログインしていません。', { account: bot.account })
            : undefined
    },
    {
      id: 'reply',
      state: replyState,
      label: t('最初のメッセージ'),
      detail: failed
        ? (props.failure?.message.split('\n')[0] ?? t('ターンが失敗しました'))
        : undefined
    }
  ]

  return (
    <div className="bot-first-screen flex h-full flex-col items-center justify-center overflow-y-auto px-6 pb-10">
      <BotAvatar
        name={bot.name}
        avatar={bot.avatar}
        color={bot.avatarColor}
        className={cn('size-20 rounded-2xl text-3xl', !failed && 'animate-pulse')}
      />
      <span className="pt-4 text-xl font-semibold text-chat-foreground-strong">
        {bot.name}
      </span>
      <span className="pt-1 text-sm text-chat-foreground-faint">
        {t('新規ボット · {agentLabel} で動作', { agentLabel: props.agentLabel })}</span>
      {bot.purpose && (
        <span className="max-w-md pt-1 text-center text-[13px] text-chat-foreground-faint">
          {bot.purpose}
        </span>
      )}
      <div className="mt-6 w-96 max-w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground">
        <ol className="flex flex-col">
          {steps.map((step) => (
            <li key={step.id} className="flex flex-col gap-0.5 py-1">
              <div className="flex items-center gap-2">
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <StepMark state={step.state} />
                </span>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    step.state === 'pending' && 'text-muted-foreground',
                    step.state === 'failed' && 'text-destructive'
                  )}
                >
                  {step.label}
                </span>
              </div>
              {step.detail && !(step.id === 'start' && installed === false) && (
                <p className="ml-6 line-clamp-3 text-xs break-words text-muted-foreground">
                  {step.detail}
                </p>
              )}
            </li>
          ))}
        </ol>
        {installed === false && (
          <div className="mt-1 border-t border-border pt-2 pb-1">
            <p className="text-xs leading-relaxed text-muted-foreground">
              {props.agentLabel} {t('の CLI をインストールします:')}</p>
            <code className="mt-1 block rounded-md bg-muted px-2 py-1 font-mono text-xs break-all text-foreground">
              {props.availability?.installCommand}
            </code>
            {props.installError && (
              <p className="form-error mt-1 text-xs text-destructive">
                {props.installError}
              </p>
            )}
            <div className="mt-2 flex justify-end">
              <Button
                size="xs"
                disabled={props.installing}
                onClick={props.onInstall}
              >
                {props.installing ? (
                  <>
                    <Loader2 className="animate-spin" />
                    {t('インストール中…')}</>
                ) : (
                  t('インストール')
                )}
              </Button>
            </div>
          </div>
        )}
        {installed && !loggedIn && (
          <div className="mt-1 flex items-center gap-2 border-t border-border pt-2">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">
              {t('ログインすると Bot が使えるようになります。')}</span>
            <Button
              size="xs"
              disabled={props.loginActive}
              onClick={props.onLogin}
            >
              {props.loginActive ? t('ログイン中…') : t('ログインする')}
            </Button>
          </div>
        )}
        {failed && installed && loggedIn && (
          <div className="mt-1 flex items-center gap-2 border-t border-border pt-2">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">
              {t('設定を完了できませんでした')}</span>
            <Button size="xs" variant="outline" onClick={props.onRetry}>
              <RotateCcw />
              {t('再試行')}</Button>
          </div>
        )}
      </div>
    </div>
  )
}
