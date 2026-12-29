import AppKit

struct ChatLineMarker {
  let line: NSRange
  let prefix: NSRange
  let quote: Bool
  let number: Int?

  static func parse(_ text: String, codeLine: (NSRange) -> Void = { _ in }) -> [Self] {
    let source = text as NSString
    var result: [Self] = []
    var start = 0
    var fence: String?
    while start < source.length {
      var next = 0
      var end = 0
      source.getLineStart(nil, end: &next, contentsEnd: &end, for: NSRange(location: start, length: 0))
      defer { start = next }
      var offset = start
      while offset < end && source.character(at: offset) == 32 { offset += 1 }
      let line = NSRange(location: start, length: end - start)
      if fence != nil { codeLine(line) }
      guard offset + 1 < end else { continue }
      let first = source.character(at: offset)
      if first == 96 || first == 126 {
        let trimmed = source.substring(with: NSRange(location: offset, length: end - offset))
          .trimmingCharacters(in: .whitespaces)
        if let marker = fence {
          if trimmed.hasPrefix(marker) && trimmed.allSatisfy({ $0 == marker.first }) { fence = nil }
        } else {
          let marker = String(trimmed.prefix { $0 == trimmed.first })
          if marker.count >= 3 {
            codeLine(line)
            if !trimmed.dropFirst(marker.count).hasSuffix(marker) { fence = marker }
          }
        }
        continue
      }
      guard fence == nil, offset - start <= 3 else { continue }
      var space = offset + 1
      var number: Int?
      if (48...57).contains(first) {
        while space < end && (48...57).contains(source.character(at: space)) { space += 1 }
        guard space - offset <= 8, space + 1 < end, source.character(at: space) == 46 else { continue }
        number = Int(source.substring(with: NSRange(location: offset, length: space - offset)))
        space += 1
      } else if first != 45 && first != 62 && first != 42 { continue }
      guard [32, 0x3000].contains(source.character(at: space)) else { continue }
      result.append(Self(line: line, prefix: NSRange(location: offset, length: space + 1 - offset),
                         quote: first == 62, number: number))
    }
    return result
  }

  // Keep per-line prefixes for editing, but paint adjacent quotes as one continuous bar.
  static func drawingRuns(_ lines: [Self], in source: NSString) -> [(marker: Self, range: NSRange)] {
    var runs: [(marker: Self, range: NSRange)] = []
    var nextQuote: Int?
    for marker in lines where marker.number == nil {
      if marker.quote, marker.line.location == nextQuote, let last = runs.indices.last {
        runs[last].range = NSUnionRange(runs[last].range, marker.line)
      } else {
        runs.append((marker, marker.line))
      }
      nextQuote = marker.quote ? NSMaxRange(source.lineRange(for: marker.line)) : nil
    }
    return runs
  }

  static func outgoingText(_ text: String) -> String {
    var result = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let last = result.last, ">-*.".contains(last), text.last?.isWhitespace == true else { return result }
    let source = text as NSString
    var end = source.length
    for marker in parse(text).reversed() {
      let body = NSRange(location: NSMaxRange(marker.prefix), length: end - NSMaxRange(marker.prefix))
      guard source.substring(with: body).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { break }
      end = marker.line.location
    }
    if end != source.length {
      result = source.substring(to: end).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return result
  }

  // Include the following number changes in the same undoable edit as the newline.
  func renumberedSuffix(in source: NSString, following: ArraySlice<Self>, from caret: Int)
    -> (range: NSRange, text: String)?
  {
    guard var expected = number else { return nil }
    var next = NSMaxRange(source.lineRange(for: line))
    var start = caret
    var replacement = ""
    for item in following {
      guard item.line.location == next, item.number == expected + 1,
        item.prefix.location - item.line.location == prefix.location - line.location else { break }
      expected += 1
      replacement += source.substring(with: NSRange(location: start, length: item.prefix.location - start))
      replacement += String(expected + 1)
      start = NSMaxRange(item.prefix) - 2
      next = NSMaxRange(source.lineRange(for: item.line))
    }
    guard start > caret else { return nil }
    return (NSRange(location: caret, length: start - caret), replacement)
  }

  func newline(in source: NSString, at caret: Int) -> (range: NSRange, text: String)? {
    guard caret >= NSMaxRange(prefix), caret <= NSMaxRange(line) else { return nil }
    let body = NSRange(location: NSMaxRange(prefix), length: NSMaxRange(line) - NSMaxRange(prefix))
    if source.substring(with: body).trimmingCharacters(in: .whitespaces).isEmpty {
      return (line, "")
    }
    if let number {
      let indent = source.substring(with: NSRange(location: line.location, length: prefix.location - line.location))
      let space = source.substring(with: NSRange(location: NSMaxRange(prefix) - 1, length: 1))
      return (NSRange(location: caret, length: 0), "\n\(indent)\(number + 1).\(space)")
    }
    let leading = NSRange(location: line.location, length: NSMaxRange(prefix) - line.location)
    return (NSRange(location: caret, length: 0), "\n" + source.substring(with: leading))
  }
}

// Keep Markdown in the backing string so copying, selection and undo use the original offsets.
class ChatTextView: NSTextView {
  private var runs: [(marker: ChatLineMarker, range: NSRange)] = []
  private var markerColor = NSColor.labelColor

  func formatLines(enabled: Bool, color: NSColor, inputFont: NSFont? = nil) {
    guard !hasMarkedText(), let storage = textStorage, let manager = layoutManager else { return }
    let previous = !runs.isEmpty
    var blocks = [NSRange]()
    let markers = enabled ? ChatLineMarker.parse(storage.string, codeLine: { blocks.append($0) }).filter {
      isEditable || storage.attribute(.backgroundColor, at: $0.prefix.location, effectiveRange: nil) == nil
    } : []
    runs = ChatLineMarker.drawingRuns(markers, in: storage.string as NSString)
    markerColor = color
    guard previous || !markers.isEmpty || inputFont != nil else { return }
    let all = NSRange(location: 0, length: storage.length)
    manager.removeTemporaryAttribute(.foregroundColor, forCharacterRange: all)
    storage.beginEditing()
    if let inputFont {
      let base: [NSAttributedString.Key: Any] = [.font: inputFont, .foregroundColor: color]
      storage.setAttributes(base, range: all)
      ChatFormatting.apply(to: storage, font: inputFont, color: color, blocks: blocks, editing: true)
      typingAttributes = base
    }
    for marker in markers {
      let index = marker.prefix.location
      guard let font = storage.attribute(.font, at: index, effectiveRange: nil) as? NSFont else { continue }
      let base = storage.attribute(.paragraphStyle, at: index, effectiveRange: nil) as? NSParagraphStyle
      let style = base?.mutableCopy() as? NSMutableParagraphStyle ?? NSMutableParagraphStyle()
      let leading = NSRange(location: marker.line.location, length: NSMaxRange(marker.prefix) - marker.line.location)
      let prefix = (storage.string as NSString).substring(with: leading)
      let width = (prefix as NSString).size(withAttributes: [.font: font]).width
      style.headIndent = width
      storage.addAttribute(.paragraphStyle, value: style, range: marker.line)
    }
    storage.endEditing()
    for marker in markers where marker.number == nil {
      manager.addTemporaryAttribute(.foregroundColor, value: NSColor.clear,
        forCharacterRange: NSRange(location: marker.prefix.location, length: 1))
    }
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    super.draw(dirtyRect)
    guard !runs.isEmpty, let manager = layoutManager, let container = textContainer else { return }
    let origin = textContainerOrigin
    let visible = manager.glyphRange(forBoundingRect: dirtyRect.offsetBy(dx: -origin.x, dy: -origin.y), in: container)
    guard visible.length > 0 else { return }
    let characters = manager.characterRange(forGlyphRange: visible, actualGlyphRange: nil)
    for (marker, range) in runs where NSIntersectionRange(characters, range).length > 0 {
      guard NSMaxRange(range) <= (textStorage?.length ?? 0) else { continue }
      let glyph = manager.glyphIndexForCharacter(at: marker.prefix.location)
      let fragment = manager.lineFragmentUsedRect(forGlyphAt: glyph, effectiveRange: nil)
      guard !fragment.isEmpty else { continue }
      let x = origin.x + fragment.minX + manager.location(forGlyphAt: glyph).x + 3
      if marker.quote {
        let glyphs = manager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
        let rect = manager.boundingRect(forGlyphRange: glyphs, in: container)
        markerColor.withAlphaComponent(0.55).setFill()
        NSBezierPath(roundedRect: NSRect(x: x - 1.5, y: origin.y + rect.minY + 1,
          width: 3, height: max(1, rect.height - 2)), xRadius: 1.5, yRadius: 1.5).fill()
      } else {
        markerColor.setFill()
        NSBezierPath(ovalIn: NSRect(x: x - 2.3, y: origin.y + fragment.midY - 2.3,
          width: 4.6, height: 4.6)).fill()
      }
    }
  }
}
