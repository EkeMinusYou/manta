import SwiftUI

struct ResourceSettings: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  enum Kind { case skills, mcp }
  let kind: Kind
  @Binding var selected: String
  let reload: Int
  @State private var expanded = false
  @State private var loadedAccount: String?
  @State private var commonSkills: [SharedSkill] = []
  @State private var commonServers: [MCPServer] = []
  @State private var commonIssue: String?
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
          title("共通")
          Spacer()
          Button {
            if kind == .skills { open(source.shared, file: false) }
            else { open(source.commonMCP, file: true) }
          } label: {
            Label(kind == .skills ? "フォルダを開く" : "設定ファイルを表示", systemImage: "folder")
          }.buttonStyle(.manta(.link))
        }
        caption(kind == .skills
          ? "すべてのエージェントで使えます。チャットで / を入力して選びます。"
          : "このプロフィールのすべてのエージェントで使う接続です。")
        if let commonIssue { Text(commonIssue).foregroundStyle(Color.mantaWarning) }
        else {
          let count = kind == .skills ? commonSkills.count : commonServers.count
          rows(shared: true, source: source)
          if count > 4 {
            Button {
              expanded.toggle()
            } label: {
              Label(expanded ? "折りたたむ" : "残りの \(count - 4) 件を表示",
                    systemImage: expanded ? "chevron.up" : "chevron.down")
            }.buttonStyle(.manta(.link))
          }
        }
        if let notice { Text(notice).foregroundStyle(display.accent.ink) }
        Hairline().padding(.vertical, 12)
        HStack {
          title("エージェント別")
          Spacer(minLength: 12)
          if let account {
            ChoiceMenu(label: "個別設定を表示するアカウント",
                       selection: Binding(get: { account.id }, set: { selected = $0; notice = nil }),
                       options: store.accounts.map { .init($0.id, $0.label) }, symbol: "cpu")
              .frame(maxWidth: 290)
          }
        }
        if let account {
          if loadedAccount == account.id {
            ForEach(issues, id: \.self) { Text($0).foregroundStyle(Color.mantaWarning) }
            rows(shared: false, source: source)
            if kind == .mcp && servers.contains(where: \.native) {
              caption("「CLI 管理」の接続は " + account.provider.title + " の設定で変更できます。")
            }
          } else { caption("読み込み中…") }
        } else {
          caption("アカウントを追加すると、エージェントごとの設定が表示されます。")
          Button("アカウント設定を開く") { store.settingsPage = .accounts }.buttonStyle(.manta(.link))
        }
      }
      .disabled(busy)
      .task(id: reload + revision) { await refreshCommon(source) }
      .task(id: (account?.id ?? "") + "/" + String(reload + revision)) {
        await refreshIndividual(source)
      }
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

  private func title(_ name: String) -> some View {
    Text(name).font(display.ui(17, .bold)).fixedSize().accessibilityAddTraits(.isHeader)
  }

  private func missing(_ source: AgentResources, shared: Bool) -> [String] {
    let paths = source.mcpFiles.map { $0.0 }.filter { ($0 == source.commonMCP) == shared }
    let present = shared ? commonServers : servers
    return preferences.enabledServers.filter { id in
      paths.contains { id.hasPrefix($0.path + "#") } && !present.contains { $0.id == id }
    }.sorted()
  }

  private func caption(_ value: String) -> some View {
    Text(verbatim: value).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true)
  }

  @ViewBuilder private func rows(shared: Bool, source: AgentResources) -> some View {
    let limit = shared && !expanded ? 4 : Int.max
    if kind == .skills {
      let list = (shared ? commonSkills : skills).prefix(limit)
      if list.isEmpty { caption(shared ? "共通のスキルはありません。" : "このアカウント固有のスキルはありません。") }
      skillRows(list, shared: shared)
    } else {
      let connections = (shared ? commonServers : servers).prefix(limit)
      let absent = missing(source, shared: shared)
      if connections.isEmpty && absent.isEmpty && (shared || issues.isEmpty) {
        caption(shared ? "共通の MCP サーバーはありません。" : "このアカウント固有の MCP サーバーはありません。")
      }
      serverRows(connections, shared: shared, source: source)
      ForEach(absent, id: \.self) { id in
        HStack {
          Text("設定が見つからない MCP · " + String(id.split(separator: "#").last ?? ""))
          Spacer()
          Button("登録解除") { setServer(id, false) }.buttonStyle(.manta(.link))
        }
      }
    }
  }

  private func skillRows(_ list: ArraySlice<SharedSkill>, shared: Bool) -> some View {
    ForEach(list) { skill in
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Text("/" + skill.command).font(display.ui(14, .semibold)).lineLimit(1)
          Text(verbatim: skill.summary).font(display.ui(12)).foregroundStyle(Color.mantaMuted).lineLimit(2)
        }
        Spacer(minLength: 0)
        if !shared && !commonSkills.contains(where: { $0.name == skill.name }) {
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
  }

  private func serverRows(_ connections: ArraySlice<MCPServer>, shared: Bool, source: AgentResources) -> some View {
    ForEach(connections) { server in
      let enabled = preferences.enabledServers.contains(server.id)
      let native = !shared && servers.contains { $0.native && $0.name == server.name }
      let conflict = shared
        ? preferences.enabledServers.contains { $0 != server.id && $0.hasSuffix("#" + server.name) }
        : (commonServers + servers).contains {
          $0.name == server.name && $0.id != server.id && preferences.enabledServers.contains($0.id)
        }
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Label(server.name, systemImage: "cable.connector").font(display.ui(14, .semibold))
          caption(server.unsupported ? "個別設定が必要" : native && !server.native ? "CLI の同名設定を優先" : conflict ? "同名の接続あり" :
                    server.url == nil ? "ローカル" : "HTTPS")
        }
        Spacer(minLength: 0)
        if !shared && !server.unsupported && !commonServers.contains(where: {
          $0.name == server.name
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

  private func refreshCommon(_ source: AgentResources) async {
    commonIssue = nil
    if kind == .skills {
      let list = await Task.detached { SharedSkill.discover(in: source.shared) }.value
      if !Task.isCancelled { commonSkills = list }
    } else {
      do {
        let list = try await Task.detached {
          try MCPServer.read(source.commonMCP, native: false, codex: nil)
        }.value
        if !Task.isCancelled { commonServers = list }
      } catch {
        commonIssue = "共通 MCP の設定を読み込めません。\n" + source.commonMCP.path
      }
    }
  }

  private func refreshIndividual(_ source: AgentResources) async {
    guard let account = source.account else { return }
    loadedAccount = nil
    issues = []
    if kind == .skills {
      let list = await Task.detached { source.skills().filter { $0.provider != nil } }.value
      guard !Task.isCancelled else { return }
      skills = list
    } else {
      let binary = account.provider == .codex ? store.executable(.codex) : nil
      let result = await Task.detached {
        var problems = [String]()
        let servers = source.servers(codex: binary, problems: &problems, includeCommon: false)
        return (servers, problems)
      }.value
      guard !Task.isCancelled else { return }
      servers = result.0
      issues = result.1
    }
    loadedAccount = account.id
  }
}
