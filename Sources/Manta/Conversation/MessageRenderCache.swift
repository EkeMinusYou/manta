import SwiftUI

extension EnvironmentValues {
  @Entry var messageRenderCache: MessageRenderCache?
}

// Keep only immutable display data. Replies, selection and attachment access stay with each view.
@MainActor
final class MessageRenderCache {
  private final class Parsed {
    let blocks: [MessageBody.Block]
    init(_ blocks: [MessageBody.Block]) { self.blocks = blocks }
  }

  private let parsed = NSCache<NSData, Parsed>()
  private let formatted = NSCache<NSData, NSAttributedString>()
  private var preferences: DisplayPreferences?

  init() {
    parsed.countLimit = 256
    parsed.totalCostLimit = 2 * 1024 * 1024
    formatted.countLimit = 768
    formatted.totalCostLimit = 6 * 1024 * 1024
  }

  // Canonically equivalent strings can have different UTF-16 selection offsets.
  private func key(_ text: String, mode: UInt8) -> NSData {
    var data = Data(capacity: text.utf8.count + 1)
    data.append(mode)
    data.append(contentsOf: text.utf8)
    return data as NSData
  }

  func blocks(_ text: String, preserveProse: Bool = false, showsImages: Bool) -> [MessageBody.Block] {
    let id = key(text, mode: (preserveProse ? 1 : 0) | (showsImages ? 2 : 0))
    if let value = parsed.object(forKey: id) { return value.blocks }
    let value = MessageBody.blocks(text, preserveProse: preserveProse, showsImages: showsImages)
    parsed.setObject(Parsed(value), forKey: id, cost: 2 * id.length + 64 * value.count)
    return value
  }

  func attributedText(_ text: String, style: QuotableText.Style, display: DisplayPreferences)
    -> NSAttributedString
  {
    guard style == .body || style == .prose || style == .heading else {
      return QuotableText.attributedText(text, style: style, display: display)
    }
    if preferences != display {
      formatted.removeAllObjects()
      preferences = display
    }
    let id = key(text, mode: style == .heading ? 1 : (style == .prose ? 2 : 0))
    if let value = formatted.object(forKey: id) { return value }
    let value = NSAttributedString(attributedString: QuotableText.attributedText(text, style: style, display: display))
    formatted.setObject(value, forKey: id, cost: id.length + 8 * value.length + 512)
    return value
  }
}
