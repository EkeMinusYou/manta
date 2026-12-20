import SwiftUI

struct TimelineSearch: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool
  @State private var query: String
  @State private var day: Date?
  @State private var listing: TimelineIndex?
  @State private var failure: String?

  init(saved: TimelineIndex? = nil, query: String = "") {
    _query = State(initialValue: saved?.scope.term ?? query)
    _listing = State(initialValue: saved)
    if case .requests(let filter) = saved?.scope { _day = State(initialValue: filter) }
  }

  private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var scope: TimelineIndex.Scope { term.isEmpty ? .requests(day) : .search(term) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text("\(store.bot?.name ?? "Bot")の履歴")
          .font(display.ui(19, .bold)).lineLimit(1).truncationMode(.middle)
        Spacer()
        Button {
          dismiss()
        } label: {
          Image(systemName: "xmark")
        }
        .buttonStyle(PanelButton()).help("閉じる").accessibilityLabel("閉じる")
        .keyboardShortcut(.cancelAction)
      }.frame(height: 42).padding(.top, 14).padding(.bottom, 13)
      HStack(spacing: 9) {
        Image(systemName: "magnifyingglass").foregroundStyle(Color.mantaMuted)
        TextField("履歴を検索", text: $query, prompt: Text("キーワードで検索").foregroundStyle(Color.mantaMuted))
          .textFieldStyle(.plain).focused($focused)
          .onSubmit {
            if listing?.scope != scope { load() }
            if let first = listing?.entries.first { open(first.id) }
          }
        if !query.isEmpty {
          Button {
            query = ""
            focused = true
          } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Color.mantaMuted)
              .frame(width: 24, height: 30).contentShape(Rectangle())
          }.buttonStyle(.plain).help("検索語を消す").accessibilityLabel("検索語を消す")
        }
      }.frame(height: 38).fieldBorder(focused: focused)
      if let failure {
        VStack(spacing: 14) {
          Label("履歴を読み込めませんでした", systemImage: "exclamationmark.triangle")
            .foregroundStyle(Color.mantaWarning)
          Text(failure).foregroundStyle(Color.mantaMuted)
            .multilineTextAlignment(.center).textSelection(.enabled)
          Button("もう一度読み込む") { load() }.buttonStyle(.manta(.secondary))
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
      } else if let listing, listing.scope == scope {
        if term.isEmpty {
          HStack {
            Text("依頼の目次").font(display.ui(16, .bold))
            Spacer()
            if !listing.days.isEmpty { dateMenu(listing.days) }
          }.frame(height: 68)
          Hairline()
        } else if !listing.entries.isEmpty {
          Text(listing.hasMore ? "新しい順に表示" : "\(listing.entries.count) 件の発言")
            .font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted).frame(height: 44)
        }
        if listing.entries.isEmpty {
          hint(term.isEmpty ? "この Bot への依頼がここに並びます。" : "一致する発言がありません。別のキーワードを試してください。")
        } else {
          results(listing)
        }
      } else {
        hint(term.isEmpty ? "履歴を読み込んでいます…" : "検索中…")
      }
    }.padding(.horizontal, 24).padding(.bottom, 16)
      .frame(width: 620, height: 502).background(Color.mantaSurface)
      .onAppear { focused = true }
      .task(id: scope) {
        guard listing?.scope != scope else { return }
        listing = nil
        failure = nil
        if !term.isEmpty { try? await Task.sleep(for: .milliseconds(180)) }
        guard !Task.isCancelled, listing == nil else { return }
        load()
      }
  }

  private func hint(_ title: String) -> some View {
    Text(title).font(display.ui(14)).foregroundStyle(Color.mantaMuted)
      .multilineTextAlignment(.center).lineSpacing(4)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private func load() {
    failure = nil
    do {
      listing = try TimelineIndex(scope: scope, history: store.history(store.selected))
    } catch {
      listing = nil
      failure = error.localizedDescription
    }
  }

  private func open(_ id: String) {
    guard listing?.scope == scope else { return }
    if store.reveal(id, from: listing) {
      dismiss()
    } else if let error = store.error {
      failure = error
      store.error = nil
    }
  }

  private func dateMenu(_ days: [Date]) -> some View {
    Menu {
      Picker("日付", selection: $day) {
        Text("すべての日付").tag(Date?.none)
        Divider()
        ForEach(days, id: \.self) { date in
          Text(date, format: .dateTime.year().month().day().weekday()).tag(Optional(date))
        }
      }.pickerStyle(.inline).labelsHidden()
    } label: {
      HStack(spacing: 7) {
        Image(systemName: "calendar")
        if let day {
          Text(day, format: .dateTime.year().month().day())
        } else {
          Text("すべての日付")
        }
        Image(systemName: "chevron.down").font(.caption)
      }.font(display.ui(13, .semibold)).foregroundStyle(display.accent.ink)
        .padding(7).contentShape(Rectangle())
    }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
      .accessibilityLabel("依頼の日付を絞り込む")
  }

  private func results(_ index: TimelineIndex) -> some View {
    ScrollViewReader { reader in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(Array(index.entries.enumerated()), id: \.element.id) { offset, entry in
            VStack(alignment: .leading, spacing: 0) {
              if case .request(let request) = entry, startsDay(request.date, in: index, at: offset) {
                Text(request.date, format: .dateTime.year(.defaultDigits).month().day().weekday())
                  .font(display.ui(13, .semibold)).foregroundStyle(Color.mantaMuted)
                  .padding(.top, 18).padding(.bottom, 4)
                  .accessibilityAddTraits(.isHeader)
              }
              Button {
                open(entry.id)
              } label: {
                switch entry {
                case .request(let request): requestRow(request)
                case .match(let message): matchRow(message)
                }
              }
              .buttonStyle(HistoryEntryStyle(selected: entry.id == index.selectedID))
              if case .match = entry { Hairline() }
            }
            .id(entry.id)
          }
          if index.hasMore, let cursor = index.entries.last?.id {
            Color.clear.frame(height: 1).id("next-" + cursor)
              .onScrollVisibilityChange { visible in
                guard visible, listing?.scope == index.scope, listing?.entries.last?.id == cursor else { return }
                do {
                  try listing?.loadNext(history: store.history(store.selected))
                } catch {
                  failure = error.localizedDescription
                }
              }
          }
        }
      }
      .onAppear {
        if let id = index.selectedID { reader.scrollTo(id, anchor: .center) }
      }
    }.id(index.scope)
  }

  private func startsDay(_ date: Date, in index: TimelineIndex, at offset: Int) -> Bool {
    guard offset > 0, case .request(let previous) = index.entries[offset - 1] else { return true }
    return !Calendar.current.isDate(date, inSameDayAs: previous.date)
  }

  private func requestRow(_ entry: OutlineEntry) -> some View {
    let jobs = entry.linkedJobs(store.jobs, approvals: store.approvals)
    return HStack(alignment: .firstTextBaseline, spacing: 11) {
      Text(entry.date, format: .dateTime.hour().minute())
        .font(display.ui(13)).monospacedDigit().foregroundStyle(Color.mantaMuted)
        .frame(minWidth: 54, alignment: .leading)
      VStack(alignment: .leading, spacing: 6) {
        Text(verbatim: entry.request).font(display.ui(15, .semibold))
        if let answer = entry.response {
          Text(verbatim: answer).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
        }
      }
      .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
      if let first = jobs.first {
        let label = jobs.count == 1 ? first.status : "\(first.status) ほか \(jobs.count - 1) 件"
        Text(label).font(display.ui(13, .semibold)).foregroundStyle(first.statusColor(display.accent))
          .fixedSize().help(jobs.map { $0.project.name + " · " + $0.status }.joined(separator: "\n"))
      }
      Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.mantaMuted)
    }.padding(.horizontal, 9).padding(.vertical, 11).frame(minHeight: 53)
      .contentShape(Rectangle())
  }

  private func matchRow(_ message: Message) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(message.role == "user" ? "あなた" : message.role == "assistant"
              ? (store.bot?.name ?? "Bot") : "作業・通知")
          .font(display.ui(13, .bold)).lineLimit(1).truncationMode(.middle)
          .frame(minWidth: 67, alignment: .leading)
        Text(message.date, format: .dateTime.year().month().day().hour().minute())
          .font(display.ui(12)).foregroundStyle(Color.mantaMuted).fixedSize()
        Spacer()
        Image(systemName: "arrow.up.right").foregroundStyle(display.accent.ink)
      }
      Text(excerpt(message)).font(display.ui(14)).lineLimit(3)
        .multilineTextAlignment(.leading).lineSpacing(4)
    }.padding(.horizontal, 10).padding(.vertical, 12)
      .frame(maxWidth: .infinity, minHeight: 78, alignment: .leading).contentShape(Rectangle())
  }

  static func snippet(_ message: Message, term: String) -> String {
    let text = message.text
    guard let match = text.range(of: term, options: .caseInsensitive) else {
      return String(text.prefix(130))
    }
    let before = text[..<match.lowerBound]
    let context = before.suffix(38) + text[match] + text[match.upperBound...].prefix(100)
    let prefix = before.suffix(39).count > 38 ? "…" : ""
    let source = prefix + context.split(whereSeparator: \.isNewline).joined(separator: " ")
    guard message.role != "user", !source.contains("```"), !source.contains("~~~"),
      let formatted = try? AttributedString(
        markdown: source, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
    else { return source }
    let rendered = String(formatted.characters)
    return rendered.range(of: term, options: .caseInsensitive) == nil ? source : rendered
  }

  private func excerpt(_ message: Message) -> AttributedString {
    var result = AttributedString(Self.snippet(message, term: term))
    if let match = result.range(of: term, options: .caseInsensitive) {
      result[match].backgroundColor = display.accent.tint
      result[match].foregroundColor = display.accent.ink
      result[match].font = display.ui(14, .bold)
    }
    return result
  }
}

private struct HistoryEntryStyle: ButtonStyle {
  @Environment(\.display) private var display
  @State private var hover = false
  let selected: Bool

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .background(
        selected || configuration.isPressed ? display.accent.tint : hover ? Color.mantaSearch : .clear,
        in: RoundedRectangle(cornerRadius: 8))
      .onHover { hover = $0 }
  }
}
