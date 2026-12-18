import SwiftUI

enum DetailTab: String, CaseIterable, Identifiable {
  case work = "作業"
  case memory = "記憶"
  case automation = "自動化"
  var id: Self { self }
  var icon: String {
    switch self {
    case .work: "square.stack.3d.up"
    case .memory: "book"
    case .automation: "calendar.badge.clock"
    }
  }
}

@MainActor
struct ContentView: View {
  @EnvironmentObject private var store: Store
  @State private var sidebarVisible = true
  @State var detail: DetailTab?
  @State private var searching = false
  @State private var hideAutomaticWork = false

  private var running: Int { store.jobs.filter(\.active).count }

  var body: some View {
    GeometryReader { geometry in
      let compact = geometry.size.width < 1050
      let showSidebar = sidebarVisible && !(compact && detail != nil)
      HStack(spacing: 0) {
        if showSidebar {
          sidebar.frame(width: compact ? 208 : 232)
          Hairline(vertical: true)
        }
        VStack(spacing: 0) {
          header(showSidebar: showSidebar, compact: compact)
          Hairline()
          if let bot = store.bot {
            if bot.main.accountID.isEmpty && store.messages.isEmpty {
              setup(bot)
            } else {
              ConversationTimeline(bot: bot, showWork: { detail = .work })
                .id(bot.id)
              if let approval = store.focusedApproval {
                ApprovalPanel(item: approval)
                  .id(approval.id)
                  .frame(maxHeight: geometry.size.height * 0.38)
                  .fixedSize(horizontal: false, vertical: true)
              }
              if bot.main.accountID.isEmpty {
                Button("会話用のアカウントを設定") { store.openSettings() }
                  .buttonStyle(ActionStyle(primary: true)).padding(.bottom, 20)
              } else {
                ConversationComposer(bot: bot)
              }
            }
          } else {
            setup(nil)
          }
        }
        .frame(maxWidth: .infinity)
        .background(Color.mantaSurface)
        if let detail, let bot = store.bot {
          Hairline(vertical: true)
          detailPanel(detail, bot)
            .frame(width: compact ? 304 : 336)
        }
      }
    }
    .tint(.mantaAccent)
    .sheet(isPresented: $searching) { TimelineSearch() }
    .onAppear { if running > 0 && detail == nil { detail = .work } }
    .onChange(of: store.selected) {
      hideAutomaticWork = false
      detail = running > 0 ? .work : nil
    }
    .onChange(of: running) { before, now in
      if now == 0 { hideAutomaticWork = false }
      if before == 0 && now > 0 && detail == nil && !hideAutomaticWork { detail = .work }
    }
  }

  private func setup(_ bot: Bot?) -> some View {
    VStack(spacing: 16) {
      BotAvatar(size: 66)
      Text(bot == nil ? "最初の Bot を作成" : "会話用のアカウントを選択")
        .font(.system(size: 23, weight: .bold))
      Text(bot == nil ? "話題が変わっても、これまでの会話と記憶を引き継ぎます。" : "この Bot が使えるアカウントを設定すると、会話や作業を始められます。")
        .multilineTextAlignment(.center).foregroundStyle(Color.mantaMuted)
        .frame(maxWidth: 360)
      Button(bot == nil ? "Bot を作成" : "アカウントを設定") {
        if bot == nil { store.newBotOpen = true } else { store.openSettings() }
      }.buttonStyle(ActionStyle(primary: true))
    }
    .padding(24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var sidebar: some View {
    VStack(spacing: 14) {
      HStack {
        Spacer()
        Button {
          sidebarVisible = false
        } label: {
          Image(systemName: "sidebar.left")
        }
        .buttonStyle(PanelButton()).help("サイドバーを隠す").accessibilityLabel("サイドバーを隠す")
      }.frame(height: 32)
      Text("Manta").font(.system(size: 23, weight: .bold))
        .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 9)
      Button {
        searching = true
      } label: {
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass")
          Text("履歴を検索")
          Spacer()
          Text("⌘ F").font(.caption)
        }
        .padding(.horizontal, 11).frame(height: 35)
        .foregroundStyle(Color.mantaMuted)
        .background(Color.mantaMuted.opacity(0.09), in: RoundedRectangle(cornerRadius: 9))
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .keyboardShortcut("f", modifiers: .command)
      .disabled(store.bot == nil)
      HStack {
        Text("Bot 一覧").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.mantaMuted)
        Spacer()
        Button {
          store.newBotOpen = true
        } label: {
          Image(systemName: "plus")
        }
        .keyboardShortcut("n", modifiers: .command)
        .buttonStyle(PanelButton()).help("新しい Bot（⌘N）").accessibilityLabel("新しい Bot")
      }
      .padding(.leading, 9).padding(.bottom, -10)
      ScrollView {
        LazyVStack(spacing: 4) {
          ForEach(Array(store.bots.enumerated()), id: \.element.id) { index, bot in
            botRow(bot, colorIndex: index)
          }
        }
      }
      Spacer(minLength: 0)
      Hairline()
      Button {
        store.openSettings()
      } label: {
        HStack {
          Label("設定", systemImage: "gearshape")
          Spacer()
          Text("⌘ ,").font(.caption).foregroundStyle(Color.mantaMuted)
        }
        .padding(9).contentShape(Rectangle())
      }.buttonStyle(.plain)
    }
    .padding(12)
    .background(Color.mantaSidebar)
  }

  private func botRow(_ bot: Bot, colorIndex: Int) -> some View {
    let selected = bot.id == store.selected
    let count = store.pendingByBot[bot.id, default: 0]
    let jobs = store.library.jobs.filter { $0.botID == bot.id && $0.active }.count
    let status: String = {
      if count > 0 { return "確認待ち \(count) 件" }
      if store.turns[bot.id] != nil { return "応答中…" }
      if jobs > 0 { return "\(jobs) 件の作業を実行中" }
      if bot.main.accountID.isEmpty { return "アカウントを設定" }
      return store.latest[bot.id]?.replacingOccurrences(of: "\n", with: " ") ?? "会話を開く"
    }()
    return Button {
      store.selected = bot.id
    } label: {
      HStack(spacing: 11) {
        BotAvatar(size: 38, colorIndex: colorIndex)
        VStack(alignment: .leading, spacing: 4) {
          Text(bot.name).font(.system(size: 14, weight: .semibold)).lineLimit(1)
          Text(status).font(.system(size: 12))
            .foregroundStyle(count > 0 ? Color.mantaWarning : Color.mantaMuted).lineLimit(1)
        }
        Spacer(minLength: 0)
        if count > 0 || store.unread.contains(bot.id) || jobs > 0 {
          Circle().fill(count > 0 ? Color.mantaWarning : .mantaAccent).frame(width: 7, height: 7)
        }
      }
      .padding(10)
      .background(selected ? Color.mantaSelected : .clear, in: RoundedRectangle(cornerRadius: 11))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(selected ? .isSelected : [])
    .contextMenu {
      Button("Bot の設定…") {
        store.selected = bot.id
        store.openSettings()
      }
      Button("履歴を検索…") {
        store.selected = bot.id
        searching = true
      }
    }
  }

  private func header(showSidebar: Bool, compact: Bool) -> some View {
    HStack(spacing: 7) {
      if !showSidebar {
        Button {
          if compact { detail = nil }
          sidebarVisible = true
        } label: {
          Image(systemName: "sidebar.left")
        }
        .buttonStyle(PanelButton()).help("サイドバーを表示").accessibilityLabel("サイドバーを表示")
      }
      if let bot = store.bot {
        Button {
          store.openSettings()
        } label: {
          HStack(spacing: 10) {
            if showSidebar || !compact {
              BotAvatar(size: 36, colorIndex: store.bots.firstIndex(of: bot) ?? 0)
            }
            VStack(alignment: .leading, spacing: 3) {
              HStack(spacing: 5) {
                Text(bot.name).font(.system(size: 16, weight: .semibold))
                Image(systemName: "chevron.down").font(.caption).foregroundStyle(Color.mantaMuted)
              }
              Text(store.accounts.first { $0.id == bot.main.accountID }?.label ?? "アカウント未設定")
                .font(.system(size: 12)).foregroundStyle(Color.mantaMuted)
            }.lineLimit(1)
          }.contentShape(Rectangle())
        }
        .buttonStyle(.plain).help("Bot の設定")
      }
      Spacer(minLength: 4)
      if !showSidebar {
        Button {
          searching = true
        } label: {
          Image(systemName: "magnifyingglass")
        }
        .keyboardShortcut("f", modifiers: .command).disabled(store.bot == nil)
        .buttonStyle(PanelButton()).help("履歴を検索").accessibilityLabel("履歴を検索")
      }
      if store.bot != nil {
        ForEach(DetailTab.allCases) { tab in
          Button {
            toggle(tab)
          } label: {
            HStack(spacing: 5) {
              if !compact || showSidebar { Image(systemName: tab.icon) }
              Text(tab.rawValue)
              if tab == .work && running > 0 { Text("\(running)").monospacedDigit() }
            }.padding(.horizontal, 4).fixedSize()
          }.buttonStyle(PanelButton(selected: detail == tab))
            .accessibilityAddTraits(detail == tab ? .isSelected : [])
        }
      }
    }
    .padding(.leading, showSidebar ? 22 : 78).padding(.trailing, 14)
    .frame(height: 64)
  }

  private func toggle(_ tab: DetailTab) {
    if detail == tab {
      hideAutomaticWork = running > 0
      detail = nil
    } else {
      detail = tab
    }
  }

  private func detailPanel(_ tab: DetailTab, _ bot: Bot) -> some View {
    VStack(spacing: 0) {
      HStack {
        Text(tab.rawValue).font(.system(size: 18, weight: .semibold))
        Spacer()
        Button {
          toggle(tab)
        } label: {
          Image(systemName: "xmark")
        }
        .buttonStyle(PanelButton()).help("パネルを閉じる").accessibilityLabel("パネルを閉じる")
      }
      .padding(.leading, 20).padding(.trailing, 12).frame(height: 64)
      Hairline()
      Group {
        switch tab {
        case .work: WorkerPanel()
        case .memory: MemoryPanel(bot: bot)
        case .automation: AutomationPanel(scheduler: store.scheduler, botID: bot.id)
        }
      }.id(bot.id).frame(maxHeight: .infinity, alignment: .top)
    }.background(Color.mantaInspector)
  }
}
