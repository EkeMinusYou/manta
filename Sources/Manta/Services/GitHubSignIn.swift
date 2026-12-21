import Combine
import Foundation

@MainActor
final class GitHubSignIn: ObservableObject {
  enum Stage: Equatable {
    case idle, setup, requesting, code(GitHubOAuth.Code)
  }

  @Published private(set) var stage: Stage
  @Published private(set) var grant: GitHubGrant?
  @Published private(set) var warning: String?
  @Published var clientID = ""
  let registrationURL = GitHubOAuth.registrationURL(name: "Manta Reviews " + UUID().uuidString.prefix(10))
  private var task: Task<Void, Never>?

  init(stage: Stage = .idle) { self.stage = stage }

  func setup(_ suggestedID: String?) {
    cancel()
    if clientID.isEmpty { clientID = suggestedID ?? "" }
    stage = .setup
  }

  func cancel() {
    task?.cancel()
    task = nil
    stage = .idle
    warning = nil
  }

  func close() {
    cancel()
    clientID = ""
    grant = nil
  }

  func start(_ oauth: GitHubOAuth, clientID input: String) {
    let fromSetup = stage == .setup
    cancel()
    let id = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard GitHubOAuth.validClientID(id) else {
      clientID = ""
      warning = GitHubOAuth.invalidID.message
      stage = .setup
      return
    }
    clientID = id
    stage = .requesting
    task = Task {
      do {
        let authorization = try await oauth.signIn(clientID: id) { code in
          guard !Task.isCancelled else { return }
          self.stage = .code(code)
        }
        try Task.checkCancellation()
        grant = authorization
        stage = .idle
      } catch {
        guard !Task.isCancelled else { return }
        warning = ServiceClient.failure(error).message
        stage = fromSetup ? .setup : .idle
      }
      task = nil
    }
  }
}
