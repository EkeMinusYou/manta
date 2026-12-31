import Foundation
import Testing

@testable import Manta

struct UsageReportTests {
  @Test func codexCountsOneCallOnceEvenOnResume() throws {
    var meter = CodexMeter()
    meter.model = "gpt-5.4-2026-03-05"
    var event: WireObject = [
      "total": ["totalTokens": 901_000],
      "last": ["inputTokens": 1_000, "cachedInputTokens": 600, "cacheWriteInputTokens": 100,
               "outputTokens": 60, "reasoningOutputTokens": 35, "totalTokens": 1_060]
    ]
    let sample = try #require(meter.reading(event)?.samples?.first)
    #expect(sample.tokens == UsageParts(input: 300, read: 600, write: 100, reasoning: 35, output: 25))
    #expect(sample.tokens.total == 1_060)
    #expect(sample.savings == 0.00135)
    #expect(abs((sample.cost?.total ?? 0) - 0.0021125) < 1e-12)
    #expect(meter.reading(event) == nil)
    event["total"] = ["totalTokens": 902_060]
    #expect(meter.reading(event)?.samples?.first == sample)
    #expect(UsageSample(model: "gpt-5.4", tokens: UsageTokens(input: 272_001, output: 1))?.cost?.input == 1.360005)
  }

  @Test func claudeSplitsModelsAndPrefersReportedPrice() throws {
    let tokens = UsageTokens(input: 500, output: 10, cacheRead: 1_000, cacheWrite: 200)
    let message: WireObject = [
      "modelUsage": [
        "claude-sonnet-4-6": ["inputTokens": 300, "cacheReadInputTokens": 1_000,
                                "cacheCreationInputTokens": 200, "outputTokens": 5],
        "unknown": ["inputTokens": 200, "outputTokens": 5, "costUSD": 0.42]
      ], "total_cost_usd": 0.5
    ]
    let samples = TurnMetrics.claudeSamples(message, model: "", tokens: tokens)
    #expect(samples.map(\.tokens.total) == [1_505, 205])
    #expect(samples.last?.cost?.total == 0.42)
    let single = TurnMetrics.claudeSamples(["total_cost_usd": 0.5], model: "unknown", tokens: tokens)
    #expect(single.first?.tokens.total == 1_710)
    #expect(single.first?.cost?.total == 0.5)
  }

  @Test func acpSkipsContextAndSeparatesUnpricedUsage() throws {
    let context = UsageTokens(contextUsed: 9_000, contextLimit: 12_000)
    #expect(TurnMetrics.acpSample([:], model: "", tokens: context) == nil)
    let tokens = UsageTokens(input: 40, output: 10)
    let sample = try #require(TurnMetrics.acpSample(
      ["cachedReadTokens": 30, "thoughtTokens": 4, "totalTokens": 50],
      model: "opencode-go/kimi-k3", tokens: tokens))
    #expect(sample.tokens == UsageParts(input: 10, read: 30, reasoning: 4, output: 6))
    #expect(sample.cost == nil)
    #expect(TurnMetrics.acpSample(["cachedReadTokens": 30, "totalTokens": 80], model: "", tokens: tokens)?.tokens.total == 80)
    #expect(UsageSample(model: "account@example.com", tokens: tokens)?.model == "")
  }

  @Test func preservesOnlyAuthorizedCallsAndCountsUniqueSessionsByLocalDay() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let a = Account(provider: .codex, name: "hidden@example.com")
    let b = Account(provider: .agy, name: "private")
    let sample = try #require(UsageSample(model: "gpt-5.4", tokens: UsageTokens(input: 1_000, output: 10)))
    let unknown = try #require(UsageSample(model: "custom", tokens: UsageTokens(input: 90, output: 10)))
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
    let now = try #require(calendar.date(from: DateComponents(year: 2026, month: 3, day: 11, hour: 12)))
    let start = UsageReport.start(days: 7, now: now, calendar: calendar)
    #expect(calendar.component(.day, from: start) == 5)
    #expect(calendar.component(.hour, from: start) == 0)
    do {
      let h = try History(folder: root)
      for date in [start.addingTimeInterval(-1), start, now] {
        try h.recordUsage([sample], account: a, session: "raw-session-id", at: date)
      }
      try h.recordUsage([unknown], account: b, session: "raw-session-id", at: now)
      let rows = try h.query("SELECT account, session FROM usage_call", []) {
        (History.string($0, 0), History.string($0, 1))
      }
      #expect(rows.allSatisfy { $0.0?.count == 64 && $0.1?.count == 64 })
    }
    let reopened = try History(folder: root)
    #expect(try reopened.usageCalls(accounts: [], since: start).isEmpty)
    #expect(try reopened.usageCalls(accounts: [a], since: start).count == 2)
    let report = try UsageReport(calls: reopened.usageCalls(accounts: [a, b], since: start),
                                 days: 7, now: now, calendar: calendar)
    #expect(report.summary.total.tokens.total == 2_120)
    #expect(report.summary.total.sessions.count == 2)
    #expect(report.summary.total.unpriced == 1)
    #expect(report.summary.providers[.codex]?.sessions.count == 1)
    #expect(report.days.count == 2)
    #expect(report.dates.count == 7)
    #expect(report.models["gpt-5.4"]?.total.tokens.total == 2_020)
  }
}
