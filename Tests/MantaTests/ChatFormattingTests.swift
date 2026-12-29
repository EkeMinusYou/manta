import AppKit
import Testing
@testable import Manta

@MainActor
struct ChatFormattingTests {
  private func editor(_ text: String) -> ConversationTextView {
    let input = ConversationTextView(usingTextLayoutManager: false)
    input.isRichText = false
    input.font = .systemFont(ofSize: 16)
    input.baseFont = input.font
    input.string = text
    input.setSelectedRange(NSRange(location: text.utf16.count, length: 0))
    input.refreshMarkers()
    return input
  }

  @Test func draftAndSentStylesKeepSourceOffsetsAndProtectCode() throws {
    let raw = "🍏 *重要* **太字** _斜体_ ~旧~ ~~完了~~ <u>下線</u> [資料](https://example.com) `*原文*`"
    let input = editor(raw)
    #expect(input.string == raw)
    let edited = try #require(input.textStorage)
    let sent = QuotableText.attributedText(raw, style: .sent, display: DisplayPreferences())
    #expect(sent.string == "🍏 重要 太字 斜体 旧 完了 下線 資料 *原文*")
    for result in [edited, sent] {
      func attribute(_ key: NSAttributedString.Key, _ word: String) -> Any? {
        result.attribute(key, at: (result.string as NSString).range(of: word).location, effectiveRange: nil)
      }
      for word in ["重要", "太字"] {
        let font = try #require(attribute(.font, word) as? NSFont)
        let weight = NSFontManager.shared.weight(of: font)
        let stroke = attribute(.strokeWidth, word) as? Double ?? 0
        #expect(NSFontManager.shared.traits(of: font).contains(.boldFontMask) || weight >= 8 || stroke < 0)
      }
      let italic = try #require(attribute(.font, "斜体") as? NSFont)
      #expect(NSFontManager.shared.traits(of: italic).contains(.italicFontMask) || attribute(.obliqueness, "斜体") != nil)
      #expect(attribute(.strikethroughStyle, "旧") != nil)
      #expect(attribute(.strikethroughStyle, "完了") != nil)
      #expect(attribute(.underlineStyle, "下線") != nil)
      #expect(attribute(.underlineStyle, "資料") != nil)
      #expect(attribute(.backgroundColor, "原文") != nil)
    }
    let link = sent.attribute(.link, at: (sent.string as NSString).range(of: "資料").location, effectiveRange: nil)
    #expect((link as? URL)?.host == "example.com")
  }

  @Test func numberedLinesContinueAndStop() {
    let input = editor("前文🍎\n9. テスト")
    input.insertChatNewline()
    #expect(input.string == "前文🍎\n9. テスト\n10. ")
    input.insertChatNewline()
    #expect(input.string == "前文🍎\n9. テスト\n")
    #expect(ChatLineMarker.parse("1.23\n12:34\n```\n1. そのまま\n```").isEmpty)
  }

  @Test func ignoresFencesEscapesAndUnfinishedDelimiters() throws {
    let raw = "```swift\n- *literal* ~code~\n1. _test_\n```\n- *bold*"
    let input = editor(raw)
    let storage = try #require(input.textStorage)
    let code = (raw as NSString).range(of: "literal").location
    #expect(storage.attribute(.backgroundColor, at: code, effectiveRange: nil) != nil)
    #expect(storage.attribute(.strikethroughStyle, at: (raw as NSString).range(of: "code").location, effectiveRange: nil) == nil)
    #expect(ChatLineMarker.parse(raw).count == 1)
    for literal in ["**未完", "snake_case_file", "2 * 3 * 4", "\\*literal*", "[x](file:///x)", "`未完"] {
      #expect(QuotableText.attributedText(literal, style: .sent, display: DisplayPreferences()).string == literal)
    }
  }

  @Test func shortcutsToggleSelectedTextWithoutChangingSurroundingEmoji() {
    let input = editor("🍣確認しました")
    let selected = (input.string as NSString).range(of: "確認")
    input.setSelectedRange(selected)
    #expect(input.applyShortcut("b", modifiers: .command))
    #expect(input.string == "🍣**確認**しました")
    #expect(input.applyShortcut("b", modifiers: .command))
    #expect(input.string == "🍣確認しました")
    #expect(input.selectedRange() == selected)
    let lines = editor("確認\n報告\n次の行")
    lines.setSelectedRange(NSRange(location: 0, length: 5))
    #expect(lines.applyShortcut("7", modifiers: [.command, .shift]))
    #expect(lines.string == "1. 確認\n2. 報告\n次の行")
    #expect(lines.applyShortcut("7", modifiers: [.command, .shift]))
    #expect(lines.string == "確認\n報告\n次の行")
  }

  @Test func typingDoesNotLeakFormattingIntoFollowingWords() throws {
    let input = editor("")
    let text = "🍣 _確認_ と ~旧版~、`code` 完了"
    for character in text {
      input.insertText(String(character), replacementRange: input.selectedRange())
      input.refreshMarkers()
      #expect(input.selectedRange().location == input.string.utf16.count)
    }
    #expect(input.string == text)
    let storage = try #require(input.textStorage)
    let italic = (text as NSString).range(of: "確認").location
    #expect(storage.attribute(.obliqueness, at: italic, effectiveRange: nil) != nil)
    for key in [NSAttributedString.Key.backgroundColor, .strikethroughStyle, .obliqueness] {
      #expect(storage.attribute(key, at: storage.length - 1, effectiveRange: nil) == nil)
    }
  }

  @Test func selectionShortcutsPreserveContent() {
    let cases: [(String, NSEvent.ModifierFlags, String)] = [
      ("i", .command, "_原文_"), ("u", .command, "<u>原文</u>"),
      ("x", [.command, .shift], "~~原文~~"), ("c", [.command, .shift], "`原文`"),
      ("c", [.command, .option, .shift], "```\n原文\n```"),
      ("8", [.command, .shift], "- 原文"), ("9", [.command, .shift], "> 原文"),
      ("u", [.command, .shift], "[原文](https://)"),
    ]
    for (key, flags, expected) in cases {
      let input = editor("原文")
      #expect(!input.applyShortcut(key, modifiers: flags))
      input.setSelectedRange(NSRange(location: 0, length: 2))
      #expect(input.applyShortcut(key, modifiers: flags))
      #expect(input.string == expected)
      let selection = (input.string as NSString).substring(with: input.selectedRange())
      if expected.hasPrefix("[") { #expect(selection == "https://") }
      else { #expect(selection.contains("原文")) }
    }
  }
}

extension ChatFormattingTests {
  @Test func convertingListsReplacesPrefixesAndTogglesPartialSelections() {
    let input = editor("3. 前半\n4. 後半")
    input.setSelectedRange(NSRange(location: 0, length: input.string.utf16.count))
    #expect(input.applyShortcut("8", modifiers: [.command, .shift]))
    #expect(input.string == "- 前半\n- 後半")
    #expect(input.applyShortcut("9", modifiers: [.command, .shift]))
    #expect(input.string == "> 前半\n> 後半")
    #expect(input.applyShortcut("9", modifiers: [.command, .shift]))
    #expect(input.string == "前半\n後半")
  }

  @Test func splittingNumberedLinesRenumbersOnlyFollowingSequentialItems() {
    let input = editor("8. 前半後半\n9. 続き🍣\n10. 末尾\n20. 別の番号")
    input.setSelectedRange(NSRange(location: 5, length: 0))
    input.insertChatNewline()
    #expect(input.string == "8. 前半\n9. 後半\n10. 続き🍣\n11. 末尾\n20. 別の番号")
    #expect(input.selectedRange() == NSRange(location: 9, length: 0))
  }

  @Test func sendingOmitsUnfinishedTrailingMarkersButKeepsLiteralCode() {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let id = store.selected
    store.turns[id] = Turn(botID: id, jobID: nil, scheduled: nil)
    for text in ["> 引用\n> ", "- 項目\n- ", "1. 先頭\n2. "] {
      store.draft = text
      store.send(queue: true)
      #expect(store.outbox[id]?.last?.text == String(text.prefix { !$0.isNewline }))
    }
    store.draft = "> "
    store.send(queue: true)
    #expect(store.outbox[id]?.count == 3)
    store.draft = "~~~\n> \n~~~"
    store.send(queue: true)
    #expect(store.outbox[id]?.last?.text == "~~~\n> \n~~~")
  }

  @Test func pastedCRLFAndEmptyLinesSurviveStyleChanges() {
    let original = "先頭\r\n\r\n末尾🍣\r\n次"
    let input = editor(original)
    input.setSelectedRange(NSRange(location: 0, length: (original as NSString).range(of: "次").location))
    #expect(input.applyShortcut("9", modifiers: [.command, .shift]))
    #expect(input.string == "> 先頭\r\n> \r\n> 末尾🍣\r\n次")
    #expect(input.applyShortcut("9", modifiers: [.command, .shift]))
    #expect(input.string == original)
  }
}
