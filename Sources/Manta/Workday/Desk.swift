import SwiftUI

struct DeskHeader: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var hub: ServiceHub
  @State private var adjustingWidth = false
  let showSidebar: Bool
  let compact: Bool
  @Binding var agenda: Bool
  let restoreSidebar: () -> Void

  var body: some View {
    HStack(spacing: 10) {
      if !showSidebar {
        Button(action: restoreSidebar) { Image(systemName: "sidebar.left") }
          .buttonStyle(PanelButton()).help("サイドバーを表示").accessibilityLabel("サイドバーを表示")
      }
      if !store.backStack.isEmpty { DeskBackButton() }
      Text(store.page.title).font(display.ui(18, .bold)).lineLimit(1).fixedSize()
        .accessibilityAddTraits(.isHeader)
      if store.page == .chat, let bot = store.mainBot {
        ChatBotIdentity(bot: bot)
      }
      if store.page == .today {
        TimelineView(.everyMinute) { clock in
          Text(clock.date, format: .dateTime.month().day().weekday())
            .font(display.ui(14, .medium)).foregroundStyle(Color.mantaMuted)
        }.padding(.leading, 8)
      }
      Spacer(minLength: 0)
      if compact {
        actions.labelStyle(.iconOnly).fixedSize()
      } else {
        actions.fixedSize()
      }
    }
    .padding(.leading, showSidebar ? 28 : 80).padding(.trailing, 24)
    .frame(height: 66)
  }

  @ViewBuilder private var actions: some View {
    switch store.page {
    case .today:
      if store.todayChatVisible {
        Button("進行中の仕事へ") { store.todayChatVisible = false }.buttonStyle(.manta(.link))
      } else if store.focusedApproval == nil && (!store.messages.isEmpty || !store.draft.isEmpty || !store.draftImages.isEmpty) {
        Button { store.navigate(.chat) } label: {
          Label("チャットを開く", systemImage: "bubble.left")
        }.buttonStyle(PanelButton()).help("メインチャットを開く")
      }
      if let bot = store.mainBot { ChatMemoryButton(bot: bot).id(bot.id) }
      TimelineView(.everyMinute) { clock in
        Label(clock.date.workTime, systemImage: "clock").labelStyle(.titleAndIcon)
          .font(display.ui(17, .bold)).monospacedDigit()
      }
    case .chat:
      Button { store.sheet = .search } label: { Image(systemName: "magnifyingglass") }
        .buttonStyle(PanelButton()).help("履歴を検索（⌘F）").accessibilityLabel("履歴を検索")
        .keyboardShortcut("f").disabled(store.mainBot == nil)
      if let bot = store.mainBot { ChatMemoryButton(bot: bot).id(bot.id) }
      Button { adjustingWidth.toggle() } label: { Image(systemName: "arrow.left.and.right") }
        .buttonStyle(PanelButton(selected: adjustingWidth)).help("読み幅を調整")
        .accessibilityLabel("読み幅を調整")
        .popover(isPresented: $adjustingWidth, arrowEdge: .bottom) { ReadingWidthPopover() }
      Button { agenda.toggle() } label: {
        Label(agenda ? "予定を隠す" : "予定と並べる", systemImage: "calendar")
      }.buttonStyle(.manta(.link)).help(agenda ? "予定を隠す" : "予定と並べる")
      link(.requests)
    case .requests:
      link(.schedules)
      Button { store.sheet = .work } label: { Label("新しい依頼", systemImage: "plus") }
        .buttonStyle(.manta(.primary)).labelStyle(.titleAndIcon)
    case .schedules:
      link(.requests)
      Button { store.editSchedule() } label: { Label("予約を追加", systemImage: "plus") }
        .buttonStyle(.manta(.primary)).labelStyle(.titleAndIcon)
    case .profile:
      link(.requests)
      link(.schedules)
      Button { store.openSettings() } label: { Image(systemName: "gearshape") }
        .buttonStyle(PanelButton()).help("Bot の設定").accessibilityLabel("Bot の設定")
    case .request: link(.requests)
    case .schedule: link(.schedules)
    case .reviews, .replies, .waiting, .services:
      Button { hub.refresh() } label: { Label("再確認", systemImage: "arrow.clockwise") }
        .buttonStyle(.manta(.link)).help("再確認").disabled(!hub.loading.isEmpty || hub.connections.isEmpty)
      if store.page != .services { link(.services) }
    case .approvals: link(.requests)
    case .external, .conversation: EmptyView()
    }
  }

  private func link(_ page: DeskPage) -> some View {
    Button { store.navigate(page) } label: {
      Label(page.title, systemImage: page.symbol)
    }.buttonStyle(.manta(.link)).fixedSize().help(page.title)
  }
}

struct ChatBotIdentity: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let bot: Bot

  var body: some View {
    Button { store.navigate(.profile, botID: bot.id) } label: {
      HStack(spacing: 8) {
        BotAvatar(size: 28, colorIndex: store.bots.firstIndex(of: bot) ?? 0)
        Text(bot.name).font(display.ui(15, .bold)).lineLimit(1).truncationMode(.middle)
      }
    }.buttonStyle(.plain).help("\(bot.name) の担当を見る")
  }
}

private struct ChatMemoryButton: View {
  @EnvironmentObject private var store: Store
  @State private var showingMemory = false
  let bot: Bot

  var body: some View {
    Button { showingMemory.toggle() } label: {
      Label("記憶", systemImage: "book")
    }
    .buttonStyle(PanelButton(selected: showingMemory))
    .help("\(bot.name) の人格と記憶")
    .popover(isPresented: $showingMemory, arrowEdge: .bottom) {
      MemoryPanel(bot: bot).frame(width: 360, height: 430).background(Color.mantaInspector)
    }
    .onChange(of: store.historyJump) {
      if showingMemory && store.historyJump != nil {
        showingMemory = false
        if store.page == .today { store.todayChatVisible = true }
      }
    }
  }
}

struct DeskBackButton: View {
  @EnvironmentObject private var store: Store

  var body: some View {
    Button { store.goBack() } label: { Image(systemName: "chevron.left") }
      .buttonStyle(PanelButton()).accessibilityLabel("戻る")
      .help("戻る（⌘[）")
  }
}

struct DeskContent: View {
  @EnvironmentObject private var store: Store
  let hasInspector: Bool

  var body: some View {
    switch store.page {
    case .today, .chat:
      PersonalConversation(hasInspector: hasInspector)
    case .requests:
      RequestsView()
    case .request(let id):
      RequestDetails(id: id, hasInspector: hasInspector).id(id)
    case .schedules:
      SchedulesView(hasInspector: hasInspector)
    case .schedule(let id):
      ScheduleDetails(id: id, hasInspector: hasInspector).id(id)
    case .profile:
      if let bot = store.bot { Profile(bot: bot, hasInspector: hasInspector).id(bot.id) }
    case .approvals:
      PendingList()
    case .reviews, .replies, .waiting:
      InboxView().id(store.page.title)
    case .external(let id):
      InboxDetails(id: id, hasInspector: hasInspector).id(id)
    case .services:
      ConnectionsView()
    case .conversation:
      EmptyView()
    }
  }
}

struct DeskInspector: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  @EnvironmentObject private var hub: ServiceHub

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 23) {
        switch store.page {
        case .today, .schedules, .chat: Agenda()
        case .schedule(let id):
          if let entry = scheduler.automations.first(where: { $0.id == id }) {
            ScheduleOwner(entry: entry)
          }
        case .profile:
          if let bot = store.bot { ProfileNotes(bot: bot) }
        case .request(let id):
          if let item = store.workItem(id) { RequestOrigin(item: item) }
        case .external(let id):
          if let item = hub.items.first(where: { $0.id == id }) { RelatedItems(item: item) }
        default: EmptyView()
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 26).padding(.vertical, 32)
    }.id(store.page)
  }
}

struct DeskTitle: View {
  @Environment(\.display) private var display
  let text: String
  var size: CGFloat = 21

  init(_ text: String, size: CGFloat = 22) {
    self.text = text
    self.size = size
  }

  var body: some View {
    Text(verbatim: text).font(display.ui(size, .bold)).lineSpacing(4)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityAddTraits(.isHeader)
  }
}

struct DeskLabel: View {
  @Environment(\.display) private var display
  let text: String

  init(_ text: String) { self.text = text }
  var body: some View {
    Text(verbatim: text).font(display.ui(13, .semibold)).foregroundStyle(Color.mantaMuted)
      .accessibilityAddTraits(.isHeader)
  }
}

struct StatusPill: View {
  @Environment(\.display) private var display
  let value: String
  var warning: Bool {
    ["失敗", "承認待ち", "一時停止中", "担当なし", "未実行", "一部未実行", "要確認", "未回答", "確認待ち"].contains(value)
  }

  var body: some View {
    let neutral = ["完了", "終了", "見送り", "中断"].contains(value)
    Text(value).font(display.ui(11, .bold))
      .foregroundStyle(warning ? Color.mantaWarning : neutral ? Color.mantaMuted : display.accent.ink)
      .padding(.horizontal, 10).padding(.vertical, 5)
      .background(
        warning ? Color.mantaCaution : neutral ? Color.mantaSegments : display.accent.tint,
        in: RoundedRectangle(cornerRadius: 6))
      .fixedSize()
  }
}

struct DeskNote: View {
  @Environment(\.display) private var display
  let text: String
  var warning = false
  init(_ text: String, warning: Bool = false) {
    self.text = text
    self.warning = warning
  }

  var body: some View {
    Text(verbatim: text).font(display.ui(13, .medium)).lineSpacing(5)
      .foregroundStyle(warning ? Color.mantaWarning : Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true)
  }
}

struct DeskRow: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  let symbol: String
  let title: String
  var caption = ""
  var status: String?
  var warning = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 15) {
        Image(systemName: symbol).font(.system(size: 17, weight: .medium))
          .frame(width: 40, height: 40)
          .foregroundStyle(warning ? Color.mantaWarning : display.accent.ink)
          .background(warning ? Color.mantaCaution : display.accent.tint, in: RoundedRectangle(cornerRadius: 11))
        VStack(alignment: .leading, spacing: 7) {
          Text(verbatim: title).font(display.ui(layout.compactHeight ? 15 : 17, .semibold)).lineLimit(2)
          if !caption.isEmpty {
            Text(verbatim: caption).font(display.ui(layout.compactHeight ? 13 : 14, .medium)).foregroundStyle(Color.mantaMuted)
              .lineLimit(2).lineSpacing(3)
          }
        }
        Spacer(minLength: 0)
        if let status { StatusPill(value: status) }
        Image(systemName: "chevron.right").font(.system(size: 11, weight: .medium))
          .foregroundStyle(Color.mantaMuted)
      }
      .frame(minHeight: layout.compactHeight ? 52 : 60).padding(.vertical, layout.compactHeight ? 8 : 17).padding(.horizontal, 10)
    }
    .buttonStyle(DeskRowStyle())
    .overlay(alignment: .bottom) { Hairline().padding(.leading, 65) }
    .help(title + (caption.isEmpty ? "" : "\n" + caption))
  }
}

struct DeskScroll<Content: View>: View {
  @Environment(\.conversationLayout) private var layout
  @ViewBuilder var content: () -> Content
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: layout.compactHeight ? 16 : 22) {
        content()
      }.frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, layout.compactHeight ? 28 : 38)
        .padding(.vertical, layout.compactHeight ? 20 : 34)
    }
  }
}
