import SwiftUI

struct ConversationComposer: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  @State private var focused = false
  @State private var suggestions: [SharedSkill] = []
  @State private var skillIndex = 0
  @State private var dismissedSkills = false
  let bot: Bot

  private var matches: [SharedSkill] {
    dismissedSkills ? [] : SharedSkill.matches(store.draft, in: suggestions)
  }

  private func complete(_ skill: SharedSkill) {
    guard bot.id == store.selected else { return }
    store.draft = "/" + skill.command + " "
    focused = true
  }

  private func skillKey(_ code: UInt16) -> Bool {
    let options = matches
    guard !options.isEmpty else { return false }
    switch code {
    case 125: skillIndex = (skillIndex + 1) % options.count
    case 126: skillIndex = (skillIndex + options.count - 1) % options.count
    case 48, 36, 76: complete(options[min(skillIndex, options.count - 1)])
    case 53: dismissedSkills = true
    default: return false
    }
    return true
  }

  private var account: Account? {
    store.accounts.first { $0.id == bot.main.accountID && bot.allowed.contains($0.id) }
  }

  var body: some View {
    let isMainChat = store.page.personal && bot.id == store.mainBotID
    let hint = "\(bot.name)にメッセージ"
    let compact = layout.compactHeight
    let empty = store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && store.draftImages.isEmpty
    let send: (Bool) -> Void = { interrupt in
      guard store.selected == bot.id,
        !store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !store.draftImages.isEmpty
      else { return }
      if isMainChat && account == nil { store.openConversationSettings() }
      else { store.send(interrupt: interrupt) }
      focused = true
    }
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
      if isMainChat {
        HStack(spacing: 8) {
          Button { store.openConversationSettings() } label: {
            Label(account?.label ?? "アカウントを設定",
                  systemImage: account == nil ? "person.crop.circle.badge.plus" : "gearshape")
              .lineLimit(1).truncationMode(.middle)
          }.buttonStyle(.manta(.link)).help("この Bot の設定を開く")
          Spacer(minLength: 0)
          Button { store.sheet = .work } label: {
            Label("ワーカーに依頼", systemImage: "square.stack.3d.up")
              .labelStyle(.iconOnly)
          }.buttonStyle(.manta(.link)).help("ワーカーに依頼")
          Button { store.sheet = .delegate } label: {
            Label("Bot に依頼", systemImage: "arrow.turn.up.right").fixedSize()
          }.buttonStyle(.manta(.secondary)).controlSize(.small)
        }
      }
      ChatAttachments()
      if !matches.isEmpty {
        SkillSuggestions(options: matches, index: skillIndex, select: complete)
        Hairline()
      }
      HStack(alignment: .bottom, spacing: 12) {
        AttachImageButton()
        ConversationInput(
          text: Binding(
            get: { store.draft },
            set: { if store.selected == bot.id { store.draft = $0 } }),
          focused: $focused, hint: hint, lineLimit: store.focusedApproval == nil ? 5 : 2,
          send: send, skillKey: skillKey,
          pasteImages: { store.selected == bot.id && store.pasteImages($0) }
        )
        .overlay(alignment: .leading) {
          if store.draft.isEmpty {
            Text(hint).font(display.chatFont).foregroundStyle(Color.mantaMuted).lineLimit(1)
              .allowsHitTesting(false).accessibilityHidden(true)
          }
        }
        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
        .id(bot.id)
        .onAppear { focused = !store.showsSettings }
        .onChange(of: store.composerFocusRequest) { focused = true }
        .onChange(of: store.showsSettings) { focused = !store.showsSettings }
        .task(id: store.draft.hasPrefix("/") && !store.showsSettings ? bot.main.accountID : nil) {
          suggestions = []
          guard !store.showsSettings, store.draft.hasPrefix("/"), let resources = store.resources(for: account) else { return }
          let hidden = store.library.resources?.hiddenSkills ?? []
          let skills = await Task.detached { resources.skills().filter { !hidden.contains($0.id) } }.value
          if !Task.isCancelled { suggestions = skills }
        }
        .onChange(of: store.draft) { skillIndex = 0; dismissedSkills = false }
        .onChange(of: bot.id) {
          focused = !store.showsSettings
          skillIndex = 0
          dismissedSkills = false
        }
        .onChange(of: store.reply) { if store.reply != nil { focused = true } }
        if store.busy {
          Button { store.stop() } label: {
            Label("応答を中断", systemImage: "stop.fill")
          }
          .buttonStyle(.borderless).foregroundStyle(Color.mantaWarning).frame(height: 36)
        }
        if layout.columnWidth >= 490 && (!compact || empty) {
          Text(store.busy ? "↵ 送信待ち · ⌘↵ 中断して送信" : "↵ 送信 · ⇧↵ 改行")
            .font(display.ui(13, .medium)).foregroundStyle(Color.mantaMuted)
            .lineLimit(1).frame(height: 36).accessibilityHidden(true)
        }
        Button { send(false) } label: {
          Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold))
            .foregroundStyle(.white).frame(width: 36, height: 36)
            .background(display.accent.solid.opacity(empty ? 0.70 : 1), in: Circle())
        }
        .buttonStyle(.plain)
        .disabled(empty)
        .accessibilityLabel(isMainChat && account == nil ? "アカウントを設定" : store.busy ? "送信待ちに追加" : "送信")
        .help(isMainChat && account == nil ? "送信するにはアカウントを設定してください"
          : store.busy ? "Return で送信待ちに追加、⌘Return で応答を中断して送信、⇧Return で改行"
          : "Return または ⌘Return で送信、⇧Return で改行")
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
    .padding(.top, compact ? 12 : 18)
    .padding(.bottom, compact ? 10 : store.focusedApproval == nil ? 12 : 18)
    .frame(maxWidth: layout.columnWidth)
  }
}

private struct SkillSuggestions: View {
  @Environment(\.display) private var display
  let options: [SharedSkill]
  let index: Int
  let select: (SharedSkill) -> Void

  var body: some View {
    let current = min(index, options.count - 1)
    VStack(spacing: 3) {
      HStack {
        Text("スキル  \(current + 1) / \(options.count)")
        Spacer()
        Text("↑↓ 選択　Tab 補完　Esc 閉じる").lineLimit(1)
      }.font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted).padding(.bottom, 4)
      ScrollViewReader { reader in
        ScrollView {
          VStack(spacing: 0) {
            ForEach(options) { skill in
              Button { select(skill) } label: {
                HStack(spacing: 16) {
                  Text("/" + skill.command).font(display.ui(14, .semibold)).foregroundStyle(display.accent.ink)
                    .frame(width: 148, alignment: .leading)
                  Text(skill.provider?.title ?? "共通").font(display.ui(11, .medium))
                    .foregroundStyle(Color.mantaMuted).fixedSize()
                  Text(verbatim: skill.summary).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
                  Spacer(minLength: 0)
                }.lineLimit(1).padding(.horizontal, 10).frame(height: 34).contentShape(Rectangle())
                  .background(display.accent.ink.opacity(skill == options[current] ? 0.12 : 0),
                              in: RoundedRectangle(cornerRadius: 8))
              }.buttonStyle(.plain).id(skill.id).help(skill.summary)
            }
          }
        }
        .frame(height: CGFloat(min(4, options.count)) * 34)
        .onChange(of: options[current].id) { reader.scrollTo(options[current].id) }
      }
    }
  }
}
