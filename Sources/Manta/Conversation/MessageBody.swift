import SwiftUI

struct MessageBody: View {
  @Environment(\.display) private var display
  @Environment(\.messageRenderCache) private var cache
  let text: String
  var chat = false
  var sent = false
  var lineLimit: Int?
  var attachmentDirectory: MessageImageDirectory?
  var onQuote: ((String) -> Void)?

  enum Block: Equatable {
    case text(String)
    case heading(String)
    case code(String, String)
    case image(MessageImageReference)
  }

  static func blocks(_ text: String, preserveProse: Bool = false, showsImages: Bool = false) -> [Block] {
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
        let info = trimmed.dropFirst(marker.count)
        if info.hasSuffix(marker) {
          result.append(.code("", String(info.dropLast(marker.count))))
        } else {
          language = info.trimmingCharacters(in: .whitespaces)
          fence = marker
        }
      } else if showsImages, let image = MessageImageReference(line: trimmed) {
        flush()
        result.append(.image(image))
      } else if preserveProse {
        lines.append(line)
      } else if trimmed.isEmpty {
        flush()
      } else if let space = line.firstIndex(of: " "), (1...6).contains(line[..<space].count),
        line[..<space].allSatisfy({ $0 == "#" })
      {
        flush()
        result.append(.heading(String(line[line.index(after: space)...])))
      } else if ["- ", "* ", "+ "].contains(String(trimmed.prefix(2))) {
        let indent = line.prefix(while: { $0.isWhitespace })
        lines.append(String(indent) + (indent.isEmpty ? "•  " : "◦  ") + String(trimmed.dropFirst(2)))
      } else {
        lines.append(line)
      }
    }
    flush()
    return result
  }

  // Each prose run needs only one selectable NSTextView. Keep code, images and headings separate.
  static func groupedProse(_ blocks: [Block]) -> [Block] {
    var result = [Block]()
    var paragraphs = [String]()
    func flush() {
      if !paragraphs.isEmpty {
        result.append(.text(paragraphs.joined(separator: "\n\n")))
        paragraphs.removeAll(keepingCapacity: true)
      }
    }
    for block in blocks {
      if case .text(let text) = block {
        paragraphs.append(text)
      } else {
        flush()
        result.append(block)
      }
    }
    flush()
    return result
  }

  static func blocksForDisplay(_ blocks: [Block], lineLimit: Int?) -> [(
    block: Block, lineLimit: Int?
  )] {
    guard var remaining = lineLimit else { return blocks.map { ($0, nil) } }
    var result = [(Block, Int?)]()
    for block in blocks {
      switch block {
      case .code(_, let text), .heading(let text), .text(let text):
        guard remaining > 0 else { continue }
        result.append((block, remaining))
        remaining -= 1 + text.lazy.filter(\.isNewline).prefix(remaining).count
      case .image:
        result.append((block, nil))
      }
    }
    return result
  }

  private func inline(_ text: String) -> Text {
    let string = try? AttributedString(
      markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
    return Text(string ?? AttributedString(text))
  }

  var body: some View {
    let images = attachmentDirectory != nil
    let parsed = cache?.blocks(text, preserveProse: sent, showsImages: images)
      ?? Self.blocks(text, preserveProse: sent, showsImages: images)
    let group = chat && !sent && lineLimit == nil && onQuote != nil && parsed.count > 1
    let blocks = Self.blocksForDisplay(group ? Self.groupedProse(parsed) : parsed, lineLimit: lineLimit)
    VStack(alignment: .leading, spacing: 11) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { index, part in
        let (block, limit) = part
        switch block {
        case .image(let reference):
          if let attachmentDirectory {
            MessageImageView(reference: reference, directory: attachmentDirectory)
              .id(reference)
              .id(attachmentDirectory)
          }
        case .heading(let value):
          if chat {
            QuotableText(text: value, style: .heading, onQuote: onQuote)
              .padding(.top, index == 0 ? 0 : CGFloat(display.fontSize) * 0.7)
          } else {
            inline(value).font(display.ui(16, .semibold))
          }
        case .text(let value):
          if chat {
            QuotableText(
              text: value, style: sent ? .sent : (group && value.contains("\n\n") ? .prose : .body),
              lineLimit: limit, onQuote: onQuote)
          } else {
            inline(value).fixedSize(horizontal: false, vertical: true)
          }
        case .code(let language, let value):
          VStack(spacing: 0) {
            HStack {
              Text(verbatim: language.isEmpty ? "コード" : language)
                .font(display.ui(12, .semibold)).lineLimit(1).foregroundStyle(Color.mantaMuted)
              Spacer()
              CopyButton(value: value)
            }.padding(.horizontal, 10).padding(.vertical, 5)
            Hairline()
            ScrollView(.horizontal) {
              QuotableText(
                text: value, style: .code, lineLimit: limit, language: language, onQuote: onQuote
              )
              .padding(12)
            }
          }.background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
            .overlay(
              RoundedRectangle(cornerRadius: 10).strokeBorder(Color.mantaLine).allowsHitTesting(
                false))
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
    .mantaButtonStyle(MessageActionStyle())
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
        in: RoundedRectangle(cornerRadius: 6)
      )
      .onHover { hover = $0 }
  }
}
