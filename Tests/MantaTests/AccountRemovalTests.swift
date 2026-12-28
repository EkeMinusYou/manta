import Foundation
import Testing

@testable import Manta

@MainActor
struct AccountRemovalTests {
  @Test func removalPreservesSettingsAndHistoryAcrossReload() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    let legacy = Account(provider: .codex, name: "codex")
    let link = CLILink(provider: .codex, directory: home.appendingPathComponent("source"),
                       subject: "test", label: "owner@example.test")
    let linked = link.account()
    store.addAccount(legacy)
    store.addAccount(linked)
    let file = home.appendingPathComponent("accounts/\(legacy.id)/settings")
    try Data("keep".utf8).write(to: file)
    let bot = try #require(store.mainBot)
    try store.record(bot.id, "assistant", "履歴")
    let command = try JSONEncoder().encode(RuntimeCommand.removeAccount(legacy))
    let result = try store.perform(JSONDecoder().decode(RuntimeCommand.self, from: command))
    #expect(result)
    #expect(try Library.load(home).accounts == [linked])
    #expect(try Data(contentsOf: file) == Data("keep".utf8))
    #expect(!store.removeAccount(legacy))
    #expect(store.removeAccount(linked))
    let reopened = Store(home: home)
    #expect(reopened.accounts.isEmpty)
    #expect(reopened.messages.contains { $0.text == "履歴" })
    let fresh = link.account()
    reopened.addAccount(fresh)
    #expect(reopened.accounts == [fresh])
    #expect(fresh.id != linked.id)
    #expect(reopened.bots.allSatisfy { $0.allowed.isEmpty })
  }

  @Test func permissionAndActiveWorkPreventRemoval() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    let account = Account(provider: .claude, name: "personal")
    store.addAccount(account)
    let bot = try #require(store.mainBot)
    var allowed = bot
    allowed.allowed = [account.id]
    #expect(store.saveBot(allowed))
    #expect(!store.removeAccount(account))
    #expect(try Library.load(home).accounts == [account])
    #expect(store.saveBot(bot))
    store.library.jobs = [Job(botID: bot.id, project: .taskFolder,
                              choice: Choice(accountID: account.id), prompt: "test")]
    #expect(!store.removeAccount(account))
    store.library.jobs[0].status = "完了"
    #expect(store.removeAccount(account))
    #expect(try Library.load(home).jobs.count == 1)
  }
}
