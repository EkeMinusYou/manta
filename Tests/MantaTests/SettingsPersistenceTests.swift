import Foundation
import Testing

@testable import Manta

@MainActor
struct SettingsPersistenceTests {
  @Test func failedRevocationKeepsBotSessionsAndApprovalsUntilRetry() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let account = Account(provider: .codex, name: "work")
    store.addAccount(account)
    store.addBot("ミナ", accountID: account.id)
    var original = try #require(store.bot)
    #expect(store.addProject(root.appendingPathComponent("web")))
    let project = try #require(store.projects.first)
    original.projectIDs = [project.id]
    #expect(store.saveBot(original))
    let job = Job(
      botID: original.id, project: project, choice: original.main, prompt: "確認",
      status: "承認待ち")
    let next = Job(botID: original.id, project: project, choice: original.main, prompt: "別件")
    let proposal = Approval(
      botID: original.id, detail: "別件", options: ["ワーカーを開始", "拒否"], action: .worker(next))
    var replies = [Int?]()
    let worker = Turn(botID: original.id, jobID: job.id, scheduled: nil, choice: job.choice)
    let request = Approval(
      botID: original.id, jobID: job.id, detail: "操作", options: ["今回のみ許可", "拒否"],
      action: .permission(key: job.id, nonce: worker.nonce, reply: { replies.append($0) }))
    store.library.sessions[original.id] = "previous-session"
    store.library.jobs = [job]
    store.turns[original.id] = Turn(botID: original.id, jobID: nil, scheduled: nil)
    store.turns[job.id] = worker
    store.pending = [proposal, request]
    store.save()
    let restore = try blockSaving(root)
    var updated = original
    updated.allowed = []
    updated.main = Choice()

    #expect(!store.saveBot(updated))
    #expect(store.error != nil)
    #expect(store.bot == original)
    #expect(store.library.sessions[original.id] == "previous-session")
    #expect(store.turns[original.id]?.cancelled == false)
    #expect(store.turns[job.id]?.cancelled == false)
    #expect(store.approvals.map(\.id) == [proposal.id, request.id])
    #expect(replies.isEmpty)
    #expect(store.messages.isEmpty)

    try restore()
    store.error = nil
    #expect(store.saveBot(updated))
    #expect(store.error == nil)
    #expect(store.bot == updated)
    #expect(store.turns[original.id]?.cancelled == true)
    #expect(store.turns[job.id]?.cancelled == true)
    #expect(store.approvals.isEmpty)
    #expect(replies == [nil])
    #expect(store.messages.last?.text.contains("依頼を取り消しました") == true)
    let reopened = Store(home: root, executable: { _ in nil })
    reopened.navigate(.conversation, botID: original.id)
    #expect(reopened.bot == updated)
    #expect(reopened.library.sessions[original.id] == nil)
  }

  @Test func failedProjectRegistrationAndRemovalCanBeRetried() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    store.addBot("ミナ")
    var bot = try #require(store.bot)
    let web = root.appendingPathComponent("web")
    let api = root.appendingPathComponent("api")
    store.addProject(web)
    let project = try #require(store.projects.first)
    bot.projectIDs = [project.id]
    #expect(store.saveBot(bot))
    let job = Job(botID: bot.id, project: project, choice: Choice(), prompt: "確認")
    let proposal = Approval(
      botID: bot.id, detail: "確認", options: ["ワーカーを開始", "拒否"], action: .worker(job))
    store.pending = [proposal]
    let restore = try blockSaving(root)

    #expect(store.addProject(web))
    #expect(store.error == nil)
    #expect(!store.addProject(api))
    #expect(store.error != nil)
    #expect(store.projects == [project])

    store.error = nil
    #expect(!store.removeProject(project))
    #expect(store.error != nil)
    #expect(store.projects == [project])
    #expect(store.projects(for: bot.id) == [project])
    #expect(store.approvals.map(\.id) == [proposal.id])
    #expect(store.messages.isEmpty)

    try restore()
    store.error = nil
    #expect(store.addProject(api))
    #expect(store.removeProject(project))
    #expect(store.error == nil)
    #expect(store.projects.map(\.name) == ["api"])
    #expect(store.projects(for: bot.id).isEmpty)
    #expect(store.approvals.isEmpty)
    #expect(store.messages.last?.text.contains("依頼を取り消しました") == true)
    #expect(Store(home: root).projects.map(\.name) == ["api"])
    #expect(store.addProject(web))
    #expect(store.projects(for: bot.id).isEmpty)
    #expect(Store(home: root).projects(for: bot.id).isEmpty)
  }

  @Test func newRegistrationAndBotAssignmentSaveTogether() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    store.addBot("ソラ")
    let other = try #require(store.bot)
    store.addBot("ミナ")
    var bot = try #require(store.bot)
    let folder = root.appendingPathComponent("web")
    try fm.createDirectory(at: folder, withIntermediateDirectories: false)
    let project = Project(folder: folder)
    let missing = Project(folder: root.appendingPathComponent("missing"))
    bot.projectIDs = [project.id, missing.id]
    #expect(!store.saveBot(bot, adding: [project]))
    #expect(!store.saveBot(bot, adding: [project, missing]))
    #expect(store.projects.isEmpty && store.projects(for: bot.id).isEmpty)
    bot.projectIDs = [project.id]
    let restore = try blockSaving(root)

    #expect(!store.saveBot(bot, adding: [project]))
    #expect(store.projects.isEmpty && store.projects(for: bot.id).isEmpty)

    try restore()
    #expect(store.saveBot(bot, adding: [project]))
    let reopened = Store(home: root)
    #expect(reopened.projects == [project])
    #expect(reopened.projects(for: bot.id) == [project])
    #expect(reopened.projects(for: other.id).isEmpty)
  }

  @Test func removingAssignmentCancelsOnlyAffectedWorkerAndProposals() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let account = Account(provider: .codex, name: "fixture")
    store.addAccount(account)
    store.addBot("ミナ", accountID: account.id)
    var bot = try #require(store.bot)
    for path in ["web", "api"] { #expect(store.addProject(root.appendingPathComponent(path))) }
    bot.projectIDs = store.projects.map(\.id)
    #expect(store.saveBot(bot))
    let jobs = store.projects.map { Job(botID: bot.id, project: $0, choice: bot.main, prompt: "確認") }
    let proposals = jobs.map {
      Approval(botID: bot.id, detail: "確認", options: ["開始", "拒否"], action: .worker($0))
    }
    store.pending = proposals
    store.library.jobs = jobs
    for job in jobs {
      store.turns[job.id] = Turn(botID: bot.id, jobID: job.id, scheduled: nil)
    }
    let web = try #require(jobs.first { $0.project.name == "web" })
    let api = try #require(jobs.first { $0.project.name == "api" })
    bot.projectIDs = [api.project.id]
    #expect(store.saveBot(bot))
    #expect(store.projects.count == 2)
    #expect(store.approvals.compactMap { $0.proposal?.project.id } == [api.project.id])
    #expect(store.turns[web.id]?.cancelled == true)
    #expect(store.turns[api.id]?.cancelled == false)
    store.finish(web.id, failure: nil)
    let count = store.jobs.count
    store.followUp(web.id, "再開")
    #expect(store.turns[web.id] == nil)
    #expect(store.jobs.count == count)
    #expect(store.error?.contains("Bot 設定") == true)
  }

  private func blockSaving(_ root: URL) throws -> () throws -> Void {
    let fm = FileManager.default
    let settings = root.appendingPathComponent("native.json")
    let backup = root.appendingPathComponent("native.backup")
    try fm.moveItem(at: settings, to: backup)
    try fm.createDirectory(at: settings, withIntermediateDirectories: false)
    return {
      try fm.removeItem(at: settings)
      try fm.moveItem(at: backup, to: settings)
    }
  }
}
