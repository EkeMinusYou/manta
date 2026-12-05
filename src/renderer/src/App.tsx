import { useCallback, useEffect, useState } from 'react'
import type { AgentKind, BotSummary, PermissionMode } from './types'

export default function App(): React.JSX.Element {
  const [bots, setBots] = useState<BotSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [agent, setAgent] = useState<AgentKind>('claude-code')
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('ask')
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const list = await window.manta.listBots()
    setBots(list)
    setSelected((current) => current ?? list[0]?.name ?? null)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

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

  const current = bots.find((bot) => bot.name === selected) ?? null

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
              <span className="bot-name">{bot.name}</span>
              <span className="bot-agent">{bot.agent === 'claude-code' ? 'Claude Code' : 'Codex'}</span>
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
            </div>
            <div className="chat-empty">
              <p>Agent sessions are not wired up yet.</p>
              <p className="chat-empty-sub">This bot&apos;s folder and account are ready.</p>
            </div>
            <div className="composer">
              <input disabled placeholder="Agent sessions come next" />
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
