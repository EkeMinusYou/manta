import SwiftUI

struct ResourceSettings: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @State private var selected = ""
  @State private var revision = 0
  @State private var skills: [SharedSkill] = []
  @State private var servers: [MCPServer] = []
  @State private var issues: [String] = []
  @State private var sharing: SharedSkill?
  @State private var copying: MCPServer?
  @State private var enabling: MCPServer?
  @State private var busy = false
  @State private var notice: String?

  private var account: Account? {
    store.accounts.first { $0.id == selected } ?? store.accounts.first { $0.id == store.bot?.main.accountID }
      ?? store.accounts.first
  }

  private var preferences: ResourcePreferences { store.library.resources ?? ResourcePreferences() }
  private var source: AgentResources? { store.resources(for: account) }

  var body: some View {
    if let source {
      VStack(alignment: .leading, spacing: 14) {
        HStack {
          if let account {
            ChoiceMenu(label: "アカウント", selection: Binding(get: { account.id }, set: { selected = $0 }),
                       options: store.accounts.map { .init($0.id, $0.label) }, symbol: "cpu")
              .frame(maxWidth: 320)
          }
          Spacer()
          Button("再読み込み") { revision += 1 }.buttonStyle(.manta(.link))
        }
        caption("スキルはチャットで / を入力して選べます。MCP は依頼に応じてエージェントが使います。")
        if let notice { Text(notice).foregroundStyle(display.accent.ink) }
        ForEach(issues, id: \.self) { Text($0).foregroundStyle(Color.mantaWarning) }
        group(shared: true, source: source)
        if let account {
          Hairline().padding(.vertical, 6)
          group(shared: false, source: source)
          caption("「CLI 管理」の接続は " + account.provider.title + " の設定で変更できます。スキルのスイッチは Manta の候補と送信内容に適用されます。")
        }
        ForEach(missing(source), id: \.self) { id in
          HStack {
            Text("設定が見つからない MCP · " + String(id.split(separator: "#").last ?? ""))
            Spacer()
            Button("登録解除") { setServer(id, false) }.buttonStyle(.manta(.link))
          }
        }
      }
      .disabled(busy)
      .task(id: (account?.id ?? "") + "/" + String(revision)) { await refresh(source) }
      .alert("共通スキルに追加しますか？", isPresented: presenting($sharing), presenting: sharing) { skill in
        Button("元を残してコピー") { transfer(skill, source, move: false) }
        if skill.canMove {
          Button("共通に移動", role: .destructive) { transfer(skill, source, move: true) }
        }
        Button("キャンセル", role: .cancel) {}
      } message: { skill in
        Text("/" + skill.name + " のフォルダ全体を ~/.agents/skills/ にコピーします。すべてのプロフィールから参照できます。移動の場合は検証後に元をゴミ箱に移します。")
      }
      .alert("共通 MCP にコピーしますか？", isPresented: presenting($copying), presenting: copying) { server in
        Button("元を残してコピー") { copyServer(server, source, switchToCommon: false) }
        if !server.native && preferences.enabledServers.contains(server.id) {
          Button("コピーして共通に切り替える") { copyServer(server, source, switchToCommon: true) }
        }
        Button("キャンセル", role: .cancel) {}
      } message: { server in
        Text(server.name + "\n" + server.detail + "\n全プロフィールで参照できます。引数や URL に認証情報がないことを確認してください。")
      }
      .alert("MCP を有効にしますか？", isPresented: presenting($enabling), presenting: enabling) { server in
        Button("有効にする") { setServer(server.id, true) }
        Button("キャンセル", role: .cancel) {}
      } message: { server in
        Text(server.name + "\n" + server.detail + "\n" + (server.file == source.commonMCP
          ? "このプロフィールの全エージェントが次回から使用します。" : "選択したエージェントの次回の実行から使用します。"))
      }
    }
  }

  private func presenting<T>(_ item: Binding<T?>) -> Binding<Bool> {
    Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
  }

  private func missing(_ source: AgentResources) -> [String] {
    let paths = source.mcpFiles.map { $0.0 }
    return preferences.enabledServers.filter { id in
      paths.contains { id.hasPrefix($0.path + "#") } && !servers.contains { $0.id == id }
    }.sorted()
  }

  private func caption(_ value: String) -> some View {
    Text(verbatim: value).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true)
  }

  @ViewBuilder private func group(shared: Bool, source: AgentResources) -> some View {
    let list = skills.filter { ($0.provider == nil) == shared }
    let connections = servers.filter { ($0.file == source.commonMCP) == shared }
    HStack {
      Text(shared ? "共通" : (account?.provider.title ?? "") + " 固有").font(display.ui(17, .bold))
      Spacer()
      if shared {
        Button("スキルフォルダ") { open(source.shared, file: false) }.buttonStyle(.manta(.link))
        Button("MCP 設定") { open(source.commonMCP, file: true) }.buttonStyle(.manta(.link))
      }
    }.padding(.top, 8)
    if shared { caption("共通 MCP の有効化はこのプロフィール全体に適用されます。") }
    if list.isEmpty && connections.isEmpty { caption("スキルと MCP はまだありません。") }
    ForEach(list) { skill in
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Text("/" + skill.command).font(display.ui(14, .semibold)).lineLimit(1)
          Text(verbatim: skill.summary).font(display.ui(12)).foregroundStyle(Color.mantaMuted).lineLimit(2)
        }
        Spacer(minLength: 0)
        if !shared && !skills.contains(where: { $0.provider == nil && $0.name == skill.name }) {
          Button("共通に追加…") { sharing = skill }.buttonStyle(.manta(.link)).fixedSize()
        }
        reveal(skill.file)
        Toggle("補完に表示", isOn: Binding(get: { !preferences.hiddenSkills.contains(skill.id) }, set: { on in
          store.updateResources { prefs in
            if on { prefs.hiddenSkills.remove(skill.id) } else { prefs.hiddenSkills.insert(skill.id) }
          }
        })).toggleStyle(MantaSwitch(showsLabel: false))
      }
    }
    ForEach(connections) { server in
      let enabled = preferences.enabledServers.contains(server.id)
      let native = servers.contains { $0.native && $0.name == server.name }
      let conflict = servers.contains { $0.name == server.name && $0.id != server.id &&
        preferences.enabledServers.contains($0.id) }
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Label(server.name, systemImage: "cable.connector").font(display.ui(14, .semibold))
          caption(server.unsupported ? "MCP · 個別設定が必要" : native && !server.native ? "MCP · CLI の同名設定を優先" : conflict ? "MCP · 同名の接続あり" :
                    server.url == nil ? "MCP · ローカル" : "MCP · HTTPS")
        }
        Spacer(minLength: 0)
        if !shared && !server.unsupported && !servers.contains(where: {
          $0.file == source.commonMCP && $0.name == server.name
        }) {
          Button("共通に追加…") { copying = server }.buttonStyle(.manta(.link)).fixedSize()
        }
        reveal(server.file)
        if server.native { caption("CLI 管理") }
        else {
          Toggle("MCP を有効化", isOn: Binding(get: { enabled }, set: { value in
            if value { enabling = server } else { setServer(server.id, false) }
          })).toggleStyle(MantaSwitch(showsLabel: false)).disabled(!enabled && (server.unsupported || conflict || (!shared && native)))
        }
      }
    }
  }

  private func reveal(_ file: URL) -> some View {
    Button { NSWorkspace.shared.activateFileViewerSelecting([file]) } label: {
      Image(systemName: "folder")
    }.buttonStyle(PanelButton()).help(file.path).accessibilityLabel("Finder に表示")
  }

  private func open(_ url: URL, file: Bool) {
    do {
      try FileManager.default.createDirectory(at: file ? url.deletingLastPathComponent() : url,
                                              withIntermediateDirectories: true)
      if file && !FileManager.default.fileExists(atPath: url.path) {
        try Data(#"{"mcpServers":{}}"#.utf8).write(to: url, options: .withoutOverwriting)
      }
      if file { NSWorkspace.shared.activateFileViewerSelecting([url]) }
      else { NSWorkspace.shared.open(url) }
    } catch { issues = [error.localizedDescription] }
  }

  private func copyServer(_ server: MCPServer, _ source: AgentResources, switchToCommon: Bool) {
    do {
      try server.share(to: source.commonMCP)
      if switchToCommon {
        store.updateResources {
          $0.enabledServers.remove(server.id)
          $0.enabledServers.insert(source.commonMCP.path + "#" + server.name)
        }
      }
      notice = switchToCommon ? "共通設定に切り替えました。元の設定は残ります。"
        : "共通に追加しました。利用するプロフィールで有効にしてください。"
      revision += 1
    } catch { issues = [error.localizedDescription] }
  }

  private func setServer(_ id: String, _ on: Bool) {
    store.updateResources {
      if on { $0.enabledServers.insert(id) } else { $0.enabledServers.remove(id) }
    }
  }

  private func transfer(_ skill: SharedSkill, _ source: AgentResources, move: Bool) {
    busy = true
    Task {
      defer { busy = false }
      do {
        try await Task.detached { try skill.share(in: source.shared, move: move) }.value
        notice = "共通に /" + skill.name + " を追加しました。"
        revision += 1
      } catch { issues = [error.localizedDescription] }
    }
  }

  private func refresh(_ source: AgentResources) async {
    skills = []
    servers = []
    issues = []
    let binary = account?.provider == .codex ? store.executable(.codex) : nil
    let result = await Task.detached {
      var issues = [String]()
      let servers = source.servers(codex: binary, problems: &issues)
      return (source.skills(), servers, issues)
    }.value
    guard !Task.isCancelled else { return }
    skills = result.0
    servers = result.1
    issues = result.2
  }
}
