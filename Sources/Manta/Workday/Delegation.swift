import Foundation

struct Delegation: Identifiable, Codable, Equatable {
  enum State: Codable, Equatable {
    case proposed
    case running
    case workers(WorkOutcome)
    case finished(WorkOutcome)
  }

  var id = UUID().uuidString
  let botID: String
  let name: String
  let choice: Choice
  var state = State.proposed
  var requestID: String?
  var resultID: String?

  var key: String { "delegation/" + id }
  var outcome: WorkOutcome? {
    if case .finished(let outcome) = state { return outcome }
    return nil
  }

  var label: String {
    switch state {
    case .proposed: "確認待ち"
    case .running: "実行中"
    case .workers: "ワーカーに依頼中"
    case .finished(let outcome): outcome.rawValue
    }
  }
}

struct SpecialistRun {
  let workID: String
  let delegationID: String
  var key: String { "delegation/" + delegationID }
}

extension Library {
  mutating func recoverDelegations() {
    guard var saved = receipts else { return }
    for index in saved.indices {
      guard var group = saved[index].delegations, saved[index].reportID == nil else { continue }
      for i in group.indices where group[i].outcome == nil {
        group[i].state = .finished(.interrupted)
      }
      saved[index].delegations = group
      saved[index].outcome = .combined(group.compactMap(\.outcome) + [saved[index].outcome ?? .interrupted])
    }
    receipts = saved
  }
}
