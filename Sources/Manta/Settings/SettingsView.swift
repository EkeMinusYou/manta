import SwiftUI
import UniformTypeIdentifiers

private let settingsAccent = Color(red: 0.03, green: 0.47, blue: 0.43)

struct SettingsView: View {
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @State private var page = Page.bot
  @State private var editingID = ""
  @State private var drafts: [String: Bot] = [:]

  private enum Page: String, CaseIterable, Identifiable {
    case bot = "Bot"
    case accounts = "アカウント"
    case projects = "プロジェクト"

    var id: Self { self }

    var icon: String {
      switch self {
      case .bot: "person.crop.square"
      case .accounts: "person.crop.circle.badge.key"
      case .projects: "folder"
      }
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        SettingsIcon("gearshape", size: 36)
        Text("設定").font(.title2.weight(.semibold))
        Spacer()
        Button("閉じる") { dismiss() }
          .keyboardShortcut(.cancelAction)
          .accessibilityIdentifier("closeSettings")
      }
      .padding(20)
      Divider()
      HStack(spacing: 0) {
        VStack(alignment: .leading, spacing: 4) {
          ForEach(Page.allCases) { entry in
            Button {
              page = entry
            } label: {
              Label(entry.rawValue, systemImage: entry.icon)
                .font(.body.weight(page == entry ? .semibold : .regular))
                .foregroundStyle(page == entry ? settingsAccent : Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 11)
                .padding(.vertical, 9)
                .background {
                  if page == entry {
                    RoundedRectangle(cornerRadius: 8)
                      .fill(settingsAccent.opacity(0.15))
                  }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(page == entry ? .isSelected : [])
          }
          Spacer()
        }
        .padding(12)
        .frame(width: 162)
        .background(settingsAccent.opacity(0.055))
        Divider()
        switch page {
        case .bot:
          BotSettings(editingID: $editingID, drafts: $drafts, openAccounts: { page = .accounts })
        case .accounts:
          AccountSettings()
        case .projects:
          ProjectSettings()
        }
      }
      .frame(maxHeight: .infinity)
    }
    .frame(width: 750, height: 650)
    .tint(settingsAccent)
    .onAppear { editingID = store.bot?.id ?? store.bots.first?.id ?? "" }
  }
}

struct NewBotView: View {
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @FocusState private var isNameFocused: Bool

  private var enteredName: String {
    name.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 12) {
        SettingsIcon("person.crop.square", size: 42)
        VStack(alignment: .leading, spacing: 4) {
          Text("新しい Bot")
            .font(.title2.weight(.semibold))
          Text("会話、記憶、作業履歴を Bot ごとに管理します。")
            .foregroundStyle(.secondary)
        }
      }
      VStack(alignment: .leading, spacing: 8) {
        Text("名前").font(.callout.weight(.semibold))
        TextField("Bot の表示名", text: $name)
          .textFieldStyle(.roundedBorder)
          .focused($isNameFocused)
          .accessibilityLabel("Bot の名前")
      }
      HStack {
        Spacer()
        Button("キャンセル") { dismiss() }
          .keyboardShortcut(.cancelAction)
        Button("作成") { store.addBot(enteredName) }
          .buttonStyle(.borderedProminent)
          .keyboardShortcut(.defaultAction)
          .disabled(enteredName.isEmpty)
      }
    }
    .padding(26)
    .frame(width: 450)
    .tint(settingsAccent)
    .onAppear { isNameFocused = true }
  }
}

private struct BotSettings: View {
  @EnvironmentObject private var store: Store
  @Binding var editingID: String
  @Binding var drafts: [String: Bot]
  let openAccounts: () -> Void

  private var visibleBot: Bot? {
    store.bots.first(where: { $0.id == editingID })
  }

  var body: some View {
    VStack(spacing: 0) {
      if let bot = visibleBot {
        let configuration = Binding(
          get: { drafts[bot.id] ?? bot },
          set: { drafts[bot.id] = $0 }
        )
        ScrollView {
          VStack(alignment: .leading, spacing: 22) {
            HStack {
              Text("Bot")
                .font(.title2.weight(.semibold))
              Spacer()
              Picker("編集する Bot", selection: $editingID) {
                ForEach(store.bots) { bot in
                  Text(bot.name).tag(bot.id)
                }
              }
              .labelsHidden()
              .frame(maxWidth: 180)
            }
            SettingsSection("利用を許可するアカウント") {
              if store.accounts.isEmpty {
                Text("利用できるアカウントがありません。").foregroundStyle(.secondary)
                Button("アカウントを登録する", action: openAccounts)
              } else {
                ForEach(store.accounts) { account in
                  Toggle(isOn: allowed(account.id, editing: configuration)) {
                    Text(account.label)
                  }
                  .toggleStyle(.checkbox)
                }
              }
            }
            ChoiceSettings(
              title: "会話",
              choice: configuration.main,
              unconfiguredLabel: "未設定",
              accounts: store.accounts.filter { configuration.wrappedValue.allowed.contains($0.id) }
            )
            ChoiceSettings(
              title: "ワーカーの既定",
              choice: configuration.worker,
              unconfiguredLabel: "会話の設定を使用",
              accounts: store.accounts.filter { configuration.wrappedValue.allowed.contains($0.id) }
            )
            SettingsSection("記憶の定期整理") {
              Picker("頻度", selection: configuration.upkeepDays) {
                Text("無効").tag(0)
                Text("毎日").tag(1)
                Text("毎週").tag(7)
              }
              .pickerStyle(.segmented)
            }
          }
          .padding(24)
        }
        Divider()
        HStack {
          if configuration.wrappedValue != bot {
            Text("未保存の変更があります").font(.callout).foregroundStyle(.secondary)
          }
          Spacer()
          Button("変更を破棄") { drafts.removeValue(forKey: bot.id) }
            .disabled(configuration.wrappedValue == bot)
          Button("保存") {
            store.saveBot(configuration.wrappedValue)
          }
          .buttonStyle(.borderedProminent)
          .disabled(configuration.wrappedValue == bot)
        }
        .padding(18)
      } else {
        ContentUnavailableView("Bot がありません", systemImage: "person.crop.square")
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
  }

  private func allowed(_ id: String, editing bot: Binding<Bot>) -> Binding<Bool> {
    Binding(
      get: { bot.wrappedValue.allowed.contains(id) },
      set: { permitted in
        var draft = bot.wrappedValue
        if permitted {
          if !draft.allowed.contains(id) { draft.allowed.append(id) }
        } else {
          draft.allowed.removeAll { $0 == id }
          if draft.main.accountID == id { draft.main = Choice() }
          if draft.worker.accountID == id { draft.worker = Choice() }
        }
        bot.wrappedValue = draft
      }
    )
  }
}

private struct ChoiceSettings: View {
  let title: String
  @Binding var choice: Choice
  let unconfiguredLabel: String
  let accounts: [Account]

  private var account: Account? { accounts.first { $0.id == choice.accountID } }

  var body: some View {
    SettingsSection(title) {
      Picker("アカウント", selection: accountID) {
        Text(unconfiguredLabel).tag("")
        ForEach(accounts) { account in
          Text(account.label).tag(account.id)
        }
      }
      .disabled(accounts.isEmpty)
      if let account {
        HStack {
          Text("モデル")
          Spacer()
          TextField("エージェントの既定", text: $choice.model)
            .textFieldStyle(.roundedBorder)
            .frame(width: 230)
            .accessibilityLabel("\(title)のモデル")
        }
        Picker("権限", selection: $choice.mode) {
          Text("エージェントの既定").tag("")
          ForEach(AgentRun.modes(account.provider).filter { !$0.isEmpty }, id: \.self) { mode in
            Text(mode).tag(mode)
          }
          if !choice.mode.isEmpty && !AgentRun.modes(account.provider).contains(choice.mode) {
            Text(choice.mode).tag(choice.mode)
          }
        }
      }
    }
  }

  private var accountID: Binding<String> {
    Binding(
      get: { account?.id ?? "" },
      set: { value in
        guard value != choice.accountID else { return }
        let provider = accounts.first(where: { $0.id == value })?.provider
        if provider == nil || provider != account?.provider {
          choice = Choice(accountID: value)
        } else {
          choice.accountID = value
        }
      }
    )
  }
}

private struct AccountSettings: View {
  @EnvironmentObject private var store: Store
  @State private var provider: Provider = .claude
  @State private var name = ""

  private var enteredName: String {
    name.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private var validName: Bool {
    (1...64).contains(enteredName.utf8.count)
      && enteredName.utf8.allSatisfy { byte in
        (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
          || byte == 45 || byte == 95
      }
  }

  private var duplicate: Bool {
    store.accounts.contains { account in
      account.provider == provider
        && account.name.caseInsensitiveCompare(enteredName) == .orderedSame
    }
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        Text("アカウント").font(.title2.weight(.semibold))
        SettingsSection("登録済み") {
          if store.accounts.isEmpty {
            Text("アカウントがありません。").foregroundStyle(.secondary)
          }
          ForEach(store.accounts) { account in
            HStack {
              Label(account.label, systemImage: "person.crop.circle")
              Spacer()
              Button("ログイン…") { store.login(account) }
                .accessibilityLabel("\(account.label)でログイン")
            }
          }
        }
        SettingsSection("アカウントを追加") {
          Picker("エージェント", selection: $provider) {
            ForEach(Provider.allCases) { provider in
              Text(provider.title).tag(provider)
            }
          }
          HStack {
            TextField("名前（例  personal）", text: $name)
              .textFieldStyle(.roundedBorder)
              .accessibilityLabel("アカウント名")
            Button("追加") {
              let account = Account(provider: provider, name: enteredName)
              store.addAccount(account)
              if store.accounts.contains(account) { name = "" }
            }
            .disabled(!validName || duplicate)
          }
          if !enteredName.isEmpty && !validName {
            Text("半角英数字、ハイフン、アンダースコアを1〜64文字で入力してください。")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
        }
      }
      .padding(24)
    }
  }
}

private struct ProjectSettings: View {
  @EnvironmentObject private var store: Store
  @State private var importing = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 22) {
        HStack {
          Text("プロジェクト").font(.title2.weight(.semibold))
          Spacer()
          Button {
            importing = true
          } label: {
            Label("フォルダを追加…", systemImage: "plus")
          }
        }
        SettingsSection("登録済み") {
          if store.projects.isEmpty {
            Text("プロジェクトがありません。").foregroundStyle(.secondary)
          }
          ForEach(store.projects) { project in
            HStack(spacing: 12) {
              SettingsIcon("folder", size: 32)
              VStack(alignment: .leading, spacing: 3) {
                Text(project.name).font(.body.weight(.medium))
                Text(project.path)
                  .font(.caption)
                  .foregroundStyle(.secondary)
                  .lineLimit(1)
                  .truncationMode(.middle)
                  .help(project.path)
              }
              Spacer()
              Button("登録解除") { store.removeProject(project) }
                .accessibilityLabel("\(project.name)の登録を解除")
            }
          }
        }
      }
      .padding(24)
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.folder]) { result in
      switch result {
      case .success(let directory): store.addProject(directory)
      case .failure(let error): store.error = error.localizedDescription
      }
    }
  }
}

private struct SettingsIcon: View {
  let symbol: String
  let size: CGFloat

  init(_ symbol: String, size: CGFloat) {
    self.symbol = symbol
    self.size = size
  }

  var body: some View {
    Image(systemName: symbol)
      .font(.system(size: size * 0.45, weight: .semibold))
      .foregroundStyle(settingsAccent)
      .frame(width: size, height: size)
      .background(settingsAccent.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
      .accessibilityHidden(true)
  }
}

private struct SettingsSection<Content: View>: View {
  let title: String
  @ViewBuilder let content: Content

  init(_ title: String, @ViewBuilder content: () -> Content) {
    self.title = title
    self.content = content()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      Text(title).font(.subheadline.weight(.semibold))
      VStack(alignment: .leading, spacing: 12) {
        content
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(14)
      .background(.background, in: RoundedRectangle(cornerRadius: 10))
      .overlay {
        RoundedRectangle(cornerRadius: 10)
          .strokeBorder(.quaternary)
      }
    }
  }
}
