import Foundation

// Search only the messages referenced by a request, even if another conversation uses the same ID.
struct ResultSearch: Equatable {
  struct Link: Equatable {
    let workID: String
    let conversation: String
    let message: String
  }

  let term: String
  let links: [Link]

  init(_ term: String, items: [WorkItem]) {
    self.term = term.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !self.term.isEmpty else { links = []; return }
    var targets: [Link] = []
    for item in items {
      for step in item.executions {
        if let saved = step.receipt {
          for message in [saved.origin, saved.response, saved.reportID].compactMap({ $0 }) {
            targets.append(Link(workID: item.id, conversation: saved.botID, message: message))
          }
        }
      }
      if let receipt = item.receipt {
        for message in [receipt.origin, receipt.response, receipt.reportID].compactMap({ $0 }) {
          targets.append(Link(workID: item.id, conversation: receipt.botID, message: message))
        }
        for delegation in item.delegations {
          for message in [delegation.requestID, delegation.resultID, delegation.problemID].compactMap({ $0 }) {
            targets.append(Link(workID: item.id, conversation: delegation.botID, message: message))
          }
        }
      }
      for job in item.jobs {
        if let result = job.resultMessageID {
          targets.append(Link(workID: item.id, conversation: job.botID, message: result))
        }
      }
    }
    links = targets
  }

  @MainActor
  func matches(in store: Store) async throws -> Set<String> {
    var found: Set<String> = []
    for (id, group) in Dictionary(grouping: links, by: \.conversation) {
      try Task.checkCancellation()
      let history = try store.history(id)
      let term = self.term
      let ids = group.map(\.message)
      let job = Task.detached(priority: .userInitiated) {
        try history.matchingIDs(ids, containing: term)
      }
      let matching = try await withTaskCancellationHandler {
        try await job.value
      } onCancel: {
        job.cancel()
      }
      for link in group where matching.contains(link.message) { found.insert(link.workID) }
    }
    return found
  }
}
