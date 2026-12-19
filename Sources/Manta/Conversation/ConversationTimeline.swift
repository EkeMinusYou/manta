import SwiftUI

@MainActor
struct ConversationTimeline: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @State private var position = ScrollPosition(idType: String.self)
  @State private var pinnedToBottom = true
  let bot: Bot
  let showWork: (String) -> Void

  var body: some View {
    let messages = store.messages
    let messageIDs = Set(messages.map(\.id))
    let jobs = Dictionary(grouping: store.jobs) { job -> String? in
      guard let id = job.originMessageID, messageIDs.contains(id) else { return nil }
      return id
    }
    if store.sourceMessageID != nil {
      HStack {
        Label("過去の会話", systemImage: "clock.arrow.circlepath")
        Spacer()
        Button("最新の会話に戻る") { store.restoreRecent() }.buttonStyle(.manta(.link))
      }.padding(13).background(display.accent.tint)
    }
    ScrollView {
      LazyVStack(spacing: display.messageSpacing) {
        if store.hasEarlier && store.sourceMessageID == nil {
          Button("前の発言を表示") {
            let top = store.messages.first?.id
            store.loadMore()
            if let top { position.scrollTo(id: top, anchor: .top) }
          }.buttonStyle(.manta(.link))
        }
        if store.messages.isEmpty && store.streaming.isEmpty {
          VStack(spacing: 15) {
            BotAvatar(size: 58, colorIndex: store.bots.firstIndex(of: bot) ?? 0)
            Text("\(bot.name)との会話").font(.title2.bold())
            Text("ここで相談を続けられます。作業を任せるときは、入力欄で作業先を選べます。")
              .foregroundStyle(Color.mantaMuted).multilineTextAlignment(.center)
              .frame(maxWidth: 340).lineSpacing(4)
          }.padding(.vertical, 36)
        }
        ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
          let previous = index > 0 ? messages[index - 1].date : nil
          let newDay =
            previous.map { !Calendar.current.isDate($0, inSameDayAs: message.date) } ?? true
          let pause = previous.map { message.date.timeIntervalSince($0) >= 300 } ?? false
          VStack(spacing: 22) {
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
            row(message, showsTime: !newDay && !pause)
            if let linked = jobs[message.id] { workLinks(linked) }
          }
          .id(message.id)
        }
        if store.sourceMessageID == nil && !store.streaming.isEmpty {
          assistantRow(store.streaming, time: nil)
        }
        if store.sourceMessageID == nil, let unlinked = jobs[nil]?.filter(\.active),
          !unlinked.isEmpty
        {
          workLinks(unlinked)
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
      .scrollTargetLayout()
      .padding(.horizontal, 31)
      .padding(.vertical, 24)
      .frame(maxWidth: display.columnWidth)
      .frame(maxWidth: .infinity)
    }
    .scrollPosition($position)
    .defaultScrollAnchor(store.sourceMessageID == nil ? .bottom : .top, for: .initialOffset)
    .onScrollGeometryChange(for: Bool.self) { geometry in
      geometry.visibleRect.maxY + 120 >= geometry.contentSize.height
    } action: { _, nearBottom in
      pinnedToBottom = nearBottom
    }
    .onChange(of: bot.id) {
      pinnedToBottom = true
      position.scrollTo(edge: .bottom)
    }
    .onChange(of: store.messages.last?.id) {
      if let id = store.sourceMessageID {
        position.scrollTo(id: id, anchor: .center)
      } else if pinnedToBottom {
        position.scrollTo(edge: .bottom)
      }
    }
    .onChange(of: store.sourceMessageID, initial: true) { previous, id in
      if let id {
        position.scrollTo(id: id, anchor: .center)
      } else if previous != nil {
        position.scrollTo(edge: .bottom)
      }
    }
    .onChange(of: store.streaming) {
      if pinnedToBottom && store.sourceMessageID == nil {
        position.scrollTo(edge: .bottom)
      }
    }
    .overlay(alignment: .bottom) {
      if !pinnedToBottom && store.sourceMessageID == nil {
        Button {
          position.scrollTo(edge: .bottom)
        } label: {
          Label("最新へ", systemImage: "arrow.down")
        }.buttonStyle(.manta(.secondary)).padding(.bottom, 12)
      }
    }
  }

  private func workLinks(_ jobs: [Job]) -> some View {
    VStack(spacing: 0) {
      ForEach(jobs) { job in
        let color = job.statusColor(display.accent)
        Button {
          showWork(job.id)
        } label: {
          HStack(spacing: 12) {
            Image(systemName: job.icon).foregroundStyle(color).frame(width: 17)
            Text(job.prompt).font(display.ui(14, .medium)).lineLimit(1)
            Text(job.project.name).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
              .lineLimit(1).truncationMode(.middle).layoutPriority(-1)
            Spacer(minLength: 0)
            Text(job.status).foregroundStyle(color).font(display.ui(12, .semibold)).fixedSize()
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.mantaMuted)
          }.frame(minHeight: 46).contentShape(Rectangle())
        }.buttonStyle(.plain).help(job.project.path + "\n" + job.prompt)
        if job.id != jobs.last?.id { Hairline() }
      }
    }
    .padding(.horizontal, 17)
    .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 12))
    .padding(.leading, 49).padding(.trailing, 23)
  }

  @ViewBuilder
  private func row(_ message: Message, showsTime: Bool) -> some View {
    VStack(alignment: .leading, spacing: 14) {
      switch message.role {
      case "user":
        VStack(alignment: .trailing, spacing: 4) {
          Text(message.text)
            .font(display.chatFont)
            .foregroundStyle(display.textColor)
            .lineSpacing(display.lineSpacing)
            .textSelection(.enabled)
            .padding(.horizontal, 18).padding(.vertical, 16)
            .background(display.accent.tint, in: RoundedRectangle(cornerRadius: 17))
            .frame(
              maxWidth: display.width == .standard ? 466 : display.width == .wide ? 655 : .infinity,
              alignment: .trailing)
          if showsTime { timestamp(message.date) }
        }
        .padding(.leading, 55)
        .frame(maxWidth: .infinity, alignment: .trailing)
      case "assistant":
        assistantRow(message.text, time: showsTime ? message.date : nil, streaming: false)
      default:
        notice(message)
      }
      if let sourceID = message.sourceID {
        Button {
          store.reveal(sourceID)
          position.scrollTo(id: sourceID, anchor: .center)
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
        .buttonStyle(.manta(.link))
        .padding(.leading, 40)
      }
    }
    .contextMenu {
      Button("発言をコピー") { CopyButton.copy(message.text) }
    }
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
        Text(title).font(display.ui(14, .semibold)).textSelection(.enabled)
        Spacer(minLength: 0)
        timestamp(message.date)
        CopyButton(value: message.text)
      }
      if parts.count == 2 {
        MessageBody(text: String(parts[1]), chat: true)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(13)
    .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
  }

  private func assistantRow(_ text: String, time: Date?, streaming: Bool = true) -> some View {
    HStack(alignment: .top, spacing: 13) {
      BotAvatar(size: 32, colorIndex: store.bots.firstIndex(where: { $0.id == bot.id }) ?? 0)
      VStack(alignment: .leading, spacing: 12) {
        HStack(spacing: 9) {
          Text(bot.name).font(display.ui(14, .bold)).lineLimit(1).truncationMode(.middle)
          if let time { timestamp(time) }
          if !streaming { CopyButton(value: text) }
        }
        if !streaming {
          MessageBody(text: text, chat: true)
        } else {
          Text(text).font(display.chatFont).lineSpacing(display.lineSpacing).foregroundStyle(
            display.textColor
          ).textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }.padding(.trailing, 18)
  }

  private func timestamp(_ date: Date) -> some View {
    Text(date, format: .dateTime.hour().minute())
      .font(display.ui(12))
      .foregroundStyle(Color.mantaMuted)
  }

}

@MainActor
struct TimelineSearch: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool
  @State private var query = ""
  @State private var results: [Message] = []
  @State private var resultsQuery = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Label("\(store.bot?.name ?? "Bot")の履歴", systemImage: "magnifyingglass")
          .font(.headline)
        Spacer()
        Button("閉じる") { dismiss() }
          .keyboardShortcut(.cancelAction)
      }
      TextField("キーワード", text: $query)
        .focused($focused)
        .textFieldStyle(.roundedBorder)
        .onSubmit { open(results.first) }
      if query.isEmpty {
        Text("会話の原文を検索します。").foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else if query == resultsQuery, results.isEmpty {
        ContentUnavailableView.search(text: query)
      } else {
        ScrollView {
          LazyVStack(spacing: 0) {
            ForEach(results) { message in
              Button {
                open(message)
              } label: {
                VStack(alignment: .leading, spacing: 6) {
                  HStack {
                    Text(
                      message.role == "user"
                        ? "あなた" : message.role == "assistant" ? (store.bot?.name ?? "Bot") : "作業・通知"
                    )
                    .font(.callout.weight(.semibold))
                    Text(message.date, format: .dateTime.year().month().day().hour().minute())
                      .font(.caption)
                      .foregroundStyle(.secondary)
                    Spacer()
                    Image(systemName: "arrow.up.right").foregroundStyle(display.accent.ink)
                  }
                  Text(excerpt(message.text))
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
                }
                .padding(10)
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
              Divider()
            }
          }
        }
      }
    }
    .padding(18)
    .frame(width: 500, height: 440)
    .onAppear { focused = true }
    .task(id: query) {
      let input = query
      guard !input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        results = []
        resultsQuery = input
        return
      }
      try? await Task.sleep(for: .milliseconds(180))
      guard !Task.isCancelled else { return }
      results = store.search(input)
      resultsQuery = input
    }
  }

  private func excerpt(_ text: String) -> AttributedString {
    let term = resultsQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let match = text.range(of: term, options: .caseInsensitive) else {
      return AttributedString(String(text.prefix(130)))
    }
    let before = text[..<match.lowerBound]
    var value = AttributedString((before.count > 32 ? "…" : "") + String(before.suffix(32)))
    var hit = AttributedString(text[match])
    hit.backgroundColor = Color.yellow.opacity(0.38)
    value += hit
    value += AttributedString(text[match.upperBound...].prefix(100))
    return value
  }

  private func open(_ message: Message?) {
    guard query == resultsQuery, let message else { return }
    store.reveal(message.id)
    dismiss()
  }
}
