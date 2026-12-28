import Foundation
import Testing

@testable import Manta

@MainActor
struct UsageSummaryTests {
  private let account = Account(provider: .agy, name: "office")
  private let now = Date(timeIntervalSince1970: 1_900_000_000)

  @Test func usageLabelsOmitEmailAndKeepDistinctAccountsIdentifiable() {
    let first = Account(provider: .codex, name: "a@example.com")
    let second = Account(provider: .codex, name: "b@example.com")
    let team = CLILink(
      provider: .go, directory: FileManager.default.temporaryDirectory,
      subject: "demo", label: "work@example.com · Studio").account()
    #expect(first.usageLabel(in: [first]) == "Codex")
    #expect(first.usageLabel(in: [second, first]) == "Codex 1")
    #expect(second.usageLabel(in: [first, second]) == "Codex 2")
    #expect(team.usageLabel(in: [team]) == "OpenCode Go · Studio")
    #expect(account.usageLabel(in: [account]) == "Antigravity · office")
    #expect(team.label == "OpenCode Go · work@example.com · Studio")
  }

  @Test func combinesRelatedWindowsAndKeepsUnknownRatesDistinctFromZero() throws {
    let usage = UsageStore()
    usage.receive(
      UsageReading(windows: [
        UsageWindow(id: "short", label: "5時間", group: "Gemini models", usedPercent: 0),
        UsageWindow(id: "claude", label: "5時間", group: "Claude and GPT models", limited: true),
        UsageWindow(
          id: "week", label: "週間", group: "Gemini models",
          resetsAt: now.addingTimeInterval(900)),
        UsageWindow(id: "gone", label: "週間", group: "Other", usedPercent: 95, resetsAt: now),
      ]), accountID: account.id, botID: "a", jobID: nil, at: now)
    let summary = UsageSummary(account: account, usage: usage, botID: "a", at: now)
    #expect(summary.status == nil)
    #expect(summary.groups.map(\.title) == ["Gemini", "Claude / GPT"])
    let windows = try #require(summary.groups.first?.windows)
    #expect(windows.map(\.shortLabel) == ["5h", "週"])
    #expect(windows.map(\.percentText) == ["0%", "—"])
    #expect(windows.last?.resetText?.contains("にリセット") == true)
    #expect(summary.groups.last?.windows.first?.percentText == "上限到達")
  }

  @Test func labelsWarningsAndOldDataWhenARefreshFails() throws {
    let usage = UsageStore()
    let window = UsageWindow(
      id: "week", label: "週間", usedPercent: 98, resetsAt: now.addingTimeInterval(15))
    usage.receive(
      UsageReading(windows: [window]), accountID: account.id, botID: "a", jobID: nil, at: now)
    let ticket = try #require(usage.begin(account.id, at: now, force: true))
    usage.finish(account.id, ticket: ticket, result: .failure(MantaError("通信エラー")))
    let stale = UsageSummary(account: account, usage: usage, botID: "a", at: now)
    #expect(stale.status == "前回の値")
    #expect(stale.problem == "通信エラー")
    #expect(stale.groups.first?.windows.first?.caution == true)
    let expired = UsageSummary(
      account: account, usage: usage, botID: "a", at: now.addingTimeInterval(16))
    #expect(expired.groups.isEmpty)
    #expect(expired.status == "取得できません")
  }
}
