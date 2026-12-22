import Foundation
import Testing

@testable import Manta

@MainActor
struct ProfileRuntimeTests {
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let account = Account(provider: .codex, name: "same-name")

  private func cleanup() { try? FileManager.default.removeItem(at: root) }

  @Test func launchAndProfileSwitchOpenMainChatAndPreserveDrafts() throws {
    defer { cleanup() }
    let app = ProfileController(root: root, executable: { _ in nil })
    let first = try #require(app.active)
    let id = try #require(first.profileID)
    #expect(first.page == .chat && first.showsMainSetup)
    first.draft = "下書き"
    first.navigate(.dashboard)
    #expect(!first.page.hasTimeline && !first.showsMainSetup)
    #expect(DeskPage.primary.prefix(2) == [.dashboard, .chat])
    try app.create(name: "別のプロフィール", symbol: "briefcase")
    #expect(app.active?.page == .chat && app.active?.draft == "")
    try app.select(id)
    #expect(first.page == .chat && first.selected == first.mainBotID)
    #expect(first.draft == "下書き" && first.backStack.isEmpty)
    first.navigate(.dashboard)
    let reopened = ProfileController(root: root, executable: { _ in nil })
    #expect(reopened.active?.profileID == id && reopened.active?.page == .chat)
  }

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
    #expect(personal.unread.contains(id))
    #expect(work.unread.isEmpty)
    app.tick(refreshServices: false)
    #expect(personal.scheduler.runs.first?.prompt == "予約分")
    #expect(work.scheduler.runs.isEmpty && work.messages.isEmpty && work.error == nil)
    try app.select(owner)
    #expect(app.active === personal && personal.draft == "続き")
    #expect(personal.unread.contains(id))
    personal.navigate(.chat)
    #expect(!personal.unread.contains(id))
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

  @Test func aMissingHomeCanBeRestoredWithoutReplacingRunningProfiles() throws {
    defer { cleanup() }
    var catalog = try ProfileCatalog(root: root)
    let original = try #require(catalog.profiles.first)
    let work = try catalog.create(name: "仕事", symbol: "briefcase")
    let home = try catalog.home(for: work)
    let archived = root.appendingPathComponent("temporarily-offline")
    let fm = FileManager.default
    try fm.moveItem(at: home, to: archived)
    let app = ProfileController(root: root, executable: { _ in nil })
    #expect(app.active == nil && app.error != nil)
    #expect(app.current?.id == work.id)
    #expect(!fm.fileExists(atPath: home.path))
    let personal = try #require(app.stores[original.id])
    personal.draft = "途中の入力"
    try app.select(original.id)
    #expect(app.active === personal)
    #expect(throws: MantaError.self) { try app.select(work.id) }
    #expect(app.active === personal)
    let reopened = ProfileController(root: root, executable: { _ in nil })
    #expect(reopened.active?.profileID == original.id)
    #expect(reopened.stores[work.id] == nil)
    #expect(!fm.fileExists(atPath: home.path))
    try fm.moveItem(at: archived, to: home)
    try app.select(work.id)
    #expect(app.active?.profileID == work.id)
    #expect(app.active?.draft.isEmpty == true)
    try app.select(original.id)
    #expect(app.active === personal && personal.draft == "途中の入力")
  }

  @Test func corruptProfileDataIsNotSavedOverAndCanBeRetried() throws {
    defer { cleanup() }
    let catalog = try ProfileCatalog(root: root)
    let profile = try #require(catalog.profiles.first)
    let home = try catalog.home(for: profile)
    let file = home.appendingPathComponent("native.json")
    let bad = Data("{broken".utf8)
    try bad.write(to: file)
    let app = ProfileController(root: root, executable: { _ in nil })
    #expect(app.active == nil && app.error != nil)
    app.tick(refreshServices: false)
    app.stop()
    #expect(try Data(contentsOf: file) == bad)
    try FileManager.default.removeItem(at: file)
    app.load()
    #expect(app.active?.profileID == profile.id && app.error == nil)
  }

  @Test func chatSetupOpensTheMissingStepWithoutChangingAccountsOrDrafts() throws {
    defer { cleanup() }
    let app = ProfileController(root: root, executable: { _ in nil })
    let store = try #require(app.active)
    store.draft = "未送信の質問"
    store.openConversationSettings()
    #expect(store.settingsPage == .accounts && store.settingsBotID == store.mainBotID)
    store.showsSettings = false
    store.addAccount(account)
    store.openConversationSettings()
    #expect(store.settingsPage == .bot && store.settingsBotTab == .basics)
    #expect(store.mainBot?.allowed == [])
    #expect(store.setChatChoice(account.chatDefault))
    store.showsSettings = false
    store.openConversationSettings()
    #expect(store.settingsBotTab == .agents)
    #expect(store.draft == "未送信の質問")
    store.showsSettings = false
    let specialist = try #require(store.addBot("設計", accountID: account.id, open: false))
    #expect(store.setMainBot(specialist.id))
    store.navigate(.requests)
    store.openSettings()
    #expect(store.settingsBotID == specialist.id)
  }
}
