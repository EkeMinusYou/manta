import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentKind, ApprovalDecision, BotSummary, PermissionMode } from './types'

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
  active: boolean
  output: string
  url: string | null
}

export default function App(): React.JSX.Element {
  const [bots, setBots] = useState<BotSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [agent, setAgent] = useState<AgentKind>('claude-code')
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('ask')
  const [error, setError] = useState<string | null>(null)
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [loginRuns, setLoginRuns] = useState<Record<string, LoginRun>>({})
  const [loginCode, setLoginCode] = useState('')
  const [approvals, setApprovals] = useState<Record<string, PendingApproval[]>>({})
  const [draft, setDraft] = useState('')
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  const refresh = useCallback(async () => {
    const list = await window.manta.listBots()
    setBots(list)
    setSelected((current) => current ?? list[0]?.name ?? null)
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
    const off = window.manta.onLoginEvent(({ botName, event }) => {
      if (event.type === 'output') {
        setLoginRuns((prev) => {
          const run = prev[botName] ?? { active: true, output: '', url: null }
          return {
            ...prev,
            [botName]: { ...run, active: true, output: (run.output + event.text).slice(-8000) }
          }
        })
      } else if (event.type === 'url') {
        setLoginRuns((prev) => {
          const run = prev[botName] ?? { active: true, output: '', url: null }
          return { ...prev, [botName]: { ...run, url: event.url } }
        })
      } else if (event.type === 'done') {
        setLoginRuns((prev) => {
          const run = prev[botName] ?? { active: false, output: '', url: null }
          return { ...prev, [botName]: { ...run, active: false } }
        })
        setMessages((prev) => ({
          ...prev,
          [botName]: [...(prev[botName] ?? []), { role: 'system', text: event.message }]
        }))
        if (event.ok) void refresh()
      }
    })
    return off
  }, [refresh])

  const current = bots.find((bot) => bot.name === selected) ?? null
  const currentMessages = current ? (messages[current.name] ?? []) : []
  const currentBusy = current ? (busy[current.name] ?? false) : false
  const currentLogin = current ? (loginRuns[current.name] ?? null) : null
  const currentApprovals = current ? (approvals[current.name] ?? []) : []

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [currentMessages, currentBusy])

  const handleCreate = async (): Promise<void> => {
    setError(null)
    try {
      const bot = await window.manta.createBot({ name: name.trim(), agent, permissionMode })
      setName('')
      setShowForm(false)
      await refresh()
      setSelected(bot.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleLogin = async (): Promise<void> => {
    if (!current) return
    const botName = current.name
    setLoginRuns((prev) => ({ ...prev, [botName]: { active: true, output: '', url: null } }))
    try {
      await window.manta.startLogin(botName)
    } catch (err) {
      setLoginRuns((prev) => ({
        ...prev,
        [botName]: { active: false, output: '', url: null }
      }))
      setMessages((prev) => ({
        ...prev,
        [botName]: [
          ...(prev[botName] ?? []),
          { role: 'system', text: err instanceof Error ? err.message : String(err) }
        ]
      }))
    }
  }

  const handleLoginCancel = async (): Promise<void> => {
    if (!current) return
    await window.manta.cancelLogin(current.name)
  }

  const handleLoginInput = async (): Promise<void> => {
    if (!current || !loginCode.trim()) return
    const code = loginCode
    setLoginCode('')
    await window.manta.sendLoginInput(current.name, code)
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

  const dismissLogin = (): void => {
    if (!current) return
    const botName = current.name
    setLoginRuns((prev) => {
      const next = { ...prev }
      delete next[botName]
      return next
    })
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
                {bot.agent === 'claude-code' ? 'Claude Code' : 'Codex'} ·{' '}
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
            <select value={agent} onChange={(e) => setAgent(e.target.value as AgentKind)}>
              <option value="claude-code">Claude Code</option>
              <option value="codex">Codex</option>
            </select>
            <select
              value={permissionMode}
              onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
            >
              <option value="ask">Ask for approval</option>
              <option value="full">Full access</option>
            </select>
            {error && <div className="form-error">{error}</div>}
            <button onClick={() => void handleCreate()} disabled={!name.trim()}>
              Create
            </button>
          </div>
        )}
      </aside>
      <main className="chat">
        {current ? (
          <>
            <div className="chat-header">
              <span className="chat-bot-name">{current.name}</span>
              <span className="chat-bot-meta">
                {current.agent === 'claude-code' ? 'Claude Code' : 'Codex'} ·{' '}
                {current.permissionMode === 'ask' ? 'Ask for approval' : 'Full access'}
              </span>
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
                    The agent runs in this bot&apos;s own folder, with its own account.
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
            {currentLogin && (
              <div className="login-panel">
                <div className="login-panel-head">
                  <span className="login-panel-title">
                    {currentLogin.active
                      ? 'ログイン中… ブラウザでサインインしてください'
                      : 'ログインは終了しました'}
                  </span>
                  <span className="chat-header-spacer" />
                  {currentLogin.active && currentLogin.url && (
                    <a
                      className="header-button login-open-link"
                      href={currentLogin.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      ブラウザを開く
                    </a>
                  )}
                  {currentLogin.active ? (
                    <button
                      className="header-button"
                      onClick={() => void handleLoginCancel()}
                    >
                      キャンセル
                    </button>
                  ) : (
                    <button className="header-button" onClick={dismissLogin}>
                      閉じる
                    </button>
                  )}
                </div>
                {currentLogin.output && (
                  <pre className="login-output">{currentLogin.output}</pre>
                )}
                {currentLogin.active && (
                  <div className="login-input-row">
                    <input
                      value={loginCode}
                      onChange={(e) => setLoginCode(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void handleLoginInput()
                        }
                      }}
                      placeholder="コードの入力を求められたら、ここに貼り付けて送信"
                    />
                    <button
                      className="header-button"
                      onClick={() => void handleLoginInput()}
                      disabled={!loginCode.trim()}
                    >
                      送信
                    </button>
                  </div>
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
                Each bot gets its own folder, account, memory, and workers.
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
