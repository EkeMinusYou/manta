import Foundation

extension Account {
  private var usageTitle: String {
    label.components(separatedBy: " · ").filter { !$0.contains("@") }.joined(separator: " · ")
  }

  func usageLabel(in accounts: [Account]) -> String {
    let title = usageTitle
    let matches = accounts.filter { $0.provider == provider && $0.usageTitle == title }
    guard matches.count > 1, let index = matches.map(\.id).sorted().firstIndex(of: id) else {
      return title
    }
    return "\(title) \(index + 1)"
  }
}

struct UsageGroup: Identifiable {
  let name: String?
  var windows: [UsageWindow]
  var id: String? { name }

  var title: String? {
    switch name?.lowercased() {
    case "gemini models": "Gemini"
    case "claude and gpt models", "claude and gpt": "Claude / GPT"
    default: name
    }
  }
}

struct UsageSummary: Identifiable {
  var id: String { account.id }
  let account: Account
  let quota: AccountUsage
  let turn: TurnUsage?
  let groups: [UsageGroup]

  @MainActor
  init(account: Account, usage: UsageStore, botID: String, at date: Date) {
    self.account = account
    quota = usage.accounts[account.id] ?? AccountUsage()
    turn = usage.lastTurn(for: account.id, botID: botID)
    let windows = quota.currentWindows(at: date)
    var groups: [UsageGroup] = []
    for window in windows {
      if let index = groups.firstIndex(where: { $0.name == window.group }) {
        groups[index].windows.append(window)
      } else {
        groups.append(UsageGroup(name: window.group, windows: [window]))
      }
    }
    self.groups = groups
  }

  var problem: String? {
    if case .unavailable(let message) = quota.state { return message }
    return nil
  }

  var status: String? {
    if problem != nil { return groups.isEmpty ? "取得できません" : "前回の値" }
    if !groups.isEmpty { return nil }
    if let credits = quota.reading.credits { return "クレジット \(credits)" }
    return quota.loading ? "取得中…" : "更新待ち"
  }
}

extension UsageWindow {
  var shortLabel: String {
    switch label {
    case "5時間": "5h"
    case "週間": "週"
    case "月間": "月"
    case "日次": "日"
    default: label
    }
  }

  var percentText: String {
    guard let usedPercent else { return limited ? "上限到達" : "—" }
    if usedPercent > 0 && usedPercent < 0.1 { return "<0.1%" }
    if usedPercent > 99.9 && usedPercent < 100 { return ">99.9%" }
    return usedPercent.formatted(.number.precision(.fractionLength(0...1))) + "%"
  }

  var resetText: String? {
    guard let resetsAt else { return nil }
    let format = Date.FormatStyle.dateTime.locale(Locale(identifier: "ja_JP"))
    let when =
      Calendar.current.isDateInToday(resetsAt)
      ? resetsAt.formatted(format.hour().minute())
      : resetsAt.formatted(format.month().day().hour().minute())
    return "\(when) にリセット"
  }

  var caution: Bool { limited || (usedPercent ?? 0) >= 85 }
}
