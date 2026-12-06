import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AccountSummary,
  AgentKind,
  ApprovalDecision,
  BotSummary,
  JournalMessage,
  LoginTarget,
  PermissionMode
} from './types'

interface ChatMessage {
  role: 'user' | 'assistant' | 'system'
  text: string
}

interface PendingApproval {
  requestId: string
  toolName: string
  summary: string
  detail: string
}

interface LoginRun {
  target: LoginTarget
  active: boolean
  output: string
  url: string | null
}

const NEW_ACCOUNT = '__new__'

function agentLabel(kind: AgentKind): string {
  return kind === 'claude-code' ? 'Claude Code' : 'Codex'
}

function loginKeyOf(target: LoginTarget): string {
  return `${target.provider}/${target.name}`
}

function LoginPanel(props: {
  run: LoginRun
  code: string
  onCodeChange: (value: string) => void
  onSend: (target: LoginTarget) => void
  onCancel: (target: LoginTarget) => void
  onDismiss: (target: LoginTarget) => void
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
      {run.output && <pre className="login-output">{run.output}</pre>}
      {run.active && (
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

export default function App(): React.JSX.Element {
  const [bots, setBots] = useState<BotSummary[]>([])
  const [accounts, setAccounts] = useState<AccountSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [agent, setAgent] = useState<AgentKind>('claude-code')
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('ask')
  const [accountChoice, setAccountChoice] = useState<string>(NEW_ACCOUNT)
  const [newAccountName, setNewAccountName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [showAccountForm, setShowAccountForm] = useState(false)
  const [accountName, setAccountName] = useState('')
  const [accountProvider, setAccountProvider] = useState<AgentKind>('claude-code')
  const [accountError, setAccountError] = useState<string | null>(null)
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [loginRuns, setLoginRuns] = useState<Record<string, LoginRun>>({})
  const [loginCode, setLoginCode] = useState('')
  const [approvals, setApprovals] = useState<Record<string, PendingApproval[]>>({})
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
    setSelected((current) => current ?? botList[0]?.name ?? null)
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
            return {
              ...prev,
              [bot.name]: history.map((entry) => ({ role: entry.role, text: entry.text }))
            }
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
    const off = window.manta.onSessionEvent(({ botName, event }) => {
      if (event.type === 'text') {
        setMessages((prev) => {
          const list = [...(prev[botName] ?? [])]
          const last = list[list.length - 1]
          if (last && last.role === 'assistant') {
            list[list.length - 1] = { ...last, text: last.text + event.text }
          } else {
            list.push({ role: 'assistant', text: event.text })
          }
          return { ...prev, [botName]: list }
        })
      } else if (event.type === 'error') {
        setMessages((prev) => ({
          ...prev,
          [botName]: [...(prev[botName] ?? []), { role: 'system', text: event.message }]
        }))
        setBusy((prev) => ({ ...prev, [botName]: false }))
      } else if (event.type === 'notice') {
        setMessages((prev) => ({
          ...prev,
          [botName]: [...(prev[botName] ?? []), { role: 'system', text: event.message }]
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
                detail: event.detail
              }
            ]
          }
        })
      } else if (event.type === 'approval_resolved') {
        setApprovals((prev) => ({
          ...prev,
          [botName]: (prev[botName] ?? []).filter((item) => item.requestId !== event.requestId)
        }))
      } else if (event.type === 'turn_end') {
        setBusy((prev) => ({ ...prev, [botName]: false }))
      } else if (event.type === 'exit') {
        setBusy((prev) => ({ ...prev, [botName]: false }))
        setApprovals((prev) => ({ ...prev, [botName]: [] }))
      }
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.manta.onLoginEvent(({ account, event }) => {
      const key = loginKeyOf(account)
      if (event.type === 'output') {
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
              next[bot.name] = [
                ...(next[bot.name] ?? []),
                { role: 'system', text: event.message }
              ]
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
  const currentAccounts = current ? accounts.filter((a) => a.provider === current.agent) : []

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [currentMessages, currentBusy])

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
        account: createAccountName
      })
      setName('')
      setNewAccountName('')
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
          next[bot.name] = [...(next[bot.name] ?? []), { role: 'system', text: message }]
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

  const dismissLogin = (target: LoginTarget): void => {
    const key = loginKeyOf(target)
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
        [botName]: [
          ...(prev[botName] ?? []),
          { role: 'system', text: err instanceof Error ? err.message : String(err) }
        ]
      }))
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

  const handleSend = async (): Promise<void> => {
    if (!current || !draft.trim() || currentBusy) return
    const botName = current.name
    const text = draft
    setDraft('')
    setMessages((prev) => ({
      ...prev,
      [botName]: [
        ...(prev[botName] ?? []),
        { role: 'user', text },
        { role: 'assistant', text: '' }
      ]
    }))
    setBusy((prev) => ({ ...prev, [botName]: true }))
    try {
      await window.manta.sendMessage(botName, text)
    } catch (err) {
      setMessages((prev) => ({
        ...prev,
        [botName]: [
          ...(prev[botName] ?? []),
          { role: 'system', text: err instanceof Error ? err.message : String(err) }
        ]
      }))
      setBusy((prev) => ({ ...prev, [botName]: false }))
    }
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
              </span>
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
                  {!account.loginStatus.loggedIn && (
                    <button
                      className="header-button account-action"
                      onClick={() => void handleAccountLogin(account)}
                      disabled={run?.active ?? false}
                    >
                      {run?.active ? 'ログイン中…' : 'ログインする'}
                    </button>
                  )}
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
                <span className="login-state on">
                  ログイン済み
                  {current.loginStatus.expired ? '（有効期限切れ）' : ''}
                </span>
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
            </div>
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
              {currentMessages.map((message, index) => (
                <div key={index} className={`message ${message.role}`}>
                  {message.text || (message.role === 'assistant' && currentBusy ? '…' : '')}
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>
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
                  <button
                    className="header-button"
                    onClick={() => void handleApproval(approval.requestId, 'deny')}
                  >
                    拒否
                  </button>
                </div>
                <div className="approval-summary">{approval.summary}</div>
                {approval.detail && approval.detail !== '{}' && (
                  <pre className="approval-detail">{approval.detail}</pre>
                )}
              </div>
            ))}
            {currentLogin && currentTarget && (
              <LoginPanel
                run={currentLogin}
                code={loginCode}
                onCodeChange={setLoginCode}
                onSend={(target) => void handleLoginInput(target)}
                onCancel={(target) => void handleLoginCancel(target)}
                onDismiss={dismissLogin}
              />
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
                placeholder={currentBusy ? 'Working…' : `Message ${current.name}`}
                rows={2}
              />
              <button onClick={() => void handleSend()} disabled={!draft.trim() || currentBusy}>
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
