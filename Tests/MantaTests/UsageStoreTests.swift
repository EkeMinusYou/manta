import Foundation
import Testing

@testable import Manta

@MainActor
struct UsageStoreTests {
  let now = Date(timeIntervalSince1970: 1_900_000_000)

  @Test func conversationUpdatesDoNotPostponeStartupOrPeriodicRefresh() throws {
    let usage = UsageStore()
    let reading = UsageReading(windows: [UsageWindow(id: "short", label: "5時間", usedPercent: 5)])
    var snapshot = AccountUsage(state: .ready, reading: reading, updatedAt: now)
    usage.reflect(["a": snapshot], turns: [:])
    let ticket = try #require(usage.begin("a", at: now))
    usage.finish("a", ticket: ticket, result: .success(reading), at: now)
    snapshot.updatedAt = now.addingTimeInterval(60)
    usage.reflect(["a": snapshot], turns: [:])
    #expect(usage.begin("a", at: now.addingTimeInterval(299)) == nil)
    #expect(usage.begin("a", at: now.addingTimeInterval(300)) != nil)
  }

  @Test func overridesOldRepliesAndExpiresOnlyTheResetWindow() throws {
    let usage = UsageStore()
    let ticket = try #require(usage.begin("personal", at: now))
    let short = UsageWindow(
      id: "short", label: "5時間", usedPercent: 40, resetsAt: now.addingTimeInterval(90))
    let week = UsageWindow(id: "week", label: "週間", usedPercent: 22)
    usage.receive(
      UsageReading(windows: [short, week]), accountID: "personal", botID: "a",
      jobID: nil, at: now.addingTimeInterval(1))
    #expect(usage.begin("personal", at: now, force: true) == nil)
    usage.finish("personal", ticket: ticket, result: .failure(MantaError("通信エラー")))
    let value = try #require(usage.accounts["personal"])
    #expect(value.state == .ready)
    #expect(!value.needsRefresh(at: now.addingTimeInterval(89)))
    let later = now.addingTimeInterval(90)
    #expect(value.needsRefresh(at: later))
    #expect(value.currentWindows(at: later) == [week])
    let retry = try #require(usage.begin("personal", at: later))
    usage.finish("personal", ticket: retry, result: .failure(MantaError("通信エラー")))
    #expect(usage.accounts["personal"]?.state == .unavailable("通信エラー"))
    #expect(usage.begin("personal", at: later) == nil)
    #expect(usage.begin("personal", at: later.addingTimeInterval(300)) != nil)
  }

  @Test func sharesAccountLimitsAndKeepsTurnDetailsWithTheirBot() {
    let usage = UsageStore()
    let short = UsageWindow(id: "short", label: "5時間", usedPercent: 5)
    let week = UsageWindow(id: "week", label: "週間", usedPercent: 18)
    let reading = UsageReading(windows: [short], tokens: UsageTokens(output: 52))
    usage.receive(reading, accountID: "work", botID: "a", jobID: "job")
    usage.receive(UsageReading(windows: [week]), accountID: "work", botID: "b", jobID: nil)
    usage.receive(
      UsageReading(tokens: UsageTokens(output: 82)), accountID: "personal", botID: "a", jobID: nil)
    #expect(usage.accounts["work"]?.reading.windows.map(\.usedPercent) == [18, 5])
    #expect(usage.accounts["work"]?.reading.tokens == nil)
    #expect(usage.lastTurn(for: "work", botID: "a")?.tokens.output == 52)
    #expect(usage.lastTurn(for: "work", botID: "b") == nil)
    #expect(usage.lastTurn(for: "personal", botID: "a")?.tokens.output == 82)
    usage.clear("work")
    #expect(usage.accounts["work"] == nil)
    #expect(usage.lastTurn(for: "work", botID: "a") == nil)
  }

  @Test func discardedRequestCannotOverwriteANewLogin() throws {
    let usage = UsageStore()
    let first = try #require(usage.begin("a"))
    usage.clear("a")
    let second = try #require(usage.begin("a"))
    usage.finish("a", ticket: first, result: .failure(MantaError("以前のエラー")))
    #expect(usage.accounts["a"]?.state == .loading(second))
  }
}
