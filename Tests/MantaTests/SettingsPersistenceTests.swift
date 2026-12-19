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
    let original = try #require(store.bot)
    #expect(store.addProject(root.appendingPathComponent("web")))
    let project = try #require(store.projects.first)
    let job = Job(
      botID: original.id, project: project, choice: original.main, prompt: "確認",
      status: "承認待ち")
    let next = Job(botID: original.id, project: project, choice: original.main, prompt: "別件")
    let proposal = Approval(
      botID: original.id, detail: "別件", options: ["ワーカーを開始", "拒否"], proposal: next)
    var replies = [Int?]()
    let request = Approval(
      botID: original.id, jobID: job.id, detail: "操作", options: ["今回のみ許可", "拒否"],
      reply: { replies.append($0) })
    store.library.sessions[original.id] = "previous-session"
    store.library.jobs = [job]
    store.turns[original.id] = Turn(botID: original.id, jobID: nil, scheduled: nil)
    store.turns[job.id] = Turn(botID: original.id, jobID: job.id, scheduled: nil)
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
    #expect(reopened.bot == updated)
    #expect(reopened.library.sessions[original.id] == nil)
  }

  @Test func failedProjectRegistrationAndRemovalCanBeRetried() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    store.addBot("ミナ")
    let bot = try #require(store.bot)
    let web = root.appendingPathComponent("web")
    let api = root.appendingPathComponent("api")
    store.addProject(web)
    let project = try #require(store.projects.first)
    let job = Job(botID: bot.id, project: project, choice: Choice(), prompt: "確認")
    let proposal = Approval(
      botID: bot.id, detail: "確認", options: ["ワーカーを開始", "拒否"], proposal: job)
    store.pending = [proposal]
    store.selectedProjects = [project.id]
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
    #expect(store.selectedProjects == [project.id])
    #expect(store.approvals.map(\.id) == [proposal.id])
    #expect(store.messages.isEmpty)

    try restore()
    store.error = nil
    #expect(store.addProject(api))
    #expect(store.removeProject(project))
    #expect(store.error == nil)
    #expect(store.projects.map(\.name) == ["api"])
    #expect(store.selectedProjects.isEmpty)
    #expect(store.approvals.isEmpty)
    #expect(store.messages.last?.text.contains("依頼を取り消しました") == true)
    #expect(Store(home: root).projects.map(\.name) == ["api"])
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
