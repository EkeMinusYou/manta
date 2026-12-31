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

extension TurnMetrics {
  static func claudeSamples(_ message: WireObject, model: String, tokens: UsageTokens?) -> [UsageSample] {
    let models = dict(message["modelUsage"])
    let samples = models.keys.sorted().compactMap { key -> UsageSample? in
      let row = dict(models[key])
      let parts = UsageTokens(
        input: count(row["inputTokens"]), output: count(row["outputTokens"]),
        cacheRead: count(row["cacheReadInputTokens"]), cacheWrite: count(row["cacheCreationInputTokens"]))
      return UsageSample(model: key, tokens: parts, reportedCost: UsageReading.number(row["costUSD"]))
    }
    if !samples.isEmpty, samples.count == models.count { return samples }
    guard let tokens, let sample = UsageSample(
      model: models.count > 1 ? "" : models.keys.first ?? model,
      tokens: tokens, reportedCost: UsageReading.number(message["total_cost_usd"]))
    else { return [] }
    return [sample]
  }

  static func acpSample(_ reading: WireObject, model: String, tokens: UsageTokens) -> UsageSample? {
    guard let input = tokens.input, let output = tokens.output else { return nil }
    var parts = tokens
    parts.cacheRead = count(reading["cachedReadTokens"])
    parts.cacheWrite = count(reading["cachedWriteTokens"])
    let total = UsageReading.number(reading["totalTokens"])
    let includesCache = total == Double(input) + Double(output)
    return UsageSample(model: model, tokens: parts, reasoning: count(reading["thoughtTokens"]),
                       includesCache: includesCache)
  }
}

// Codex repeats the last call alongside thread-wide totals, including on resume.
struct CodexMeter {
  var model = ""
  private var previous: Int?

  mutating func reading(_ usage: WireObject) -> UsageReading? {
    guard let tokens = TurnMetrics.codex(usage) else { return nil }
    let total = UsageReading.number(dict(usage["total"])["totalTokens"]).flatMap(Int.init(exactly:))
    if let total, total == previous { return nil }
    let reasoning = UsageReading.number(dict(usage["last"])["reasoningOutputTokens"]).flatMap(Int.init(exactly:))
    let sample = UsageSample(model: model, tokens: tokens, reasoning: reasoning, includesCache: true)
    if sample != nil { previous = total }
    return UsageReading(tokens: tokens, samples: sample.map { [$0] })
  }
}
