import Foundation

struct UsageTotals: Sendable {
  var tokens = UsageParts()
  var cost = UsageParts()
  var savings = 0.0
  var priced = 0
  var unpriced = 0
  var unknownSavings = false
  private(set) var sessions = Set<String>()

  mutating func add(_ sample: UsageSample, session: String) {
    sessions.insert(session)
    tokens.add(sample.tokens)
    if let amount = sample.cost {
      cost.add(amount)
      priced += 1
    } else {
      unpriced += 1
    }
    savings += sample.savings ?? 0
    if sample.savings == nil && sample.tokens.read > 0 { unknownSavings = true }
  }
}

struct UsageBreakdown: Sendable {
  var total = UsageTotals()
  var providers: [Provider: UsageTotals] = [:]

  mutating func add(_ sample: UsageSample, from call: UsageCall) {
    total.add(sample, session: call.session)
    providers[call.provider, default: UsageTotals()].add(sample, session: call.session)
  }
}

struct UsageReport: Sendable {
  var summary = UsageBreakdown()
  var dates: [Date]
  var days: [Date: UsageBreakdown] = [:]
  var models: [String: UsageBreakdown] = [:]
  var providers: [Provider] {
    Provider.allCases.filter { summary.providers[$0] != nil }
  }

  static func start(days: Int, now: Date, calendar: Calendar) -> Date {
    let today = calendar.startOfDay(for: now)
    return calendar.date(byAdding: .day, value: 1 - days, to: today) ?? today
  }

  init(calls: [UsageCall], days count: Int, now: Date = .now, calendar: Calendar = .current) {
    let start = Self.start(days: count, now: now, calendar: calendar)
    dates = (0..<count).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
    for call in calls where call.date >= start && call.date <= now {
      let day = calendar.startOfDay(for: call.date)
      for sample in call.samples {
        summary.add(sample, from: call)
        days[day, default: UsageBreakdown()].add(sample, from: call)
        models[sample.model, default: UsageBreakdown()].add(sample, from: call)
      }
    }
  }
}
