import SwiftUI

struct ConversationComposer: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  @FocusState private var focused: Bool
  let bot: Bot

  var body: some View {
    let personal = bot.id == Library.chatID
    let hint = personal ? "質問する、仕事を頼む…" : "\(bot.name)にメッセージ"
    let compact = layout.compactHeight
    let empty = store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    VStack(alignment: .leading, spacing: 12) {
      if let reply = store.reply {
        HStack(spacing: 11) {
          Capsule().fill(display.accent.ink).frame(width: 3)
          VStack(alignment: .leading, spacing: 4) {
            Label("\(reply.author(bot: bot)) に返信", systemImage: "arrowshape.turn.up.left")
              .font(display.ui(13, .semibold)).foregroundStyle(display.accent.ink).lineLimit(1)
            Text(verbatim: String(reply.excerpt.prefix(320)))
              .font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineLimit(1)
          }
          Spacer(minLength: 0)
          Button {
            store.reply = nil
            focused = true
          } label: {
            Image(systemName: "xmark")
          }
          .buttonStyle(PanelButton()).help("返信先を外す").accessibilityLabel("返信先を外す")
        }.fixedSize(horizontal: false, vertical: true)
      }
      if personal {
        HStack {
          Button { store.sheet = .chatSetup } label: {
            let account = store.accounts.first { $0.id == bot.main.accountID }
            Label(account?.label ?? "チャット用のアカウントを選択",
                  systemImage: account == nil ? "person.crop.circle.badge.plus" : "person.crop.circle")
              .lineLimit(1).truncationMode(.middle)
            Image(systemName: "chevron.down").font(.caption)
          }.buttonStyle(.manta(.link)).disabled(store.busy)
          Spacer()
          if !compact {
            Button { store.sheet = .work } label: {
              Label("ワーカーに依頼", systemImage: "square.stack.3d.up")
            }.buttonStyle(.manta(.link))
          }
        }
      }
      HStack(alignment: .bottom, spacing: 12) {
        TextField(
          hint, text: $store.draft,
          prompt: Text(hint).foregroundStyle(Color.mantaMuted), axis: .vertical
        )
        .textFieldStyle(.plain).font(display.chatFont).foregroundStyle(display.textColor)
        .lineLimit(1...(store.focusedApproval == nil ? 5 : 2)).focused($focused)
        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).padding(.leading, 4)
        .accessibilityLabel(hint)
        .onAppear { focused = store.draft.isEmpty }
        .onChange(of: bot.id) { focused = store.draft.isEmpty }
        .onChange(of: store.reply) { if store.reply != nil { focused = true } }
        if store.busy {
          Button { store.stop() } label: {
            Label("応答を中断", systemImage: "stop.fill")
          }
          .buttonStyle(.borderless).foregroundStyle(Color.mantaWarning).frame(height: 36)
        } else {
          if !compact || empty {
            Text("⌘ ↵  送信").font(display.ui(13, .medium)).foregroundStyle(Color.mantaMuted)
              .lineLimit(1).frame(height: 36).accessibilityHidden(true)
          }
          Button {
            if personal && bot.main.accountID.isEmpty { store.sheet = .chatSetup }
            else { store.send() }
            focused = true
          } label: {
            Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold))
              .foregroundStyle(.white).frame(width: 36, height: 36)
              .background(display.accent.solid.opacity(empty ? 0.70 : 1), in: Circle())
          }
          .buttonStyle(.plain).keyboardShortcut(.return, modifiers: .command)
          .disabled(empty)
          .accessibilityLabel("送信")
          .help("⌘Return で送信")
        }
      }
    }
    .padding(.horizontal, 16).padding(.vertical, compact ? 10 : 15)
    .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 17))
    .overlay {
      RoundedRectangle(cornerRadius: 17)
        .strokeBorder(focused ? display.accent.ink.opacity(0.65) : Color.mantaMuted.opacity(0.40))
        .allowsHitTesting(false)
    }
    .padding(.horizontal, store.focusedApproval == nil ? 32 : 28)
    .padding(.bottom, compact ? 10 : store.focusedApproval == nil ? 12 : 18)
    .frame(maxWidth: layout.columnWidth)
  }
}
