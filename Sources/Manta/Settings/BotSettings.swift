import SwiftUI
import UniformTypeIdentifiers

struct BotSettings: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Binding var configuration: Bot
  @Binding var addedProjects: [Project]
  let tab: BotSettingsTab
  @State private var importing = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      switch tab {
      case .basics: basics
      case .agents: agents
      case .projects: projects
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
      Hairline().padding(.top, 25).padding(.bottom, 20)
      HStack {
        Text("利用できるアカウント").font(display.ui(17, .bold))
          .accessibilityAddTraits(.isHeader)
        Spacer()
        Button {
          store.settingsPage = .accounts
        } label: {
          Label("アカウントを追加", systemImage: "plus")
        }.buttonStyle(.manta(.link))
      }.padding(.bottom, 20)
      if store.accounts.isEmpty {
        Text("アカウントを登録して、この Bot に利用を許可してください。")
          .foregroundStyle(Color.mantaMuted)
      } else {
        VStack(spacing: 8) {
          ForEach(store.accounts) { account in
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
    let workerID =
      configuration.worker.accountID.isEmpty
      ? configuration.main.accountID : configuration.worker.accountID
    let worker = workerID == account.id
    return Toggle(isOn: allowed(account.id)) {
      HStack(spacing: 16) {
        VStack(alignment: .leading, spacing: 4) {
          Text(account.provider.title).font(display.ui(15, .semibold)).lineLimit(1)
          Text(account.name).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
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
        inherited: permitted.first { $0.id == configuration.main.accountID }
      )
    }
  }

  private var projects: some View {
    let available = store.projects + addedProjects.filter { !store.projects.contains($0) }
    return VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text("担当するフォルダ").font(display.ui(17, .bold))
          .accessibilityAddTraits(.isHeader)
        Spacer()
        Button {
          importing = true
        } label: {
          Label("フォルダを追加…", systemImage: "plus")
        }.buttonStyle(.manta(.secondary, width: 165))
      }
      Text("この Bot のワーカーが作業するフォルダを選びます。複数選択できます。")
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
  var inherited: Account?
  private var account: Account? { accounts.first { $0.id == choice.accountID } }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      let title = role.rawValue
      let worker = role == .worker
      let fallback = worker ? "会話と同じ" : "未設定"
      Text(title).font(display.ui(17, .bold))
        .accessibilityAddTraits(.isHeader).padding(.bottom, 9)
      SettingsLine(title: "アカウント") {
        ChoiceMenu(label: title + "のアカウント", value: account?.label ?? fallback, selection: accountID)
        {
          Text(fallback).tag("")
          ForEach(accounts) { Text($0.label).tag($0.id) }
        }.disabled(accounts.isEmpty)
      }
      if worker, account == nil, let inherited {
        SettingsLine(title: "") {
          Text("\(inherited.label) のモデルと権限を引き継ぎます。")
            .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      if let account {
        SettingsLine(title: "モデル") {
          let hint = account.provider == .go ? "opencode-go/kimi-k3" : "既定のモデル"
          TextField(
            "モデル", text: $choice.model, prompt: Text(hint).foregroundStyle(Color.mantaMuted)
          )
          .modifier(MantaField()).accessibilityLabel(title + "のモデル")
        }
        SettingsLine(title: "権限") {
          let standard = defaultMode(account.provider)
          ChoiceMenu(
            label: title + "の権限", value: choice.mode.isEmpty ? standard : label(choice.mode),
            selection: $choice.mode
          ) {
            Text(standard).tag("")
            ForEach(AgentRun.modes(account.provider), id: \.self) { mode in
              Text(label(mode)).tag(mode)
            }
            if !choice.mode.isEmpty && !AgentRun.modes(account.provider).contains(choice.mode) {
              Text(choice.mode).tag(choice.mode)
            }
          }
        }
        if ["danger-full-access", "bypassPermissions"].contains(choice.mode) {
          Label("確認せずに作業先の外も変更できます。", systemImage: "exclamationmark.triangle")
            .foregroundStyle(Color.mantaWarning)
        }
      }
    }
  }

  private func defaultMode(_ provider: Provider) -> String {
    switch provider {
    case .codex: "既定（作業フォルダ内で編集）"
    case .claude: "既定（手動で承認）"
    case .agy, .go: "エージェントの既定"
    }
  }
  private func label(_ mode: String) -> String {
    switch mode {
    case "read-only": "読み取り専用"
    case "workspace-write": "作業フォルダ内で編集"
    case "danger-full-access", "bypassPermissions": "フルアクセス"
    case "manual", "ask": "手動で承認"
    case "auto": "自動"
    case "plan": "計画のみ"
    case "acceptEdits", "accept-edits": "編集を自動で許可"
    default: mode
    }
  }
  private var accountID: Binding<String> {
    Binding(
      get: { account?.id ?? "" },
      set: { value in
        if !value.isEmpty, accounts.first(where: { $0.id == value })?.provider == account?.provider
        {
          choice.accountID = value
        } else {
          choice = Choice(accountID: value)
        }
      })
  }
}
