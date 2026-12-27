import Foundation
import Testing

@testable import Manta

@MainActor
struct ConversationTests {
  @Test func creationAndDraftsStayWithTheirBot() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    let main = try #require(store.mainBot)
    #expect(store.selected == main.id)
    let personal = Account(provider: .codex, name: "personal")
    let work = Account(provider: .codex, name: "work")
    store.addAccount(personal)
    store.addAccount(work)
    store.openSettings(.bot)
    #expect(store.showsSettings)
    #expect(store.settingsPage == .bot)
    store.showsSettings = false
    store.sheet = .newBot
    store.addBot("未登録", accountID: "codex/missing")
    #expect(store.bots == [main])
    #expect(store.sheet == .newBot)
    store.error = nil
    store.addBot("アイ", accountID: personal.id)
    let first = try #require(store.bot)
    #expect(first.allowed == [personal.id])
    #expect(first.main.accountID == personal.id)
    #expect(store.sheet == nil)
    store.draft = "共有しない下書き"
    try store.record(first.id, "assistant", "来週の予定を見直しましょう。")
    let original = try #require(store.messages.first)
    store.replyTo(original, selection: "来週の予定")
    store.addBot("ミナ", accountID: work.id)
    let second = try #require(store.bot)
    #expect(second.allowed == [work.id])
    #expect(store.draft.isEmpty)
    store.replyTo(original)
    #expect(store.reply == nil)
    store.selected = first.id
    #expect(store.draft == "共有しない下書き")
    #expect(store.reply?.id == original.id)
    #expect(store.reply?.excerpt == "来週の予定")
    store.selected = second.id
    #expect(store.draft.isEmpty)
    #expect(store.reply == nil)
    let saved = try Library.load(home)
    #expect(saved.bots == [main, first, second])
    #expect(saved.mainBotID == main.id)
  }

  @Test func replyKeepsItsSourceAndOnlySendsTheSelectedExcerpt() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, executable: { _ in nil })
    store.addBot("ミナ")
    let bot = try #require(store.bot)
    let history = try store.history(bot.id)
    let excerpt = "  金曜 🗓️\n午前九時"
    try store.record(bot.id, "assistant", "報告は" + excerpt + "にします。")
    let original = try #require(store.messages.first)
    store.replyTo(original)
    #expect(store.reply?.excerpt == original.text)
    store.replyTo(original, selection: excerpt)
    store.draft = "この時間でお願い"
    store.send()
    #expect(store.error != nil)
    #expect(store.draft == "この時間でお願い")
    #expect(store.reply?.excerpt == excerpt)
    let reply = try #require(store.reply)
    let id = try store.record(bot.id, "user", store.draft, source: reply.id, quote: reply.excerpt)
    var turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    turn.reply = reply
    turn.requestID = id
    turn.request = store.draft
    let prompt = try turn.prompt(bot: bot, history: history, projects: [], context: "")
    #expect(prompt.contains("Quoted assistant message [\(original.id)]"))
    #expect(prompt.contains(excerpt))
    #expect(!prompt.contains(original.text))
    #expect(prompt.hasSuffix("Current request:\nこの時間でお願い"))

    let afterRestart = try History(folder: store.folder(bot.id))
    let saved = try #require(try afterRestart.search("この時間").first)
    #expect(saved.sourceID == original.id)
    #expect(saved.quote == excerpt)
    #expect(saved.text == store.draft)
    #expect(try afterRestart.surrounding(original.id).last?.id == id)
    var duplicate = saved
    duplicate.quote = "書き換え不可"
    try afterRestart.append(duplicate)
    #expect(try afterRestart.recent(limit: 1).first?.quote == excerpt)
    let other = try History(folder: home.appendingPathComponent("other"))
    #expect(throws: HistoryError.self) { try other.append(saved) }
    #expect(try other.recent(limit: 1).isEmpty)
  }

  @Test func missingExecutableKeepsTheSelectedHistoryAndDoesNotRecordAnUnsentReply() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let account = Account(provider: .codex, name: "personal")
    store.addAccount(account)
    store.addBot("ミナ", accountID: account.id)
    let original = try store.record(store.selected, "assistant", "先に確認しますか？")
    #expect(store.reveal(original))
    store.replyTo(try #require(store.messages.first))
    store.draft = "先にお願いします"
    store.send()
    store.send()
    #expect(store.sourceMessageID == original)
    #expect(store.reply?.id == original)
    #expect(store.draft == "先にお願いします")
    #expect(store.error?.contains("CLI") == true)
    #expect(try store.search("先にお願いします").isEmpty)
    #expect(!store.busy)
    let destination = root.appendingPathComponent("project")
    try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
    let project = Project(folder: destination)
    var bot = try #require(store.bot)
    bot.projectIDs = [project.id]
    #expect(store.saveBot(bot, adding: [project]))
    #expect(!store.requestWork("新規タスク", projectIDs: [project.id]))
    #expect(try store.search("新規タスク").isEmpty)
    #expect(store.jobs.isEmpty && store.sourceMessageID == original)
  }

  @Test func creatingABotInSettingsLeavesTheOpenConversationInPlace() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, executable: { _ in nil })
    let conversation = try #require(store.addBot("作業中の Bot")).id
    store.openSettings()
    #expect(store.bot?.name == "作業中の Bot")
    #expect(store.selected == conversation)
    #expect(store.settingsBotID == conversation)
    store.draft = "送信前の会話"
    store.openSettings(.bot, tab: .projects)
    #expect(store.settingsBotID == conversation)
    #expect(store.settingsBotTab == .projects)

    store.sheet = .newBot
    store.addBot("新しい Bot")
    let created = try #require(store.bots.last)
    #expect(created.name == "新しい Bot")
    #expect(store.selected == conversation)
    #expect(store.draft == "送信前の会話")
    #expect(store.showsSettings && store.sheet == nil)
    #expect(store.settingsBotID == created.id)
    #expect(store.settingsPage == .bot && store.settingsBotTab == .basics)
  }

  @Test func historyNavigationRestoresMessagesPostedWhileReadingASource() async throws {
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
    await store.loadMore()
    #expect(!store.hasEarlier)
    #expect(store.messages.first?.id == source)
    store.reveal(source)
    try store.record(store.selected, "system", "Web の検証が完了")
    #expect(store.messages.count == 25)
    #expect(store.sourceMessageID == source)
    #expect(!store.hasEarlier && store.hasLater)
    await store.loadLater()
    #expect(store.messages.count == 82)
    #expect(store.messages.last?.text == "Web の検証が完了")
    #expect(store.sourceMessageID == source)
    #expect(!store.hasLater)
    store.restoreRecent()
    #expect(store.messages.last?.text == "Web の検証が完了")
    #expect(store.sourceMessageID == nil)
  }

  @Test func pagingFromAnOldResultDoesNotDropOrDuplicateMessages() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    store.addBot("試験")
    let history = try store.history(store.selected)
    let date = Date(timeIntervalSince1970: 1_765_840_000)
    let entries = (0..<407).map { Message(date: date, role: "user", text: "発言 \($0)") }
    try history.transaction {
      for entry in entries { try history.append(entry) }
    }
    store.restoreRecent()
    for _ in 0..<6 { await store.loadMore() }
    #expect(store.messages == entries)
    #expect(!store.hasEarlier && !store.hasLater)
    var listing = try TimelineIndex(scope: .requests(date), history: history)
    for _ in 0..<3 { try listing.loadNext(history: history) }
    #expect(listing.entries.count == 240)
    #expect(listing.hasMore)
    #expect(store.reveal(entries[215].id, from: listing))
    #expect(store.historyIndex?.selectedID == entries[215].id)
    #expect(store.historyIndex?.scope == .requests(date))
    #expect(store.messages == Array(entries[191...239]))
    #expect(store.hasEarlier && store.hasLater)
    for _ in 0..<3 {
      await store.loadMore()
      await store.loadLater()
    }
    #expect(!store.hasEarlier && !store.hasLater)
    #expect(store.messages == entries)
    #expect(store.sourceMessageID == entries[215].id)
    try store.record(store.selected, "assistant", "最後の発言")
    #expect(store.hasLater)
    await store.loadLater()
    #expect(store.messages.count == 408)
    #expect(!store.hasLater)
    let search = try TimelineIndex(scope: .search("発言"), history: history)
    #expect(search.entries.count == 60 && search.hasMore)
    let hit = try #require(search.entries.first?.id)
    #expect(store.reveal(hit, from: search))
    #expect(store.historyIndex?.scope == .search("発言"))
    #expect(store.historyIndex?.selectedID == hit)
    let firstJump = store.historyJump
    #expect(store.reveal(hit, from: search))
    #expect(store.historyJump != firstJump)
    store.addBot("別の Bot")
    #expect(store.messages.isEmpty)
    #expect(store.historyIndex == nil)
    #expect(!store.hasEarlier && !store.hasLater && store.sourceMessageID == nil)
  }

  @Test func answeringAnExpiredPromptCannotGrantAnotherRequest() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root)
    let account = Account(provider: .codex, name: "work")
    store.addAccount(account)
    let bot = try #require(store.addBot("ミナ", accountID: account.id))
    let turn = Turn(botID: bot.id, jobID: nil, scheduled: nil, choice: bot.main)
    store.turns[bot.id] = turn
    var firstGranted = false
    store.receive(.approval("API", ["許可"], { firstGranted = $0 == 0 }), key: bot.id, nonce: turn.nonce)
    store.receive(.approval("Web", ["許可"], { _ in }), key: bot.id, nonce: turn.nonce)
    let first = try #require(store.pending.first)
    let other = try #require(store.pending.last)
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
