import Foundation
import Testing

@testable import Manta

@MainActor
struct MainBotTests {
  private let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  @Test func memoryDefaultsAndOverridesFollowSettingsBotInsteadOfOpenChat() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    let main = try #require(store.mainBot)
    var other = try #require(store.addBot("ソラ", open: false))
    #expect(main.upkeepDays == 1 && other.upkeepDays == 1)
    #expect(try store.history(main.id).inferenceEnabled())
    #expect(try store.history(other.id).inferenceEnabled())
    other.upkeepDays = 0
    let command = RuntimeCommand.saveBotWithInference(other, [], false)
    let decoded = try JSONDecoder().decode(RuntimeCommand.self, from: JSONEncoder().encode(command))
    #expect(try store.perform(decoded))
    let reopened = Store(home: home)
    #expect(reopened.selected == main.id)
    #expect(reopened.library.conversation(other.id)?.upkeepDays == 0)
    #expect(try !reopened.history(other.id).inferenceEnabled())
    #expect(try !reopened.history(other.id).memorySnapshot().ledger.infer)
    #expect(reopened.mainBot?.upkeepDays == 1)
    #expect(try reopened.history(main.id).inferenceEnabled())
    other.upkeepDays = 7
    #expect(reopened.saveBot(other))
    #expect(try !reopened.history(other.id).inferenceEnabled())
    #expect(reopened.saveBot(other, inference: true))
    let final = Store(home: home)
    #expect(final.library.conversation(other.id)?.upkeepDays == 7)
    #expect(try final.history(other.id).inferenceEnabled())
  }

  @Test func oldInitialUpkeepDefaultIsMigratedOnlyOnce() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let main = Bot(id: Library.initialBotID, name: "Manta", upkeepDays: 0)
    let other = Bot(id: "other", name: "ミナ", upkeepDays: 0)
    var old = Library(bots: [main, other], dailyUpkeepDefault: nil, mainBotID: main.id)
    try old.save(home)
    let first = Store(home: home)
    #expect(first.mainBot?.upkeepDays == 1)
    #expect(first.library.conversation(other.id)?.upkeepDays == 0)
    #expect(first.saveBot(main))
    #expect(Store(home: home).mainBot?.upkeepDays == 0)
    old.upkeep[main.id] = "前回の整理結果"
    try old.save(home)
    #expect(Store(home: home).mainBot?.upkeepDays == 0)
  }

  @Test func sidebarKeepsMainFirstWithoutChangingColorsOrRegistrationOrder() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    let original = store.mainBotID
    let first = try #require(store.addBot("ミナ", open: false))
    let second = try #require(store.addBot("ソラ", open: false))
    let saved = store.bots
    #expect(store.setMainBot(second.id))
    #expect(store.sidebarBots.map(\.element.id) == [second.id, original, first.id])
    #expect(store.sidebarBots.map(\.offset) == [2, 0, 1])
    #expect(store.setMainBot(first.id))
    #expect(store.sidebarBots.map(\.element.id) == [first.id, original, second.id])
    #expect(store.sidebarBots.map(\.offset) == [1, 0, 2])
    #expect(try Library.load(home).bots == saved)
  }

  @Test func sidebarOpensEachBotsChatWithItsOwnDraft() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, opensMainChat: true)
    let main = store.mainBotID
    let account = Account(provider: .codex, name: "work")
    store.addAccount(account)
    let first = try #require(store.addBot("ミナ", accountID: account.id, open: false))
    let second = try #require(store.addBot("ソラ", accountID: account.id, open: false))
    store.draft = "メイン用"
    store.navigate(.dashboard)
    store.openBotChat(first.id, push: false)
    #expect(store.page == .conversation && store.selected == first.id)
    #expect(store.backStack.isEmpty && store.draft.isEmpty)
    store.draft = "ミナ用"
    store.navigate(.profile, botID: first.id)
    store.goBack()
    #expect(store.page == .conversation && store.draft == "ミナ用")
    store.openBotChat(second.id, push: false)
    #expect(store.page == .conversation && store.selected == second.id && store.draft.isEmpty)
    store.openBotChat(main, push: false)
    #expect(store.page == .chat && store.selected == main && store.draft == "メイン用")
    store.openBotChat(first.id, push: false)
    #expect(store.draft == "ミナ用")
  }

  @Test func legacyChatBecomesARegularBotWithoutMovingHistoryOrGrantingProjects() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let account = Account(provider: .codex, name: "personal")
    let otherAccount = Account(provider: .codex, name: "work")
    let project = Project(path: "/work/web")
    let existing = Bot(id: "existing", name: "ミナ", allowed: [otherAccount.id],
                       main: Choice(accountID: otherAccount.id), projectIDs: [project.id])
    let choice = Choice(accountID: account.id, model: "fixture", mode: "read-only")
    try Library(bots: [existing], accounts: [account, otherAccount], projects: [project],
                sessions: [Library.initialBotID: "stale", existing.id: "existing-session"],
                chatChoice: choice).save(home)
    try FileManager.default.createDirectory(
      at: AgentRun.accountDirectory(account, home: home), withIntermediateDirectories: true)
    let history = try History(folder: home.appendingPathComponent("chat"))
    let previous = Message(date: Date(timeIntervalSince1970: 1_800_000_000), role: "user", text: "以前のチャット")
    try history.append(previous)

    let store = Store(home: home, opensMainChat: true)
    let manta = try #require(store.mainBot)
    #expect(manta.id == Library.initialBotID && manta.name == "Manta")
    #expect(manta.main == choice && manta.allowed == [account.id])
    #expect(manta.projectIDs.isEmpty && manta.worker == Choice())
    #expect(store.library.conversation(existing.id) == existing)
    #expect(store.library.chatChoice == nil && store.library.sessions == [existing.id: "existing-session"])
    #expect(store.messages.contains(previous))
    #expect(try store.library.account(choice, for: manta.id, home: home) == account)
    #expect(throws: MantaError.self) {
      try store.library.account(Choice(accountID: otherAccount.id), for: manta.id, home: home)
    }
    var saved = try Library.load(home)
    #expect(saved.mainBotID == manta.id && saved.bots.count == 2)
    let changed = try saved.prepareMainBot()
    #expect(!changed)
    #expect(saved.conversation(manta.id) == manta)
  }

  @Test func invalidLegacyChoicesNeverGrantAnAccount() throws {
    let account = Account(provider: .codex, name: "test")
    for choice in [
      nil, Choice(accountID: "codex/missing", mode: "read-only"),
      Choice(accountID: account.id, mode: "danger-full-access"),
    ] {
      var library = Library(accounts: [account], projects: [Project(path: "/work/web")],
                            sessions: [Library.initialBotID: "stale"], chatChoice: choice)
      let changed = try library.prepareMainBot()
      #expect(changed)
      let bot = try #require(library.conversation(Library.initialBotID))
      #expect(bot.main == Choice() && bot.allowed.isEmpty && bot.projectIDs.isEmpty)
      #expect(library.sessions.isEmpty && library.chatChoice == nil)
    }
  }

  @Test func corruptMainBotDoesNotFallBackToAnotherBotOrRewriteTheLibrary() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    try Library(bots: [Bot(id: "other", name: "他の Bot")], mainBotID: "missing").save(home)
    let settings = home.appendingPathComponent("native.json")
    let original = try Data(contentsOf: settings)
    let store = Store(home: home, opensMainChat: true)
    #expect(store.error != nil)
    #expect(store.mainBot == nil && store.selected.isEmpty)
    #expect(!store.setMainBot("other"))
    #expect(try Data(contentsOf: settings) == original)
  }

  @Test func switchingPreservesDraftsSourcesAndRunningWorkAtTheirOriginalBot() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, opensMainChat: true)
    let old = try #require(store.mainBot)
    let next = try #require(store.addBot("相談", open: false))
    let origin = try store.record(old.id, "user", "以前の依頼")
    store.draft = "以前の下書き"
    store.showMessage(in: old.id, id: origin)
    store.navigate(.requests)
    store.turns["worker"] = Turn(botID: old.id, jobID: "worker", scheduled: nil)
    #expect(store.setMainBot(next.id))
    #expect(store.turns["worker"]?.botID == old.id)
    store.goBack()
    #expect(store.page == .chat && store.selected == next.id)
    #expect(store.sourceMessageID == nil && store.draft.isEmpty)
    store.draft = "次の下書き"
    store.showMessage(in: old.id, id: origin)
    #expect(store.page == .conversation && store.selected == old.id && store.sourceMessageID == origin)
    #expect(store.draft == "以前の下書き")
    let message = try #require(store.messages.last)
    store.openSchedule(from: message, in: old.id)
    #expect(store.editingSchedule?.botID == old.id)
    #expect(store.editingSchedule?.source == ScheduleSource(conversation: old.id, message: origin))
    store.navigate(.dashboard)
    #expect(store.draft == "次の下書き" && store.selected == next.id)
    #expect(Store(home: home, opensMainChat: true).selected == next.id)
  }

  @Test func accountChangeKeepsExplicitPermissionAndAssignments() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, opensMainChat: true)
    let first = Account(provider: .codex, name: "first")
    let next = Account(provider: .codex, name: "next")
    let unused = Account(provider: .codex, name: "unused")
    for account in [first, next, unused] { store.addAccount(account) }
    let project = Project(folder: home)
    #expect(store.addProject(home))
    var bot = try #require(store.mainBot)
    bot.allowed = [first.id]
    bot.main = Choice(accountID: first.id, mode: "read-only")
    bot.worker = Choice(accountID: first.id, model: "worker", mode: "workspace-write")
    bot.projectIDs = [project.id]
    #expect(store.saveBot(bot))
    store.library.sessions[bot.id] = "old-session"
    let other = try #require(store.addBot("別の Bot", open: false))
    store.turns[bot.id] = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    #expect(!store.setChatChoice(Choice(accountID: next.id)))
    #expect(!store.setMainBot(other.id))
    store.turns[bot.id] = nil
    #expect(store.setChatChoice(Choice(accountID: next.id)))
    let updated = try #require(store.mainBot)
    #expect(updated.main == Choice(accountID: next.id, mode: "read-only"))
    #expect(updated.allowed == [first.id, next.id])
    #expect(updated.worker == bot.worker && updated.projectIDs == bot.projectIDs)
    #expect(store.library.sessions[bot.id] == nil)
  }

  @Test func firstLaunchOffersSetupWithoutGrantingAnAccount() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, opensMainChat: true)
    #expect(store.showsMainSetup)
    store.openConversationSettings()
    #expect(store.settingsPage == .accounts)
    store.showsSettings = false
    let account = Account(provider: .go, name: "work")
    store.addAccount(account)
    #expect(store.showsMainSetup)
    #expect(store.mainBot?.allowed.isEmpty == true)
    store.navigate(.chat)
    #expect(store.showsMainSetup)
    #expect(store.setChatChoice(account.chatDefault))
    #expect(!store.showsMainSetup)
    #expect(store.mainBot?.allowed == [account.id])
    _ = try store.record(store.mainBotID, "user", "以前の会話")
    #expect(store.setChatChoice(Choice()))
    #expect(store.needsMainAccount)
    #expect(!store.showsMainSetup)
  }
}
