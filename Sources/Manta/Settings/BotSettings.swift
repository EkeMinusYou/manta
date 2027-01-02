import SwiftUI
import UniformTypeIdentifiers

struct BotSettings: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Binding var configuration: Bot
  @Binding var addedProjects: [Project]
  @Binding var inference: Bool?
  let tab: BotSettingsTab
  @State private var importing = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      switch tab {
      case .basics: basics
      case .agents: agents
      case .projects: projects
      case .memory: memory
      }
    }
    .fileImporter(
      isPresented: $importing, allowedContentTypes: [.folder], allowsMultipleSelection: true
    ) { result in
      do {
        for url in try result.get() {
          let project = Project(folder: url)
          if !store.projects.contains(project), !addedProjects.contains(project) {
            addedProjects.append(project)
          }
          if !configuration.projectIDs.contains(project.id) {
            configuration.projectIDs.append(project.id)
          }
        }
      } catch {
        store.error = error.localizedDescription
      }
    }
  }

  private var upkeepOptions: [(Int, String)] {
    var options = [(1, "毎日"), (7, "毎週"), (0, "無効")]
    let days = configuration.upkeepDays
    if !options.contains(where: { $0.0 == days }) {
      options.insert((days, "\(days) 日ごと"), at: 2)
    }
    return options
  }

  private var memory: some View {
    VStack(alignment: .leading, spacing: 14) {
      SettingsLine(title: "記憶の定期整理", heading: true) {
        Segments(label: "整理の頻度", selection: $configuration.upkeepDays, items: upkeepOptions)
      }
      Text(configuration.upkeepDays > 0
        ? "午前3時以降に、重複した記憶をまとめます。"
        : "定期整理は停止中です。記憶の一覧からいつでも整理できます。")
        .foregroundStyle(Color.mantaMuted).fixedSize(horizontal: false, vertical: true)
      Hairline().padding(.vertical, 12)
      Toggle("会話から好みを推測する", isOn: Binding(
        get: { inference ?? true }, set: { inference = $0 }
      )).toggleStyle(MantaSwitch()).font(display.ui(15, .bold)).disabled(inference == nil)
      Text("複数の依頼で繰り返した希望を、この Bot の提案に反映します。\nオフにして保存すると、推測した好みを消去します。")
        .foregroundStyle(Color.mantaMuted).lineSpacing(6).fixedSize(horizontal: false, vertical: true)
    }
  }

  private var basics: some View {
    VStack(alignment: .leading, spacing: 0) {
      SettingsLine(title: "表示名") {
        TextField("名前", text: $configuration.name).modifier(MantaField())
          .accessibilityLabel("Bot の表示名")
      }
      if configuration.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Label("表示名を入力してください。", systemImage: "info.circle")
          .foregroundStyle(Color.mantaWarning).padding(.top, 8)
      }
      SettingsLine(title: "役割") {
        TextField("例　Web・API 開発", text: Binding(
          get: { configuration.role ?? "" },
          set: { configuration.role = $0.isEmpty ? nil : $0 }
        )).modifier(MantaField()).accessibilityLabel("Bot の役割")
      }.padding(.top, 12)
      Hairline().padding(.top, 25).padding(.bottom, 20)
      HStack {
        Text("利用できるアカウント").font(display.ui(17, .bold))
          .accessibilityAddTraits(.isHeader)
        Spacer()
        Button {
          store.settingsPage = .accounts
        } label: {
          Label("アカウントを追加", systemImage: "plus")
        }.mantaButtonStyle(.manta(.link))
      }.padding(.bottom, 20)
      let previous = store.library.conversation(configuration.id)?.allowed ?? []
      let available = store.accounts.filter { $0.link != nil || previous.contains($0.id) }
      if available.isEmpty {
        Text("アカウントを登録して、この Bot に利用を許可してください。")
          .foregroundStyle(Color.mantaMuted)
      } else {
        VStack(spacing: 8) {
          ForEach(available) { account in
            accountRow(account)
          }
        }
        Label("会話とワーカーには、ここで許可したアカウントを使えます。", systemImage: "info.circle")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted).padding(.top, 20)
      }
    }
  }

  private func accountRow(_ account: Account) -> some View {
    let conversation = configuration.main.accountID == account.id
    let worker = configuration.worker.accountID == account.id
    return Toggle(isOn: allowed(account.id)) {
      HStack(spacing: 16) {
        AgentIcon(provider: account.provider, size: 20)
        VStack(alignment: .leading, spacing: 4) {
          Text(account.provider.title).font(display.ui(15, .semibold)).lineLimit(1)
          Text(verbatim: account.link?.label ?? account.name).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
            .lineLimit(1).truncationMode(.middle)
        }
        Spacer(minLength: 0)
        if conversation || worker {
          Text(conversation && worker ? "会話・ワーカー" : (conversation ? "会話" : "ワーカー"))
            .font(display.ui(13, .semibold)).foregroundStyle(display.accent.ink)
            .fixedSize()
        }
      }
    }.toggleStyle(SelectionBox()).help(account.label)
  }

  private var agents: some View {
    let permitted = store.accounts.filter { configuration.allowed.contains($0.id) }
    return VStack(alignment: .leading, spacing: 0) {
      ChoiceSettings(
        role: .conversation, choice: $configuration.main, accounts: permitted
      )
      if permitted.isEmpty || configuration.main.accountID.isEmpty {
        Label(
          permitted.isEmpty
            ? "「基本」で利用できるアカウントを許可してください。"
            : "会話に使うアカウントを選んでください。",
          systemImage: "info.circle"
        )
        .foregroundStyle(Color.mantaWarning).padding(.top, 10)
      }
      Hairline().padding(.vertical, 26)
      ChoiceSettings(
        role: .worker, choice: $configuration.worker, accounts: permitted,
        recent: store.jobsForRouting(configuration)
      )
    }
  }

  private var projects: some View {
    let available = store.projects + addedProjects.filter { !store.projects.contains($0) }
    return VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text("担当プロジェクト").font(display.ui(17, .bold))
          .accessibilityAddTraits(.isHeader)
        Spacer()
        Button {
          importing = true
        } label: {
          Label("フォルダを追加…", systemImage: "plus")
        }.mantaButtonStyle(.manta(.secondary, width: 165))
      }
      Text("この Bot に任せるフォルダを選びます。調査や資料作成には登録が不要です。")
        .foregroundStyle(Color.mantaMuted).padding(.top, 16).padding(.bottom, 24)
      if available.isEmpty {
        Text("登録済みのフォルダがありません。").foregroundStyle(Color.mantaMuted)
      } else {
        VStack(spacing: 8) {
          ForEach(available) { project in
            Toggle(isOn: assigned(project)) {
              HStack(spacing: 15) {
                Image(systemName: "folder").font(.system(size: 19))
                  .foregroundStyle(Color.mantaMuted).accessibilityHidden(true)
                ProjectLabel(project: project)
              }
            }.toggleStyle(SelectionBox())
          }
        }
      }
      Hairline().padding(.vertical, 24)
      Text("Git では依頼ごとに新しい worktree を作ります。\n通常のフォルダでは元のファイルを直接編集します。")
        .lineSpacing(6).foregroundStyle(Color.mantaMuted)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private func assigned(_ project: Project) -> Binding<Bool> {
    Binding(
      get: { configuration.projectIDs.contains(project.id) },
      set: { enabled in
        if enabled, !configuration.projectIDs.contains(project.id) {
          configuration.projectIDs.append(project.id)
        } else if !enabled {
          configuration.projectIDs.removeAll { $0 == project.id }
        }
      }
    )
  }

  private func allowed(_ id: String) -> Binding<Bool> {
    Binding(
      get: { configuration.allowed.contains(id) },
      set: { enabled in
        if enabled {
          if !configuration.allowed.contains(id) { configuration.allowed.append(id) }
          if configuration.main.accountID.isEmpty && configuration.allowed.count == 1 {
            configuration.main = Choice(accountID: id)
          }
        } else {
          configuration.allowed.removeAll { $0 == id }
          if configuration.main.accountID == id { configuration.main = Choice() }
          if configuration.worker.accountID == id { configuration.worker = Choice() }
        }
      }
    )
  }
}

private struct ChoiceSettings: View {
  enum Role: String {
    case conversation = "会話"
    case worker = "ワーカー"
  }
  @Environment(\.display) private var display
  let role: Role
  @Binding var choice: Choice
  let accounts: [Account]
  var recent: [Job] = []
  private var account: Account? { accounts.first { $0.id == choice.accountID } }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      let title = role.rawValue
      let worker = role == .worker
      let fallback = worker ? "Bot に任せる" : "未設定"
      Text(title).font(display.ui(17, .bold))
        .accessibilityAddTraits(.isHeader).padding(.bottom, 9)
      SettingsLine(title: "アカウント") {
        ChoiceMenu(
          label: title + "のアカウント", selection: accountID,
          options: [.init("", fallback)] + accounts.map(DropdownOption.account))
          .disabled(accounts.isEmpty)
      }
      if worker, account == nil {
        SettingsLine(title: "") {
          Text("許可したエージェントから作業ごとに選びます。承認した選定基準を次の依頼に活かします。")
            .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      if worker, account == nil, !recent.isEmpty {
        SettingsLine(title: "最近の選定基準") {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(recent) { job in
              if let rule = job.workerDecision?.rule {
                Text((accounts.first { $0.id == job.choice.accountID }?.provider.title ?? "") + " · " + rule)
                  .font(display.ui(13)).fixedSize(horizontal: false, vertical: true)
              }
            }
          }.frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      if let account {
        SettingsLine(title: "モデル") {
          AgentMenuButton(label: title + "のモデル", value: choice.modelLabel(account.provider), provider: account.provider) { size in
            AgentOptions(role: worker ? .worker : .conversation, current: choice,
                         accounts: [account], fixedAccount: true, size: size) { selected in
              if choice.accountID == account.id { choice = selected }
            }
          }
        }
        SettingsLine(title: "権限") {
          ChoiceMenu(
            label: title + "の権限", selection: $choice.mode,
            options: DropdownOption.permissions(for: account.provider, current: choice.mode))
        }
        if ["danger-full-access", "bypassPermissions"].contains(choice.mode) {
          Label("確認せずにプロジェクトの外も変更できます。", systemImage: "exclamationmark.triangle")
            .foregroundStyle(Color.mantaWarning)
        }
      }
    }
  }

  private var accountID: Binding<String> {
    Binding(
      get: { account?.id ?? "" },
      set: { value in
        if !value.isEmpty, accounts.first(where: { $0.id == value })?.provider == account?.provider
        {
          if choice.accountID != value {
            choice.model = ""
            choice.effort = nil
          }
          choice.accountID = value
        } else {
          choice = Choice(accountID: value)
        }
      })
  }
}

extension DropdownOption where Value == String {
  static func permissions(for provider: Provider, current: String) -> [Self] {
    let standard = switch provider {
    case .codex: "既定（作業フォルダ内で編集）"
    case .claude: "既定（手動で承認）"
    case .agy, .go: "エージェントの既定"
    }
    var options = [Self("", standard, symbol: "checkmark.shield")]
    var modes = AgentRun.modes(provider)
    if !current.isEmpty && !modes.contains(current) { modes.append(current) }
    for mode in modes {
      let option: Self = switch mode {
      case "read-only": .init(mode, "読み取り専用", symbol: "eye")
      case "workspace-write": .init(mode, "作業フォルダ内で編集", symbol: "square.and.pencil")
      case "danger-full-access", "bypassPermissions":
        .init(mode, "フルアクセス", symbol: "exclamationmark.triangle", tone: .caution)
      case "manual", "ask": .init(mode, "手動で承認", symbol: "hand.raised")
      case "auto": .init(mode, "自動", symbol: "bolt")
      case "plan": .init(mode, "計画のみ", symbol: "list.bullet")
      case "acceptEdits", "accept-edits": .init(mode, "編集を自動で許可", symbol: "square.and.pencil")
      default: .init(mode, mode, symbol: "gearshape")
      }
      options.append(option)
    }
    return options
  }
}
