import Foundation
import Testing

@testable import Manta

@MainActor
struct ProfileCredentialsTests {
  @Test func keychainNamesReserveTheLegacyServiceForTheLegacyProfile() {
    let first = UUID().uuidString
    let second = UUID().uuidString
    let legacy = ServiceLogin(scope: nil).serviceName
    let firstService = ServiceLogin(scope: first).serviceName
    let secondService = ServiceLogin(scope: second).serviceName

    #expect(legacy == "com.ekeminusyou.manta.services")
    #expect(firstService == ServiceLogin(scope: first).serviceName)
    #expect(Set([legacy, firstService, secondService]).count == 3)
  }

  @Test func serviceTransportDisablesSharedHTTPStorage() {
    let configuration = ServiceClient.session.configuration
    #expect(configuration.urlCache == nil)
    #expect(configuration.httpCookieStorage == nil)
    #expect(!configuration.httpShouldSetCookies)
    #expect(configuration.urlCredentialStorage == nil)
  }

  @Test func restoredProfilesUseOnlyTheirOwnCredentialsForTheSameConnection() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let keychain = ProfileCredentialFixture()
    let first = UUID().uuidString
    let second = UUID().uuidString
    let connection = ServiceConnection(kind: .gitea, name: "work", server: "https://example.org",
                                       scopes: ["team/app"], keepLogin: true)

    func hub(_ scope: String?, token: String) -> ServiceHub {
      ServiceHub(home: scope.map { root.appendingPathComponent($0) } ?? root, keychainScope: scope,
                 credentials: keychain.store(for: scope), transport: { request in
        #expect(request.value(forHTTPHeaderField: "Authorization") == "token " + token)
        let json = request.url?.lastPathComponent == "user" ? #"{"login":"\#(token)"}"# : "[]"
        return try ServiceTests.response(request, json)
      })
    }

    try hub(nil, token: "legacy-fixture").configure(connection, token: "legacy-fixture")
    let firstHub = hub(first, token: "first-fixture")
    try firstHub.configure(connection, token: "first-fixture")
    try hub(second, token: "second-fixture").configure(connection, token: "second-fixture")

    let restoredFirst = hub(first, token: "first-fixture")
    restoredFirst.refresh()
    try await FlowTests().wait { restoredFirst.loading.isEmpty }
    #expect(restoredFirst.snapshots[connection.id]?.account == "first-fixture")

    try firstHub.disconnect(connection)
    #expect(hub(first, token: "first-fixture").connections.isEmpty)
    #expect(throws: ServiceFailure.self) { try restoredFirst.configure(connection, token: "") }
    restoredFirst.refresh()
    let restoredLegacy = hub(nil, token: "legacy-fixture")
    let restoredSecond = hub(second, token: "second-fixture")
    restoredLegacy.refresh()
    restoredSecond.refresh()
    try await FlowTests().wait {
      restoredFirst.loading.isEmpty && restoredLegacy.loading.isEmpty && restoredSecond.loading.isEmpty
    }
    #expect(restoredFirst.snapshots[connection.id]?.warning == "fixture credential missing")
    #expect(restoredLegacy.snapshots[connection.id]?.account == "legacy-fixture")
    #expect(restoredSecond.snapshots[connection.id]?.account == "second-fixture")
  }
}

private final class ProfileCredentialFixture: @unchecked Sendable {
  private let lock = NSLock()
  private var passwords = [String: [String: String]]()

  func store(for scope: String?) -> ServiceCredentialStore {
    let service = ServiceLogin(scope: scope).serviceName
    return ServiceCredentialStore(read: { connection in
      try self.lock.withLock {
        guard let token = self.passwords[service]?[connection.identity] else {
          throw ServiceFailure(message: "fixture credential missing")
        }
        return token
      }
    }, store: { token, connection in
      self.lock.withLock { self.passwords[service, default: [:]][connection.identity] = token }
    }, remove: { connection in
      self.lock.withLock { self.passwords[service]?[connection.identity] = nil }
    })
  }
}
