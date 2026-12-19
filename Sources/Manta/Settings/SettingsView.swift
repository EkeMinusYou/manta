import SwiftUI
import UniformTypeIdentifiers

enum SettingsPage: String, CaseIterable, Identifiable {
  case bot = "Bot"
  case accounts = "アカウント"
  case projects = "プロジェクト"
  case appearance = "外観"

  var id: Self { self }
  var icon: String {
    switch self {
    case .bot: "cpu"
    case .accounts: "key"
    case .projects: "folder"
    case .appearance: "paintpalette"
    }
  }
}

struct SettingsView: View {
  @Environment(\.display) private var display
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @State private var draft: Bot?
  @State private var discard = false
  @State private var destination: String?
  @State private var resetting = false
  @State var appearanceTab = AppearanceTab.theme

  private var original: Bot? { store.bots.first { $0.id == draft?.id } }
  private var changed: Bool { draft != original }
  private var page: SettingsPage { store.settingsPage }
  private var cleanName: String {
    draft?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  var body: some View {
    HStack(spacing: 0) {
      navigation
      Hairline(vertical: true)
      VStack(spacing: 0) {
        heading
        ScrollView {
          VStack(alignment: .leading, spacing: 0) {
            switch page {
            case .bot:
              if let config = Binding($draft) {
                BotSettings(configuration: config)
              } else {
                Text("Bot を作成すると、会話とワーカーを設定できます。")
                  .foregroundStyle(Color.mantaMuted)
                Button("新しい Bot を作成…") {
                  store.sheet = .newBot
                }.buttonStyle(.manta(.primary)).padding(.top, 18)
              }
            case .accounts: AccountSettings()
            case .projects: ProjectSettings()
            case .appearance: AppearancePane(tab: $appearanceTab)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.leading, 31).padding(.trailing, 33).padding(.bottom, 20)
        }.scrollIndicatorsFlash(onAppear: !display.reduceEffects && !reduceMotion)
          .id(page)
        Hairline()
        footer
      }.background(Color.mantaSurface)
    }
    .frame(width: 760).frame(minHeight: 490, idealHeight: 604, maxHeight: 604)
    .interactiveDismissDisabled(changed)
    .onAppear { draft = store.bot ?? store.bots.first }
    .alert("Bot の変更を破棄しますか？", isPresented: $discard) {
      Button("編集を続ける", role: .cancel) { store.settingsPage = .bot }
      Button("変更を破棄", role: .destructive) { select(destination) }
    } message: {
      Text("「\(original?.name ?? "")」の変更は保存されていません。")
    }
    .alert("外観を既定に戻しますか？", isPresented: $resetting) {
      Button("キャンセル", role: .cancel) {}
      Button("既定に戻す") { store.setAppearance(DisplayPreferences()) }
    } message: {
      Text("テーマ、会話の表示、サイドバーの設定をリセットします。")
    }
  }

  private var navigation: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("設定").font(display.ui(20, .bold)).frame(height: 30)
        .padding(.leading, 10).padding(.bottom, 16)
      ForEach(SettingsPage.allCases) { entry in
        let selected = entry == page
        Button {
          store.settingsPage = entry
        } label: {
          HStack(spacing: 0) {
            Image(systemName: entry.icon).font(.system(size: 15, weight: .medium))
              .frame(width: 17).padding(.trailing, 12)
              .foregroundStyle(selected ? display.accent.ink : .mantaMuted)
            Text(entry.rawValue).font(display.ui(14, selected ? .semibold : .medium))
              .foregroundStyle(selected ? display.accent.ink : .mantaInk)
              .lineLimit(1).minimumScaleFactor(0.85)
            Spacer(minLength: 0)
            if entry == .bot && changed {
              Circle().fill(display.accent.ink).frame(width: 6, height: 6)
            }
          }
          .padding(.horizontal, 13).frame(height: 38)
          .background(
            selected ? display.accent.tint : .clear, in: RoundedRectangle(cornerRadius: 8)
          )
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityValue(entry == .bot && changed ? "未保存" : "")
      }
      Spacer()
    }
    .padding(.top, 20).padding(.horizontal, 10).frame(width: 169)
    .background(Color.mantaSettings)
  }

  private var heading: some View {
    HStack {
      Text(page == .bot ? "Bot の設定" : page.rawValue).font(display.ui(19, .bold))
        .accessibilityAddTraits(.isHeader)
      Spacer()
      if page == .bot, let draft {
        ChoiceMenu(
          label: "編集する Bot", value: original?.name ?? draft.name,
          selection: Binding(get: { draft.id }, set: { switchTo($0) })
        ) {
          ForEach(store.bots) { Text($0.name).tag($0.id) }
        }.frame(width: 220)
      } else if page == .appearance {
        Button {
          resetting = true
        } label: {
          Label("既定に戻す", systemImage: "arrow.counterclockwise")
        }.buttonStyle(.manta(.link)).disabled(display == DisplayPreferences())
      }
    }.padding(.leading, 30).padding(.trailing, 33).frame(height: 76)
  }

  private var footer: some View {
    HStack(spacing: 12) {
      if changed {
        if page == .bot {
          Button("元に戻す") { draft = original }.buttonStyle(.manta(.link))
          Text("未保存の変更").font(display.ui(13)).foregroundStyle(Color.mantaMuted)
        } else {
          Button {
            store.settingsPage = .bot
          } label: {
            Label("Bot の未保存の変更に戻る", systemImage: "arrow.backward")
          }.buttonStyle(.manta(.link))
        }
      } else if page == .appearance {
        Text("変更はすぐに反映されます。").font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      }
      Spacer(minLength: 4)
      let editsBot = page == .bot && draft != nil
      Button("閉じる") { switchTo(nil) }
        .buttonStyle(.manta(editsBot ? .plain : .primary, width: 86)).keyboardShortcut(
          .cancelAction)
      if editsBot {
        Button("保存") {
          guard var value = draft else { return }
          value.name = cleanName
          if store.saveBot(value) { dismiss() }
        }
        .buttonStyle(.manta(.primary, width: 86)).keyboardShortcut("s")
        .disabled(!changed || cleanName.isEmpty)
      }
    }.padding(.leading, 31).padding(.trailing, 33).frame(height: 70)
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
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Binding var configuration: Bot

  var body: some View {
    SettingsLine(title: "表示名") {
      TextField("名前", text: $configuration.name).modifier(MantaField())
        .accessibilityLabel("Bot の表示名")
    }.padding(.top, 6)
    if configuration.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      Label("表示名を入力してください。", systemImage: "info.circle")
        .foregroundStyle(Color.mantaWarning).padding(.top, 8)
    }
    Hairline().padding(.top, 22).padding(.bottom, 17)
    HStack {
      Text("利用を許可するアカウント").font(display.ui(15, .bold))
      Spacer()
      Button("登録する…") { store.settingsPage = .accounts }.buttonStyle(.manta(.link))
    }
    if store.accounts.isEmpty {
      Text("アカウントを登録して、この Bot に利用を許可してください。")
        .font(display.ui(13)).foregroundStyle(Color.mantaMuted).padding(.top, 13)
    } else {
      LazyVGrid(
        columns: [
          GridItem(.fixed(230), alignment: .leading), GridItem(.flexible(), alignment: .leading),
        ],
        alignment: .leading, spacing: 10
      ) {
        ForEach(store.accounts) { account in
          Toggle(account.label, isOn: allowed(account.id)).toggleStyle(SelectionBox())
            .lineLimit(1).truncationMode(.middle).help(account.label)
        }
      }.padding(.top, 14)
    }
    Hairline().padding(.top, 19).padding(.bottom, 20)
    let permitted = store.accounts.filter { configuration.allowed.contains($0.id) }
    Text("会話").font(display.ui(15, .bold)).frame(minHeight: 24).padding(.bottom, 16)
    ChoiceSettings(role: .conversation, choice: $configuration.main, accounts: permitted)
    if !permitted.isEmpty && configuration.main.accountID.isEmpty {
      Label("会話に使うアカウントを選んでください。", systemImage: "info.circle")
        .foregroundStyle(Color.mantaWarning).padding(.top, 8)
    }
    Hairline().padding(.top, 22).padding(.bottom, 16)
    ChoiceSettings(role: .worker, choice: $configuration.worker, accounts: permitted)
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
  enum Role: String {
    case conversation = "会話"
    case worker = "ワーカー"
  }
  let role: Role
  @Binding var choice: Choice
  let accounts: [Account]
  private var account: Account? { accounts.first { $0.id == choice.accountID } }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      let title = role.rawValue
      let worker = role == .worker
      let fallback = worker ? "会話と同じ" : "未設定"
      SettingsLine(title: worker ? title : "アカウント", heading: worker) {
        ChoiceMenu(label: title + "のアカウント", value: account?.label ?? fallback, selection: accountID)
        {
          Text(fallback).tag("")
          ForEach(accounts) { Text($0.label).tag($0.id) }
        }.disabled(accounts.isEmpty)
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
        if accounts.first(where: { $0.id == value })?.provider == account?.provider {
          choice.accountID = value
        } else {
          choice = Choice(accountID: value)
        }
      })
  }
}

private struct ProjectSettings: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @State private var importing = false
  @State private var removing: Project?

  var body: some View {
    HStack {
      Text("ワーカーの作業先").font(display.ui(15, .bold))
      Spacer()
      Button {
        importing = true
      } label: {
        Label("フォルダを追加…", systemImage: "plus")
      }
      .buttonStyle(.manta(.secondary, width: 165))
    }.padding(.top, 3)
    Text("Git では作業ごとに新しい worktree を作ります。\n通常のフォルダでは元のファイルを直接編集します。")
      .lineSpacing(7).foregroundStyle(Color.mantaMuted).padding(.vertical, 22)
    Hairline()
    if store.projects.isEmpty {
      Text("作業先はまだ登録されていません。")
        .foregroundStyle(Color.mantaMuted).padding(.vertical, 22)
    }
    ForEach(store.projects) { project in
      HStack(spacing: 13) {
        SettingsIcon(systemName: "folder")
        VStack(alignment: .leading, spacing: 5) {
          Text(project.name).font(display.ui(15, .semibold))
            .lineLimit(1).truncationMode(.middle).help(project.name)
          Text(project.path).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
            .lineLimit(1).truncationMode(.middle).help(project.path).textSelection(.enabled)
        }
        Spacer(minLength: 0)
        Button("登録解除") { removing = project }
          .buttonStyle(.manta(.plain)).fixedSize().accessibilityLabel(project.name + "の登録を解除")
      }.frame(minHeight: 83)
      Hairline()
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
