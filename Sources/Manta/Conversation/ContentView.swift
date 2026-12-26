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
  @State private var showAgenda = false

  private struct PanelResize {
    let side: PanelLayout.Side
    let initialWidth: CGFloat
    let translation: CGFloat
  }

  private var running: Int { store.jobs.filter(\.active).count }

  var body: some View {
    GeometryReader { geometry in
      let direct = store.page == .conversation
      let large = geometry.size.width >= 1080
      let agenda = store.page == .chat && showAgenda
      let inspector = direct ? detail != nil && store.bot != nil
        : (store.page.hasInspector && large && !store.showsMainSetup) || agenda
      let fittedPanels = PanelLayout(
        width: geometry.size.width, sidebarVisible: sidebarVisible,
        inspectorVisible: inspector, preferences: display)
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
            DeskSidebar(hub: store.services, height: geometry.size.height - 36) { sidebarVisible = false }
              .frame(width: panels.sidebar - 1)
            divider(.sidebar, panels: fittedPanels, visibleWidth: panels.sidebar)
          }
          if direct {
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
                    Button("会話用のアカウントを設定") { store.openConversationSettings() }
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
          } else {
            VStack(spacing: 0) {
              let actionWidth: CGFloat = store.page == .chat ? 750 : 615
              let compact = geometry.size.width - panels.sidebar < actionWidth * CGFloat(display.uiScale) / 100
              DeskHeader(showSidebar: showSidebar, compact: compact, agenda: $showAgenda) {
                if panels.sidebarCollapsed { showAgenda = false }
                sidebarVisible = true
              }
              Hairline()
              HStack(spacing: 0) {
                DeskContent(hasInspector: panels.inspector > 0)
                  .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                  .environment(\.conversationLayout, layout)
                  .onChange(of: panels.conversation, initial: true) { store.viewport.width = panels.conversation }
                if panels.inspector > 0 {
                  divider(.inspector, panels: fittedPanels, visibleWidth: panels.inspector)
                  DeskInspector()
                    .frame(width: panels.inspector - 1)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .background(Color.mantaInspector)
                }
              }
            }.frame(maxWidth: .infinity).background(Color.mantaSurface)
          }
        }
        if !accounts.isEmpty {
          UsageBar(usage: store.usage, accounts: accounts)
            .id(store.selected)
        } else if !direct {
          ServiceFooter()
        }
      }
    }
    .environmentObject(store.scheduler)
    .environmentObject(store.services)
    .onChange(of: sidebarVisible) {
      if store.page.hasTimeline { store.composerFocusRequest += 1 }
    }
    .onAppear { if running > 0 && detail == nil { detail = .work } }
    .onChange(of: store.selected) {
      focusedJobID = store.jobFocus
      hideAutomaticWork = false
      detail = running > 0 || store.jobFocus != nil ? .work : nil
    }
    .onChange(of: store.page) {
      if store.page == .conversation {
        focusedJobID = store.jobFocus
        detail = running > 0 || store.jobFocus != nil ? .work : nil
      }
    }
    .onChange(of: store.jobFocus) {
      if let job = store.jobFocus {
        detail = .work
        focusedJobID = job
      }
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
      if !store.backStack.isEmpty {
        DeskBackButton()
      }
      if let bot = store.bot {
        Button {
          store.navigate(.profile, botID: bot.id)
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
        .buttonStyle(.plain).help("\(bot.name) の概要を開く")
      }
      Spacer(minLength: 4)
      Group {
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
        .mantaPopover(isPresented: $adjustingWidth, arrowEdge: .bottom) {
          ReadingWidthPopover()
        }
        ForEach(DetailTab.allCases) { tab in
          Button {
            toggle(tab)
          } label: {
            HStack(spacing: 5) {
              if !compact { Image(systemName: tab.icon) }
              Text(tab == .automation ? "予約" : tab.rawValue)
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
            DragGesture(minimumDistance: 3, coordinateSpace: .named("windowContent"))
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
