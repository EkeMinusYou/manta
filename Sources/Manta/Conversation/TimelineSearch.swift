import SwiftUI

struct TimelineSearch: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool
  @State var query = ""
  @State private var lookup: Lookup?

  private struct Lookup {
    let term: String
    let result: Result<[Message], Error>
  }

  private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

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
          .onSubmit { search(openFirst: true) }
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
      if term.isEmpty {
        hint("この Bot との会話を検索できます。")
      } else if let lookup, lookup.term == term {
        switch lookup.result {
        case .success(let messages):
          if messages.isEmpty { hint("一致する発言がありません。別のキーワードを試してください。") } else { results(messages) }
        case .failure(let error):
          VStack(spacing: 14) {
            Label("履歴を検索できませんでした", systemImage: "exclamationmark.triangle")
              .foregroundStyle(Color.mantaWarning)
            Text(error.localizedDescription).foregroundStyle(Color.mantaMuted)
              .multilineTextAlignment(.center).textSelection(.enabled)
            Button("もう一度検索") { search() }.buttonStyle(.manta(.secondary))
          }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      } else {
        hint("検索中…")
      }
    }.padding(.horizontal, 24).padding(.bottom, 16)
      .frame(width: 520, height: 440).background(Color.mantaSurface)
      .onAppear { focused = true }
      .task(id: term) {
        lookup = nil
        guard !term.isEmpty else { return }
        try? await Task.sleep(for: .milliseconds(180))
        guard !Task.isCancelled, lookup == nil else { return }
        search()
      }
  }

  private func hint(_ title: String) -> some View {
    Text(title).font(display.ui(14)).foregroundStyle(Color.mantaMuted)
      .multilineTextAlignment(.center).lineSpacing(4)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private func search(openFirst: Bool = false) {
    guard !term.isEmpty else { return }
    let result = Result { try store.search(term) }
    lookup = Lookup(term: term, result: result)
    if openFirst, case .success(let messages) = result, let first = messages.first {
      open(first)
    }
  }

  private func open(_ message: Message) {
    guard term == lookup?.term else { return }
    if store.reveal(message.id) {
      dismiss()
    } else if let error = store.error {
      lookup = Lookup(term: term, result: .failure(MantaError(error)))
      store.error = nil
    }
  }

  private func results(_ messages: [Message]) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(messages.count == 40 ? "新しい順に 40 件を表示" : "\(messages.count) 件の発言")
        .font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted).frame(height: 44)
      ScrollView {
        LazyVStack(spacing: 0) {
          ForEach(messages) { message in
            Button {
              open(message)
            } label: {
              VStack(alignment: .leading, spacing: 8) {
                HStack {
                  Text(
                    message.role == "user"
                      ? "あなた" : message.role == "assistant" ? (store.bot?.name ?? "Bot") : "作業・通知"
                  )
                  .font(display.ui(13, .bold)).lineLimit(1).truncationMode(.middle)
                  .frame(minWidth: 67, alignment: .leading)
                  Text(message.date, format: .dateTime.year().month().day().hour().minute())
                    .font(display.ui(12)).foregroundStyle(Color.mantaMuted).fixedSize()
                  Spacer()
                  Image(systemName: "arrow.up.right").foregroundStyle(display.accent.ink)
                }
                Text(excerpt(message.text)).font(display.ui(14)).lineLimit(3)
                  .multilineTextAlignment(.leading).lineSpacing(4)
              }.padding(.horizontal, 10).padding(.vertical, 12)
                .frame(maxWidth: .infinity, minHeight: 78, alignment: .leading).contentShape(
                  Rectangle())
            }.buttonStyle(.plain)
            Hairline()
          }
        }
      }.id(term)
    }
  }

  private func excerpt(_ text: String) -> AttributedString {
    guard let match = text.range(of: term, options: .caseInsensitive) else {
      return AttributedString(String(text.prefix(130)))
    }
    let before = text[..<match.lowerBound]
    let prefix = before.suffix(38).split(whereSeparator: \.isNewline).joined(separator: " ")
    var result = AttributedString((before.suffix(39).count > 38 ? "…" : "") + prefix)
    var hit = AttributedString(text[match])
    hit.backgroundColor = display.accent.tint
    hit.foregroundColor = display.accent.ink
    hit.font = display.ui(14, .bold)
    result += hit
    result += AttributedString(text[match.upperBound...].prefix(100))
    return result
  }
}
