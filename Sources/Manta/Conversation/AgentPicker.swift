import SwiftUI

extension Choice {
  func modelLabel(_ provider: Provider) -> String {
    if provider == .go {
      let id = model.isEmpty ? GoModel.standard : model
      return id.hasPrefix("opencode-go/") ? String(id.dropFirst("opencode-go/".count)) : id
    }
    return model.isEmpty ? "既定" : model
  }
}

struct ComposerAgents: View {
  @EnvironmentObject private var store: Store
  let bot: Bot
  @State private var confirmation: AgentChange?

  var body: some View {
    HStack(spacing: 10) {
      picker(.conversation)
      Hairline(vertical: true).frame(height: 13)
      picker(.worker)
      Spacer(minLength: 0)
    }
    .mantaDialog(item: $confirmation) { change in
      MantaDialog(
        title: "\(change.role.rawValue)の設定を変更しますか？", icon: "calendar",
        message: "利用先が変わる予約 \(change.schedules.count) 件を一時停止します。「スケジュール」で内容を確認して再開できます。",
        confirm: .init("変更") { store.changeAgent(change) })
    }
  }

  private func picker(_ role: AgentRole) -> some View {
    let blocker = store.agentChangeBlocker(bot, role: role)
    return AgentPicker(bot: bot, role: role, current: role.current(bot)) { choice in
      let change = store.agentChange(bot, role: role, choice: choice)
      if change.schedules.isEmpty { store.changeAgent(change) }
      else { confirmation = change }
    }
    .disabled(blocker != nil).opacity(blocker == nil ? 1 : 0.56)
    .help(blocker ?? "\(role.rawValue)のエージェントとモデルを変更")
  }
}

struct AgentPicker: View {
  @EnvironmentObject private var store: Store
  let bot: Bot
  let role: AgentRole
  let current: Choice
  var original: Choice?
  var automaticTask = false
  let select: (Choice) -> Void

  var body: some View {
    let allowed = store.accounts.filter { bot.allowed.contains($0.id) }
    let account = allowed.first { $0.id == current.accountID }
    let agent = account.map { account in
      let multiple = allowed.contains { $0.provider == account.provider && $0.id != account.id }
      let name = multiple ? account.usageLabel(in: allowed) : account.provider.title
      let model = current.modelLabel(account.provider)
      if !multiple && account.provider == .claude && model.hasPrefix("claude-") { return model }
      return name + " · " + model
    } ?? "未設定"
    let automatic = role == .worker ? bot.automaticWorker : automaticTask
    let value = (role == .worker ? "ワーカー · " : "") + (automatic ? "Bot に任せる" : agent)
    DropdownButton(label: role.rawValue + "のエージェントとモデル", value: value, style: .inline) { _ in
      AgentOptions(role: role, current: current, accounts: allowed, original: original ?? role.current(bot),
                   inherits: automatic, allowAutomatic: role == .task && original == nil && bot.automaticWorker, select: select)
        .id(bot.id)
    }.disabled(allowed.isEmpty)
  }
}

// Browsing another login must not commit a change until the user selects a model.
struct AgentOptions: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  let role: AgentRole
  let current: Choice
  let accounts: [Account]
  var original: Choice?
  var inherits = false
  var allowAutomatic = false
  var fixedAccount = false
  var preview: [AgentModel]?
  let select: (Choice) -> Void
  @State private var browsing: String?
  @State private var refresh = 0

  var body: some View {
    let account = accounts.first(where: { $0.id == (browsing ?? current.accountID) })
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(fixedAccount ? "モデルを選択" : role.rawValue + "のエージェント")
          .font(display.ui(15, .semibold))
        Spacer()
        Button { refresh += 1 } label: { Label("再取得", systemImage: "arrow.clockwise") }
          .mantaButtonStyle(.manta(.link))
      }.padding(.top, 12)
      if !fixedAccount {
        ChoiceMenu(label: "エージェントとアカウント",
                   selection: Binding(get: { browsing ?? current.accountID }, set: { browsing = $0 }),
                   options: accounts.map(DropdownOption.account))
        if role == .worker || allowAutomatic {
          Button {
            dismiss()
            select(Choice())
          } label: {
            HStack {
              Text("Bot に任せる")
              Spacer()
              if inherits { Image(systemName: "checkmark") }
            }.contentShape(Rectangle())
          }.mantaButtonStyle(.manta(.link))
        }
      }
      if let account {
        let mode = role.replacing(original ?? current, with: account, model: "").mode
        let permission = DropdownOption.permissions(for: account.provider, current: mode).first { $0.id == mode }
        if !fixedAccount {
          HStack {
            Text("モデル")
            Spacer()
            Text(permission?.title ?? mode).foregroundStyle(permission?.tone == .caution ? Color.mantaWarning : Color.mantaMuted)
          }.font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted)
        }
        ModelOptions(account: account, selection: !inherits && current.accountID == account.id ? current.model : nil,
                     preview: preview) { model in
          select(role.replacing(original ?? current, with: account, model: model))
        }
        .id(account).id(refresh).padding(.horizontal, -8)
      } else {
        Text("利用できるアカウントを選んでください。").padding(.bottom, 16)
      }
    }
    .padding(.horizontal, 16).frame(width: 398)
    .foregroundStyle(Color.mantaInk).background(Color.mantaSurface)
  }
}

private struct ModelOptions: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  let account: Account
  let selection: String?
  let preview: [AgentModel]?
  let select: (String) -> Void
  @State private var models: [AgentModel]?
  @State private var problem: String?

  var body: some View {
    Group {
      if let items = preview ?? models {
        let options = Self.options(items, for: account.provider)
        VStack(alignment: .leading, spacing: 0) {
          if let selection, !options.contains(where: { $0.id == selection }) {
            Text("現在のモデルは候補にありません。選び直してください。")
              .font(display.ui(12)).foregroundStyle(Color.mantaWarning).padding(.horizontal, 8)
          }
          DropdownList(options: options, selection: selection, width: 382, searchPrompt: "モデルを検索",
                       maximumListHeight: 218, select: select)
        }
      } else if let problem {
        Text(verbatim: problem).font(display.ui(13)).foregroundStyle(Color.mantaWarning)
          .fixedSize(horizontal: false, vertical: true).padding(12).frame(maxWidth: .infinity, minHeight: 96)
      } else {
        HStack {
          ProgressView().controlSize(.small)
          Text("モデルを取得中…").font(display.ui(13))
        }.frame(maxWidth: .infinity, minHeight: 96)
      }
    }
    .task {
      guard preview == nil, store.accounts.contains(account) else { return }
      guard let executable = store.executable(account.provider) else {
        problem = account.provider.command + " が見つかりません。CLI をインストールしてください。"
        return
      }
      let home = store.home
      let task = Task.detached(priority: .userInitiated) {
        try ModelCatalog.read(account, home: home, executable: executable)
      }
      do {
        let items = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
        if !Task.isCancelled, store.accounts.contains(account) { models = items }
      } catch {
        if !Task.isCancelled { problem = error.localizedDescription }
      }
    }
  }

  static func options(_ items: [AgentModel], for provider: Provider) -> [DropdownOption<String>] {
    var rows = [DropdownOption<String>]()
    if provider != .go || items.contains(where: \.isDefault) {
      let name = items.first(where: \.isDefault)?.title
      let label = provider == .go ? "Manta の既定" : "CLI の既定"
      rows.append(.init("", name.map { label + " · " + $0 } ?? label))
    }
    for item in items where !(provider == .claude && item.id == "default") {
      let detail = item.title.lowercased() == item.id.lowercased() ? nil : item.id
      rows.append(.init(item.id, item.title, detail: detail))
    }
    return rows
  }
}
