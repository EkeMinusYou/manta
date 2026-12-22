import Foundation
import Testing

@testable import Manta

@MainActor
struct ProfileEntryTests {
  @Test func primaryConversationBelongsToAPersistentBot() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, opensMainChat: true)
    let primary = try #require(store.bot)
    #expect(store.bots.map(\.name) == ["Manta"])
    #expect(store.bots.contains(primary))
    #expect(primary.allowed.isEmpty && primary.projectIDs.isEmpty)
    let origin = try store.record(primary.id, "user", "次回は金曜に")
    var turn = Turn(botID: primary.id, jobID: nil, scheduled: nil)
    turn.requestID = origin
    turn.output = "了解しました。\n\(turn.prefix){\"remember\":\"毎週金曜に報告\"}"
    store.turns[primary.id] = turn
    store.finish(primary.id, failure: nil)
    let reopened = Store(home: home, opensMainChat: true)
    #expect(reopened.bots.contains(primary))
    #expect(reopened.memory.contains("毎週金曜に報告"))
    #expect(reopened.messages.first?.id == origin)
  }
}
