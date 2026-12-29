import AppKit

enum ChatFormatting {
  private enum Style { case code, link, bold, italic, strike, underline }
  // Match each style independently so users can combine emphasis. Code takes precedence.
  private static let patterns: [(Style, NSRegularExpression)] = [
    (Style.code, #"(?<![\\`])`([^`\r\n]+)`(?!`)"#),
    (.link, #"(?<![\\!])\[([^\]\r\n]+)\]\((https?://[^\s()]+)\)"#),
    (.bold, #"(?<![\\*])\*\*(?!\s)([^*\r\n]+?)(?<!\s)\*\*(?!\*)"#),
    (.bold, #"(?<![\\*])\*(?!\s)([^*\r\n]+?)(?<!\s)\*(?!\*)"#),
    (.italic, #"(?<![\\a-zA-Z0-9_])_(?!\s)([^_\r\n]+?)(?<!\s)_(?![a-zA-Z0-9_])"#),
    (.strike, #"(?<![\\~])~~(?!\s)([^~\r\n]+?)(?<!\s)~~(?!~)"#),
    (.strike, #"(?<![\\~])~(?!\s)([^~\r\n]+?)(?<!\s)~(?!~)"#),
    (.underline, #"(?<!\\)<u>([^\r\n<]+)</u>"#),
  ].map { ($0.0, try! NSRegularExpression(pattern: $0.1)) }

  static func apply(to value: NSMutableAttributedString, font: NSFont, color: NSColor,
                    mono: NSFont? = nil, blocks: [NSRange] = [], editing: Bool) {
    let text = value.string
    guard !blocks.isEmpty || text.contains(where: { "`[*_~<".contains($0) }) else { return }
    var protected = IndexSet()
    var delimiters = IndexSet()
    func code(_ range: NSRange) {
      value.addAttributes([
        .font: mono ?? NSFont.monospacedSystemFont(ofSize: font.pointSize * 0.92, weight: .regular),
        .backgroundColor: InlineCodeLayoutManager.background,
      ], range: range)
      protected.insert(integersIn: range.location..<NSMaxRange(range))
    }
    for block in blocks { code(block) }
    for (style, pattern) in patterns {
      for match in pattern.matches(in: text, range: NSRange(location: 0, length: value.length)) {
        let body = match.range(at: 1)
        let start = match.range.location
        let end = NSMaxRange(match.range)
        guard !protected.intersects(integersIn: start..<end),
          !delimiters.contains(start), !delimiters.contains(end - 1) else { continue }
        switch style {
        case .code: code(match.range)
        case .link:
          guard let url = URL(string: (text as NSString).substring(with: match.range(at: 2))),
            url.host != nil else { continue }
          if !editing { value.addAttribute(.link, value: url, range: body) }
          value.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: body)
          protected.insert(integersIn: NSMaxRange(body)..<end)
        case .bold:
          let manager = NSFontManager.shared
          let bold = manager.convert(font, toHaveTrait: .boldFontMask)
          if manager.traits(of: bold).contains(.boldFontMask) || manager.weight(of: bold) > manager.weight(of: font) {
            value.addAttribute(.font, value: bold, range: body)
          } else {
            // Some Japanese families expose weights without a bold trait.
            value.addAttribute(.strokeWidth, value: -3.0, range: body)
          }
        case .italic:
          // A Latin italic face often falls back to upright kana and kanji.
          value.addAttribute(.obliqueness, value: 0.20, range: body)
        case .strike:
          value.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: body)
        case .underline:
          value.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: body)
        }
        delimiters.insert(integersIn: start..<body.location)
        delimiters.insert(integersIn: NSMaxRange(body)..<end)
      }
    }
    for range in delimiters.rangeView.reversed() {
      if editing {
        value.addAttribute(.foregroundColor, value: color.withAlphaComponent(0.55), range: NSRange(range))
      } else {
        value.deleteCharacters(in: NSRange(range))
      }
    }
  }
}

extension ConversationTextView {
  func applyShortcut(_ key: String, modifiers: NSEvent.ModifierFlags) -> Bool {
    let flags = modifiers.intersection([.command, .shift, .option, .control])
    let range = selectedRange()
    guard !hasMarkedText(), selectedRanges.count == 1, range.length > 0 else { return false }
    let source = string as NSString
    let selected = source.substring(with: range)
    let left: String
    let right: String
    switch (flags, key) {
    case (.command, "b"): left = "**"; right = left
    case (.command, "i"): left = "_"; right = left
    case (.command, "u"): left = "<u>"; right = "</u>"
    case ([.command, .shift], "x"): left = "~~"; right = left
    case ([.command, .shift], "c"): left = "`"; right = left
    case ([.command, .shift], "u"): left = "["; right = "](https://)"
    case ([.command, .shift, .option], "c"):
      left = (range.location > 0 && source.character(at: range.location - 1) != 10 ? "\n" : "") + "```\n"
      right = "\n```" + (NSMaxRange(range) < source.length && source.character(at: NSMaxRange(range)) != 10 ? "\n" : "")
    case ([.command, .shift], "7"), ([.command, .shift], "8"), ([.command, .shift], "9"):
      toggleLineStyle(key, selection: range, in: source)
      return true
    default: return false
    }
    guard !selected.contains("\n") || flags.contains(.option) else { return false }
    let start = range.location - left.utf16.count
    let end = NSMaxRange(range) + right.utf16.count
    let wrapped = left + selected + right
    if start >= 0, end <= source.length,
      source.substring(with: NSRange(location: start, length: end - start)) == wrapped {
      insertText(selected, replacementRange: NSRange(location: start, length: end - start))
      setSelectedRange(NSRange(location: start, length: range.length))
    } else {
      insertText(wrapped, replacementRange: range)
      let body = NSRange(location: range.location + left.utf16.count, length: range.length)
      setSelectedRange(left == "[" ? NSRange(location: NSMaxRange(body) + 2, length: 8) : body)
    }
    return true
  }

  private func toggleLineStyle(_ key: String, selection: NSRange, in source: NSString) {
    let lines = source.lineRange(for: selection)
    let markers = Dictionary(uniqueKeysWithValues: ChatLineMarker.parse(source as String).map { ($0.line.location, $0) })
    var edits: [(range: NSRange, prefix: String)] = []
    var remove = true
    var offset = lines.location
    var bodyEnd = offset
    while offset < NSMaxRange(lines) {
      let marker = markers[offset]
      let prefix: String
      switch key {
      case "7":
        prefix = "\(edits.count + 1). "
        remove = remove && marker?.number != nil
      case "8":
        prefix = "- "
        remove = remove && marker?.quote == false && marker?.number == nil
      default:
        prefix = "> "
        remove = remove && marker?.quote == true
      }
      let range = marker?.prefix ?? NSRange(location: offset, length: 0)
      edits.append((NSRange(location: range.location - lines.location, length: range.length), prefix))
      let start = NSRange(location: offset, length: 0)
      source.getLineStart(nil, end: &offset, contentsEnd: &bodyEnd, for: start)
    }
    let body = NSRange(location: lines.location, length: bodyEnd - lines.location)
    let replacement = NSMutableString(string: source.substring(with: body))
    for edit in edits.reversed() {
      replacement.replaceCharacters(in: edit.range, with: remove ? "" : edit.prefix)
    }
    insertText(replacement as String, replacementRange: body)
    setSelectedRange(NSRange(location: body.location, length: replacement.length))
  }
}
