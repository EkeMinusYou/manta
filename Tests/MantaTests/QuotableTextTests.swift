import AppKit
import Testing

@testable import Manta

@MainActor
struct QuotableTextTests {
  @Test func quotesTheExactSelectedJapaneseAndEmoji() {
    let text = "先頭\n太字と🙆🏽‍♀️を含む\n 次の行\n末尾"
    let expected = "🙆🏽‍♀️を含む\n 次の行"
    let rendered = QuotableText.attributedText(
      text, style: .sent, display: DisplayPreferences())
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
    view.update(text: text, style: .sent, display: settings, lineLimit: nil)
    #expect(view.isSelectable)
    #expect(!view.isEditable)
    #expect(view.string == text)
    let wide = view.fittingSize(width: 600)
    let narrow = view.fittingSize(width: 150)
    #expect(wide.width > 150)
    #expect(narrow.width <= 150)
    #expect(narrow.height > wide.height)
    view.update(text: text, style: .sent, display: settings, lineLimit: 2)
    let folded = view.fittingSize(width: 150)
    #expect(folded.height < narrow.height)
    #expect(folded.height > 0)
    view.setSelectedRange(NSRange(location: 0, length: (text as NSString).length))
    let excerpt = view.selectedExcerpt ?? ""
    #expect(excerpt.hasPrefix("本文の読める範囲"))
    #expect(excerpt.count < text.count)

    view.update(text: "短文", style: .sent, display: settings, lineLimit: nil)
    let short = view.fittingSize(width: 600)
    #expect(short.width < 150)
    #expect(short.height > 0)
  }

  @Test func inlineCodeHasItsOwnInkWithoutChangingTheQuotedText() throws {
    let original = "**原文** [例](https://example.com) `path/to/値`、`🍣`"
    let sent = QuotableText.attributedText(original, style: .sent, display: DisplayPreferences())
    #expect(sent.string == "**原文** [例](https://example.com) path/to/値、🍣")
    let response = QuotableText.attributedText(
      original, style: .body, display: DisplayPreferences())
    #expect(response.string == "原文 例 path/to/値、🍣")
    for text in [sent, response] {
      let token = (text.string as NSString).range(of: "path/to/値")
      let font = try #require(
        text.attribute(.font, at: token.location, effectiveRange: nil) as? NSFont)
      #expect(font.isFixedPitch)
      #expect(text.attribute(.backgroundColor, at: token.location, effectiveRange: nil) != nil)
      #expect(text.attribute(.backgroundColor, at: 0, effectiveRange: nil) == nil)
      #expect(
        QuotableText.excerpt(in: text.string, selection: token, visibleLength: text.length)
          == "path/to/値")
    }
    for raw in ["`unfinished", "cost = 1 * 2 ** 3", "`two\nlines`"] {
      #expect(
        QuotableText.attributedText(raw, style: .sent, display: DisplayPreferences()).string == raw)
    }
  }

  @Test func tokenColorsPreserveSelectionFontAndNaturalWidth() async throws {
    let view = QuoteTextView()
    let code = "let name = \"🌿 日 本\"\n// user\nprint(name)  "
    let target = (code as NSString).range(of: "🌿 日 本")
    var preferences = DisplayPreferences()
    view.update(text: code, style: .code, display: preferences, lineLimit: nil, language: "swift")
    let size = view.fittingSize(width: nil)
    view.setSelectedRange(target)
    await view.highlighting?.value
    let storage = try #require(view.textStorage)
    let keyword = try #require(
      storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor)
    let literal = try #require(
      storage.attribute(.foregroundColor, at: target.location, effectiveRange: nil) as? NSColor)
    #expect(keyword != literal)
    #expect(view.fittingSize(width: nil) == size)
    #expect(view.selectedRange() == target)
    #expect(view.selectedExcerpt == "🌿 日 本")
    #expect(view.string == code)
    preferences.codeSize = 19
    view.update(text: code, style: .code, display: preferences, lineLimit: nil, language: "swift")
    let font = try #require(storage.attribute(.font, at: 0, effectiveRange: nil) as? NSFont)
    #expect(font.pointSize == 19 && font.isFixedPitch)
    #expect(storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor == keyword)
    #expect(view.selectedRange() == target)
  }

  @Test func streamingPreservesCompletedTokensAndRevisesPartialOnes() async throws {
    let view = QuoteTextView()
    let preferences = DisplayPreferences()
    let start = "let n = 1\nlet"
    let storage = try #require(view.textStorage)
    view.update(text: start, style: .code, display: preferences, lineLimit: nil, language: "swift")
    await view.highlighting?.value
    let keyword = try #require(
      storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor)
    let last = storage.length - 3
    #expect(
      storage.attribute(.foregroundColor, at: last, effectiveRange: nil) as? NSColor == keyword)
    let complete = start + "ter = \"日本語\""
    view.update(
      text: complete, style: .code, display: preferences, lineLimit: nil, language: "swift")
    #expect(storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor == keyword)
    #expect(view.string == complete)
    await view.highlighting?.value
    #expect(
      storage.attribute(.foregroundColor, at: last, effectiveRange: nil) as? NSColor != keyword)
    #expect(storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor == keyword)
  }

  @Test func replacingAStreamingBlockCancelsPreviousColors() async throws {
    let view = QuoteTextView()
    let preferences = DisplayPreferences()
    let code = "let x = 42"
    view.update(text: code, style: .code, display: preferences, lineLimit: nil, language: "swift")
    let original = view.highlighting
    view.update(text: code, style: .code, display: preferences, lineLimit: nil, language: "text")
    await original?.value
    await view.highlighting?.value
    #expect(original?.isCancelled == true)
    let storage = try #require(view.textStorage)
    let plain = try #require(
      storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor)
    #expect(storage.attribute(.foregroundColor, at: 8, effectiveRange: nil) as? NSColor == plain)
    view.update(text: code, style: .code, display: preferences, lineLimit: nil, language: "swift")
    await view.highlighting?.value
    #expect(storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor != plain)
    view.update(text: "ok", style: .body, display: preferences, lineLimit: nil)
    #expect(view.string == "ok")
    #expect(storage.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor == plain)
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

extension QuotableTextTests {
  @Test func reportTypographyPreservesCodeAndAlignsWrappedItems() throws {
    let source = "•  **`~/src/studio`（26 GB）**＋ 作業領域（**2 GB**）\n  ◦  `outputs/` の内訳"
    let display = DisplayPreferences()
    let body = QuotableText.attributedText(source, style: .body, display: display)
    #expect(body.string == "•  ~/src/studio（26 GB）＋ 作業領域（2 GB）\n◦  outputs/ の内訳")
    let child = (body.string as NSString).range(of: "◦").location
    let top = try #require(body.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as? NSParagraphStyle)
    let sub = try #require(body.attribute(.paragraphStyle, at: child, effectiveRange: nil) as? NSParagraphStyle)
    #expect(top.headIndent > top.firstLineHeadIndent)
    #expect(sub.firstLineHeadIndent > top.firstLineHeadIndent)
    #expect(sub.headIndent > sub.firstLineHeadIndent)
    let title = QuotableText.attributedText("見出し", style: .heading, display: display)
    let font = try #require(title.attribute(.font, at: 0, effectiveRange: nil) as? NSFont)
    #expect(font.pointSize > CGFloat(display.fontSize))
    let code = QuotableText.attributedText("`**例**`", style: .body, display: display)
    #expect(code.string == "**例**")
    #expect(QuotableText.attributedText(source, style: .code, display: display).string == source)
  }

  @Test func groupsOnlyAdjacentAssistantUpdatesForTheSameRequest() {
    let first = Message(role: "assistant", text: "進行中", requestID: "a")
    let next = Message(role: "assistant", text: "完了", requestID: "a")
    #expect(next.continuesAnswer(after: first))
    #expect(!next.continuesAnswer(after: Message(role: "user", text: "質問", requestID: "a")))
    #expect(!next.continuesAnswer(after: Message(role: "assistant", text: "別件", requestID: "b")))
  }
}
