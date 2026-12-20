import AppKit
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

struct InspectorHeading: View {
  @Environment(\.display) private var display
  let title: String
  let action: String
  let add: () -> Void

  var body: some View {
    HStack {
      Text(title).font(display.ui(18, .bold)).accessibilityAddTraits(.isHeader)
      Spacer()
      Button(action: add) { Image(systemName: "plus").font(.system(size: 15)) }
        .buttonStyle(PanelButton()).help(action).accessibilityLabel(action)
    }.padding(.leading, 4).padding(.trailing, -3)
  }
}

@MainActor
struct ContentView: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @State private var sidebarVisible = true
  @State var detail: DetailTab?
  @State var focusedJobID: String?
  @State private var hideAutomaticWork = false
  @State private var adjustingWidth = false
  @State private var resize: PanelResize?

  private struct PanelResize {
    let side: PanelLayout.Side
    let initialWidth: CGFloat
    let translation: CGFloat
  }

  private var running: Int { store.jobs.filter(\.active).count }

  var body: some View {
    GeometryReader { geometry in
      let fittedPanels = PanelLayout(
        width: geometry.size.width, sidebarVisible: sidebarVisible,
        inspectorVisible: detail != nil && store.bot != nil, preferences: display)
      let panels = resize.map {
        fittedPanels.resized($0.side, from: $0.initialWidth, by: $0.translation)
      } ?? fittedPanels
      let showSidebar = panels.sidebar > 0
      let layout = ConversationLayout(
        width: panels.conversation, height: geometry.size.height, preference: store.readingWidth)
      let accounts = store.usageAccounts
      VStack(spacing: 0) {
        HStack(spacing: 0) {
          if showSidebar {
            sidebar.frame(width: panels.sidebar - 1)
            divider(.sidebar, panels: fittedPanels, visibleWidth: panels.sidebar)
          }
          VStack(spacing: 0) {
            header(
              showSidebar: showSidebar, compact: panels.compactHeader || panels.conversation < 620,
              sidebarCollapsed: panels.sidebarCollapsed)
            Hairline()
            if let bot = store.bot {
              if bot.main.accountID.isEmpty && store.messages.isEmpty {
                setup(bot)
              } else {
                ConversationTimeline(bot: bot) { jobID in
                  focusedJobID = jobID
                  detail = .work
                }
                .id(bot.id)
                if let approval = store.focusedApproval {
                  ApprovalPanel(item: approval)
                    .id(approval.id)
                    .fixedSize(horizontal: false, vertical: true)
                }
                if bot.main.accountID.isEmpty {
                  Button("会話用のアカウントを設定") { store.openSettings() }
                    .buttonStyle(.manta(.primary)).padding(.bottom, 20)
                } else {
                  ConversationComposer(bot: bot)
                }
              }
            } else {
              setup(nil)
            }
          }
          .frame(maxWidth: .infinity)
          .environment(\.conversationLayout, layout)
          .onChange(of: panels.conversation, initial: true) { store.viewport.width = panels.conversation }
          .background(Color.mantaSurface)
          if let detail, let bot = store.bot, panels.inspector > 0 {
            divider(.inspector, panels: fittedPanels, visibleWidth: panels.inspector)
            detailPanel(detail, bot)
              .frame(width: panels.inspector - 1)
          }
        }
        if !accounts.isEmpty {
          UsageBar(usage: store.usage, accounts: accounts)
            .id(store.selected)
        }
      }
    }
    .onAppear { if running > 0 && detail == nil { detail = .work } }
    .onChange(of: store.selected) {
      focusedJobID = nil
      hideAutomaticWork = false
      detail = running > 0 ? .work : nil
    }
    .onChange(of: running) { before, now in
      if now == 0 { hideAutomaticWork = false }
      if before == 0 && now > 0 && detail == nil && !hideAutomaticWork { detail = .work }
    }
  }

  private func divider(
    _ side: PanelLayout.Side, panels: PanelLayout, visibleWidth: CGFloat
  ) -> some View {
    PanelDivider(
      label: side == .sidebar ? "左サイドバーの幅" : "右サイドバーの幅",
      width: Int(visibleWidth)
    ) { translation, ended in
      let initial = resize.flatMap { $0.side == side ? $0.initialWidth : nil } ?? panels[side]
      guard ended else {
        resize = PanelResize(side: side, initialWidth: initial, translation: translation)
        return
      }
      resize = nil
      let width = panels.resized(side, from: initial, by: translation)[side]
      if width != panels[side] { savePanelWidth(Int(width), for: side) }
    } cancel: {
      if resize?.side == side { resize = nil }
    } reset: {
      savePanelWidth(nil, for: side)
    } adjust: { points in
      let delta = CGFloat(side == .sidebar ? points : -points)
      let width = panels.resized(side, from: panels[side], by: delta)[side]
      if width != panels[side] { savePanelWidth(Int(width), for: side) }
    }
    .zIndex(1)
  }

  private func savePanelWidth(_ width: Int?, for side: PanelLayout.Side) {
    var preferences = store.appearance
    switch side {
    case .sidebar:
      preferences.sidebarWidth = width ?? DisplayPreferences().sidebarWidth
    case .inspector:
      if let width {
        preferences.inspectorWidth = width
      } else {
        preferences.inspectorWidthOverride = nil
      }
    }
    store.setAppearance(preferences)
  }

  private func setup(_ bot: Bot?) -> some View {
    VStack(spacing: 16) {
      BotAvatar(size: 66)
      Text(bot == nil ? "最初の Bot を作成" : "会話用のアカウントを選択")
        .font(display.ui(23, .bold))
      Text(bot == nil ? "話題が変わっても、これまでの会話と記憶を引き継ぎます。" : "この Bot が使えるアカウントを設定すると、会話や作業を始められます。")
        .multilineTextAlignment(.center).foregroundStyle(Color.mantaMuted)
        .frame(maxWidth: 360)
      Button(bot == nil ? "Bot を作成" : "アカウントを設定") {
        if bot == nil { store.sheet = .newBot } else { store.openSettings() }
      }.buttonStyle(.manta(.primary))
    }
    .padding(24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var sidebar: some View {
    VStack(spacing: 0) {
      HStack {
        Spacer()
        Button {
          sidebarVisible = false
        } label: {
          Image(systemName: "sidebar.left")
        }
        .buttonStyle(PanelButton()).help("サイドバーを隠す").accessibilityLabel("サイドバーを隠す")
      }.frame(height: 58).padding(.trailing, 2)
      if display.showsTitle {
        Text("Manta").font(display.ui(24, .bold))
          .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading)
          .padding(.leading, 10).padding(.top, 10).padding(.bottom, 16)
      }
      Button {
        store.sheet = .search
      } label: {
        HStack(spacing: 10) {
          Image(systemName: "magnifyingglass")
          Text("履歴を検索").lineLimit(1)
          Spacer(minLength: 0)
          Text("⌘ F").font(display.ui(12)).fixedSize()
        }
        .font(display.ui(13)).padding(.horizontal, 11).frame(height: 36)
        .foregroundStyle(Color.mantaMuted)
        .background(
          display.sidebar == .standard ? Color.mantaSearch : Color.mantaMuted.opacity(0.07),
          in: RoundedRectangle(cornerRadius: 9)
        )
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .padding(.horizontal, 4)
      .keyboardShortcut("f", modifiers: .command)
      .disabled(store.bot == nil)
      HStack {
        Text("Bot 一覧").font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
        Spacer()
        Button {
          store.sheet = .newBot
        } label: {
          Image(systemName: "plus")
        }
        .keyboardShortcut("n", modifiers: .command)
        .buttonStyle(PanelButton()).help("新しい Bot（⌘N）").accessibilityLabel("新しい Bot")
      }
      .padding(.leading, 12).padding(.trailing, 2).padding(.top, 20).padding(.bottom, 2)
      ScrollView {
        LazyVStack(spacing: 6) {
          ForEach(Array(store.bots.enumerated()), id: \.element.id) { index, bot in
            botRow(bot, colorIndex: index)
          }
        }
      }
      Hairline().padding(.horizontal, 8)
      Button {
        store.openSettings()
      } label: {
        HStack {
          Label("設定", systemImage: "gearshape").font(display.ui(14, .medium))
          Spacer()
          Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.mantaMuted)
        }
        .padding(.horizontal, 15).frame(height: 69).contentShape(Rectangle())
      }.buttonStyle(.plain).help("設定（⌘,）")
    }
    .padding(.horizontal, 10)
    .background(SidebarBackground())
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
        VStack(alignment: .leading, spacing: 5) {
          Text(bot.name).font(display.ui(14, .bold)).lineLimit(1).truncationMode(.middle)
          if display.showsStatus || count > 0 {
            Text(status).font(display.ui(11))
              .foregroundStyle(count > 0 ? Color.mantaWarning : Color.mantaMuted).lineLimit(1)
          }
        }
        Spacer(minLength: 0)
        if count > 0 || store.unread.contains(bot.id) || jobs > 0 {
          Circle().fill(count > 0 ? Color.mantaWarning : display.accent.ink).frame(
            width: 7, height: 7)
        }
      }
      .padding(.leading, 11).padding(.trailing, 13).padding(.vertical, 12)
      .background(
        selected ? display.sidebarSelection : .clear, in: RoundedRectangle(cornerRadius: 11)
      )
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain).help(bot.name + "\n" + status)
    .accessibilityAddTraits(selected ? .isSelected : [])
    .contextMenu {
      Button("Bot の設定…") {
        store.selected = bot.id
        store.openSettings()
      }
      Button("履歴を検索…") {
        store.selected = bot.id
        store.sheet = .search
      }
    }
  }

  private func header(showSidebar: Bool, compact: Bool, sidebarCollapsed: Bool) -> some View {
    HStack(spacing: 7) {
      if !showSidebar {
        Button {
          if sidebarCollapsed { detail = nil }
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
                Text(bot.name).font(display.ui(16, .bold)).truncationMode(.middle)
                Image(systemName: "chevron.down").font(.caption).foregroundStyle(Color.mantaMuted)
              }
              Text(store.accounts.first { $0.id == bot.main.accountID }?.label ?? "アカウント未設定")
                .font(display.ui(11)).foregroundStyle(Color.mantaMuted).truncationMode(.middle)
            }.lineLimit(1)
          }.contentShape(Rectangle())
        }
        .buttonStyle(.plain).help("Bot の設定")
      }
      Spacer(minLength: 4)
      if !showSidebar {
        Button {
          store.sheet = .search
        } label: {
          Image(systemName: "magnifyingglass")
        }
        .keyboardShortcut("f", modifiers: .command).disabled(store.bot == nil)
        .buttonStyle(PanelButton()).help("履歴を検索").accessibilityLabel("履歴を検索")
      }
      if store.bot != nil {
        Button {
          adjustingWidth.toggle()
        } label: {
          Image(systemName: "arrow.left.and.right")
        }
        .buttonStyle(PanelButton(selected: adjustingWidth))
        .help("読み幅を調整").accessibilityLabel("読み幅を調整")
        .popover(isPresented: $adjustingWidth, arrowEdge: .bottom) {
          ReadingWidthPopover()
        }
        ForEach(DetailTab.allCases) { tab in
          Button {
            toggle(tab)
          } label: {
            HStack(spacing: 5) {
              if !compact { Image(systemName: tab.icon) }
              Text(tab.rawValue)
              if tab == .work && running > 0 { Text("\(running)").monospacedDigit() }
            }.padding(.horizontal, compact ? 3 : 8)
              .frame(minWidth: compact ? nil : 74).fixedSize()
          }.buttonStyle(PanelButton(selected: detail == tab))
            .accessibilityLabel(tab.rawValue)
            .accessibilityAddTraits(detail == tab ? .isSelected : [])
        }
      }
    }
    .padding(.leading, showSidebar ? 24 : 80).padding(.trailing, 20)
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
        Text(tab.rawValue).font(display.ui(18, .bold))
        Spacer()
        if tab == .work {
          Button {
            store.sheet = .work
          } label: {
            Label("新しい依頼", systemImage: "plus")
          }
          .buttonStyle(.manta(.link))
          .keyboardShortcut("n", modifiers: [.command, .shift])
          .help("ワーカーに依頼（⇧⌘N）")
        }
        Button {
          toggle(tab)
        } label: {
          Image(systemName: "xmark")
        }
        .buttonStyle(PanelButton()).help("パネルを閉じる").accessibilityLabel("パネルを閉じる")
      }
      .padding(.leading, 21).padding(.trailing, 16).frame(height: 64)
      Hairline()
      Group {
        switch tab {
        case .work: WorkerPanel(focusedJobID: $focusedJobID)
        case .memory: MemoryPanel(bot: bot)
        case .automation: AutomationPanel(scheduler: store.scheduler, botID: bot.id)
        }
      }.id(bot.id).frame(maxHeight: .infinity, alignment: .top)
    }.background(Color.mantaInspector)
  }
}

private struct PanelDivider: View {
  @Environment(\.display) private var display
  @GestureState private var dragging = false
  @State private var hovered = false

  let label: String
  let width: Int
  let drag: (CGFloat, Bool) -> Void
  let cancel: () -> Void
  let reset: () -> Void
  let adjust: (Int) -> Void

  var body: some View {
    Color.mantaLine.frame(width: 1)
      .overlay {
        Rectangle()
          .fill(.clear)
          .frame(width: 12)
          .overlay {
            if hovered || dragging { display.accent.ink.frame(width: 2) }
          }
          .contentShape(Rectangle())
          .onHover { inside in
            hovered = inside
            updateCursor(resizing: inside || dragging)
          }
          .onTapGesture(count: 2, perform: reset)
          .simultaneousGesture(
            DragGesture(minimumDistance: 3, coordinateSpace: .global)
              .updating($dragging) { _, active, _ in active = true }
              .onChanged { drag($0.translation.width, false) }
              .onEnded { drag($0.translation.width, true) }
          )
      }
      .onChange(of: dragging) { _, active in
        updateCursor(resizing: hovered || active)
        if !active { cancel() }
      }
      .onDisappear {
        if hovered || dragging { updateCursor(resizing: false) }
        cancel()
      }
      .help("ドラッグで幅を調整 · ダブルクリックで既定に戻す")
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label)
      .accessibilityValue("\(width) pt")
      .accessibilityAdjustableAction { direction in
        switch direction {
        case .increment: adjust(12)
        case .decrement: adjust(-12)
        @unknown default: break
        }
      }
      .accessibilityAction(named: "既定の幅に戻す", reset)
  }

  private func updateCursor(resizing: Bool) {
    (resizing ? NSCursor.resizeLeftRight : NSCursor.arrow).set()
  }
}
