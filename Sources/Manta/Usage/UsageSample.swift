import Foundation

// All five buckets are disjoint, even when the wire format includes cache or reasoning in totals.
struct UsageParts: Codable, Equatable, Sendable {
  var input = 0.0
  var read = 0.0
  var write = 0.0
  var reasoning = 0.0
  var output = 0.0
  var unspecified = 0.0
  var total: Double { input + read + write + reasoning + output + unspecified }

  mutating func add(_ other: Self) {
    input += other.input
    read += other.read
    write += other.write
    reasoning += other.reasoning
    output += other.output
    unspecified += other.unspecified
  }
}

struct UsageSample: Codable, Equatable, Sendable {
  let model: String
  let tokens: UsageParts
  let cost: UsageParts?
  let savings: Double?

  init?(model: String, tokens: UsageTokens, reasoning: Int? = nil,
        includesCache: Bool = false, reportedCost: Double? = nil) {
    guard let input = tokens.input, let output = tokens.output else { return nil }
    let read = Double(tokens.cacheRead ?? 0), write = Double(tokens.cacheWrite ?? 0)
    let fresh = Double(input) - (includesCache ? read + write : 0)
    let thought = Double(reasoning ?? 0)
    guard fresh >= 0, thought <= Double(output), input > 0 || output > 0 || read + write > 0 else { return nil }
    let parts = UsageParts(input: fresh, read: read, write: write, reasoning: thought, output: Double(output) - thought)
    self.tokens = parts
    self.model = model.range(of: #"^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,127}$"#, options: .regularExpression) == nil ? "" : model
    let rate = Rate.lookup(self.model, prompt: fresh + read + write)
    savings = rate.map { read * ($0.input - $0.read) / 1e6 }
    let estimate = rate.map {
      UsageParts(input: fresh * $0.input / 1e6, read: read * $0.read / 1e6,
                 write: write * $0.write / 1e6, output: Double(output) * $0.output / 1e6)
    }
    if let reportedCost, reportedCost.isFinite, reportedCost >= 0,
      estimate == nil || abs((estimate?.total ?? 0) - reportedCost) > 0.000001 {
      cost = UsageParts(unspecified: reportedCost)
    } else {
      cost = estimate
    }
  }

  // Standard text rates in USD per million tokens. Freeze the result when recording a call.
  // Sources and exclusions are documented in docs/USAGE.md.
  private struct Rate {
    let input, read, output, write: Double

    init(_ input: Double, _ read: Double, _ output: Double, write: Double? = nil) {
      self.input = input
      self.read = read
      self.output = output
      self.write = write ?? input * 1.25
    }

    static func lookup(_ name: String, prompt: Double) -> Self? {
      let model = name.lowercased().replacingOccurrences(
        of: #"-(?:\d{4}-\d{2}-\d{2}|\d{8})$"#, with: "", options: .regularExpression)
      let long = prompt > 272_000
      switch model {
      case "gpt-6.3-astra": return long ? Rate(16, 0.8, 60) : Rate(8, 0.4, 40)
      case "gpt-6.2-sol": return long ? Rate(4, 0.2, 15) : Rate(2, 0.1, 10)
      case "gpt-6.1-terra": return long ? Rate(2, 0.1, 7.5) : Rate(1, 0.05, 5)
      case "gpt-6-luna": return long ? Rate(0.2, 0.02, 0.75) : Rate(0.1, 0.01, 0.5)
      case "gpt-5.5": return long ? Rate(10, 1, 45) : Rate(5, 0.5, 30)
      case "gpt-5.4": return long ? Rate(5, 0.5, 22.5) : Rate(2.5, 0.25, 15)
      case "gpt-5.4-mini": return Rate(0.75, 0.075, 4.5)
      case "gpt-5.3-codex", "gpt-5.2-codex": return Rate(1.75, 0.175, 14)
      case "claude-fable-5-2": return Rate(8, 0.2, 40)
      case "claude-opus-5-6", "claude-opus-5-5": return Rate(4, 0.2, 20)
      case "claude-sonnet-5-6": return Rate(2, 0.1, 10)
      case "claude-haiku-5-5": return prompt > 100_000 ? Rate(0.5, 0.05, 2.5) : Rate(0.1, 0.01, 0.5)
      case "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-opus-4-5":
        return Rate(5, 0.5, 25)
      case "claude-sonnet-4-6", "claude-sonnet-4-5", "claude-sonnet-4": return Rate(3, 0.3, 15)
      case "claude-haiku-4-5": return Rate(1, 0.1, 5)
      case "gemini-4-carbon": return Rate(4, 0.2, 20, write: 4)
      case "gemini-3.1-pro-preview": return prompt > 200_000 ? Rate(4, 0.4, 18, write: 4) : Rate(2, 0.2, 12, write: 2)
      case "gemini-3-flash-preview": return Rate(0.5, 0.05, 3, write: 0.5)
      default: return nil
      }
    }
  }
}
