import Combine
import Foundation

struct AccountUsage: Codable {
  enum State: Codable, Equatable {
    case idle
    case loading(UUID)
    case ready
    case unavailable(String)
  }

  var state: State = .idle
  var reading = UsageReading()
  var updatedAt: Date?
  var attemptedAt: Date?

  var loading: Bool {
    if case .loading = state { return true }
    return false
  }

  func currentWindows(at date: Date) -> [UsageWindow] {
    reading.windows.filter { $0.isCurrent(at: date) }
  }

  func needsRefresh(at date: Date) -> Bool {
    guard !loading else { return false }
    let last = max(updatedAt ?? .distantPast, attemptedAt ?? .distantPast)
    guard let attemptedAt, date.timeIntervalSince(attemptedAt) < 300 else { return true }
    return reading.windows.contains { window in
      guard let reset = window.resetsAt else { return false }
      return reset > last && reset <= date
    }
  }
}

struct TurnUsage: Codable, Equatable {
  let jobID: String?
  let tokens: UsageTokens
  let date: Date
}

@MainActor
final class UsageStore: ObservableObject {
  @Published private(set) var accounts: [String: AccountUsage] = [:]
  @Published private(set) var turns: [String: [String: TurnUsage]] = [:]

  func reflect(_ values: [String: AccountUsage], turns: [String: [String: TurnUsage]]) {
    if self.turns != turns { self.turns = turns }
    for (id, value) in values where accounts[id]?.loading != true &&
      (accounts[id]?.updatedAt ?? .distantPast) < (value.updatedAt ?? .distantPast) {
      var incoming = value
      // Runtime notifications must not reset the UI's independent polling schedule.
      incoming.attemptedAt = accounts[id]?.attemptedAt
      accounts[id] = incoming
    }
  }

  func lastTurn(for accountID: String, botID: String) -> TurnUsage? {
    turns[botID]?[accountID]
  }

  func receive(
    _ reading: UsageReading, accountID: String, botID: String, jobID: String?,
    at date: Date = Date()
  ) {
    if let tokens = reading.tokens {
      turns[botID, default: [:]][accountID] = TurnUsage(jobID: jobID, tokens: tokens, date: date)
    }
    guard !reading.windows.isEmpty else { return }
    var value = accounts[accountID] ?? AccountUsage()
    let changed = Set(reading.windows.map(\.id))
    let other = value.currentWindows(at: date).filter { !changed.contains($0.id) }
    value.reading = UsageReading(
      windows: reading.windows + other, plan: reading.plan ?? value.reading.plan,
      credits: reading.credits ?? value.reading.credits)
    value.updatedAt = date
    if !value.loading { value.state = .ready }
    accounts[accountID] = value
  }

  func begin(_ id: String, at date: Date = Date(), force: Bool = false) -> UUID? {
    var value = accounts[id] ?? AccountUsage()
    guard !value.loading, force || value.needsRefresh(at: date) else { return nil }
    let ticket = UUID()
    value.state = .loading(ticket)
    value.attemptedAt = date
    accounts[id] = value
    return ticket
  }

  func finish(
    _ id: String, ticket: UUID, result: Result<UsageReading, MantaError>, at date: Date = Date()
  ) {
    guard var value = accounts[id], value.state == .loading(ticket) else { return }
    if let updated = value.updatedAt, let started = value.attemptedAt, updated > started {
      value.state = .ready
      accounts[id] = value
      return
    }
    switch result {
    case .success(let reading):
      value.state = .ready
      value.reading = reading
      value.updatedAt = date
    case .failure(let error):
      value.state = .unavailable(error.localizedDescription)
    }
    accounts[id] = value
  }

  func clear(_ id: String) {
    accounts[id] = nil
    for bot in Array(turns.keys) { turns[bot]?[id] = nil }
  }
}
