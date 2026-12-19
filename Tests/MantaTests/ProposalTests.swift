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
    let proposalMessage = try #require(store.messages.last)
    #expect(proposalMessage.role == "assistant")
    #expect(proposalMessage.text == "作業の依頼先を確認してください。")
    #expect(store.approvals.allSatisfy { $0.proposal?.originMessageID == proposalMessage.id })
    #expect(store.scheduler.runs.first?.finishedAt == nil)
    var other = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    other.output = "別件です。"
    store.turns[bot.id] = other
    store.finish(bot.id, failure: nil)
    #expect(store.approvals.count == 2)
    let first = try #require(store.approvals.first)
    #expect(first.proposal?.originMessageID == proposalMessage.id)
    #expect(first.proposal?.originMessageID != store.messages.last?.id)
    store.answer(first, 1)
    #expect(store.scheduler.runs.first?.finishedAt == nil)
    store.answer(try #require(store.approvals.first), 1)
    #expect(store.scheduler.runs.first?.finishedAt != nil)
    #expect(store.scheduler.runs.first?.result?.contains("拒否") == true)
    #expect(store.jobs.isEmpty)
  }

  @Test func acceptingAfterAnotherConversationKeepsTheOriginalProposalMessage() async throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let account = Account(provider: .codex, name: "work")
    store.addAccount(account)
    store.addBot("ミナ", accountID: account.id)
    let bot = try #require(store.bot)
    let folder = root.appendingPathComponent("web")
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    store.addProject(folder)
    let project = try #require(store.projects.first)
    var turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    turn.output = "Web を確認します。\n" + turn.prefix + #"{"project":"\#(project.path)","task":"進捗を確認"}"#
    store.turns[bot.id] = turn
    store.finish(bot.id, failure: nil)
    let proposalMessage = try #require(store.messages.first { $0.text == "Web を確認します。" })
    let approval = try #require(store.approvals.first)
    let later = try store.record(bot.id, "user", "別件を相談")
    store.answer(approval, 0)

    try await FlowTests().wait { store.turns.isEmpty }
    let job = try #require(store.jobs.first)
    #expect(job.originMessageID == proposalMessage.id)
    #expect(job.originMessageID != later)
    #expect(Store(home: root).jobs.first?.originMessageID == proposalMessage.id)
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

extension ProposalTests {
  @Test func rejectedDispatchIsVisibleInBothTimelines() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let account = Account(provider: .codex, name: "work")
    store.addAccount(account)
    store.addBot("ミナ", accountID: account.id)
    let bot = try #require(store.bot)
    let directory = root.appendingPathComponent("demo")
    store.addProject(directory)
    let project = try #require(store.projects.first)
    let schedule = Automation(botID: bot.id, name: "進捗", prompt: "進捗を集めて", startsAt: .distantPast)
    #expect(store.scheduler.save(schedule))
    store.scheduler.tick(
      bots: [bot],
      run: { id, scheduled, _ in
        var turn = Turn(botID: id, jobID: nil, scheduled: scheduled)
        turn.output =
          turn.prefix + #"{"project":"/gone","task":"確認"}"# + "\n"
          + turn.prefix + #"{"project":"\#(project.path)","account":"codex/other","task":"確認"}"#
        store.turns[id] = turn
        store.finish(id, failure: nil)
      }, upkeep: { _ in })
    #expect(store.approvals.isEmpty && store.jobs.isEmpty)
    let report = try #require(store.scheduler.runs.first?.result)
    #expect(report.contains("作業先") && report.contains("アカウント"))
    #expect(store.messages.last?.text.contains("未実行") == true)
    store.removeProject(project)
    let direct = Automation(
      botID: bot.id, name: "直接", prompt: "確認", project: project, startsAt: .distantPast)
    #expect(store.scheduler.save(direct))
    store.tick()
    #expect(store.messages.last?.text.contains("未実行") == true)
    #expect(store.scheduler.runs.last?.result?.contains("未実行") == true)
    #expect(store.jobs.isEmpty)
  }

  @Test func failedAccountRegistrationCanBeRetried() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let store = Store(home: root)
    let blocked = root.appendingPathComponent("native.json")
    try fm.createDirectory(at: blocked, withIntermediateDirectories: true)
    try Data("occupied".utf8).write(to: blocked.appendingPathComponent("existing"))
    let account = Account(provider: .codex, name: "work")
    store.addAccount(account)
    #expect(store.error != nil)
    #expect(store.accounts.isEmpty)
    #expect(!fm.fileExists(atPath: AgentRun.accountDirectory(account, home: root).path))
    try fm.removeItem(at: blocked)
    store.error = nil
    store.addAccount(account)
    #expect(store.error == nil)
    #expect(store.accounts == [account])
  }
}
