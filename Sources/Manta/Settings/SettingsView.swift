import SwiftUI
import UniformTypeIdentifiers

enum SettingsPage: String, CaseIterable, Identifiable {
  case bot = "Bot"
  case accounts = "アカウント"
  case projects = "プロジェクト"
  var id: Self { self }
  var icon: String {
    switch self {
    case .bot: "person.crop.square"
    case .accounts: "key"
    case .projects: "folder"
    }
  }
}

struct SettingsView: View {
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @State private var draft: Bot?
  @State private var discard = false
  @State private var destination: String?

  private var original: Bot? { store.bots.first { $0.id == draft?.id } }
  private var changed: Bool { draft != original }
  private var page: SettingsPage { store.settingsPage }

  var body: some View {
    HStack(spacing: 0) {
      VStack(alignment: .leading, spacing: 5) {
        Text("設定").font(.title2.bold()).padding(.leading, 11).padding(.bottom, 18)
        ForEach(SettingsPage.allCases) { entry in
          Button {
            store.settingsPage = entry
          } label: {
            Label(entry.rawValue, systemImage: entry.icon)
              .font(.system(size: 14, weight: page == entry ? .semibold : .regular))
              .foregroundStyle(page == entry ? Color.mantaAccent : Color.primary)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(11)
              .background(
                page == entry ? Color.mantaSelected : .clear, in: RoundedRectangle(cornerRadius: 9)
              )
              .contentShape(Rectangle())
          }.buttonStyle(.plain).accessibilityAddTraits(page == entry ? .isSelected : [])
        }
        Spacer()
      }.padding(.horizontal, 11).padding(.vertical, 23).frame(width: 175).background(
        Color.mantaSidebar)
      Hairline(vertical: true)
      VStack(spacing: 0) {
        HStack {
          Text(page == .bot ? "Bot の設定" : page.rawValue).font(.title2.bold())
          Spacer()
          if page == .bot, let draft {
            Picker("編集する Bot", selection: Binding(get: { draft.id }, set: { switchTo($0) })) {
              ForEach(store.bots) { Text($0.name).tag($0.id) }
            }.labelsHidden().frame(maxWidth: 210, alignment: .trailing)
          }
        }.padding(.horizontal, 24).frame(height: 68)
        Hairline()
        ScrollView {
          VStack(alignment: .leading, spacing: 20) {
            switch page {
            case .bot:
              if let config = Binding($draft) {
                BotSettings(configuration: config)
              } else {
                Text("会話とワーカーを設定するには、Bot を作成してください。")
                Button("アカウントを管理") { store.settingsPage = .accounts }
              }
            case .accounts: AccountSettings()
            case .projects: ProjectSettings()
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading).padding(24)
        }
        Hairline()
        HStack {
          if changed {
            Button("元に戻す") { draft = original }.buttonStyle(.borderless)
            Text("未保存の変更").font(.callout).foregroundStyle(Color.mantaMuted)
          }
          Spacer()
          Button("閉じる") { switchTo(nil) }.keyboardShortcut(.cancelAction).controlSize(.large)
          if page == .bot || changed {
            Button("保存") {
              guard var value = draft else { return }
              value.name = value.name.trimmingCharacters(in: .whitespacesAndNewlines)
              store.saveBot(value)
              if store.error == nil { dismiss() }
            }
            .buttonStyle(ActionStyle(primary: true)).keyboardShortcut("s")
            .disabled(
              !changed
                || draft?.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != false)
          }
        }.padding(.horizontal, 24).frame(height: 64)
      }.background(Color.mantaSurface)
    }
    .frame(width: 760, height: 600)
    .interactiveDismissDisabled(changed)
    .onAppear { draft = store.bot ?? store.bots.first }
    .alert("Bot の変更を破棄しますか？", isPresented: $discard) {
      Button("編集を続ける", role: .cancel) {}
      Button("変更を破棄", role: .destructive) { select(destination) }
    }
  }

  private func switchTo(_ id: String?) {
    if changed {
      destination = id
      discard = true
    } else {
      select(id)
    }
  }
  private func select(_ id: String?) {
    guard let id else {
      dismiss()
      return
    }
    draft = store.bots.first { $0.id == id }
  }
}

private struct BotSettings: View {
  @EnvironmentObject private var store: Store
  @Binding var configuration: Bot

  var body: some View {
    HStack {
      Text("表示名")
      Spacer()
      TextField("名前", text: $configuration.name).textFieldStyle(.roundedBorder)
        .frame(width: 295, alignment: .leading).accessibilityLabel("Bot の表示名")
    }
    Hairline()
    HStack {
      Text("利用を許可するアカウント").font(.headline)
      Spacer()
      Button("登録する…") { store.settingsPage = .accounts }.buttonStyle(.borderless)
    }
    if store.accounts.isEmpty {
      Text("アカウントを登録して、この Bot に利用を許可してください。")
        .foregroundStyle(Color.mantaMuted)
    } else {
      LazyVGrid(
        columns: [GridItem(.adaptive(minimum: 215), alignment: .leading)], alignment: .leading,
        spacing: 12
      ) {
        ForEach(store.accounts) { account in
          Toggle(account.label, isOn: allowed(account.id)).toggleStyle(.checkbox)
            .lineLimit(1).truncationMode(.middle).help(account.label)
        }
      }
    }
    Hairline()
    let permitted = store.accounts.filter { configuration.allowed.contains($0.id) }
    ChoiceSettings(title: "会話", choice: $configuration.main, fallback: "未設定", accounts: permitted)
    if !permitted.isEmpty && configuration.main.accountID.isEmpty {
      Label("会話に使うアカウントを選んでください。", systemImage: "info.circle")
        .foregroundStyle(Color.mantaWarning)
    }
    Hairline()
    ChoiceSettings(
      title: "ワーカー", choice: $configuration.worker, fallback: "会話と同じ", accounts: permitted)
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
      })
  }
}

private struct ChoiceSettings: View {
  let title: String
  @Binding var choice: Choice
  let fallback: String
  let accounts: [Account]
  private var account: Account? { accounts.first { $0.id == choice.accountID } }

  var body: some View {
    VStack(alignment: .leading, spacing: 13) {
      HStack {
        Text(title).font(.headline)
        Spacer()
        Picker(title + "のアカウント", selection: accountID) {
          Text(fallback).tag("")
          ForEach(accounts) { Text($0.label).tag($0.id) }
        }.labelsHidden().disabled(accounts.isEmpty).frame(width: 295, alignment: .leading)
      }
      if let account {
        HStack {
          Text("モデル")
          Spacer()
          TextField(account.provider == .go ? "opencode-go/kimi-k3" : "既定のモデル", text: $choice.model)
            .textFieldStyle(.roundedBorder).frame(width: 295, alignment: .leading)
            .accessibilityLabel(title + "のモデル")
        }
        HStack {
          Text("権限")
          Spacer()
          Picker(title + "の権限", selection: $choice.mode) {
            Text(defaultMode(account.provider)).tag("")
            ForEach(AgentRun.modes(account.provider), id: \.self) { mode in
              Text(label(mode)).tag(mode)
            }
            if !choice.mode.isEmpty && !AgentRun.modes(account.provider).contains(choice.mode) {
              Text(choice.mode).tag(choice.mode)
            }
          }.labelsHidden().frame(width: 295, alignment: .leading)
        }
        if ["danger-full-access", "bypassPermissions"].contains(choice.mode) {
          Label("確認せずに作業先の外も変更できます。", systemImage: "exclamationmark.triangle")
            .font(.callout).foregroundStyle(Color.mantaWarning)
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
        if accounts.first(where: { $0.id == value })?.provider == account?.provider {
          choice.accountID = value
        } else {
          choice = Choice(accountID: value)
        }
      })
  }
}

private struct ProjectSettings: View {
  @EnvironmentObject private var store: Store
  @State private var importing = false
  @State private var removing: Project?

  var body: some View {
    HStack {
      Text("ワーカーの作業先").font(.headline)
      Spacer()
      Button {
        importing = true
      } label: {
        Label("フォルダを追加…", systemImage: "plus")
      }
      .buttonStyle(ActionStyle())
    }
    Text("Git リポジトリでは作業ごとに新しい worktree を作ります。通常のフォルダでは、元のファイルを直接編集します。")
      .lineSpacing(4).foregroundStyle(Color.mantaMuted)
    ForEach(store.projects) { project in
      Hairline()
      HStack(spacing: 11) {
        Image(systemName: "folder").foregroundStyle(Color.mantaAccent)
        VStack(alignment: .leading, spacing: 4) {
          Text(project.name).font(.headline)
          Text(project.path).font(.callout).foregroundStyle(Color.mantaMuted)
            .lineLimit(1).truncationMode(.middle).help(project.path).textSelection(.enabled)
        }
        Spacer()
        Button("登録解除") { removing = project }.accessibilityLabel(project.name + "の登録を解除")
      }
    }
    Color.clear.frame(height: 0)
      .fileImporter(
        isPresented: $importing, allowedContentTypes: [.folder], allowsMultipleSelection: true
      ) { result in
        do { for url in try result.get() { store.addProject(url) } } catch {
          store.error = error.localizedDescription
        }
      }
      .alert(
        "プロジェクトの登録を解除しますか？",
        isPresented: Binding(
          get: { removing != nil }, set: { if !$0 { removing = nil } }
        ), presenting: removing
      ) { project in
        Button("登録解除", role: .destructive) { store.removeProject(project) }
        Button("キャンセル", role: .cancel) {}
      } message: { project in
        Text("「\(project.name)」のファイルは残ります。この作業先への依頼や予約は実行できなくなります。")
      }
  }
}
