export default function App(): React.JSX.Element {
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-title">Manta</div>
        <div className="bot-list-empty">No bots yet</div>
      </aside>
      <main className="chat">
        <div className="chat-empty">
          <p>Bots you create will live here.</p>
          <p className="chat-empty-sub">
            Each bot gets its own folder, account, memory, and workers.
          </p>
        </div>
        <div className="composer">
          <input disabled placeholder="Select a bot to start chatting" />
        </div>
      </main>
    </div>
  )
}
