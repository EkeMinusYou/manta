import AppKit
import Testing

@testable import Manta

struct ConversationInputTests {
  @Test func controlVPastesOnlyOutsideComposition() {
    #expect(isChatPasteShortcut("v", modifiers: .control, isComposing: false))
    #expect(isChatPasteShortcut("V", modifiers: [.control, .capsLock], isComposing: false))
    #expect(!isChatPasteShortcut("v", modifiers: .control, isComposing: true))
    #expect(!isChatPasteShortcut("c", modifiers: .control, isComposing: false))
    let others: [NSEvent.ModifierFlags] = [[], .command, [.control, .shift], [.control, .option],
                                         [.control, .command], [.control, .function]]
    for flags in others {
      #expect(!isChatPasteShortcut("v", modifiers: flags, isComposing: false))
    }
  }

  @Test func returnShortcuts() {
    #expect(ConversationReturnAction(modifiers: [], isComposing: false, isRepeat: false)
      == .send(interrupt: false))
    #expect(ConversationReturnAction(modifiers: .command, isComposing: false, isRepeat: false)
      == .send(interrupt: true))
    #expect(ConversationReturnAction(modifiers: .shift, isComposing: false, isRepeat: false)
      == .newline)
  }

  @Test(arguments: [[], [.command], [.shift]] as [NSEvent.ModifierFlags])
  func markedTextKeepsReturnInTheInputMethod(modifiers: NSEvent.ModifierFlags) {
    #expect(ConversationReturnAction(modifiers: modifiers, isComposing: true, isRepeat: false) == nil)
  }

  @Test func heldReturnDoesNotSendAfterCompositionCommits() {
    #expect(ConversationReturnAction(modifiers: [], isComposing: false, isRepeat: true) == .ignore)
    #expect(ConversationReturnAction(modifiers: .command, isComposing: false, isRepeat: true) == .ignore)
  }
}

extension ConversationInputTests {
  @Test func markersRespectCodeAndLiteralText() {
    let text = "a > b\n-1\n--flag\n>file\n    - code\n```sh\n- example\n> result\n```\n> 引用\n- 一覧\n>　全角"
    let lines = ChatLineMarker.parse(text)
    #expect(lines.map(\.quote) == [true, false, true])
    #expect(lines.map { (text as NSString).substring(with: $0.line) } == ["> 引用", "- 一覧", ">　全角"])
  }

  @Test func newlineUsesUTF16OffsetsAndOnlyContinuesInsideTheLine() throws {
    let text = "前の行🍏\n  - 確認😀次の作業\n通常の文章" as NSString
    let line = try #require(ChatLineMarker.parse(text as String).first)
    let caret = text.range(of: "次の作業").location
    let edit = try #require(line.newline(in: text, at: caret))
    #expect(text.replacingCharacters(in: edit.range, with: edit.text)
            == "前の行🍏\n  - 確認😀\n  - 次の作業\n通常の文章")
    #expect(line.newline(in: text, at: text.length) == nil)
    #expect(line.newline(in: text, at: line.prefix.location) == nil)
  }

  @MainActor @Test func continuesAndEndsFormattedInput() throws {
    for prefix in ["- ", "> ", ">　"] {
      let input = ConversationTextView(usingTextLayoutManager: false)
      input.isRichText = false
      input.font = .systemFont(ofSize: 15)
      input.string = prefix + "確認😀"
      input.setSelectedRange(NSRange(location: input.string.utf16.count, length: 0))
      input.refreshMarkers()
      let original = input.string
      input.insertChatNewline()
      input.refreshMarkers()
      #expect(input.string == original + "\n" + prefix)
      input.insertChatNewline()
      input.refreshMarkers()
      #expect(input.string == original + "\n")
      input.insertText("通常の文章", replacementRange: input.selectedRange())
      input.refreshMarkers()
      #expect(input.string == original + "\n通常の文章")
      let text = try #require(input.textStorage)
      let style = text.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as? NSParagraphStyle
      #expect((style?.headIndent ?? 0) > 0)
      let normal = text.attribute(.paragraphStyle, at: text.length - 1, effectiveRange: nil) as? NSParagraphStyle
      #expect((normal?.headIndent ?? 0) == 0)
    }
  }
}

extension ConversationInputTests {
  @Test func consecutiveQuotesShareOneBarOnlyAcrossAdjacentLines() {
    for newline in ["\n", "\r\n"] {
      let text = ["> 一行目🍏", "> 二行目", "> ", "> 続き", "", "> 別の引用", "- 項目", "> 最後"]
        .joined(separator: newline)
      let runs = ChatLineMarker.drawingRuns(ChatLineMarker.parse(text), in: text as NSString)
      let spans = runs.map { (text as NSString).substring(with: $0.range) }
      #expect(spans == [["> 一行目🍏", "> 二行目", "> ", "> 続き"].joined(separator: newline),
                        "> 別の引用", "- 項目", "> 最後"])
    }
  }

  @MainActor @Test func backspaceRemovesWholeMarkerWithoutDeletingBodyOrPreviousLine() {
    for prefix in ["> ", ">　", "- ", "* ", "10. "] {
      let input = ConversationTextView(usingTextLayoutManager: false)
      input.isRichText = false
      input.font = .systemFont(ofSize: 16)
      let previous = "> 一行目🍏\n"
      for body in ["", "本文"] {
        input.string = previous + prefix + body
        input.refreshMarkers()
        input.setSelectedRange(NSRange(location: (previous + prefix).utf16.count, length: 0))
        input.deleteBackward(nil)
        input.refreshMarkers()
        #expect(input.string == previous + body)
        #expect(input.selectedRange() == NSRange(location: previous.utf16.count, length: 0))
      }
    }
  }

  @MainActor @Test func backspaceKeepsNormalDeletionInsideBodyAndCode() {
    let input = ConversationTextView(usingTextLayoutManager: false)
    input.isRichText = false
    for (text, expected) in [("> 本文", "> 本"), ("~~~\n> ", "~~~\n>"), ("値 > ", "値 >")] {
      input.string = text
      input.setSelectedRange(NSRange(location: text.utf16.count, length: 0))
      input.deleteBackward(nil)
      #expect(input.string == expected)
    }
    input.string = "> 本文"
    input.setSelectedRange(NSRange(location: 2, length: 2))
    input.deleteBackward(nil)
    #expect(input.string == "> ")
  }
}
