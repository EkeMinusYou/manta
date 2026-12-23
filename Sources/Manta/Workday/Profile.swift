import SwiftUI

struct BotIdentity: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  let bot: Bot
  var large = false

  var body: some View {
    HStack(spacing: 13) {
      BotAvatar(size: large ? 48 : 40, colorIndex: store.bots.firstIndex(of: bot) ?? 0)
      VStack(alignment: .leading, spacing: 6) {
        Text(bot.name).font(display.ui(large ? 22 : 17, .bold)).lineLimit(2).truncationMode(.middle)
        Text(bot.responsibility).font(display.ui(13, .semibold))
          .foregroundStyle(large ? display.accent.ink : Color.mantaMuted).lineLimit(2)
      }
    }
  }
}

struct Profile: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  @State private var editor: NoteEditor.Target?
  let bot: Bot
  let hasInspector: Bool

  var body: some View {
    let schedules = scheduler.automations.filter { $0.botID == bot.id && $0.nextRunAt != nil }
    let items = store.workItems.compactMap { $0.assigned(to: bot.id) }
    let active = items.filter(\.active)
    DeskScroll {
      HStack(spacing: 14) {
        BotIdentity(bot: bot, large: true)
        Spacer(minLength: 0)
        Button { store.navigate(bot.id == store.mainBotID ? .chat : .conversation, botID: bot.id) } label: {
          Label("チャットを開く", systemImage: "bubble.left.and.bubble.right")
        }.buttonStyle(.manta(.primary)).fixedSize()
      }
      if bot.main.accountID.isEmpty {
        Button("アカウントを設定") { store.openConversationSettings() }.buttonStyle(.manta(.secondary))
      }
      Hairline()
      HStack {
        DeskTitle("仕事の進め方", size: 18)
        Spacer()
        Button("人格を編集") { editor = .soul }.buttonStyle(.manta(.link)).disabled(store.busy)
      }
      if store.soul.isEmpty {
        DeskNote("仕事の進め方や話し方を SOUL.md に書いておけます。")
      } else { MessageBody(text: store.soul) }
      Hairline()
      HStack {
        DeskTitle("担当する仕事", size: 18)
        Spacer()
        Button("新しい依頼") { store.sheet = .work }.buttonStyle(.manta(.link))
        Button("予約を追加") { store.editSchedule(botID: bot.id) }.buttonStyle(.manta(.link))
      }
      if schedules.isEmpty && active.isEmpty { DeskNote("進行中の仕事や予約はありません。") }
      VStack(spacing: 0) {
        ForEach(active) { item in WorkRow(item: item) }
        ForEach(schedules) { entry in ScheduleRow(entry: entry) }
      }
      if !hasInspector { ProfileNotes(bot: bot) }
      let past = items.filter { !$0.active }
      if !past.isEmpty {
        DeskTitle("これまでの仕事", size: 18)
        VStack(spacing: 0) {
          ForEach(past.prefix(5)) { item in WorkRow(item: item) }
        }
        Button("すべての依頼と結果を見る") {
          store.navigate(.requests)
        }.buttonStyle(.manta(.link))
      }
    }
    .mantaSheet(item: $editor) { target in NoteEditor(target: target, initial: store.soul) }
  }
}

struct ProfileNotes: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @State private var editor: NoteEditor.Target?
  let bot: Bot

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack {
        DeskTitle("覚えていること", size: 18)
        Spacer()
        Button("編集") { editor = .memory }.buttonStyle(.manta(.link)).disabled(store.busy)
      }
      let notes = store.memorySections.filter { $0.itemText != nil }
      if notes.isEmpty {
        DeskNote(store.memory.isEmpty ? "まだ記憶はありません。" : String(store.memory.prefix(480)))
      }
      ForEach(notes.prefix(3)) { item in
        Text(verbatim: item.itemText ?? item.text).font(display.ui(14, .medium))
          .lineSpacing(5).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        if let source = item.source {
          Button {
            store.showMessage(in: bot.id, id: source.id)
          } label: {
            Text(source.date, format: .dateTime.month().day())
            Text("元のやり取り")
            Image(systemName: "chevron.right").font(.caption)
          }.buttonStyle(.manta(.link))
        }
      }
      Hairline()
      DeskTitle("使える範囲", size: 18)
      DeskLabel("作業先")
      let projects = store.projects(for: bot.id)
      if projects.isEmpty { DeskNote("未設定") }
      ForEach(projects) { project in
        Label(project.name, systemImage: "folder").font(display.ui(14, .medium))
          .lineLimit(1).truncationMode(.middle).help(project.path)
      }
      DeskLabel("アカウント")
      if bot.allowed.isEmpty { DeskNote("未設定") }
      ForEach(store.accounts.filter { bot.allowed.contains($0.id) }) { account in
        Text(account.label).font(display.ui(14, .medium)).textSelection(.enabled)
      }
      Button("担当と権限を設定") { store.openSettings() }.buttonStyle(.manta(.link))
      Hairline()
      DeskNote("会話と記憶は Bot ごとに保存します。共通の方針と記憶はプロフィールの設定で編集できます。")
    }
    .mantaSheet(item: $editor) { target in NoteEditor(target: target, initial: store.memory) }
  }
}
