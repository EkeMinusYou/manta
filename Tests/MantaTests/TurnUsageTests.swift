import Foundation
import Testing

@testable import Manta

@MainActor
struct TurnUsageTests {
  @Test func assignsMetricsToTheOriginatingAuthorizedWorker() {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let store = Store(home: root, executable: { _ in nil })
    let work = Account(provider: .codex, name: "work")
    let personal = Account(provider: .codex, name: "personal")
    let removed = Account(provider: .codex, name: "removed")
    let bot = Bot(id: "worker-host", name: "作業", allowed: [work.id, removed.id])
    let another = Bot(id: "personal-bot", name: "相談", allowed: [personal.id])
    store.library = Library(bots: [bot, another], accounts: [work, personal])
    store.selected = another.id
    defer { try? FileManager.default.removeItem(at: root) }
    let turn = Turn(botID: bot.id, jobID: "job", scheduled: nil)
    store.turns["job"] = turn

    let event = AgentEvent.usage(
      UsageReading(
        windows: [UsageWindow(id: "short", label: "5時間", usedPercent: 52)],
        tokens: UsageTokens(input: 200, output: 5)))
    store.receive(event, key: "job", nonce: turn.nonce)
    store.receive(event, key: "job", nonce: turn.nonce, account: personal)
    store.receive(event, key: "job", nonce: turn.nonce, account: removed)
    store.receive(event, key: "job", nonce: "stale-turn", account: work)
    #expect(store.usage.accounts.isEmpty)

    store.receive(event, key: "job", nonce: turn.nonce, account: work)
    #expect(store.usage.accounts[work.id]?.reading.windows.first?.usedPercent == 52)
    #expect(store.usage.lastTurn(for: work.id, botID: bot.id)?.jobID == "job")
    #expect(store.usage.lastTurn(for: work.id, botID: bot.id)?.tokens.input == 200)
    #expect(store.usage.lastTurn(for: work.id, botID: another.id) == nil)
    #expect(store.usage.lastTurn(for: personal.id, botID: bot.id) == nil)

    let newer = AgentEvent.usage(UsageReading(tokens: UsageTokens(input: 500)))
    store.library.bots[0].allowed = []
    store.receive(newer, key: "job", nonce: turn.nonce, account: work)
    store.library.bots[0].allowed = [work.id]
    store.turns["job"]?.cancelled = true
    store.receive(newer, key: "job", nonce: turn.nonce, account: work)
    #expect(store.usage.lastTurn(for: work.id, botID: bot.id)?.tokens.input == 200)
  }
}
