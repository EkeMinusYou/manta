import SwiftUI

extension Choice {
  func modelLabel(_ provider: Provider) -> String {
    let suffix = effort.map { " · " + Effort.label($0) } ?? ""
    if provider == .go {
      let id = model.isEmpty ? GoModel.standard : model
      return (id.hasPrefix("opencode-go/") ? String(id.dropFirst("opencode-go/".count)) : id) + suffix
    }
    return (model.isEmpty ? "既定" : model) + suffix
  }
}

struct ConversationAgentPicker: View {
  @EnvironmentObject private var store: Store
  let bot: Bot
  @State private var confirmation: AgentChange?

  var body: some View {
    let blocker = store.agentChangeBlocker(bot, role: .conversation)
    AgentPicker(bot: bot, role: .conversation, current: bot.main) { choice in
      let change = store.agentChange(bot, role: .conversation, choice: choice)
      if change.schedules.isEmpty { store.changeAgent(change) }
      else { confirmation = change }
    }
    .disabled(blocker != nil).opacity(blocker == nil ? 1 : 0.56)
    .help(blocker ?? "会話のエージェントとモデルを変更")
    .frame(maxWidth: .infinity, alignment: .leading)
    .mantaDialog(item: $confirmation) { change in
      MantaDialog(
        title: "会話の設定を変更しますか？", icon: "calendar",
        message: "利用先が変わる予約 \(change.schedules.count) 件を一時停止します。「スケジュール」で内容を確認して再開できます。",
        confirm: .init("変更") { store.changeAgent(change) })
    }
  }
}

// Reserve the final size before the asynchronous catalog arrives. Otherwise the
// popover can open near a screen edge and grow beyond it on the first refresh.
struct AgentMenuPlacement {
  var size = CGSize(width: 488, height: 534)
  var edge = Edge.bottom

  init() {}

  init(screen: CGRect, button: CGRect, zoom: CGFloat) {
    let above = screen.maxY - button.maxY
    let below = button.minY - screen.minY
    if above < size.height * zoom + 32 && below > above { edge = .top }
    size.width = min(size.width, max(300, floor((screen.width - 40) / zoom)))
    size.height = min(size.height, max(260, floor((max(above, below) - 32) / zoom)))
  }
}

@MainActor
final class AgentMenuAnchor {
  weak var view: NSView?

  func placement(zoom: CGFloat) -> AgentMenuPlacement {
    guard let view, let window = view.window, let screen = window.screen else { return AgentMenuPlacement() }
    let button = window.convertToScreen(view.convert(view.bounds, to: nil))
    return AgentMenuPlacement(screen: screen.visibleFrame, button: button, zoom: zoom)
  }
}

struct AgentMenuButton: View {
  @Environment(\.display) private var display
  let label: String
  let value: String
  let provider: Provider?
  var symbol: String?
  var style = DropdownStyle.field
  let menu: (CGSize) -> AgentOptions
  @State private var anchor = AgentMenuAnchor()
  @State private var placement = AgentMenuPlacement()

  var body: some View {
    DropdownButton(label: label, value: value, provider: provider, symbol: symbol, style: style,
                   edge: placement.edge, onOpen: { placement = anchor.placement(zoom: display.zoomFactor) }) { _ in
      menu(placement.size)
    }
    .background(AnchorView(anchor: anchor).allowsHitTesting(false))
  }

  private struct AnchorView: NSViewRepresentable {
    let anchor: AgentMenuAnchor
    func makeNSView(context: Context) -> NSView { NSView() }
    func updateNSView(_ view: NSView, context: Context) { anchor.view = view }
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
      if !multiple && !current.model.isEmpty {
        return account.provider == .claude && model.hasPrefix("claude-") ? String(model.dropFirst(7)) : model
      }
      return name + " · " + model
    } ?? "未設定"
    let value = automaticTask ? "Bot に任せる" : agent
    AgentMenuButton(label: role.rawValue + "のエージェントとモデル", value: value,
                   provider: automaticTask ? nil : account?.provider, symbol: automaticTask ? "wand.and.stars" : nil, style: .inline) { size in
      AgentOptions(role: role, current: current, accounts: allowed, original: original ?? role.current(bot),
                   inherits: automaticTask, allowAutomatic: role == .task && original == nil && bot.automaticWorker,
                   size: size, select: select)
    }.id(bot.id).disabled(allowed.isEmpty)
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
  var size = AgentMenuPlacement().size
  var preview: [AgentModel]?
  var previewEffort: String?
  let select: (Choice) -> Void
  @State private var browsing: String?
  @State private var refresh = 0

  var body: some View {
    let account = accounts.first(where: { $0.id == (browsing ?? current.accountID) })
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(fixedAccount ? "モデルを選択" : role.rawValue + "のエージェント")
          .font(display.ui(15, .semibold))
          .fixedSize()
        Spacer(minLength: 0)
        if !fixedAccount, let account {
          let mode = role.replacing(original ?? current, with: account, model: "").mode
          let permission = DropdownOption.permissions(for: account.provider, current: mode).first { $0.id == mode }
          Text(permission?.title ?? mode).font(display.ui(12, .medium))
            .foregroundStyle(permission?.tone == .caution ? Color.mantaWarning : Color.mantaMuted)
            .lineLimit(1).truncationMode(.middle).help(permission?.title ?? mode)
        }
        Button { refresh += 1 } label: { Label("再取得", systemImage: "arrow.clockwise") }
          .mantaButtonStyle(.manta(.link)).fixedSize()
      }.padding(.top, 10)
      if !fixedAccount {
        ChoiceMenu(label: "エージェントとアカウント",
                   selection: Binding(get: { browsing ?? current.accountID }, set: { browsing = $0 }),
                   options: accounts.map(DropdownOption.account))
        if allowAutomatic {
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
        ModelOptions(account: account, selection: !inherits && current.accountID == account.id ? current : nil,
                     width: size.width - 16, preview: preview, focusedModel: previewEffort) { model, effort in
          select(role.replacing(original ?? current, with: account, model: model, effort: effort))
        }
        .id(account).id(refresh).padding(.horizontal, -8)
      } else {
        Text("利用できるアカウントを選んでください。").padding(.bottom, 16)
      }
    }
    .padding(.horizontal, 16).frame(width: size.width, height: size.height, alignment: .top)
    .foregroundStyle(Color.mantaInk).background(Color.mantaSurface)
  }
}

private struct ModelOptions: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  let account: Account
  let selection: Choice?
  let width: CGFloat
  let preview: [AgentModel]?
  @State var focusedModel: String?
  let select: (String, String?) -> Void
  @State private var models: [AgentModel]?
  @State private var problem: String?

  var body: some View {
    Group {
      if let items = preview ?? models {
        picker(items)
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

  @ViewBuilder private func picker(_ items: [AgentModel]) -> some View {
    let list = ModelMenu(items: items, provider: account.provider, choice: selection)
    VStack(alignment: .leading, spacing: 0) {
      if let id = focusedModel, let model = list.models[id] {
        HStack(spacing: 8) {
          Button { focusedModel = nil } label: {
            HStack(spacing: 8) {
              Image(systemName: "chevron.left")
              AgentIcon(provider: account.provider)
              Text(model.title).lineLimit(1).truncationMode(.middle)
            }
          }.mantaButtonStyle(.manta(.link)).help("モデル一覧に戻る")
          Spacer(minLength: 0)
          Text("Effort（推論の強さ）").font(display.ui(13, .semibold))
            .foregroundStyle(Color.mantaMuted).fixedSize()
        }.padding(.horizontal, 8)
        DropdownList(options: list.levels(for: model), selection: list.selectedID == id ? list.effort ?? "" : nil,
                     width: width, fillsSpace: true) { effort in
          select(id, effort.isEmpty ? nil : effort)
        }.id(id)
      } else {
        if let warning = list.warning {
          Text(warning).font(display.ui(12)).foregroundStyle(Color.mantaWarning).padding(.horizontal, 8)
        }
        DropdownList(options: list.rows, selection: list.selectedID, width: width, searchPrompt: "モデルを検索",
                     fillsSpace: true, inlineDetails: true, submenus: list.submenus) { model in
          if list.submenus.contains(model) { focusedModel = model }
          else { select(model, nil) }
        }
      }
    }
  }
}

struct ModelMenu {
  let provider: Provider
  var models = [String: AgentModel]()
  var rows = [DropdownOption<String>]()
  var submenus = Set<String>()
  var selectedID: String?
  var effort: String?
  var warning: String?

  init(items: [AgentModel], provider: Provider, choice: Choice?) {
    self.provider = provider
    selectedID = choice?.model
    effort = choice?.effort
    var entries = items.filter { !(provider == .claude && $0.id == "default") }
    let standard = items.first(where: \.isDefault)
    if provider != .go || standard != nil {
      let label = provider == .go ? "Manta の既定" : "CLI の既定"
      var row = AgentModel(id: "", title: standard.map { label + " · " + $0.title } ?? label,
                           efforts: standard?.efforts ?? [])
      row.missingEfforts = standard?.missingEfforts ?? false
      entries.insert(row, at: 0)
    }
    for item in entries {
      models[item.id] = item
      if !item.efforts.isEmpty { submenus.insert(item.id) }
      if provider == .agy, let choice, choice.effort == nil,
         let level = item.efforts.first(where: { item.id + "-" + $0 == choice.model }) {
        selectedID = item.id
        effort = level
      }
      let detail = item.id.isEmpty || item.title.lowercased() == item.id.lowercased() ? nil : item.id
      rows.append(.init(item.id, item.title, provider: provider, detail: detail))
    }
    if let selectedID, models[selectedID] == nil {
      warning = "現在のモデルは候補にありません。選び直してください。"
    } else if items.contains(where: \.missingEfforts) {
      warning = "一部の推論設定を取得できませんでした。再取得するか、既定で使用できます。"
    } else if let selectedID, let effort, models[selectedID]?.efforts.contains(effort) != true {
      warning = "現在の推論の強さは候補にありません。選び直してください。"
    }
  }

  func levels(for model: AgentModel) -> [DropdownOption<String>] {
    var result = model.efforts.map { DropdownOption($0, Effort.label($0)) }
    if provider != .agy { result.insert(.init("", "既定"), at: 0) }
    return result
  }
}
