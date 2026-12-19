import Foundation
import Testing

@testable import Manta

@MainActor
struct ConversationTests {
  @Test func creationAndDraftsStayWithTheirBot() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    let personal = Account(provider: .codex, name: "personal")
    let work = Account(provider: .codex, name: "work")
    store.addAccount(personal)
    store.addAccount(work)
    store.openSettings(.bot)
    #expect(store.sheet == .settings)
    store.sheet = .newBot
    store.addBot("未登録", accountID: "codex/missing")
    #expect(store.bots.isEmpty)
    #expect(store.sheet == .newBot)
    store.error = nil
    store.addBot("アイ", accountID: personal.id)
    let first = try #require(store.bot)
    #expect(first.allowed == [personal.id])
    #expect(first.main.accountID == personal.id)
    #expect(store.sheet == nil)
    let folder = home.appendingPathComponent("demo")
    store.addProject(folder)
    store.selectedProjects = Set(store.projects.map(\.id))
    store.draft = "共有しない下書き"
    store.addBot("ミナ", accountID: work.id)
    let second = try #require(store.bot)
    #expect(second.allowed == [work.id])
    #expect(store.draft.isEmpty && store.selectedProjects.isEmpty)
    store.selected = first.id
    #expect(store.draft == "共有しない下書き")
    #expect(store.selectedProjects == Set(store.projects.map(\.id)))
    store.selected = second.id
    store.removeProject(try #require(store.projects.first))
    store.selected = first.id
    #expect(store.selectedProjects.isEmpty)
    #expect(try Library.load(home).bots == [first, second])
  }

  @Test func historyNavigationRestoresMessagesPostedWhileReadingASource() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root)
    store.addBot("試験")
    #expect(!store.hasEarlier)
    try store.record(store.selected, "user", "元の発言")
    let source = try #require(store.messages.first?.id)
    for i in 1...80 { try store.record(store.selected, "assistant", "発言 \(i)") }
    store.restoreRecent()
    #expect(store.hasEarlier)
    store.loadMore()
    #expect(!store.hasEarlier)
    #expect(store.messages.first?.id == source)
    store.reveal(source)
    try store.record(store.selected, "system", "Web の検証が完了")
    #expect(store.messages.count == 5)
    #expect(store.sourceMessageID == source)
    store.restoreRecent()
    #expect(store.messages.last?.text == "Web の検証が完了")
    #expect(store.sourceMessageID == nil)
  }

  @Test func answeringAnExpiredPromptCannotGrantAnotherRequest() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root)
    store.addBot("ミナ")
    var firstGranted = false
    let first = Approval(
      botID: store.selected, detail: "API", options: ["許可"], reply: { firstGranted = $0 == 0 })
    let other = Approval(botID: store.selected, detail: "Web", options: ["許可"], reply: { _ in })
    store.pending = [first, other]
    store.focusedApprovalID = other.id
    let shown = try #require(store.focusedApproval)
    store.answer(other, nil)
    #expect(store.focusedApproval?.id == first.id)
    store.answer(shown, 0)
    #expect(!firstGranted)
    #expect(store.approvals.count == 1)
    store.answer(first, 0)
    #expect(firstGranted)
  }

  @Test func searchSnippetsKeepTheMatchVisibleAndRespectLiteralQueries() {
    let report = Message(role: "system", text: "完了\n**テストに成功**。認証エラーを確認。")
    #expect(TimelineSearch.snippet(report, term: "エラー") == "完了 テストに成功。認証エラーを確認。")
    #expect(TimelineSearch.snippet(report, term: "**").contains("**テストに成功**"))
    let literal = Message(role: "user", text: "この **強調** は正しい？")
    #expect(TimelineSearch.snippet(literal, term: "強調") == literal.text)
    let link = Message(role: "assistant", text: "[変更点](https://example.org/summary)")
    #expect(TimelineSearch.snippet(link, term: "summary").contains("example.org/summary"))
    let long = Message(
      role: "assistant", text: String(repeating: "別の話題\n", count: 50) + "結論\n\n\nAPI の変更点")
    let excerpt = TimelineSearch.snippet(long, term: "api")
    #expect(excerpt.hasPrefix("…"))
    #expect(excerpt.hasSuffix("結論 API の変更点"))
    #expect(!excerpt.contains("\n"))
  }

  @Test func markdownLeavesCodeIntact() {
    let text = "## 結果\n- 成功\n\n```swift\nlet x = \"**test**\"\n\n// example\n```\n続き"
    #expect(
      MessageBody.blocks(text) == [
        .heading("結果"), .text("•  成功"), .code("swift", "let x = \"**test**\"\n\n// example"),
        .text("続き"),
      ])
  }
}
