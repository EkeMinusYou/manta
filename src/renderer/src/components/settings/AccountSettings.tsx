import { useCallback, useEffect, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Loader2,
  Pencil,
  Trash2,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import {
  isImeCompositionKeyDown
} from '@renderer/lib/text-input/ime/ime-composition-keyboard-event'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Badge } from '@renderer/components/ui/badge'
import { cn } from '@renderer/lib/class-names'
import { t as translate } from '@renderer/lib/i18n'
import type { AccountSummary, LoginTarget, AgyAuthSummary } from '@renderer/types'
import type { LoginRun } from '@renderer/lib/login-run'
import { loginKeyOf } from '@renderer/lib/login-run'
import { agentLabel } from '@renderer/lib/agent-permissions'
import { UsageBlock } from '@renderer/components/usage/UsageStrip'

/**
 * The sign-in panel, on Orca's anatomy (CodexLoginLinkNotice +
 * HostAccountSignInPrompt + the Antigravity paste-code panel): a
 * status line, the sign-in URL as a mono chip with copy/open actions,
 * and a paste-code form while the flow is live. All three providers
 * run the same pipe-based flow (the CLI prints its URL and reads the
 * pasted code from stdin), so one panel serves every provider — there
 * is no embedded terminal. The run's outcome lands in the chat as a
 * system line, as it always has, and — batch AA — also stays on the
 * run itself, rendered under the title until the panel is dismissed
 * or a new run starts: a refusal that only appears in another bot's
 * chat reads, from Settings, as a click that did nothing.
 */
/**
 * The Antigravity sign-in alternatives (batch L, F9): beside the
 * Google browser flow, an account can sign in with a Gemini API key
 * (sealed by the OS keyring in main — the key is typed here once and
 * never shown back) or through Google Agent Platform, which reads
 * this Mac's ADC file. The method is a property of the account.
 */
function AgyAuthEditor(props: {
  target: LoginTarget
  onChanged?: () => void
}): React.JSX.Element {
  const { target } = props
  const [summary, setSummary] = useState<AgyAuthSummary | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [project, setProject] = useState('')
  const [location, setLocation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const accounts = await window.manta.listAccounts()
    const account = accounts.find(
      (entry) => entry.provider === target.provider && entry.name === target.name
    )
    const found = account?.agyAuthSummary ?? null
    setSummary(
      found ?? { method: 'google', hasSavedKey: false, adcPresent: false }
    )
    setProject(found?.gcpProject ?? '')
    setLocation(found?.gcpLocation ?? '')
  }, [target.provider, target.name])

  useEffect(() => {
    void load().catch(() => undefined)
  }, [load])

  const apply = async (run: () => Promise<AgyAuthSummary | null>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const next = await run()
      if (next) setSummary(next)
      props.onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (!summary) return <></>
  const method = summary.method
  return (
    <div className="space-y-2 border-t border-border/50 pt-2">
      <p className="text-xs font-medium text-foreground">{translate('サインイン方法')}</p>
      <div className="space-y-1">
        {(
          [
            { value: 'google', label: translate('Google でサインイン（上のフロー）') },
            { value: 'gemini-api-key', label: translate('Gemini API キー') },
            { value: 'agent-platform', label: translate('Google Agent Platform（ADC）') }
          ] as const
        ).map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
          >
            <input
              type="radio"
              name={`agy-auth-${target.name}`}
              checked={method === option.value}
              disabled={busy}
              onChange={() =>
                void apply(() =>
                  window.manta.setAgyAuth(target, { method: option.value })
                )
              }
            />
            {option.label}
          </label>
        ))}
      </div>
      {method === 'gemini-api-key' && (
        <div className="space-y-1.5">
          {summary.hasSavedKey ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {translate('API キーは保存済みです（キーチェーンで保護されています）')}</span>
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                disabled={busy}
                onClick={() =>
                  void apply(() => window.manta.clearAgyApiKey(target))
                }
              >
                {translate('削除')}</Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Input
                className="h-8 flex-1"
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder={translate('Gemini API キーを貼り付け')}
                autoComplete="off"
                spellCheck={false}
              />
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                disabled={busy || !keyInput.trim()}
                onClick={() =>
                  void apply(async () => {
                    const next = await window.manta.setAgyApiKey(target, keyInput)
                    setKeyInput('')
                    return next
                  })
                }
              >
                {translate('保存')}</Button>
            </div>
          )}
          <p className="text-2xs leading-4 text-muted-foreground">
            {translate("キーはこの Mac のキーチェーンで暗号化して保存され、起動時に GEMINI_API_KEY\n            としてだけ渡されます。")}</p>
        </div>
      )}
      {method === 'agent-platform' && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Input
              className="h-8 flex-1"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              placeholder={translate('Google Cloud プロジェクト（任意）')}
              autoComplete="off"
              spellCheck={false}
            />
            <Input
              className="h-8 w-32"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder={translate('場所（global）')}
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              disabled={busy}
              onClick={() =>
                void apply(() =>
                  window.manta.setAgyAuth(target, {
                    method: 'agent-platform',
                    gcpProject: project.trim() || undefined,
                    gcpLocation: location.trim() || undefined
                  })
                )
              }
            >
              {translate('保存')}</Button>
          </div>
          <p className="text-2xs leading-4 text-muted-foreground">
            {summary.adcPresent
              ? translate('この Mac の ADC（application_default_credentials.json）を使います。')
              : translate('この Mac に ADC が見つかりません。gcloud auth application-default login で用意してください。')}
            {translate('プロジェクト・場所を空にすると ADC と gcloud の設定から解決します。')}</p>
        </div>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

export function GoAccess(props: {
  active: boolean
  ready: boolean
  credential?: 'console' | 'key'
  message?: string | null
  onCheck: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  const [copied, setCopied] = useState<'account' | 'key' | null>(null)
  const command = !props.active && !props.ready && props.message?.startsWith('cd ') ? props.message : null
  const copy = async (value: string, kind: 'account' | 'key'): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(kind)
    } catch {
      toast.error(translate('コピーできませんでした'))
    }
  }
  const status = props.active ? translate('OpenCode Go を確認中…')
    : props.ready ? translate('OpenCode Go を利用できます')
    : props.credential === 'console'
      ? translate('OpenCode に接続済みですが Go モデルがありません。契約先と接続を確認してください。')
      : command ? translate('未ログイン') : props.message || translate('認証を確認できませんでした')
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="font-medium">{status}</span>
        <Button size="xs" variant="outline" disabled={props.active} onClick={() => {
          setCopied(null)
          props.onCheck()
        }}>{translate('認証を再確認')}</Button>
      </div>
      {props.ready && !props.active && props.children}
      {command && <details className="space-y-2">
        <summary className="cursor-pointer">{translate('ログイン手順を表示')}</summary>
        <p>{translate('ターミナルで実行し、OpenCode → OpenCode account を選んでブラウザでログインしてください。完了後に再確認を押してください。')}</p>
        <Button size="xs" variant="outline" onClick={() => void copy(command, 'account')}>
          {copied === 'account' ? translate('コピーしました') : translate('コマンドをコピー')}
        </Button>
        <details>
          <summary className="cursor-pointer">{translate('コマンドを表示')}</summary>
          <code className="block select-text break-all">{command}</code>
        </details>
        <details className="space-y-2">
          <summary className="cursor-pointer">{translate('Go キーを使う（任意）')}</summary>
          <p>{translate('既存の Go キーを使う場合だけ、専用コマンドを実行して CLI の入力欄に入力してください。')}</p>
          <Button size="xs" variant="outline" onClick={() => void copy(
            command.replace(/auth login --standalone$/, 'auth login opencode-go --standalone'), 'key'
          )}>{copied === 'key' ? translate('コピーしました') : translate('キー用コマンドをコピー（任意）')}</Button>
        </details>
      </details>}
    </div>
  )
}

export function LoginPanel(props: {
  onCheck: () => void
  run: LoginRun
  /** Send the pasted sign-in code; the panel clears its own field. */
  onSend: (target: LoginTarget, code: string) => void
  onCancel: (target: LoginTarget) => void
  onDismiss: (target: LoginTarget) => void
}): React.JSX.Element {
  const { run } = props
  const target = run.target
  const [copied, setCopied] = useState(false)
  const [codeCopied, setCodeCopied] = useState(false)
  // The code field is local (#127): one character used to re-render
  // the whole app (the value lived in App state).
  const [code, setCode] = useState('')

  if (target.provider === 'opencode-go') {
    return (
      <div className="login-panel rounded-md border p-3 text-xs" data-login-panel={loginKeyOf(target)} tabIndex={-1}>
        <Button size="xs" variant="ghost" onClick={() => props.onDismiss(target)}>{translate('閉じる')}</Button>
        <GoAccess key={loginKeyOf(target)} active={run.active} ready={run.ok === true}
          credential={run.goCredential} message={run.message} onCheck={props.onCheck} />
      </div>
    )
  }

  const copyUserCode = (): void => {
    if (!run.userCode) return
    void navigator.clipboard
      .writeText(run.userCode)
      .then(() => {
        setCodeCopied(true)
        window.setTimeout(() => setCodeCopied(false), 2000)
      })
      .catch(() => {
        // The code stays visible in the chip for a manual copy.
      })
  }

  const copyUrl = (): void => {
    if (!run.url) return
    void navigator.clipboard
      .writeText(run.url)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => {
        // Clipboard access can fail in a background window; the URL
        // stays visible in the chip for a manual copy.
      })
  }

  return (
    <div
      className="login-panel space-y-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2"
      data-login-panel={loginKeyOf(target)}
      tabIndex={-1}
    >
      <div className="flex items-start justify-between gap-2">
        <p
          role="status"
          className="login-panel-title flex min-w-0 items-center gap-1.5 pt-0.5 text-xs text-muted-foreground"
        >
          {run.active && <Loader2 className="size-3 shrink-0 animate-spin" />}
          <span className="min-w-0">
            {run.active
              ? translate('ログイン中（{value} / {name}）… ブラウザでサインインしてください', { value: agentLabel(target.provider), name: target.name })
              : translate('ログインは終了しました（{value} / {name}）', { value: agentLabel(target.provider), name: target.name })}
          </span>
        </p>
        {run.active ? (
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            onClick={() => props.onCancel(target)}
          >
            <X />
            {translate('キャンセル')}</Button>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            onClick={() => props.onDismiss(target)}
          >
            <X />
            {translate('閉じる')}</Button>
        )}
      </div>
      {!run.active && run.message && (
        <p
          role="alert"
          className={
            run.ok
              ? 'login-panel-outcome text-xs text-muted-foreground'
              : 'login-panel-outcome text-xs text-destructive'
          }
        >
          {run.message}
        </p>
      )}
      {run.url && run.userCode && (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 font-mono text-[11px] text-foreground/80">
            {run.userCode}
          </span>
          <Button size="xs" variant="outline" className="shrink-0" onClick={copyUserCode}>
            {codeCopied ? <Check /> : <Copy />}
            {codeCopied ? translate('コピーしました') : translate('コードをコピー')}
          </Button>
        </div>
      )}
      {run.url && (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 font-mono text-[11px] text-foreground/80">
            {run.url}
          </span>
          <Button size="xs" variant="outline" className="shrink-0" onClick={copyUrl}>
            {copied ? <Check /> : <Copy />}
            {copied ? translate('コピーしました') : translate('リンクをコピー')}
          </Button>
          <Button size="xs" variant="ghost" className="shrink-0" asChild>
            <a href={run.url} target="_blank" rel="noreferrer">
              <ExternalLink />
              {translate('開く')}</a>
          </Button>
        </div>
      )}
      {run.active && target.provider !== 'codex' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!code.trim()) return
            props.onSend(target, code)
            setCode('')
          }}
        >
          <p className="pb-1.5 text-xs text-muted-foreground">
            {translate('サインイン後にページにコードが表示されたら、ここに貼り付けてください。')}</p>
          <div className="flex items-center gap-2">
            <Input
              className="h-8 flex-1"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={translate('コードを貼り付け')}
              maxLength={4096}
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              className="min-w-20 shrink-0"
              disabled={!code.trim()}
            >
              {translate('続ける')}</Button>
          </div>
        </form>
      )}
      {target.provider === 'antigravity' && <AgyAuthEditor target={target} />}
    </div>
  )
}

export function AccountCard(props: {
  account: AccountSummary
  loginActive: boolean
  onLogin: (account: AccountSummary) => void
  onDelete: (account: AccountSummary) => void
  /** Set or clear (null) the account's display label (batch W). */
  onRename: (account: AccountSummary, label: string | null) => void
  /** Copy a sign-in link instead of starting the flow here (batch BN-3, claude-code only). */
  onCopyLink?: (account: AccountSummary) => void
  onRefreshConfig?: (account: AccountSummary) => void
  /** Provider-order moves (batch R); absent at the list's edges. */
  onMoveUp?: () => void
  onMoveDown?: () => void
}): React.JSX.Element {
  const { account } = props
  const attention = !account.loginStatus.loggedIn
  // The display-label editor (batch W): the name line swaps for an
  // input; saving an empty field clears the label back to the slug.
  const [editingLabel, setEditingLabel] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  return (
    <div
      className={cn(
        'account-card relative flex items-center justify-between gap-2.5 rounded-md border px-3 py-2.5',
        attention ? 'border-destructive/50 bg-destructive/5' : 'border-border/70'
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {editingLabel ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <Input
                className="h-7 w-44"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onKeyDown={(e) => {
                  // Enter saves, Escape cancels (batch BN-3, Orca's
                  // ManagedAccountDisplayNameEditor).
                  if (e.key === 'Enter' && !isImeCompositionKeyDown(e)) {
                    e.preventDefault()
                    props.onRename(account, labelDraft.trim() ? labelDraft : null)
                    setEditingLabel(false)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setEditingLabel(false)
                  }
                }}
                placeholder={translate('表示名')}
                aria-label={translate('表示名')}
                maxLength={120}
                autoFocus
                onFocus={(e) => e.target.select()}
              />
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  props.onRename(account, labelDraft.trim() ? labelDraft : null)
                  setEditingLabel(false)
                }}
              >
                {translate('保存')}</Button>
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => setEditingLabel(false)}
              >
                {translate('キャンセル')}</Button>
            </span>
          ) : (
            <>
              <span className="truncate text-sm leading-5 font-medium">
                {account.displayName ?? account.name}
              </span>
              {account.displayName && (
                <span className="truncate text-xs leading-4 text-muted-foreground">
                  {account.name}
                </span>
              )}
              <button
                type="button"
                className="flex size-[26px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                title={translate('表示名を変更')}
                aria-label={translate('表示名を変更')}
                onClick={() => {
                  setLabelDraft(account.displayName ?? '')
                  setEditingLabel(true)
                }}
              >
                <Pencil className="size-3.5" />
              </button>
            </>
          )}
          <Badge variant="accountRuntimeTag">{agentLabel(account.provider)}</Badge>
          {attention && <Badge variant="accountAttentionTag">{translate('要ログイン')}</Badge>}
        </div>
        <div
          className={cn(
            'truncate text-2xs leading-4',
            attention ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {account.loginStatus.goCredential === 'console'
            ? account.loginStatus.loggedIn ? translate('OpenCode アカウントで Go を確認しました。')
              : translate('OpenCode に接続済みですが Go モデルがありません。契約先と接続を確認してください。')
            : account.loginStatus.loggedIn
            ? account.identity
              ? `${account.identity.email}${account.identity.organizationName ? ` · ${account.identity.organizationName}` : ''}`
              : translate('ログイン済み')
            : translate('未ログイン — ログインすると Bot が使えるようになります')}
        </div>
        {account.provider === 'antigravity' &&
          account.agyAuthSummary &&
          account.agyAuthSummary.method !== 'google' && (
            <div className="truncate text-2xs leading-4 text-muted-foreground">
              {translate('サインイン方法：')}{account.agyAuthSummary.method === 'gemini-api-key'
                ? translate('Gemini API キー')
                : translate('Google Agent Platform（ADC）')}
            </div>
          )}
        {account.configSync?.warning && (
          <div className="flex items-start gap-1.5 text-2xs leading-4 text-destructive">
            <span className="min-w-0 flex-1">{account.configSync.warning}</span>
            {props.onRefreshConfig && (
              <button
                type="button"
                className="shrink-0 underline underline-offset-2"
                onClick={() => props.onRefreshConfig?.(account)}
              >
                {translate('再同期')}</button>
            )}
          </div>
        )}
        {account.loginStatus.loggedIn && (
          <UsageBlock provider={account.provider} account={account.name} />
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {props.onMoveUp && (
          <button
            type="button"
            className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            title={translate('上へ')}
            aria-label={translate('アカウントを上へ')}
            onClick={() => props.onMoveUp?.()}
          >
            <ChevronUp className="size-3.5" />
          </button>
        )}
        {props.onMoveDown && (
          <button
            type="button"
            className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            title={translate('下へ')}
            aria-label={translate('アカウントを下へ')}
            onClick={() => props.onMoveDown?.()}
          >
            <ChevronDown className="size-3.5" />
          </button>
        )}
        {props.onCopyLink && account.provider === 'claude-code' && (
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => props.onCopyLink?.(account)}
            disabled={props.loginActive}
          >
            {translate('サインインリンクをコピー')}
          </Button>
        )}
        <Button
          size="xs"
          variant="secondary"
          onClick={() => props.onLogin(account)}
          disabled={props.loginActive}
        >
          {props.loginActive
            ? translate('ログイン中…')
            : account.provider === 'opencode-go' && account.loginStatus.loggedIn
              ? translate('認証を再確認')
            : account.loginStatus.loggedIn
              ? translate('ログインし直す')
              : translate('ログインする')}
        </Button>
        <button
          type="button"
          className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          title={translate('アカウントを削除')}
          aria-label={translate('アカウントを削除')}
          onClick={() => props.onDelete(account)}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
