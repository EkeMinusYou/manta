import SwiftUI

struct ChatActionRow: View {
  let title: String
  let icon: String
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) {
        Image(systemName: icon).frame(width: 20)
        Text(title).foregroundStyle(Color.mantaInk)
      }
      .padding(.horizontal, 6)
      .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
      .contentShape(Rectangle())
    }.mantaButtonStyle(PanelButton())
  }
}

struct ChatBotIdentity: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @State private var showing = false
  let bot: Bot
  var showAvatar = true

  var body: some View {
    let account = store.accounts.first { $0.id == bot.main.accountID && bot.allowed.contains($0.id) }
    Button { showing.toggle() } label: {
      HStack(spacing: 9) {
        if showAvatar {
          BotAvatar(size: 32, colorIndex: store.bots.firstIndex(of: bot) ?? 0)
        }
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 5) {
            Text(bot.name).font(display.ui(16, .bold))
            Image(systemName: "chevron.down").font(.caption).foregroundStyle(Color.mantaMuted)
          }
          Text(account?.label ?? "アカウント未設定")
            .font(display.ui(11)).foregroundStyle(Color.mantaMuted)
        }.lineLimit(1).truncationMode(.middle)
      }.contentShape(Rectangle())
    }
    .mantaButtonStyle(.plain).help("Bot の概要とアカウント設定")
    .mantaPopover(isPresented: $showing, arrowEdge: .bottom) {
      VStack(spacing: 2) {
        ChatActionRow(title: "Bot の概要", icon: "person.text.rectangle") {
          showing = false
          store.navigate(.profile, botID: bot.id)
        }
        ChatActionRow(title: "アカウント設定", icon: "gearshape") {
          showing = false
          store.openConversationSettings()
        }
      }.padding(6).frame(width: 204)
    }
  }
}

struct ComposerAddButton: View {
  @EnvironmentObject private var store: Store
  @State private var showing = false
  let botID: String

  var body: some View {
    Button { showing.toggle() } label: {
      Image(systemName: "plus").font(.system(size: 17, weight: .medium))
    }
    .mantaButtonStyle(PanelButton(selected: showing))
    .accessibilityLabel("画像を添付・依頼").help("画像を添付・依頼")
    .mantaPopover(isPresented: $showing, arrowEdge: .top) {
      ComposerActions(canDelegate: store.page == .chat && store.mainBotID == botID) { action in
        showing = false
        // Close the popover before presenting a sheet or a modal file picker.
        DispatchQueue.main.async {
          guard store.selected == botID, store.page.hasTimeline else { return }
          switch action {
          case .image: store.chooseChatImages()
          case .worker: store.sheet = .work
          case .delegate:
            if store.page == .chat && store.mainBotID == botID { store.sheet = .delegate }
          }
        }
      }
    }
  }
}

struct ComposerActions: View {
  enum Action { case image, worker, delegate }
  let canDelegate: Bool
  let select: (Action) -> Void

  var body: some View {
    VStack(spacing: 2) {
      ChatActionRow(title: "画像を添付", icon: "photo") { select(.image) }
        .help("Ctrl+V または ⌘V で貼り付け")
      Hairline().padding(.horizontal, 8).padding(.vertical, 4)
      ChatActionRow(title: "ワーカーに依頼", icon: "square.stack.3d.up") { select(.worker) }
      if canDelegate {
        ChatActionRow(title: "Bot に依頼", icon: "arrow.turn.up.right") { select(.delegate) }
      }
    }.padding(6).frame(width: 208)
  }
}
