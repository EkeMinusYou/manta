import Foundation

extension Store {
  func invoke(_ action: RuntimeCommand) throws {
    guard let profiles, let profileID, readable else { throw RuntimeSocket.unavailable }
    try profiles.remote(.perform(profileID, selected, page, action))
  }

  @discardableResult
  func forward(_ action: RuntimeCommand) -> Bool {
    attempt { try invoke(action) }
  }
}

extension ProfileController {
  var revisions: [String: UUID] { stores.mapValues(\.runtimeRevision) }

  private var known: [String: RuntimeVersions] { stores.compactMapValues(\.receivedVersions) }

  func remote(_ operation: RuntimeRequest.Operation) throws {
    guard let runtime else { throw RuntimeSocket.unavailable }
    let reply = try runtime.exchange(RuntimeRequest(operation: operation, revisions: revisions, known: known))
    switch operation {
    case .perform, .poll: break
    default: try reloadMirrors(reply)
    }
    apply(reply)
    if let problem = reply.problem { throw MantaError(problem) }
  }

  func apply(_ reply: RuntimeReply) {
    for (id, state) in reply.states { stores[id]?.reflect(state) }
  }

  func pollRuntime() async {
    guard let runtime, !polling else { return }
    polling = true
    defer { polling = false }
    let before = revisions
    let request = RuntimeRequest(operation: .poll, revisions: before, known: known)
    do {
      let reply = try await Task.detached {
        try runtime.exchange(request)
      }.value
      // A command may have committed while the poll was in flight.
      for (id, state) in reply.states where stores[id]?.runtimeRevision == before[id] {
        stores[id]?.reflect(state)
      }
      failedPolls = 0
    } catch {
      failedPolls += 1
      if failedPolls == 4 { active?.error = RuntimeSocket.unavailable.localizedDescription }
      if failedPolls % 6 == 0 {
        _ = try? await Task.detached { try runtime.connect() }.value
      }
    }
  }
}
