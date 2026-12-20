import SwiftUI

struct MessageBody: View {
  @Environment(\.display) private var display
  let text: String
  var chat = false
  var onQuote: ((String) -> Void)?

  enum Block: Equatable {
    case text(String)
    case heading(String)
    case code(String, String)
  }

  static func blocks(_ text: String) -> [Block] {
    var result: [Block] = []
    var lines: [String] = []
    var fence: String?
    var language = ""
    func flush() {
      let value = lines.joined(separator: "\n")
      lines.removeAll(keepingCapacity: true)
      if fence != nil {
        result.append(.code(language, value))
      } else if !value.isEmpty {
        result.append(.text(value))
      }
    }
    for line in text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      if let marker = fence {
        if trimmed.hasPrefix(marker)
          && trimmed.dropFirst(marker.count).allSatisfy({ $0 == marker.first })
        {
          flush()
          fence = nil
        } else {
          lines.append(line)
        }
      } else if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
        flush()
        let marker = String(trimmed.prefix { $0 == trimmed.first })
        language = trimmed.dropFirst(marker.count).trimmingCharacters(in: .whitespaces)
        fence = marker
      } else if trimmed.isEmpty {
        flush()
      } else if let space = line.firstIndex(of: " "), (1...6).contains(line[..<space].count),
        line[..<space].allSatisfy({ $0 == "#" })
      {
        flush()
        result.append(.heading(String(line[line.index(after: space)...])))
      } else if line.hasPrefix("- ") || line.hasPrefix("* ") {
        lines.append("•  " + line.dropFirst(2))
      } else {
        lines.append(line)
      }
    }
    flush()
    return result
  }

  private func inline(_ text: String) -> Text {
    let string = try? AttributedString(
      markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
    return Text(string ?? AttributedString(text))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 11) {
      ForEach(Array(Self.blocks(text).enumerated()), id: \.offset) { _, block in
        switch block {
        case .heading(let value):
          if let onQuote {
            QuotableText(text: value, style: .heading, onQuote: onQuote)
          } else {
            inline(value).font(chat ? display.chatFont.bold() : display.ui(16, .semibold))
          }
        case .text(let value):
          if let onQuote {
            QuotableText(text: value, style: .body, onQuote: onQuote)
          } else {
            inline(value).fixedSize(horizontal: false, vertical: true)
          }
        case .code(let language, let value):
          VStack(spacing: 0) {
            HStack {
              Text(language.isEmpty ? "コード" : language).font(display.ui(12)).lineLimit(1)
                .foregroundStyle(
                  Color.mantaMuted)
              Spacer()
              CopyButton(value: value)
            }.padding(.horizontal, 10).padding(.vertical, 5)
            Hairline()
            ScrollView(.horizontal) {
              if let onQuote {
                QuotableText(text: value, style: .code, onQuote: onQuote).padding(12)
              } else {
                Text(verbatim: value).font(display.monospace).fixedSize()
                  .lineSpacing(CGFloat(display.codeSize) * 0.28)
                  .padding(12)
              }
            }
          }.background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
        }
      }
    }
    .font(chat ? display.chatFont : display.ui(15, .medium))
    .foregroundStyle(chat ? display.textColor : .mantaInk)
    .lineSpacing(chat ? display.lineSpacing : 7)
    .textSelection(.enabled)
    .environment(
      \.openURL,
      OpenURLAction { url in
        ["http", "https"].contains(url.scheme?.lowercased() ?? "") ? .systemAction : .discarded
      })
  }
}

struct CopyButton: View {
  @Environment(\.display) private var display
  let value: String
  @State private var copied = false
  @discardableResult
  static func copy(_ text: String) -> Bool {
    NSPasteboard.general.clearContents()
    return NSPasteboard.general.setString(text, forType: .string)
  }
  var body: some View {
    Button {
      copied = Self.copy(value)
    } label: {
      Image(systemName: copied ? "checkmark" : "doc.on.doc")
        .font(.system(size: 12)).frame(width: 22, height: 22).contentShape(Rectangle())
    }
    .buttonStyle(MessageActionStyle())
    .foregroundStyle(copied ? display.accent.ink : Color.mantaMuted)
    .accessibilityLabel(copied ? "コピーしました" : "コピー")
    .help(copied ? "コピーしました" : "コピー")
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(for: .seconds(1.6))
      copied = false
    }
  }
}

struct MessageActionStyle: ButtonStyle {
  @State private var hover = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .frame(width: 26, height: 24)
      .contentShape(Rectangle())
      .background(
        Color.secondary.opacity(configuration.isPressed ? 0.21 : hover ? 0.12 : 0),
        in: RoundedRectangle(cornerRadius: 6))
      .onHover { hover = $0 }
  }
}
