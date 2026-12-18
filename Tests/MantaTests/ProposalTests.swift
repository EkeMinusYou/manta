import Foundation
import Testing

@testable import Manta

@MainActor
struct ProposalTests {
  @Test func waitingProposalsSurviveConversationAndFinishTogether() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let account = Account(provider: .codex, name: "work")
    store.addAccount(account)
    store.addBot("ミナ")
    var bot = try #require(store.bot)
    bot.allowed = [account.id]
    bot.main = Choice(accountID: account.id)
    store.saveBot(bot)
    for path in ["web", "api"] { store.addProject(root.appendingPathComponent(path)) }
    let schedule = Automation(botID: bot.id, name: "会議", prompt: "進捗を集めて", startsAt: .distantPast)
    #expect(store.scheduler.save(schedule))
    store.scheduler.tick(
      bots: [bot],
      run: { id, scheduled, _ in
        var turn = Turn(botID: id, jobID: nil, scheduled: scheduled)
        turn.output = store.projects.map {
          turn.prefix + #"{"project":"\#($0.path)","task":"進捗を確認"}"#
        }.joined(separator: "\n")
        store.turns[id] = turn
        store.finish(id, failure: nil)
      }, upkeep: { _ in })
    #expect(store.approvals.count == 2)
    #expect(store.scheduler.runs.first?.finishedAt == nil)
    var other = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    other.output = "別件です。"
    store.turns[bot.id] = other
    store.finish(bot.id, failure: nil)
    #expect(store.approvals.count == 2)
    let first = try #require(store.approvals.first)
    store.answer(first, 1)
    #expect(store.scheduler.runs.first?.finishedAt == nil)
    store.answer(try #require(store.approvals.first), 1)
    #expect(store.scheduler.runs.first?.finishedAt != nil)
    #expect(store.scheduler.runs.first?.result?.contains("拒否") == true)
    #expect(store.jobs.isEmpty)
  }

  @Test func workerReportsReachAnExistingBotSession() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root)
    store.addBot("テスト")
    let bot = try #require(store.bot)
    try store.record(bot.id, "system", "manta-web · 完了\n画面の検証は12件成功")
    let turn = Turn(botID: bot.id, jobID: nil, scheduled: nil, session: "prior", request: "結果は？")
    try store.record(bot.id, "user", turn.request)
    let prompt = try turn.prompt(
      bot: bot, history: store.history(bot.id), projects: [], context: "")
    #expect(prompt.contains("画面の検証は12件成功"))
  }
}
