import AppKit
import SwiftUI
import Testing
@testable import Manta

@MainActor
struct ConversationPerformanceTests {
  @Test func anchorPreservesPixelsAcrossPrependAndMeasurement() {
    let a = TranscriptGeometry.Key.message("a")
    let b = TranscriptGeometry.Key.message("b")
    let c = TranscriptGeometry.Key.message("c")
    let old = TranscriptGeometry(keys: [b, c], heights: [b: 110, c: 900], spacing: 12)
    let top = old.origins[1] + 279
    let added = TranscriptGeometry(keys: [a, b, c], heights: [b: 110, c: 900], spacing: 12)
    let moved = added.anchoredOffset(from: old, top: top)
    #expect(moved == added.origins[2] + 279)
    let measured = TranscriptGeometry(keys: [a, b, c], heights: [a: 850, b: 80, c: 900], spacing: 12)
    #expect(measured.anchoredOffset(from: added, top: moved) == measured.origins[2] + 279)
    #expect(measured.index(at: measured.origins[1]) == 1)
    #expect(measured.index(at: -10) == 0)
    #expect(measured.index(at: measured.height) == 2)
  }

  @Test func followWaitsForMomentumToEndAtTheBottom() {
    var follow = ConversationFollow()
    #expect(follow.followsChanges)
    follow.transition(to: .interacting, distance: 0)
    #expect(!follow.followsChanges)
    follow.transition(to: .decelerating, distance: 1)
    #expect(!follow.followsChanges)
    follow.transition(to: .idle, distance: 42)
    #expect(!follow.followsChanges)
    follow.transition(to: .interacting, distance: 42)
    follow.transition(to: .idle, distance: 1)
    #expect(follow.followsChanges)
  }

  @Test func groupedParagraphsPreserveStructuralBoundariesAndLists() throws {
    let blocks = MessageBody.blocks("最初\n\n次\n\n# 見出し\n\n本文\n\n```swift\nlet a = 1\n```")
    #expect(MessageBody.groupedProse(blocks) == [
      .text("最初\n\n次"), .heading("見出し"), .text("本文"), .code("swift", "let a = 1")
    ])
    let text = QuotableText.attributedText(
      "**最初**\n\n•  次\n•  最後", style: .prose, display: DisplayPreferences())
    #expect(text.string == "最初\n•  次\n•  最後")
    let style = try #require(text.attribute(.paragraphStyle, at: 3, effectiveRange: nil) as? NSParagraphStyle)
    #expect(style.headIndent > 0)
    #expect(style.paragraphSpacingBefore == 11)
  }

  @Test func fastSwitchKeepsNotesIsolatedAndPagesEveryMessage() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let owner = Store(home: root, executable: { _ in nil })
    let primary = owner.selected
    let other = try #require(owner.addBot("Other", open: false))
    try owner.history(primary).saveSoul("Primary")
    try owner.history(other.id).saveSoul("Other")
    for i in 0..<100 { try owner.record(other.id, "assistant", String(i)) }
    let mirror = Store(home: root, runtime: RuntimeSocket(root: root))
    mirror.reflect(RuntimeState(owner))
    mirror.openBotChat(other.id)
    mirror.openBotChat(primary)
    mirror.openBotChat(other.id)
    #expect(mirror.messages.count == 16)
    #expect(mirror.hasEarlier)
    let visible = mirror.messages
    await mirror.loadMore()
    #expect(mirror.messages.count == 36)
    #expect(Array(mirror.messages.suffix(visible.count)) == visible)
    for _ in 0..<4 { await mirror.loadMore() }
    #expect(!mirror.hasEarlier)
    #expect(mirror.messages.map(\.text) == (0..<100).map(String.init))
    for _ in 0..<100 where mirror.soul.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
    #expect(mirror.soul == "Other")
  }
}
