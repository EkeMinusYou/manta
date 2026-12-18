import SwiftUI

@MainActor
struct ContentView: View {
  @EnvironmentObject private var store: Store
  @State private var sidebarVisible = true
  @State private var detailVisible = true
  @State private var detail = DetailTab.work
  @State private var searching = false

  var body: some View {
    HStack(spacing: 0) {
      if sidebarVisible {
        sidebar
          .frame(width: 230)
        Divider()
      }
      VStack(spacing: 0) {
        header
        Divider()
        if let bot = store.bot {
          ConversationTimeline(
            bot: bot,
            showWork: {
              detail = .work
              detailVisible = true
            })
          ConversationComposer(bot: bot)
        } else {
          ContentUnavailableView {
            Label("Bot がありません", systemImage: "face.smiling")
          } description: {
            Text("最初の Bot を作成して会話を始めましょう。")
          } actions: {
            Button("Bot を作成") { store.newBotOpen = true }
              .buttonStyle(.borderedProminent)
          }
          .frame(maxHeight: .infinity)
        }
      }
      .frame(minWidth: 450, maxWidth: .infinity)
      .background(Color(nsColor: .textBackgroundColor))
      if detailVisible, let bot = store.bot {
        Divider()
        detailPanel(bot)
          .frame(width: 326)
      }
    }
    .frame(minWidth: 1010, minHeight: 560)
    .tint(.mantaAccent)
    .sheet(isPresented: $searching) {
      TimelineSearch()
    }
    .onChange(of: store.selected) {
      detail = .work
    }
  }

  private var sidebar: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack {
        Text("Manta").font(.title.bold())
        Spacer()
        Button {
          sidebarVisible.toggle()
        } label: {
          Image(systemName: "sidebar.left")
        }
        .buttonStyle(.borderless)
        .help("サイドバーを隠す")
        .accessibilityLabel("サイドバーを隠す")
      }
      .padding(.horizontal, 9)

      Button {
        searching = true
      } label: {
        HStack {
          Label("履歴を検索", systemImage: "magnifyingglass")
          Spacer()
          Text("⌘F").foregroundStyle(.secondary)
        }
        .padding(8)
        .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))
      }
      .buttonStyle(.plain)
      .disabled(store.bot == nil)

      HStack {
        Text("Bot").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        Spacer()
        Button {
          store.newBotOpen = true
        } label: {
          Image(systemName: "plus")
        }
        .buttonStyle(.borderless)
        .help("Bot を追加")
        .accessibilityLabel("Bot を追加")
      }
      .padding(.horizontal, 9)

      ScrollView {
        LazyVStack(spacing: 4) {
          ForEach(Array(store.bots.enumerated()), id: \.element.id) { index, bot in
            botRow(bot, colorIndex: index)
          }
        }
      }
      Spacer(minLength: 0)
      Divider()
      Button {
        store.settingsOpen = true
      } label: {
        HStack {
          Label("設定", systemImage: "gearshape")
          Spacer()
          Image(systemName: "chevron.right")
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
      }
      .buttonStyle(.plain)
    }
    .padding(12)
    .padding(.top, 24)
    .background(Color.mantaSidebar)
  }

  private func botRow(_ bot: Bot, colorIndex: Int) -> some View {
    let selected = bot.id == store.selected
    let count = store.pendingByBot[bot.id, default: 0]
    return Button {
      store.selected = bot.id
    } label: {
      HStack(spacing: 10) {
        BotAvatar(size: 35, colorIndex: colorIndex)
        VStack(alignment: .leading, spacing: 3) {
          Text(bot.name).font(.callout.weight(.semibold)).lineLimit(1)
          Text(accountName(for: bot))
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
        Spacer(minLength: 0)
        if count > 0 {
          Text(count, format: .number)
            .font(.caption.bold())
            .padding(5)
            .foregroundStyle(.orange)
            .background(.orange.opacity(0.12), in: Circle())
            .accessibilityLabel("承認待ち \(count) 件")
        }
      }
      .padding(9)
      .background {
        if selected {
          RoundedRectangle(cornerRadius: 10).fill(Color.mantaAccent.opacity(0.15))
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }

  private var header: some View {
    HStack(spacing: 12) {
      if !sidebarVisible {
        Button {
          sidebarVisible = true
        } label: {
          Image(systemName: "sidebar.left")
        }
        .buttonStyle(.borderless)
        .help("サイドバーを表示")
        .accessibilityLabel("サイドバーを表示")
      }
      if let bot = store.bot {
        BotAvatar(size: 34, colorIndex: store.bots.firstIndex(where: { $0.id == bot.id }) ?? 0)
        VStack(alignment: .leading, spacing: 3) {
          Text(bot.name).font(.headline)
          Text(accountName(for: bot))
            .font(.caption).foregroundStyle(.secondary)
        }
      } else {
        Text("Manta").font(.headline)
      }
      Spacer()
      Button {
        searching = true
      } label: {
        Image(systemName: "magnifyingglass")
      }
      .buttonStyle(.borderless)
      .keyboardShortcut("f", modifiers: .command)
      .help("この Bot の履歴を検索")
      .accessibilityLabel("この Bot の履歴を検索")
      Button {
        detailVisible.toggle()
      } label: {
        Image(systemName: "sidebar.right")
          .foregroundStyle(detailVisible ? Color.mantaAccent : .secondary)
      }
      .buttonStyle(.borderless)
      .help(detailVisible ? "詳細を隠す" : "詳細を表示")
      .accessibilityLabel(detailVisible ? "詳細を隠す" : "詳細を表示")
    }
    .disabled(store.bot == nil && sidebarVisible)
    .padding(.leading, sidebarVisible ? 23 : 77)
    .padding(.trailing, 23)
    .frame(height: 63)
  }

  private func detailPanel(_ bot: Bot) -> some View {
    VStack(spacing: 0) {
      Picker("詳細", selection: $detail) {
        ForEach(DetailTab.allCases) { tab in
          Text(tab.rawValue).tag(tab)
        }
      }
      .labelsHidden()
      .pickerStyle(.segmented)
      .padding(.horizontal, 16)
      .frame(height: 63)
      Divider()
      Group {
        switch detail {
        case .work:
          WorkerPanel()
        case .memory:
          MemoryPanel(bot: bot)
        case .automation:
          AutomationPanel(scheduler: store.scheduler, botID: bot.id)
        }
      }
      .id(bot.id)
      .frame(maxHeight: .infinity, alignment: .top)
    }
    .background(Color.mantaInspector)
  }

  private func accountName(for bot: Bot) -> String {
    store.accounts.first { $0.id == bot.main.accountID }?.label ?? "アカウント未設定"
  }

  private enum DetailTab: String, CaseIterable, Identifiable {
    case work = "作業"
    case memory = "記憶"
    case automation = "自動化"
    var id: Self { self }
  }
}

struct BotAvatar: View {
  var size: CGFloat
  var colorIndex: Int = 0

  private var color: Color {
    [Color.mantaAccent, .orange, .indigo, .blue][max(0, colorIndex) % 4]
  }

  var body: some View {
    Image(systemName: "face.smiling.fill")
      .font(.system(size: size * 0.51, weight: .semibold))
      .foregroundStyle(color)
      .frame(width: size, height: size)
      .background(color.opacity(0.18), in: RoundedRectangle(cornerRadius: size * 0.29))
      .accessibilityHidden(true)
  }
}

extension Color {
  static let mantaAccent = Color(
    nsColor: NSColor(name: nil) { appearance in
      appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        ? NSColor(srgbRed: 0.34, green: 0.80, blue: 0.73, alpha: 1)
        : NSColor(srgbRed: 0.03, green: 0.46, blue: 0.42, alpha: 1)
    })

  static let mantaSidebar = Color(
    nsColor: NSColor(name: nil) { appearance in
      appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        ? NSColor.windowBackgroundColor
        : NSColor(srgbRed: 0.93, green: 0.95, blue: 0.95, alpha: 1)
    })

  static let mantaInspector = Color(
    nsColor: NSColor(name: nil) { appearance in
      appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        ? NSColor.controlBackgroundColor
        : NSColor(srgbRed: 0.96, green: 0.97, blue: 0.97, alpha: 1)
    })
}
