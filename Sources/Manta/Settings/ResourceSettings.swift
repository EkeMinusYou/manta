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
  @State private var action: ResourceAction?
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
          }.mantaButtonStyle(.manta(.link))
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
            }.mantaButtonStyle(.manta(.link))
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
          Button("アカウント設定を開く") { store.settingsPage = .accounts }.mantaButtonStyle(.manta(.link))
        }
      }
      .task(id: reload + revision) { await refreshCommon(source) }
      .task(id: (account?.id ?? "") + "/" + String(reload + revision)) {
        await refreshIndividual(source)
      }
      .mantaSheet(item: $action) { item in
        ResourceTransferSheet(action: item, source: source, exists: alreadyShared(item),
                              active: isActive(item)) { move, switchToCommon in
          try await perform(item, source: source, move: move, switchToCommon: switchToCommon)
        }.presentationSizing(.fitted)
      }
    }
  }

  private func isActive(_ item: ResourceAction) -> Bool {
    guard case .server(let server) = item else { return false }
    return preferences.enabledServers.contains(server.id)
  }

  private func alreadyShared(_ item: ResourceAction) -> Bool {
    switch item {
    case .skill(let skill): commonSkills.contains { $0.name == skill.name }
    case .server(let server): commonServers.contains { $0.name == server.name }
    case .enable: false
    }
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
          Button("登録解除") { setServer(id, false) }.mantaButtonStyle(.manta(.link))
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
        if !shared {
          let exists = alreadyShared(.skill(skill))
          if !exists || skill.canMove {
            Button(exists ? "元を整理…" : "共通に追加…") { action = .skill(skill) }
              .mantaButtonStyle(.manta(.link)).fixedSize()
          }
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
        if !shared && !server.unsupported {
          let sameName = commonServers.first { $0.name == server.name }
          if sameName == nil || (sameName.map(server.matches) == true && server.canMove) {
            Button(sameName == nil ? "共通に追加…" : "元を整理…") { action = .server(server) }
              .mantaButtonStyle(.manta(.link)).fixedSize()
          }
        }
        reveal(server.file)
        if server.native { caption("CLI 管理") }
        else {
          Toggle("MCP を有効化", isOn: Binding(get: { enabled }, set: { value in
            if value { action = .enable(server) } else { setServer(server.id, false) }
          })).toggleStyle(MantaSwitch(showsLabel: false)).disabled(!enabled && (server.unsupported || conflict || (!shared && native)))
        }
      }
    }
  }

  private func reveal(_ file: URL) -> some View {
    Button { NSWorkspace.shared.activateFileViewerSelecting([file]) } label: {
      Image(systemName: "folder")
    }.mantaButtonStyle(PanelButton()).help(file.path).accessibilityLabel("Finder に表示")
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

  private func perform(_ item: ResourceAction, source: AgentResources, move: Bool,
                       switchToCommon: Bool) async throws {
    defer { revision += 1 }
    notice = nil
    switch item {
    case .enable(let server):
      try savePreferences { $0.enabledServers.insert(server.id) }
    case .skill(let skill):
      try await Task.detached { try skill.share(in: source.shared, move: move) }.value
      notice = "/" + skill.name + (move ? " を共通に移動しました。" : " を共通にコピーしました。")
    case .server(let server):
      let codex = server.file.pathExtension == "toml" ? store.executable(.codex) : nil
      let enabled = preferences.enabledServers.contains(server.id)
      try await Task.detached {
        if move { try server.move(to: source.commonMCP, codex: codex) }
        else { try server.share(to: source.commonMCP) }
      }.value
      if enabled && (move || switchToCommon) {
        try savePreferences {
          $0.enabledServers.remove(server.id)
          $0.enabledServers.insert(source.commonMCP.path + "#" + server.name)
        }
      }
      notice = server.name + (move ? " を共通に移動しました。" : " を共通にコピーしました。")
    }
  }

  private func savePreferences(_ change: (inout ResourcePreferences) -> Void) throws {
    var updated = store.library
    var settings = preferences
    change(&settings)
    updated.resources = settings
    guard store.saveSettings(updated) else { throw MantaError("接続の有効状態を保存できませんでした。") }
  }

  private func setServer(_ id: String, _ on: Bool) {
    store.updateResources {
      if on { $0.enabledServers.insert(id) } else { $0.enabledServers.remove(id) }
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
