import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentKind, BotSummary, PermissionMode } from './types'

interface ChatMessage {
  role: 'user' | 'assistant' | 'system'
  text: string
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
      } else if (event.type === 'turn_end' || event.type === 'exit') {
        setBusy((prev) => ({ ...prev, [botName]: false }))
      }
    })
    return off
  }, [])

  const current = bots.find((bot) => bot.name === selected) ?? null
  const currentMessages = current ? (messages[current.name] ?? []) : []
  const currentBusy = current ? (busy[current.name] ?? false) : false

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
    try {
      await window.manta.openLogin(botName)
      setMessages((prev) => ({
        ...prev,
        [botName]: [
          ...(prev[botName] ?? []),
          {
            role: 'system',
            text: 'ターミナルでログインを開きました。ブラウザでサインインを終えたら「再確認」を押してください。'
          }
        ]
      }))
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
                  <button className="header-button" onClick={() => void handleLogin()}>
                    ログインする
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
