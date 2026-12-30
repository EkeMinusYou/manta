import SwiftUI
import UniformTypeIdentifiers

enum SettingsPage: String, CaseIterable, Identifiable {
  case bot = "Bot"
  case profiles = "プロフィール"
  case appearance = "外観"
  case accounts = "アカウント"
  case skills = "スキル"
  case mcp = "MCP"
  case projects = "プロジェクト"
  case cleanup = "作業領域の整理"

  var id: Self { self }

  var icon: String {
    switch self {
    case .bot: "cpu"
    case .profiles: "person.crop.circle"
    case .appearance: "paintpalette"
    case .accounts: "key"
    case .skills: "puzzlepiece.extension"
    case .mcp: "cable.connector"
    case .projects: "folder"
    case .cleanup: "internaldrive"
    }
  }
}

enum BotSettingsTab: String, CaseIterable {
  case basics = "基本"
  case agents = "会話とワーカー"
  case projects = "プロジェクト"
  case memory = "記憶"
}

struct SettingsView: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @State var appearanceTab = AppearanceTab.theme
  var windowPanels: PanelLayout?
  @State private var resize: PanelLayout.Resize?
  @State private var draft: Bot?
  @State private var savedInference: Bool?
  @State private var draftInference: Bool?
  @State private var addedProjects: [Project] = []
  @State private var destination: Destination?
  @State private var resourceRevision = 0
  @State private var resourceAccount = ""
  @State private var resetting = false

  private enum Destination {
    case conversation
    case bot(Bot.ID, tab: BotSettingsTab? = nil)
    case newBot
  }

  private var original: Bot? {
    store.bots.first { $0.id == store.settingsBotID } ?? store.mainBot
  }
  private var changed: Bool { (draft.map { $0 != original } ?? false) || savedInference != draftInference }
  private var valid: Bool {
    draft?.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
  }
  private var page: SettingsPage { store.settingsPage }

  private enum Location: Hashable {
    case bot(Bot.ID, BotSettingsTab)
    case appearance(AppearanceTab)
    case shared(SettingsPage)
  }

  private var location: Location {
    switch page {
    case .bot: .bot(store.settingsBotID, store.settingsBotTab)
    case .appearance: .appearance(appearanceTab)
    default: .shared(page)
    }
  }

  var body: some View {
    GeometryReader { geometry in
      let panels = PanelLayout.settings(width: geometry.size.width, window: windowPanels, preferences: display)
      let sidebar = panels.applying(resize).sidebar
      let available = geometry.size.width - sidebar
      let margin = min(geometry.size.width < 1000 ? 28.0 : 40.0, max(16, (available - 520) / 2))
      let width = min(800, available - 2 * margin)
      HStack(spacing: 0) {
        navigation(compact: geometry.size.height < 700).frame(width: sidebar - 1)
        PanelDivider(side: .sidebar, panels: panels, resize: $resize)
        VStack(spacing: 0) {
          heading
            .frame(maxWidth: width)
            .padding(.horizontal, margin)
          ScrollView {
            content
              .padding(.bottom, 30)
              .frame(maxWidth: width, alignment: .leading)
              .padding(.horizontal, margin)
              .frame(maxWidth: .infinity)
          }
          .id(location)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .environment(\.settingsFieldWidth, min(428, width * 0.56))
      }
      .background(Color.mantaSurface)
    }
    .onAppear(perform: reload)
    .onChange(of: store.settingsBotID) { reload() }
    .onChange(of: store.projects) { previous, projects in
      let registered = Set(previous + projects)
      addedProjects.removeAll(where: registered.contains)
      let paths = Set(projects.map(\.id) + addedProjects.map(\.id))
      draft?.projectIDs.removeAll { !paths.contains($0) }
    }
    .mantaDialog(item: $destination) { target in
      MantaDialog(title: "Bot の変更を保存しますか？", icon: "square.and.pencil",
        message: "「\(original?.name ?? "")」に未保存の変更があります。",
        alternative: .init("変更を破棄", destructive: true) {
          reload()
          go(to: target)
        }, confirm: .init("保存", enabled: valid) {
          if save() { go(to: target) }
        })
    }
    .mantaDialog(isPresented: $resetting) {
      MantaDialog(title: "外観を既定に戻しますか？", icon: "arrow.counterclockwise",
        message: "テーマ、会話の表示、サイドバーの設定をリセットします。",
        confirm: .init("既定に戻す") { store.setAppearance(DisplayPreferences()) })
    }
  }

  private func navigation(compact: Bool) -> some View {
    VStack(spacing: 0) {
      Button {
        navigate(.conversation)
      } label: {
        Label("Manta に戻る", systemImage: "arrow.left")
          .font(display.ui(14, .semibold))
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .mantaButtonStyle(SettingsNavButton())
      .keyboardShortcut(.cancelAction)
      .help("Manta に戻る（Esc）")
      .padding(.top, 38).padding(.bottom, compact ? 6 : 16)
      Hairline().padding(.horizontal, 8)
      ScrollView {
        VStack(spacing: 0) {
          Text(store.profiles == nil ? "共通設定" : "このプロフィールの設定")
            .font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
            .accessibilityAddTraits(.isHeader)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, 12).padding(.top, compact ? 10 : 21).padding(.bottom, compact ? 6 : 10)
          VStack(spacing: compact ? 1 : 4) {
            ForEach(SettingsPage.allCases.filter {
              $0 != .bot && ($0 != .profiles || store.profiles != nil)
            }) { entry in
              Button {
                store.settingsPage = entry
              } label: {
                HStack(spacing: 12) {
                  Image(systemName: entry.icon).frame(width: 18)
                  Text(entry.rawValue).lineLimit(1)
                }.frame(maxWidth: .infinity, alignment: .leading)
              }
              .mantaButtonStyle(SettingsNavButton(selected: page == entry, height: compact ? 33 : 40))
              .accessibilityAddTraits(page == entry ? .isSelected : [])
            }
          }
          Hairline().padding(.horizontal, 8).padding(.top, compact ? 9 : 18).padding(.bottom, compact ? 6 : 14)
          HStack {
            Text("Bot 一覧").font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
              .accessibilityAddTraits(.isHeader)
            Spacer()
            Button {
              navigate(.newBot)
            } label: {
              Image(systemName: "plus")
            }
            .mantaButtonStyle(PanelButton()).accessibilityLabel("新しい Bot")
            .help("新しい Bot（⌘N）").keyboardShortcut("n")
          }.padding(.leading, 12).padding(.trailing, 5)
          VStack(spacing: compact ? 1 : 4) {
            ForEach(store.sidebarBots, id: \.element.id) { index, bot in
              botRow(bot, index: index)
            }
          }.padding(.vertical, 3)
        }
        .fixedSize(horizontal: false, vertical: true)
      }.padding(.bottom, 12)
    }
    .padding(.horizontal, 12)
    .background(Color.mantaSettings)
  }

  private func botRow(_ bot: Bot, index: Int) -> some View {
    let selected = page == .bot && bot.id == original?.id
    let main = bot.id == store.mainBotID
    let unsaved = changed && bot.id == draft?.id
    return Button {
      navigate(.bot(bot.id))
    } label: {
      HStack(spacing: 12) {
        BotAvatar(size: 28, colorIndex: index)
        VStack(alignment: .leading, spacing: 3) {
          Text(bot.name).lineLimit(1).truncationMode(.middle)
          if main {
            Text("メインチャット").font(display.ui(12, .medium))
              .foregroundStyle(display.accent.ink).lineLimit(1).minimumScaleFactor(0.85)
          }
        }
        Spacer(minLength: 0)
        if unsaved { Circle().fill(display.accent.ink).frame(width: 6, height: 6) }
      }
    }
    .mantaButtonStyle(SettingsNavButton(selected: selected, height: 48))
    .accessibilityAddTraits(selected ? .isSelected : [])
    .accessibilityValue(unsaved ? "未保存" : "")
    .help(main ? bot.name + " · メインチャット" : bot.name)
  }

  private var heading: some View {
    HStack(spacing: 14) {
      if page == .bot, let original {
        BotAvatar(size: 40, colorIndex: store.bots.firstIndex(of: original) ?? 0)
        Text(original.name)
          .font(display.ui(23, .bold)).lineLimit(1).truncationMode(.middle)
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        if changed {
          Button("元に戻す", action: reload)
            .mantaButtonStyle(.manta(.link)).fixedSize()
        }
        Button("保存") { _ = save() }
          .mantaButtonStyle(.manta(.primary, width: 86)).fixedSize()
          .disabled(!changed || !valid)
          .keyboardShortcut("s")
      } else {
        Text(page == .bot ? "Bot の設定" : page.rawValue)
          .font(display.ui(23, .bold)).accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        if page == .skills || page == .mcp {
          Button { resourceRevision += 1 } label: {
            Label("再読み込み", systemImage: "arrow.clockwise")
          }.mantaButtonStyle(.manta(.link))
        }
        if page == .appearance {
          Button {
            resetting = true
          } label: {
            Label("既定に戻す", systemImage: "arrow.counterclockwise")
          }.mantaButtonStyle(.manta(.link)).disabled(display == DisplayPreferences())
        }
      }
    }
    .frame(height: 40).padding(.top, 34).padding(.bottom, 30)
  }

  private var content: some View {
    VStack(alignment: .leading, spacing: 0) {
      switch page {
      case .bot:
        if let original {
          Segments(
            label: "Bot の設定", selection: $store.settingsBotTab,
            items: BotSettingsTab.allCases.map { ($0, $0.rawValue) }
          ).padding(.bottom, 26)
          BotSettings(
            configuration: Binding(get: { draft ?? original }, set: { draft = $0 }),
            addedProjects: $addedProjects, inference: $draftInference, tab: store.settingsBotTab
          )
          .id(original.id)
        } else {
          Text("Bot を作成すると、会話とワーカーを設定できます。")
            .foregroundStyle(Color.mantaMuted)
          Button("新しい Bot を作成…") { navigate(.newBot) }
            .mantaButtonStyle(.manta(.primary)).padding(.top, 16)
        }
      case .skills, .mcp:
        ResourceSettings(kind: page == .skills ? .skills : .mcp, selected: $resourceAccount,
                         reload: resourceRevision)
      case .profiles:
        if let controller = store.profiles, let profileID = store.profileID {
          ProfileSettingsPane(controller: controller, profileID: profileID)
        }
      case .appearance: AppearancePane(tab: $appearanceTab)
      case .accounts:
        AccountSettings { id, tab in navigate(.bot(id, tab: tab)) }
      case .projects: ProjectSettings()
      case .cleanup: CleanupPane()
      }
    }
  }

  private func reload() {
    addedProjects = []
    draft = original
    savedInference = nil
    if let original {
      store.attempt { savedInference = try store.history(original.id).inferenceEnabled() }
    }
    draftInference = savedInference
  }

  @discardableResult
  private func save() -> Bool {
    guard var value = draft else { return false }
    value.name = value.name.trimmingCharacters(in: .whitespacesAndNewlines)
    let inference = draftInference == savedInference ? nil : draftInference
    guard store.saveBot(value, adding: addedProjects, inference: inference) else { return false }
    reload()
    return true
  }

  private func navigate(_ target: Destination) {
    if case .bot(let id, let tab) = target, id == original?.id {
      store.settingsPage = .bot
      if let tab { store.settingsBotTab = tab }
    } else if changed {
      destination = target
    } else {
      go(to: target)
    }
  }

  private func go(to target: Destination) {
    destination = nil
    switch target {
    case .conversation: store.showsSettings = false
    case .bot(let id, let tab):
      store.settingsBotID = id
      store.settingsPage = .bot
      store.settingsBotTab = tab ?? .basics
    case .newBot: store.sheet = .newBot
    }
  }
}

private struct SettingsNavButton: ButtonStyle {
  @Environment(\.display) private var display
  @State private var hovering = false
  var selected = false
  var height: CGFloat = 40

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(display.ui(14, selected ? .semibold : .medium))
      .foregroundStyle(selected ? display.accent.ink : Color.mantaInk)
      .padding(.horizontal, 12)
      .frame(minHeight: height)
      .background(
        selected
          ? display.sidebarSelection
          : (hovering || configuration.isPressed ? Color.mantaMuted.opacity(0.10) : .clear),
        in: RoundedRectangle(cornerRadius: 9)
      )
      .opacity(configuration.isPressed ? 0.78 : 1)
      .contentShape(Rectangle())
      .onHover { hovering = $0 }
  }
}

private struct ProjectSettings: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @State private var importing = false
  @State private var removing: Project?

  var body: some View {
    HStack {
      Text("登録済みのフォルダ").font(display.ui(17, .bold))
        .accessibilityAddTraits(.isHeader)
      Spacer()
      Button {
        importing = true
      } label: {
        Label("フォルダを追加…", systemImage: "plus")
      }
      .mantaButtonStyle(.manta(.secondary, width: 165))
    }
    Text("担当するフォルダは左の Bot を選び、「プロジェクト」で指定します。")
      .lineSpacing(4).foregroundStyle(Color.mantaMuted).padding(.vertical, 22)
    Hairline()
    if store.projects.isEmpty {
      Text("プロジェクトはまだ登録されていません。")
        .foregroundStyle(Color.mantaMuted).padding(.vertical, 22)
    }
    ForEach(store.projects) { project in
      HStack(spacing: 13) {
        SettingsIcon(systemName: "folder")
        ProjectLabel(project: project)
          .contextMenu {
            Button("パスをコピー") { CopyButton.copy(project.path) }
          }
        Spacer(minLength: 0)
        Button("登録解除") { removing = project }
          .mantaButtonStyle(.manta(.plain)).fixedSize().accessibilityLabel(project.name + "の登録を解除")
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
      .mantaDialog(item: $removing) { project in
        MantaDialog(title: "プロジェクトの登録を解除しますか？", icon: "folder", subject: project.path,
          message: "ファイルは残ります。このプロジェクトへの依頼や予約は実行できなくなります。",
          confirm: .init("登録解除", destructive: true) { store.removeProject(project) })
      }
  }
}

struct ProjectLabel: View {
  @Environment(\.display) private var display
  let project: Project

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(project.name).font(display.ui(15, .semibold))
        .lineLimit(1).truncationMode(.middle)
      Text(project.path).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
        .lineLimit(1).truncationMode(.middle)
    }
    .help(project.path)
  }
}
