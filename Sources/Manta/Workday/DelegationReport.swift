import Foundation

extension Store {
  func hasDelegations(_ key: String?) -> Bool {
    guard let key else { return false }
    return library.receipts?.first(where: { $0.id == key })?.delegations?.isEmpty == false
  }

  func resumeDelegation(for job: Job) {
    guard let key = job.workID, let id = job.delegationID,
      let receipt = library.receipts?.first(where: { $0.id == key }), receipt.reportID == nil,
      var entry = receipt.delegations?.first(where: { $0.id == id && $0.botID == job.botID }),
      let outcome = entry.outcome else { return }
    entry.state = .workers(outcome)
    setDelegation(entry, in: key)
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
      let reportID = first.id
      if try history(receipt.botID).message(reportID) == nil {
        let report = try renderReport(group, jobs: related, unstarted: receipt.unstartedCount ?? 0)
        try record(receipt.botID, "assistant", report, requestID: receipt.origin, messageID: reportID)
      }
      library.receipts?[index].reportID = reportID
    }
  }

  private func renderReport(_ group: [Delegation], jobs: [Job], unstarted: Int) throws -> String {
    var sections = [String]()
    if unstarted > 0 {
      sections.append("**未実行 · \(unstarted) 件**\n\n依頼先を確認できなかった提案があります。元の依頼の下に理由を表示しています。")
    }
    for entry in group {
      var parts = ["**\(entry.name) · \(entry.label)**"]
      if let id = entry.resultID, let result = try history(entry.botID).message(id),
         result.requestID == entry.requestID, result.role == "assistant" {
        parts.append(result.text)
      }
      if let guidance = entry.guidance { parts.append(guidance) }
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
