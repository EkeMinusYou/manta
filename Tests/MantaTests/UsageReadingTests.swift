import Foundation
import Testing

@testable import Manta

struct UsageReadingTests {
  @Test func codexUsesEachReportedWindowOnce() throws {
    let base: WireObject = [
      "limitId": "codex", "planType": "pro",
      "primary": ["usedPercent": 0, "windowDurationMins": 300, "resetsAt": 1_900_000_001],
      "secondary": ["usedPercent": 53.5, "windowDurationMins": 10_080],
      "credits": ["balance": "13.5"],
    ]
    let model: WireObject = [
      "limitName": "Long context",
      "primary": ["usedPercent": 100, "windowDurationMins": 43200],
    ]
    let reading = UsageReading.codex([
      "rateLimits": base, "rateLimitsByLimitId": ["codex": base, "model": model],
    ])
    #expect(reading.plan == "pro")
    #expect(reading.credits == "13.5")
    #expect(reading.windows.map(\.usedPercent) == [0, 53.5, 100])
    #expect(reading.windows.map(\.label) == ["5時間", "週間", "30日"])
    let short = try #require(reading.windows.first)
    #expect(short.isCurrent(at: Date(timeIntervalSince1970: 1_900_000_000)))
    #expect(!short.isCurrent(at: Date(timeIntervalSince1970: 1_900_000_001)))
    #expect(reading.windows.last?.group == "Long context")
    #expect(reading.windows.last?.limited == true)
  }

  @Test func missingOrInvalidReadingsDoNotLookLikeAvailableQuota() {
    for invalid in [false, -2, Double.nan, NSNull(), "10"] as [Any] {
      let reading = UsageReading.codex(["rateLimits": ["primary": ["usedPercent": invalid]]])
      #expect(reading.windows.isEmpty)
    }
    let window = UsageReading.codex([
      "rateLimits": ["secondary": ["usedPercent": 23, "resetsAt": 0]]
    ]).windows.first
    #expect(window?.usedPercent == 23)
    #expect(window?.resetsAt == nil)
  }

  @Test func codexHandlesSpendOnlyPlansWithoutInventingAUsageRateForUnlimitedPlans() throws {
    let cap: WireObject = ["remainingPercent": 72, "resetsAt": 1_900_000_000, "limit": "50"]
    let reading = UsageReading.codex(["rateLimits": ["individualLimit": cap]])
    let window = try #require(reading.windows.first)
    #expect(window.usedPercent == 28)
    #expect(window.label == "月間")
    #expect(window.resetsAt == Date(timeIntervalSince1970: 1_900_000_000))
    let withoutCap = UsageReading.codex([
      "rateLimits": [
        "individualLimit": ["remainingPercent": 100, "limit": "unlimited"],
        "credits": ["hasCredits": false, "balance": "0.00"],
      ]
    ])
    #expect(withoutCap.windows.isEmpty)
    #expect(withoutCap.credits == nil)
    let regular = UsageReading.codex([
      "rateLimits": [
        "individualLimit": cap, "primary": ["usedPercent": 5, "windowDurationMins": 300],
      ]
    ])
    #expect(regular.windows.map(\.label) == ["5時間"])
  }
}
