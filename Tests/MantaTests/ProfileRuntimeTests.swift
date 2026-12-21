import Foundation
import Testing

@testable import Manta

@MainActor
struct ProfileRuntimeTests {
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let account = Account(provider: .codex, name: "same-name")

  private func cleanup() { try? FileManager.default.removeItem(at: root) }

  @Test func switchingLeavesPendingRepliesAndReservationsInTheOriginProfile() throws {
    defer { cleanup() }
    let app = ProfileController(root: root, executable: { _ in nil })
    let personal = try #require(app.active)
    let owner = try #require(personal.profileID)
    personal.addAccount(account)
    #expect(personal.setChatChoice(account.chatDefault))
    let id = personal.mainBotID
    let message = try personal.record(id, "user", "夕食の支度")
    personal.draft = "続き"
    try personal.saveSharedNote("週末の予定", note: .memory, expecting: "")
    var active = Turn(botID: id, jobID: nil, scheduled: nil)
    active.requestID = message
    active.choice = account.chatDefault
    personal.turns[id] = active
    var answer: Int?
    personal.receive(.approval("許可", ["はい"], { answer = $0 }), key: id, nonce: active.nonce)
    #expect(personal.saveSchedule(Automation(botID: id, name: "夕食", prompt: "予約分",
                                             startsAt: .now.addingTimeInterval(-1))))
    try app.create(name: "仕事", symbol: "briefcase")
    let work = try #require(app.active)
    #expect(work !== personal && work.mainBotID == id)
    #expect(work.draft.isEmpty && work.messages.isEmpty && work.accounts.isEmpty)
    #expect(work.pending.isEmpty && work.scheduler.automations.isEmpty)
    #expect(try work.search("夕食").isEmpty)
    #expect(try ProfileKnowledge.read(work.home) == ProfileKnowledge())
    work.addAccount(account)
    #expect(work.setChatChoice(account.chatDefault))
    #expect(AgentRun.environment(account, home: personal.home)["CODEX_HOME"] !=
            AgentRun.environment(account, home: work.home)["CODEX_HOME"])
    work.draft = "日報"
    try work.saveSharedNote("仕事の方針", note: .soul, expecting: "")
    let approval = try #require(personal.pending.first)
    work.answer(approval, 0)
    #expect(answer == nil)
    personal.answer(approval, 0)
    #expect(answer == 0)
    personal.receive(.text("夕食の献立です"), key: id, nonce: active.nonce)
    personal.finish(id, failure: nil)
    app.tick(refreshServices: false)
    #expect(personal.scheduler.runs.first?.prompt == "予約分")
    #expect(work.scheduler.runs.isEmpty && work.messages.isEmpty && work.error == nil)
    try app.select(owner)
    #expect(app.active === personal && personal.draft == "続き")
    #expect(personal.messages.contains { $0.text == "夕食の献立です" })
    #expect(try ProfileKnowledge.read(personal.home).soul.isEmpty)
    try app.select(try #require(work.profileID))
    #expect(app.active?.draft == "日報")
    let reopened = ProfileController(root: root, executable: { _ in nil })
    #expect(reopened.current?.name == "仕事")
    let restored = try #require(reopened.active)
    #expect(try restored.search("夕食").isEmpty && restored.scheduler.runs.isEmpty)
    #expect(try ProfileKnowledge.read(restored.home).soul == "仕事の方針")
  }

  @Test func legacyHomeAndNewProfileCannotRegisterMantaDataAsProjects() throws {
    defer { cleanup() }
    try Library().save(root)
    let app = ProfileController(root: root, executable: { _ in nil })
    let legacy = try #require(app.active)
    try app.create(name: "仕事", symbol: "briefcase")
    let work = try #require(app.active)
    #expect(legacy.home.path == root.path)
    #expect(!legacy.addProject(work.home))
    let otherFolder = legacy.folder(legacy.mainBotID)
    #expect(!work.addProject(otherFolder))
    var bot = try #require(work.bot)
    let project = Project(folder: otherFolder)
    bot.projectIDs = [project.id]
    #expect(!work.saveBot(bot, adding: [project]))
    #expect(work.projects.isEmpty)
  }

  @Test func staleEditsAndDuplicateNamesAreRejectedWithoutInvalidatingState() throws {
    defer { cleanup() }
    let app = ProfileController(root: root)
    let name = try #require(app.current?.name)
    #expect(throws: MantaError.self) { try app.create(name: " \(name) ", symbol: "person") }
    let store = try #require(app.active)
    store.library.sessions[store.mainBotID] = "active"
    store.save()
    try ProfileKnowledge.save("更新済み", note: .soul, in: store.home, expecting: "")
    #expect(throws: MantaError.self) {
      try store.saveSharedNote("競合", note: .soul, expecting: "")
    }
    #expect(store.library.sessions[store.mainBotID] == "active")
    #expect(try Library.load(store.home).sessions[store.mainBotID] == "active")
    #expect(try ProfileKnowledge.read(store.home).soul == "更新済み")
    try store.saveSharedNote("共通", note: .soul, expecting: "更新済み")
    #expect(try Library.load(store.home).sessions.isEmpty)
    let second = try #require(store.addBot("設計"))
    try store.history(second.id).remember("設計だけの記憶", source: nil)
    for bot in store.bots {
      let turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
      let prompt = try turn.prompt(bot: bot, history: store.history(bot.id), projects: [],
        context: "", shared: ProfileKnowledge.read(store.home))
      #expect(prompt.contains("共通"))
      #expect(prompt.contains("設計だけの記憶") == (second.id == bot.id))
    }
  }

  @Test func sharedNotesRejectHardLinks() throws {
    defer { cleanup() }
    let app = ProfileController(root: root)
    let store = try #require(app.active)
    let source = root.appendingPathComponent("outside")
    try "outside".write(to: source, atomically: true, encoding: .utf8)
    try FileManager.default.linkItem(at: source, to: store.home.appendingPathComponent("MEMORY.md"))
    #expect(throws: (any Error).self) { try ProfileKnowledge.read(store.home) }
  }
}
