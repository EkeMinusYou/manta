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
  var problemID: String?
  var children: [NativeChild]?
  var blockedRequest: Bool?

  var guidance: String? {
    if blockedRequest == true { return "担当 Bot からの再委任や予約は実行できません。メイン担当から直接依頼してください。" }
    switch outcome {
    case .failed, .notStarted:
      return "「タスク」で担当 Bot またはワーカーを開き、詳細を確認してください。"
    default: return nil
    }
  }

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

struct SpecialistRun: Codable {
  let workID: String
  let delegationID: String
  var key: String { "delegation/" + delegationID }
}

extension Library {
  func deliveries(for id: String) -> Set<String> {
    var ids = Set<String>()
    for receipt in receipts ?? [] {
      guard let assignments = receipt.delegations else { continue }
      if receipt.botID == id {
        if let report = receipt.reportID { ids.insert(report) }
        if receipt.choice.accountID.isEmpty {
          ids.insert(receipt.origin)
          if let response = receipt.response { ids.insert(response) }
        }
      }
      for entry in assignments where entry.botID == id {
        if let result = entry.resultID { ids.insert(result) }
      }
    }
    return ids
  }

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
