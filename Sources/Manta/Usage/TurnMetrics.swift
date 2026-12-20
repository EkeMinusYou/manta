import Foundation

enum TurnMetrics {
  static func codex(_ reading: WireObject) -> UsageTokens? {
    let last = dict(reading["last"])
    guard !last.isEmpty else { return nil }
    return present(
      UsageTokens(
        input: count(last["inputTokens"]), output: count(last["outputTokens"]),
        cacheRead: count(last["cachedInputTokens"]),
        cacheWrite: count(last["cacheWriteInputTokens"]),
        contextUsed: count(last["totalTokens"]),
        contextLimit: count(reading["modelContextWindow"])))
  }

  static func claudeTokens(_ reading: WireObject) -> UsageTokens? {
    present(
      UsageTokens(
        input: count(reading["input_tokens"]), output: count(reading["output_tokens"]),
        cacheRead: count(reading["cache_read_input_tokens"]),
        cacheWrite: count(reading["cache_creation_input_tokens"])))
  }

  static func claudeWindows(_ reading: WireObject) -> [UsageWindow] {
    let unified = dict(reading["unifiedWindows"])
    let active = str(reading["rateLimitType"])
    let windows: [(String, String, String?)] = [
      ("five_hour", "5時間", nil),
      ("seven_day", "週間", nil),
      ("seven_day_sonnet", "週間", "Sonnet"),
      ("seven_day_opus", "週間", "Opus"),
      ("seven_day_fable", "週間", "Fable"),
      ("seven_day_overage_included", "週間", "追加枠"),
    ]
    var limits = windows.compactMap { id, label, group in
      claudeWindow(
        id: id, label: label, group: group, data: dict(unified[id]),
        fallback: id == active ? reading : [:])
    }
    if !windows.contains(where: { $0.0 == active }),
      let unknown = claudeWindow(id: "unspecified", label: "利用枠", group: nil, data: reading)
    {
      limits.append(unknown)
    }
    return limits
  }

  static func acpContext(_ update: WireObject) -> UsageTokens? {
    guard let used = count(update["used"]), let size = count(update["size"]), size > 0
    else { return nil }
    return UsageTokens(contextUsed: used, contextLimit: size)
  }

  static func acpResult(_ reading: WireObject, context: UsageTokens?) -> UsageTokens? {
    let input = count(reading["inputTokens"])
    let output = count(reading["outputTokens"])
    guard input != nil || output != nil else { return nil }
    return UsageTokens(
      input: input, output: output, contextUsed: context?.contextUsed,
      contextLimit: context?.contextLimit)
  }

  private static func claudeWindow(
    id: String, label: String, group: String?, data: WireObject, fallback: WireObject = [:]
  ) -> UsageWindow? {
    let utilization =
      UsageReading.number(data["utilization"]) ?? UsageReading.number(fallback["utilization"])
    let reset =
      UsageReading.timestamp(data["resetsAt"]) ?? UsageReading.timestamp(fallback["resetsAt"])
    let rejected = str(fallback["status"]) == "rejected" || str(data["status"]) == "rejected"
    guard utilization != nil || reset != nil || rejected else { return nil }
    return UsageWindow(
      id: "claude/" + id, label: label, group: group,
      usedPercent: utilization.map { min(1, $0) * 100 }, resetsAt: reset,
      limited: rejected || (utilization ?? 0) >= 1)
  }

  private static func count(_ value: Any?) -> Int? {
    UsageReading.number(value).flatMap { Int(exactly: $0) }
  }

  private static func present(_ tokens: UsageTokens) -> UsageTokens? {
    tokens == UsageTokens() ? nil : tokens
  }
}
