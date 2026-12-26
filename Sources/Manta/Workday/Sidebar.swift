import SwiftUI

struct DeskSidebar: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @ObservedObject var hub: ServiceHub
  let height: CGFloat
  let hide: () -> Void

  private var compact: Bool { height < 700 }
  private var reviewLimit: Int {
    if compact { return 0 }
    let available = height - (display.uiScale > 105 ? 650 : 610)
    return min(3, max(0, Int(available / 48)))
  }

  private var current: DeskPage {
    if case .external(let id) = store.page, let item = hub.items.first(where: { $0.id == id }) {
      switch item.kind {
      case .review: return .reviews
      case .mention: return .replies
      case .sent: return .waiting
      case .event: return .schedules
      }
    }
    return store.page.section
  }

  private var selectedBot: String? {
    store.page == .profile || store.page == .conversation || store.page == .chat ? store.selected : nil
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        if compact && display.showsTitle {
          Text("Manta").font(display.ui(16, .bold)).padding(.leading, 69).lineLimit(1)
        }
        Spacer(minLength: 0)
        Button(action: hide) { Image(systemName: "sidebar.left") }
          .mantaButtonStyle(PanelButton()).help("サイドバーを隠す").accessibilityLabel("サイドバーを隠す")
      }.frame(height: compact ? 40 : 46).padding(.trailing, 2)
      if display.showsTitle && !compact {
        Text("Manta").font(display.ui(24, .bold))
          .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
          .padding(.leading, 11).padding(.bottom, 7)
      }
      if let controller = store.profiles, let profileID = store.profileID {
        ProfileSwitcher(controller: controller, profileID: profileID)
          .padding(.horizontal, 4).padding(.vertical, compact ? 6 : 8)
      }
      ScrollViewReader { scroll in
        ScrollView {
          VStack(spacing: compact ? 0 : 3) {
            navigation(.dashboard).id(DeskPage.dashboard)
            let count = store.visibleTasks.filter { $0.active || $0.goal?.state == .paused }.count
            navigation(.requests, count: count > 0 ? String(count) : nil)
            navigation(.schedules)
            navigation(.approvals, count: String(store.pending.count), warning: !store.pending.isEmpty)
            let reviews = !hub.connections(for: [.github, .gitea]).isEmpty
            let slack = !hub.connections(for: [.slack]).isEmpty
            if reviews || slack { rule }
            if reviews {
              navigation(.reviews, count: hub.count(hub.reviews.count, for: [.github, .gitea]))
              ForEach(hub.reviews.prefix(reviewLimit)) { review in reviewLink(review) }
            }
            if slack {
              navigation(.replies, count: hub.count(hub.mentions.count, for: [.slack]))
              navigation(.waiting, count: hub.count(hub.preferences.watching.count, for: [.slack]))
            }
            rule
            HStack {
              Text("Bot 一覧").font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
                .accessibilityAddTraits(.isHeader)
              Spacer()
              Button { store.sheet = .newBot } label: { Image(systemName: "plus") }
                .keyboardShortcut("n", modifiers: .command)
                .mantaButtonStyle(PanelButton()).help("新しい Bot（⌘N）").accessibilityLabel("新しい Bot")
            }.frame(height: 29).padding(.leading, 12).padding(.trailing, 2)
            if store.bots.isEmpty {
              Button("最初の Bot を作成") { store.sheet = .newBot }
                .mantaButtonStyle(.manta(.link)).frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 7)
            }
            if let main = store.mainBot, let index = store.bots.firstIndex(of: main) {
              botRow(main, colorIndex: index).id(main.id)
            }
            ForEach(Array(store.bots.enumerated()), id: \.element.id) { index, bot in
              if bot.id != store.mainBotID { botRow(bot, colorIndex: index).id(bot.id) }
            }
          }
          .padding(.bottom, compact ? 4 : 10)
        }
        .scrollIndicators(.automatic)
        .onChange(of: selectedBot, initial: true) { previous, id in
          if let id {
            scroll.scrollTo(id)
          } else if previous != nil, store.page.personal {
            scroll.scrollTo(DeskPage.dashboard)
          }
        }
      }
      Hairline().padding(.horizontal, 10).padding(.vertical, 6)
      navigation(.services, count: hub.snapshots.values.contains { $0.warning != nil } ? "!" : nil,
                 warning: true)
      Button { store.openSettings(store.bots.isEmpty ? .accounts : .bot) } label: {
        rowLabel("設定", icon: "gearshape")
      }.mantaButtonStyle(DeskRowStyle()).help("設定（⌘,）")
    }
    .padding(.horizontal, 10).padding(.bottom, 9)
    .background(SidebarBackground())
  }

  private var rule: some View {
    Hairline().padding(.horizontal, 10).padding(.vertical, compact ? 3 : 7)
  }

  private func navigation(
    _ page: DeskPage, count: String? = nil, warning: Bool = false
  ) -> some View {
    Button {
      store.navigate(page, push: false)
    } label: {
      rowLabel(page.title, icon: page.symbol, count: count,
               warning: warning || count == "要確認", selected: current == page)
    }
    .mantaButtonStyle(DeskRowStyle(selected: current == page))
    .accessibilityAddTraits(current == page ? .isSelected : [])
    .help(page.title
          + (count == "–" ? " · 未接続" : count == "…" ? " · 未確認" : ""))
  }

  private func rowLabel(
    _ text: String, icon: String, count: String? = nil, warning: Bool = false, selected: Bool = false
  ) -> some View {
    HStack(spacing: 10) {
      Image(systemName: icon).font(.system(size: 15, weight: .medium)).frame(width: 18)
        .foregroundStyle(warning && count != nil ? Color.mantaWarning :
          (selected ? display.accent.ink : Color.mantaMuted))
      Text(text).font(display.ui(compact ? 14 : 15, .semibold)).lineLimit(1)
      Spacer(minLength: 0)
      if let count {
        Text(count).font(display.ui(13, .semibold)).monospacedDigit().fixedSize()
          .foregroundStyle(warning ? Color.mantaWarning : Color.mantaMuted)
      }
    }
    .foregroundStyle(selected ? display.accent.ink : .mantaInk)
    .padding(.horizontal, 12).frame(minHeight: compact ? 28 : 34)
  }

  private func reviewLink(_ review: InboxItem) -> some View {
    let provider = hub.connections.first { $0.id == review.connectionID }?.kind.rawValue ?? ""
    let selected = store.page == .external(review.id)
    return Button {
      store.navigate(.external(review.id))
    } label: {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Circle().fill(Color.mantaMuted.opacity(0.6)).frame(width: 5, height: 5)
          .padding(.leading, 6).padding(.trailing, 7)
        VStack(alignment: .leading, spacing: 3) {
          Text(verbatim: review.title).font(display.ui(13, .semibold))
          Text(verbatim: provider + " · " + review.scope).font(display.ui(11, .medium))
            .foregroundStyle(Color.mantaMuted).truncationMode(.middle)
        }.lineLimit(1)
        Spacer(minLength: 0)
      }.padding(.horizontal, 12).padding(.vertical, 4)
    }.mantaButtonStyle(DeskRowStyle(selected: selected)).help(review.scope + "\n" + review.title)
  }

  private func botRow(_ bot: Bot, colorIndex: Int) -> some View {
    let selected = bot.id == selectedBot
    let count = store.pendingByBot[bot.id, default: 0]
    let main = bot.id == store.mainBotID
    let working = store.turns.values.contains { $0.botID == bot.id && !$0.cancelled }
      || store.library.jobs.contains { $0.botID == bot.id && $0.active }
    return Button {
      store.openBotChat(bot.id, push: false)
    } label: {
      HStack(spacing: 11) {
        BotAvatar(size: 36, colorIndex: colorIndex)
        VStack(alignment: .leading, spacing: 4) {
          Text(bot.name).font(display.ui(compact ? 14 : 15, .bold)).lineLimit(1).truncationMode(.middle)
          if main || display.showsStatus {
            Text(main ? "メインチャット" : bot.responsibility).font(display.ui(compact ? 11 : 12, .medium))
              .foregroundStyle(main ? display.accent.ink : Color.mantaMuted).lineLimit(1)
          }
        }
        Spacer(minLength: 0)
        if count > 0 {
          Text("\(count)").font(display.ui(12, .bold)).foregroundStyle(Color.mantaWarning)
        } else if store.unread.contains(bot.id) || working {
          Circle().fill(display.accent.ink).frame(width: 7, height: 7)
        }
      }
      .padding(.horizontal, 10).padding(.vertical, compact ? 3 : 7)
    }.mantaButtonStyle(DeskRowStyle(selected: selected))
      .help(bot.name + " · " + bot.responsibility + (main ? " · メイン担当" : "") + (working ? " · 実行中" : ""))
      .accessibilityAddTraits(selected ? .isSelected : [])
      .contextMenu {
        Button("チャットを開く") { store.openBotChat(bot.id) }
        Button("Bot の概要を開く") { store.navigate(.profile, botID: bot.id) }
        Button("履歴を検索…") {
          store.openBotChat(bot.id)
          store.sheet = .search
        }
        Button("Bot の設定…") {
          store.openSettings()
          store.settingsBotID = bot.id
        }
      }
  }
}

struct DeskRowStyle: ButtonStyle {
  @Environment(\.display) private var display
  @State private var hover = false
  var selected = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(
        selected ? display.sidebarSelection :
          (configuration.isPressed || hover ? display.accent.ink.opacity(0.075) : .clear),
        in: RoundedRectangle(cornerRadius: 9))
      .contentShape(Rectangle())
      .onHover { hover = $0 }
  }
}
