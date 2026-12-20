import AppKit
import Testing

@testable import Manta

@MainActor
struct QuotableTextTests {
  @Test func quotesTheExactSelectedJapaneseAndEmoji() {
    let text = "先頭\n太字と🙆🏽‍♀️を含む\n 次の行\n末尾"
    let expected = "🙆🏽‍♀️を含む\n 次の行"
    let rendered = QuotableText.attributedText(
      text, style: .plain, display: DisplayPreferences())
    let selection = (rendered.string as NSString).range(of: expected)
    #expect(
      QuotableText.excerpt(
        in: rendered.string, selection: selection, visibleLength: rendered.length) == expected)
  }

  @Test func clippedTextExcludesHiddenCharactersAndIgnoresWhitespace() {
    let text = "見える箇所\n  続きは非表示"
    let visible = ("見える箇所\n" as NSString).length
    let length = (text as NSString).length
    let selection = NSRange(location: 2, length: length - 2)
    #expect(QuotableText.excerpt(in: text, selection: selection, visibleLength: visible) == "る箇所\n")
    #expect(
      QuotableText.excerpt(
        in: text, selection: NSRange(location: visible, length: 3), visibleLength: visible) == nil)
    #expect(
      QuotableText.excerpt(
        in: text, selection: NSRange(location: visible, length: 2), visibleLength: length) == nil)
    #expect(
      QuotableText.excerpt(
        in: text, selection: NSRange(location: 0, length: 0), visibleLength: length) == nil)
  }

  @Test func quotesRenderedMarkdownAndPreservesOnlyWebLinks() throws {
    let text =
      "**見出し** `npm test` [参照](https://example.com) [ローカル](file:///tmp/test) "
      + "[アプリ](manta://run)"
    let rendered = QuotableText.attributedText(
      text, style: .body, display: DisplayPreferences())
    #expect(rendered.string == "見出し npm test 参照 ローカル アプリ")
    let selection = (rendered.string as NSString).range(of: "npm test 参照")
    #expect(
      QuotableText.excerpt(
        in: rendered.string, selection: selection, visibleLength: rendered.length) == "npm test 参照")
    let bold = try #require(rendered.attribute(.font, at: 0, effectiveRange: nil) as? NSFont)
    #expect(NSFontManager.shared.traits(of: bold).contains(.boldFontMask))
    let mono = try #require(
      rendered.attribute(.font, at: selection.location, effectiveRange: nil) as? NSFont)
    #expect(mono.isFixedPitch)
    var links: [String] = []
    rendered.enumerateAttribute(.link, in: NSRange(location: 0, length: rendered.length)) {
      value, _, _ in
      if let url = value as? URL { links.append(url.absoluteString) }
    }
    #expect(links == ["https://example.com"])
  }

  @Test func readOnlyViewWrapsAtTheAvailableWidthAndLimitsCollapsedLines() {
    let text = Array(repeating: "本文の読める範囲だけを引用します。", count: 20).joined(separator: "\n")
    let view = QuoteTextView()
    let settings = DisplayPreferences()
    view.update(text: text, style: .plain, display: settings, lineLimit: nil)
    #expect(view.isSelectable)
    #expect(!view.isEditable)
    #expect(view.string == text)
    let wide = view.fittingSize(width: 600)
    let narrow = view.fittingSize(width: 150)
    #expect(wide.width > 150)
    #expect(narrow.width <= 150)
    #expect(narrow.height > wide.height)
    view.update(text: text, style: .plain, display: settings, lineLimit: 2)
    let folded = view.fittingSize(width: 150)
    #expect(folded.height < narrow.height)
    #expect(folded.height > 0)
    view.setSelectedRange(NSRange(location: 0, length: (text as NSString).length))
    let excerpt = view.selectedExcerpt ?? ""
    #expect(excerpt.hasPrefix("本文の読める範囲"))
    #expect(excerpt.count < text.count)

    view.update(text: "短文", style: .plain, display: settings, lineLimit: nil)
    let short = view.fittingSize(width: 600)
    #expect(short.width < 150)
    #expect(short.height > 0)
  }

  @Test func codeRetainsSpacingAndHasNaturalWidthForHorizontalScrolling() {
    let code = Array(repeating: "    printf(\"  値  \")  ", count: 7).joined()
    let view = QuoteTextView()
    view.update(text: code, style: .code, display: DisplayPreferences(), lineLimit: nil)
    #expect(view.string == code)
    #expect(view.fittingSize(width: nil).width > 600)
    let selection = (view.string as NSString).range(of: "\"  値  \"")
    #expect(
      QuotableText.excerpt(
        in: view.string, selection: selection, visibleLength: (code as NSString).length)
        == "\"  値  \"")
  }
}
