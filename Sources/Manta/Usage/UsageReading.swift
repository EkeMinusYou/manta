import Foundation

struct UsageWindow: Codable, Identifiable, Equatable, Sendable {
  let id: String
  let label: String
  var group: String? = nil
  var usedPercent: Double? = nil
  var resetsAt: Date? = nil
  var limited = false

  func isCurrent(at date: Date) -> Bool {
    resetsAt.map { $0 > date } ?? true
  }
}

struct UsageTokens: Codable, Equatable, Sendable {
  var input: Int?
  var output: Int?
  var cacheRead: Int?
  var cacheWrite: Int?
  var contextUsed: Int?
  var contextLimit: Int?
}

struct UsageReading: Codable, Equatable, Sendable {
  var windows: [UsageWindow] = []
  var plan: String?
  var credits: String?
  var tokens: UsageTokens?
  var samples: [UsageSample]?

  static func number(_ value: Any?) -> Double? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
      number.doubleValue.isFinite, number.doubleValue >= 0
    else { return nil }
    return number.doubleValue
  }

  static func timestamp(_ value: Any?) -> Date? {
    guard let seconds = number(value), seconds > 0, seconds < 253_402_300_800 else { return nil }
    return Date(timeIntervalSince1970: seconds)
  }

  static func codex(_ data: WireObject) -> UsageReading {
    let primary = dict(data["rateLimits"])
    let all = dict(data["rateLimitsByLimitId"])
    let mainID = str(primary["limitId"]).isEmpty ? "codex" : str(primary["limitId"])
    var buckets = all
    if !primary.isEmpty && buckets[mainID] == nil { buckets[mainID] = primary }
    let ids = buckets.keys.sorted { left, right in
      if left == "codex" || right == "codex" { return right != "codex" }
      return left < right
    }
    let windows = ids.flatMap { id -> [UsageWindow] in
      let data = dict(buckets[id])
      let name = str(data["limitName"])
      let group = id == "codex" ? nil : (name.isEmpty ? id : name)
      let windows = ["primary", "secondary"].compactMap { key -> UsageWindow? in
        let value = dict(data[key])
        guard let used = number(value["usedPercent"]) else { return nil }
        let duration = number(value["windowDurationMins"]).flatMap { Int(exactly: $0) }
        let label: String
        switch duration {
        case 10_080: label = "週間"
        case 1_440: label = "日次"
        case let minutes? where minutes > 0:
          if minutes % 1440 == 0 {
            label = "\(minutes / 1440)日"
          } else if minutes % 60 == 0 {
            label = "\(minutes / 60)時間"
          } else {
            label = "\(minutes)分"
          }
        default: label = key == "primary" ? "短期" : "長期"
        }
        return UsageWindow(
          id: "\(id)/\(key)", label: label, group: group, usedPercent: min(100, used),
          resetsAt: timestamp(value["resetsAt"]), limited: used >= 100)
      }
      let cap = dict(data["individualLimit"])
      guard windows.isEmpty, str(cap["limit"]).lowercased() != "unlimited",
        let remaining = number(cap["remainingPercent"]), remaining <= 100
      else { return windows }
      return [
        UsageWindow(
          id: "\(id)/individual", label: "月間", group: group, usedPercent: 100 - remaining,
          resetsAt: timestamp(cap["resetsAt"]), limited: remaining == 0)
      ]
    }
    let base = (buckets["codex"] as? WireObject) ?? primary
    let plan = base["planType"] as? String ?? data["planType"] as? String
    let credits = dict(base["credits"])
    let balance: String?
    if credits["unlimited"] as? Bool == true {
      balance = "無制限"
    } else if credits["hasCredits"] as? Bool != false, let amount = credits["balance"] as? String,
      let value = Double(amount), value.isFinite, value >= 0
    {
      balance = amount
    } else {
      balance = nil
    }
    return UsageReading(windows: windows, plan: plan, credits: balance)
  }
}
