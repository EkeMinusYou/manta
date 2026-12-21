import Foundation

extension Store {
  func hasDelegations(_ key: String?) -> Bool {
    guard let key else { return false }
    return library.receipts?.first(where: { $0.id == key })?.delegations?.isEmpty == false
  }

  func concludeReceipt(_ key: String?, _ outcome: WorkOutcome, delegationID: String? = nil) {
    guard let key, let index = library.receipts?.firstIndex(where: { $0.id == key }),
      let receipt = library.receipts?[index], receipt.reportID == nil else { return }
    if let delegationID, var entry = receipt.delegations?.first(where: { $0.id == delegationID }),
       case .workers(let previous) = entry.state {
      let combined = WorkOutcome.combined([previous, outcome])
      let waiting = pending.contains { $0.proposal?.delegationID == entry.id }
        || library.jobs.contains { $0.delegationID == entry.id && $0.active }
      entry.state = waiting ? .workers(combined) : .finished(combined)
      setDelegation(entry, in: key)
    } else {
      library.receipts?[index].outcome = .combined([receipt.outcome ?? .completed, outcome])
    }
    collectResults(key)
  }

  func recoverReports() {
    for receipt in library.receipts ?? [] where receipt.reportID == nil && receipt.delegations?.isEmpty == false {
      collectResults(receipt.id)
    }
  }

  func collectResults(_ key: String) {
    defer { save() }
    guard let index = library.receipts?.firstIndex(where: { $0.id == key }),
      let receipt = library.receipts?[index], receipt.reportID == nil,
      let group = receipt.delegations, let first = group.first,
      !group.contains(where: { $0.outcome == nil }),
      !pending.contains(where: { $0.workID == key })
    else { return }
    let related = library.jobs.filter { $0.workID == key }
    guard !related.contains(where: \.active) else { return }
    let outcomes = group.compactMap(\.outcome) + related.compactMap { WorkOutcome(rawValue: $0.status) }
    let overall = WorkOutcome.combined(outcomes + [receipt.outcome ?? .completed])
    library.receipts?[index].outcome = overall
    attempt {
      // A stable message ID keeps a retry after a failed metadata write idempotent.
      if try history(receipt.botID).message(first.id) == nil {
        let report = try renderReport(group, jobs: related)
        try record(receipt.botID, "assistant", report, requestID: receipt.origin, messageID: first.id)
      }
      library.receipts?[index].reportID = first.id
    }
  }

  private func renderReport(_ group: [Delegation], jobs: [Job]) throws -> String {
    var sections = [String]()
    for entry in group {
      var parts = ["**\(entry.name) · \(entry.label)**"]
      if let id = entry.resultID, let result = try history(entry.botID).message(id),
         result.requestID == entry.requestID, result.role == "assistant" {
        parts.append(result.text)
      }
      for job in jobs.reversed() where job.delegationID == entry.id {
        parts.append(try workerSummary(job))
      }
      sections.append(parts.joined(separator: "\n\n"))
    }
    for job in jobs.reversed() where job.delegationID == nil {
      sections.append(try workerSummary(job))
    }
    return sections.joined(separator: "\n\n")
  }

  private func workerSummary(_ job: Job) throws -> String {
    let label = "ワーカー · \(job.project.name) · \(job.status)"
    guard job.status == "完了", let id = job.resultMessageID, let message = try history(job.botID).message(id),
      message.role == "system" else { return label }
    return "ワーカー · " + message.text
  }
}
