import SwiftUI

@MainActor
struct ConversationTimeline: View {
  @EnvironmentObject private var store: Store
  @State private var position = ScrollPosition(idType: String.self)
  @State private var pinnedToBottom = true
  let bot: Bot
  let showWork: () -> Void

  private var activeJobs: [Job] { store.jobs.filter(\.active) }

  var body: some View {
    ScrollView {
      LazyVStack(spacing: 21) {
        if !store.messages.isEmpty {
          HStack {
            if store.sourceMessageID != nil {
              Button("最新の会話に戻る") {
                store.restoreRecent()
                position.scrollTo(edge: .bottom)
              }
            } else {
              Button("前の発言を表示") { store.loadMore() }
            }
          }
          .buttonStyle(.borderless)
          .font(.callout)
        }
        if store.messages.isEmpty && store.streaming.isEmpty {
          ContentUnavailableView(
            "\(bot.name)との会話",
            systemImage: "bubble.left.and.bubble.right",
            description: Text("相談や仕事の依頼を送って会話を始めましょう。")
          )
          .padding(.vertical, 34)
        }
        ForEach(Array(store.messages.enumerated()), id: \.element.id) { index, message in
          VStack(spacing: 13) {
            if shouldShowDate(index, message) {
              Text(message.date, format: .dateTime.month().day().weekday(.wide))
                .font(.caption)
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            }
            row(message)
          }
          .id(message.id)
        }
        if !store.streaming.isEmpty {
          assistantRow(store.streaming, time: nil)
        }
        if store.sourceMessageID == nil && !activeJobs.isEmpty {
          activeWorkLink
        }
        if store.busy, !store.activity.isEmpty {
          HStack(spacing: 9) {
            ProgressView().controlSize(.small)
            Text(store.activity).lineLimit(2)
          }
          .font(.caption)
          .foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.leading, 44)
        }
        ForEach(store.approvals) { approval in
          approvalCard(approval)
        }
      }
      .scrollTargetLayout()
      .padding(.horizontal, 25)
      .padding(.vertical, 24)
      .frame(maxWidth: 790)
      .frame(maxWidth: .infinity)
    }
    .scrollPosition($position)
    .defaultScrollAnchor(.bottom, for: .initialOffset)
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
    .onChange(of: store.sourceMessageID) { _, id in
      if let id {
        position.scrollTo(id: id, anchor: .center)
      }
    }
    .onChange(of: store.streaming) {
      if pinnedToBottom && store.sourceMessageID == nil {
        position.scrollTo(edge: .bottom)
      }
    }
    .onChange(of: store.approvals.map(\.id)) {
      if store.sourceMessageID == nil {
        position.scrollTo(edge: .bottom)
      }
    }
  }

  private var activeWorkLink: some View {
    Button(action: showWork) {
      HStack(spacing: 8) {
        Image(systemName: "hammer")
        Text("\(activeJobs.count) 件のワーカーが作業中")
        Spacer()
        Image(systemName: "chevron.right")
          .font(.caption)
      }
      .foregroundStyle(Color.mantaAccent)
      .padding(10)
      .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 9))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .padding(.leading, 44)
  }

  @ViewBuilder
  private func row(_ message: Message) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      switch message.role {
      case "user":
        VStack(alignment: .trailing, spacing: 4) {
          Text(message.text)
            .textSelection(.enabled)
            .padding(12)
            .background(Color.mantaAccent.opacity(0.13), in: RoundedRectangle(cornerRadius: 13))
          timestamp(message.date)
        }
        .padding(.leading, 55)
        .frame(maxWidth: .infinity, alignment: .trailing)
      case "assistant":
        assistantRow(message.text, time: message.date)
      default:
        Label(message.text, systemImage: "info.circle")
          .font(.callout)
          .foregroundStyle(.secondary)
          .textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(10)
          .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
      }
      if let sourceID = message.sourceID {
        Button {
          store.reveal(sourceID)
          position.scrollTo(id: sourceID, anchor: .center)
        } label: {
          Label("元の会話を開く", systemImage: "arrow.up.right")
        }
        .font(.callout.weight(.medium))
        .buttonStyle(.borderless)
        .foregroundStyle(Color.mantaAccent)
        .padding(.leading, 44)
      }
    }
    .font(.system(size: 14))
    .padding(4)
    .background {
      if store.sourceMessageID == message.id {
        RoundedRectangle(cornerRadius: 10)
          .fill(Color.mantaAccent.opacity(0.10))
      }
    }
  }

  private func assistantRow(_ text: String, time: Date?) -> some View {
    HStack(alignment: .top, spacing: 12) {
      BotAvatar(size: 30, colorIndex: store.bots.firstIndex(where: { $0.id == bot.id }) ?? 0)
      VStack(alignment: .leading, spacing: 6) {
        HStack(spacing: 9) {
          Text(bot.name).font(.callout.weight(.semibold))
          if let time { timestamp(time) }
        }
        Text(text)
          .font(.system(size: 14))
          .lineSpacing(4)
          .textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  private func timestamp(_ date: Date) -> some View {
    Text(date, format: .dateTime.hour().minute())
      .font(.caption)
      .foregroundStyle(.secondary)
  }

  private func shouldShowDate(_ index: Int, _ message: Message) -> Bool {
    index == 0
      || !Calendar.current.isDate(store.messages[index - 1].date, inSameDayAs: message.date)
  }

  private func approvalCard(_ approval: Approval) -> some View {
    VStack(alignment: .leading, spacing: 9) {
      Label("確認が必要です", systemImage: "exclamationmark.shield")
        .font(.headline)
        .foregroundStyle(.orange)
      if let jobID = approval.jobID, let job = store.jobs.first(where: { $0.id == jobID }) {
        Text(job.project.name)
          .font(.caption)
          .foregroundStyle(.secondary)
      }
      Text(approval.detail)
        .font(.callout)
        .textSelection(.enabled)
      if !approval.options.isEmpty {
        ScrollView(.horizontal) {
          HStack {
            ForEach(Array(approval.options.enumerated()), id: \.offset) { index, option in
              Button(option) { store.answer(approval, index) }
            }
          }
        }
      }
      Button("キャンセル", role: .cancel) { store.answer(approval, nil) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(13)
    .background(.orange.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
  }
}

@MainActor
struct TimelineSearch: View {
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
                    Text(message.role == "user" ? "あなた" : store.bot?.name ?? "Bot")
                      .font(.callout.weight(.semibold))
                    Text(message.date, format: .dateTime.year().month().day().hour().minute())
                      .font(.caption)
                      .foregroundStyle(.secondary)
                    Spacer()
                    Image(systemName: "arrow.up.right").foregroundStyle(Color.mantaAccent)
                  }
                  Text(message.text)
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

  private func open(_ message: Message?) {
    guard query == resultsQuery, let message else { return }
    store.reveal(message.id)
    dismiss()
  }
}
