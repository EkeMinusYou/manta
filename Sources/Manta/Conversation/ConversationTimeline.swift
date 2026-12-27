import SwiftUI

// Preserve stable message IDs without copying every row on a scroll position change.
struct IndexedRows<Row>: RandomAccessCollection {
  private let rows: [Row]
  init(_ rows: [Row]) { self.rows = rows }
  var startIndex: Int { rows.startIndex }
  var endIndex: Int { rows.endIndex }
  subscript(index: Int) -> (offset: Int, element: Row) { (index, rows[index]) }
}

struct ConversationFollow {
  private(set) var pinned = true
  private(set) var moving = false

  init(pinned: Bool = true) { self.pinned = pinned }

  mutating func transition(to phase: ScrollPhase, distance: CGFloat) {
    if phase == .idle {
      if moving { pinned = distance <= 3 }
      moving = false
    } else if phase != .animating {
      moving = true
    }
  }

  var followsChanges: Bool { pinned && !moving }
}

@MainActor
struct ConversationTimeline: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  @Environment(\.colorScheme) private var scheme
  @Environment(\.locale) private var locale
  @State private var position = TranscriptPosition()
  @State private var pinned = true
  let bot: Bot
  let showWork: (String) -> Void

  private var attachmentDirectory: MessageImageDirectory {
    MessageImageDirectory(profile: store.home, bot: store.folder(bot.id))
  }

  var body: some View {
    let messages = store.messages
    let jobs = store.work.links(for: bot.id, messages: messages, revision: store.messageRevision)
    if store.sourceMessageID != nil {
      HStack(spacing: 14) {
        Label("過去の会話", systemImage: "clock.arrow.circlepath")
        Spacer()
        if let index = store.historyIndex {
          Button(index.scope.term.isEmpty ? "目次に戻る" : "検索結果に戻る") {
            store.sheet = .search
          }.mantaButtonStyle(.manta(.link))
        }
        Button("最新へ") { store.restoreRecent() }.mantaButtonStyle(.manta(.link))
      }.font(display.ui(14, .medium)).lineLimit(1).padding(.horizontal, 20)
        .padding(.vertical, 5).background(display.accent.tint)
    }
    let status = messages.isEmpty || (store.sourceMessageID == nil && (
      !store.streaming.isEmpty || jobs[nil]?.contains(where: \.active) == true ||
      store.turns[bot.id]?.children.isEmpty == false || (store.busy && !store.activity.isEmpty)))
    TranscriptScroll(
      style: TranscriptStyle(display: display, scheme: scheme, locale: locale,
        work: ObjectIdentifier(store.work), notes: store.memoryRevision,
        bubbleWidth: layout.bubbleWidth, compact: layout.compactHeight),
      messages: messages, revision: store.messageRevision, status: status,
      column: layout.columnWidth, spacing: display.messageSpacing,
      position: position, jump: store.historyJump, earlier: store.hasEarlier, later: store.hasLater
    ) { atBottom, above, below in
      guard store.selected == bot.id else { return }
      if pinned != atBottom { pinned = atBottom }
      if above { Task { await store.loadMore() } }
      if below { Task { await store.loadLater() } }
    } row: { index in
      AnyView(
        content(index, messages: messages, jobs: jobs)
          .environmentObject(store).environmentObject(scheduler)
          .environment(\.messageRenderCache, store.renderCache)
          .environment(\.conversationLayout, layout)
          .mantaStyle(display)
          .environment(\.locale, locale)
          .environment(\.colorScheme, scheme))
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .onAppear { store.markConversationRead() }
    .overlay(alignment: .bottomTrailing) {
      if !pinned && store.sourceMessageID == nil {
        Button {
          position.scrollTo()
        } label: {
          Image(systemName: "arrow.down")
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Color.mantaMuted)
            .frame(width: 28, height: 28)
            .background(Color.mantaSurface, in: Circle())
            .overlay(Circle().strokeBorder(Color.mantaLine))
            .frame(width: 36, height: 36)
            .contentShape(Circle())
        }
        .mantaButtonStyle(.plain)
        .accessibilityLabel("最新へ")
        .help("最新へ")
        .padding(.trailing, 14)
        .padding(.bottom, 8)
      }
    }
  }

  @ViewBuilder
  private func content(_ index: Int?, messages: [Message], jobs: [String?: [WorkItem]]) -> some View {
    if let index {
      let message = messages[index]
      let previous = index > 0 ? messages[index - 1].date : nil
      let newDay =
        previous.map { !Calendar.current.isDate($0, inSameDayAs: message.date) } ?? true
      let pause = previous.map { message.date.timeIntervalSince($0) >= 300 } ?? false
      VStack(spacing: min(18, display.messageSpacing)) {
        if newDay || pause {
          HStack(spacing: 6) {
            if Calendar.current.isDateInToday(message.date) {
              if newDay { Text("今日") }
            } else if newDay {
              Text(message.date, format: .dateTime.year().month().day().weekday())
            }
            timestamp(message.date)
          }
          .font(display.ui(12))
          .foregroundStyle(Color.mantaMuted)
          .accessibilityAddTraits(.isHeader)
        }
        let continued = index > 0 && !newDay && !pause && store.sourceMessageID != message.id
          && jobs[messages[index - 1].id] == nil && message.continuesAnswer(after: messages[index - 1])
        row(message, showsTime: !newDay && !pause, continued: continued)
        if let rows = message.children { ChildProgress(rows: rows).padding(.leading, 44) }
        if let suggestion = message.suggestion, let request = message.requestID {
          ScheduleSuggestionLink(conversation: bot.id, messageID: request, suggestion: suggestion)
        }
        if let linked = jobs[message.id] { workLinks(linked) }
      }
    } else {
      VStack(spacing: display.messageSpacing) {
        if store.messages.isEmpty && store.streaming.isEmpty {
          VStack(spacing: 15) {
            BotAvatar(size: 58, colorIndex: store.bots.firstIndex(of: bot) ?? 0)
            Text("\(bot.name)との会話").font(.title2.bold())
          }.padding(.vertical, 36)
        }
        if store.sourceMessageID == nil && !store.streaming.isEmpty {
          assistantRow(store.streaming, time: nil)
        }
        if store.sourceMessageID == nil, let unlinked = jobs[nil]?.filter(\.active),
          !unlinked.isEmpty
        {
          workLinks(unlinked)
        }
        if store.sourceMessageID == nil, let live = store.turns[bot.id], !live.children.isEmpty {
          ChildProgress(rows: live.children).id(live.nonce).padding(.leading, 44)
        }
        if store.sourceMessageID == nil, store.busy, !store.activity.isEmpty {
          HStack(spacing: 9) {
            ProgressView().controlSize(.small)
            Text(store.activity).lineLimit(2)
          }
          .font(.caption)
          .foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.leading, 44)
        }
      }
    }
  }

  private func workLinks(_ tasks: [WorkItem]) -> some View {
    VStack(spacing: 0) {
      ForEach(tasks) { task in
        Button { store.navigate(.request(task.id)) } label: {
          HStack(spacing: 12) {
            Image(systemName: task.goal == nil ? "checklist" : "target")
            Text(verbatim: task.title).font(display.ui(14, .medium)).lineLimit(1)
            Spacer(minLength: 0)
            Text(task.status).font(display.ui(12, .semibold)).fixedSize()
              .foregroundStyle(task.needsAttention ? Color.mantaWarning : display.accent.ink)
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.mantaMuted)
          }.frame(minHeight: 44).contentShape(Rectangle())
        }.mantaButtonStyle(.plain).help("タスクを開く")
        if task.id != tasks.last?.id { Hairline() }
      }
    }
    .padding(.horizontal, 17)
    .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 12))
    .padding(.leading, 49).padding(.trailing, 23)
  }

  @ViewBuilder
  private func row(_ message: Message, showsTime: Bool, continued: Bool) -> some View {
    VStack(alignment: .leading, spacing: 20) {
      switch message.role {
      case "user":
        VStack(alignment: .trailing, spacing: 4) {
          if let id = message.sourceID, let quote = message.quote {
            Button {
              open(id)
            } label: {
              HStack(spacing: 7) {
                Image(systemName: "arrowshape.turn.up.left")
                Text(verbatim: String(quote.prefix(320))).lineLimit(1)
                Image(systemName: "arrow.up.right")
              }
              .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
              .contentShape(Rectangle())
            }
            .mantaButtonStyle(.borderless)
            .frame(maxWidth: layout.bubbleWidth, alignment: .trailing)
            .padding(.bottom, 4)
            .help("返信先を開く").accessibilityLabel("返信先を開く、\(String(quote.prefix(120)))")
          }
          UserMessageBubble(
            text: message.text, isSource: store.sourceMessageID == message.id,
            attachmentDirectory: attachmentDirectory,
            onQuote: { store.replyTo(message, selection: $0) }
          ) {
            position.scrollTo(id: message.id)
          }
          .frame(maxWidth: layout.bubbleWidth, alignment: .trailing)
          HStack(spacing: 3) {
            if showsTime { timestamp(message.date).padding(.trailing, 5) }
            actions(message)
          }
        }
        .padding(.leading, 55)
        .frame(maxWidth: .infinity, alignment: .trailing)
      case "assistant":
        assistantRow(message.text, time: showsTime ? message.date : nil, message: message, continued: continued)
      default:
        notice(message)
      }
      if let sourceID = message.sourceID, message.quote == nil {
        Button {
          open(sourceID)
        } label: {
          HStack(spacing: 7) {
            Image(systemName: "clock.arrow.circlepath")
            if let date = store.messages.first(where: { $0.id == sourceID })?.date
              ?? store.memorySections.first(where: { $0.source?.id == sourceID })?.source?.date
            {
              Text(date, format: .dateTime.month().day()) + Text("の会話を開く")
            } else {
              Text("元の会話を開く")
            }
            Image(systemName: "arrow.up.right")
          }
        }
        .mantaButtonStyle(.manta(.link))
        .padding(.leading, 40)
      }
    }
    .accessibilityAction(named: "返信") { store.replyTo(message) }
    .accessibilityAction(named: "発言をコピー") { CopyButton.copy(message.text) }
    .padding(4)
    .background {
      if store.sourceMessageID == message.id {
        RoundedRectangle(cornerRadius: 10)
          .fill(display.accent.ink.opacity(0.10))
          .strokeBorder(display.accent.ink.opacity(0.6))
      }
    }
  }

  private func open(_ id: String) {
    if store.sourceMessageID == id {
      position.scrollTo(id: id, centered: true)
    } else {
      store.reveal(id)
    }
  }

  @ViewBuilder
  private func actions(_ message: Message) -> some View {
    Button {
      store.replyTo(message)
    } label: {
      Image(systemName: "arrowshape.turn.up.left")
        .font(.system(size: 13)).foregroundStyle(Color.mantaMuted)
    }
    .mantaButtonStyle(MessageActionStyle())
    .help("この発言に返信").accessibilityLabel("この発言に返信")
    CopyButton(value: message.text)
    if message.role == "assistant", message.suggestion == nil, let request = message.requestID {
      let destination = store.work.savedTask(bot: bot.id, request: request)
      let saved = destination != nil
      Button {
        if let destination { store.navigate(.request(destination)) }
        else { store.attempt { _ = try store.keepResult(message, in: bot.id) } }
      } label: {
        Image(systemName: saved ? "bookmark.fill" : "bookmark")
          .font(.system(size: 13)).foregroundStyle(saved ? display.accent.ink : Color.mantaMuted)
      }.mantaButtonStyle(MessageActionStyle())
        .help(saved ? "タスクを開く" : "タスクに保存")
        .accessibilityLabel(saved ? "タスクを開く" : "タスクに保存")
    }
    if message.role == "user" {
      let source = ScheduleSource(conversation: bot.id, message: message.id)
      let saved = store.work.scheduled.contains(source)
      let label = saved ? "この発言から作った予約を見る" : "この内容で予約を作成"
      Button { store.openSchedule(from: message, in: bot.id) } label: {
        Image(systemName: saved ? "calendar.badge.checkmark" : "calendar.badge.plus")
          .font(.system(size: 13)).foregroundStyle(saved ? display.accent.ink : Color.mantaMuted)
      }.mantaButtonStyle(MessageActionStyle()).help(label).accessibilityLabel(label)
    }
  }

  private func notice(_ message: Message) -> some View {
    let parts = message.text.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
    let title = String(parts.first ?? "")
    let failed = title.hasPrefix("未実行") || title.hasSuffix(" · 失敗")
    let complete = title.hasSuffix(" · 完了")
    return VStack(alignment: .leading, spacing: 9) {
      HStack(spacing: 8) {
        Image(
          systemName: failed
            ? "exclamationmark.triangle" : complete ? "checkmark.circle" : "info.circle"
        )
        .foregroundStyle(failed ? Color.mantaWarning : display.accent.ink)
        QuotableText(text: title, style: .title) { store.replyTo(message, selection: $0) }
        Spacer(minLength: 0)
        timestamp(message.date)
        actions(message)
      }
      if parts.count == 2 {
        MessageBody(text: String(parts[1]), chat: true) { store.replyTo(message, selection: $0) }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(13)
    .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
  }

  private func assistantRow(_ text: String, time: Date?, message: Message? = nil, continued: Bool = false) -> some View {
    HStack(alignment: .top, spacing: 13) {
      if !continued {
        BotAvatar(size: 32, colorIndex: store.bots.firstIndex(where: { $0.id == bot.id }) ?? 0)
      }
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 9) {
          if !continued {
            Text(bot.name).font(display.ui(14, .bold)).lineLimit(1).truncationMode(.middle)
          }
          if let time { timestamp(time) }
          if let message { actions(message) }
        }
        if let message {
          MessageBody(text: text, chat: true, attachmentDirectory: attachmentDirectory) {
            store.replyTo(message, selection: $0)
          }
        } else if text.contains("`") || text.contains("~~~") {
          MessageBody(text: text, chat: true)
        } else {
          Text(text).font(display.chatFont).lineSpacing(display.lineSpacing).foregroundStyle(
            display.textColor
          ).textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }.padding(.leading, continued ? 45 : 0).padding(.trailing, 18)
  }

  private func timestamp(_ date: Date) -> some View {
    Text(date, format: .dateTime.hour().minute())
      .font(display.ui(12))
      .foregroundStyle(Color.mantaMuted)
  }

}

struct UserMessageBubble: View {
  @Environment(\.display) private var display
  @State private var expanded = false
  let text: String
  let isSource: Bool
  let attachmentDirectory: MessageImageDirectory
  let onQuote: (String) -> Void
  let reveal: () -> Void

  static func canFold(_ text: String) -> Bool {
    let sample = text.prefix(1_401)
    return sample.count > 1_400 || sample.lazy.filter(\.isNewline).prefix(15).count == 15
  }

  var body: some View {
    let canFold = !isSource && Self.canFold(text)
    VStack(alignment: .leading, spacing: 12) {
      let limit = canFold && !expanded ? 8 : nil
      if text.contains("```") || text.contains("~~~") || text.contains("![") {
        MessageBody(
          text: text, chat: true, sent: true, lineLimit: limit,
          attachmentDirectory: attachmentDirectory, onQuote: onQuote)
      } else {
        QuotableText(text: text, style: .sent, lineLimit: limit, onQuote: onQuote)
      }
      if canFold {
        Button {
          expanded.toggle()
          reveal()
        } label: {
          Label(
            expanded ? "折りたたむ" : "全文を表示",
            systemImage: expanded ? "chevron.up" : "chevron.down")
        }
        .mantaButtonStyle(.manta(.link))
      }
    }
    .padding(.horizontal, 18).padding(.vertical, 17)
    .background(display.accent.bubble, in: RoundedRectangle(cornerRadius: 17))
  }
}


extension Message {
  func continuesAnswer(after prior: Message) -> Bool {
    role == "assistant" && prior.role == role && prior.requestID == requestID
      && sourceID == nil && prior.sourceID == nil && prior.suggestion == nil
  }
}
