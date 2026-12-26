import Foundation
import Testing

@testable import Manta

@MainActor
struct ProfileCredentialsTests {
  @Test func keychainNamesReserveTheLegacyServiceForTheLegacyProfile() {
    var first = ProfileRecord(id: UUID().uuidString, name: "仕事", symbol: "briefcase", legacy: false)
    let second = ProfileRecord(id: UUID().uuidString, name: "個人", symbol: "person", legacy: false)
    let existing = ProfileRecord(id: UUID().uuidString, name: "旧版", symbol: "archivebox", legacy: true)
    let legacy = ServiceLogin(profile: existing).serviceName
    let firstService = ServiceLogin(profile: first).serviceName
    let secondService = ServiceLogin(profile: second).serviceName
    first.name = "プロジェクト"

    #expect(legacy == "com.ekeminusyou.manta.services")
    #expect(legacy == ServiceLogin(profile: nil).serviceName)
    #expect(firstService == ServiceLogin(profile: first).serviceName)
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
    try Library().save(root)
    var catalog = try ProfileCatalog(root: root)
    let legacy = try #require(catalog.profiles.first)
    let first = try catalog.create(name: "仕事", symbol: "briefcase")
    let second = try catalog.create(name: "個人", symbol: "person")
    #expect(legacy.legacy)
    let connection = ServiceConnection(kind: .gitea, name: "work", server: "https://example.org",
                                       scopes: ["team/app"], keepLogin: true)

    func hub(_ profile: ProfileRecord, token: String) throws -> ServiceHub {
      try ServiceHub(home: catalog.home(for: profile), profile: profile,
                 credentials: keychain.store(for:), transport: { request in
        #expect(request.value(forHTTPHeaderField: "Authorization") == "token " + token)
        let json = request.url?.lastPathComponent == "user" ? #"{"login":"\#(token)"}"# : "[]"
        return try ServiceTests.response(request, json)
      })
    }

    try hub(legacy, token: "legacy-fixture").configure(connection, token: "legacy-fixture")
    let firstHub = try hub(first, token: "first-fixture")
    try firstHub.configure(connection, token: "first-fixture")
    try hub(second, token: "second-fixture").configure(connection, token: "second-fixture")

    try catalog.update(id: first.id, name: "開発", symbol: "laptopcomputer")
    let renamed = try #require(catalog.profiles.first { $0.id == first.id })
    let restoredFirst = try hub(renamed, token: "first-fixture")
    restoredFirst.refresh()
    try await FlowTests().wait { restoredFirst.loading.isEmpty }
    #expect(restoredFirst.snapshots[connection.id]?.account == "first-fixture")

    try firstHub.disconnect(connection)
    #expect(try hub(first, token: "first-fixture").connections.isEmpty)
    #expect(throws: ServiceFailure.self) { try restoredFirst.configure(connection, token: "") }
    restoredFirst.refresh()
    let restoredLegacy = try hub(legacy, token: "legacy-fixture")
    let restoredSecond = try hub(second, token: "second-fixture")
    restoredLegacy.refresh()
    restoredSecond.refresh()
    try await FlowTests().wait {
      restoredFirst.loading.isEmpty && restoredLegacy.loading.isEmpty && restoredSecond.loading.isEmpty
    }
    #expect(restoredFirst.snapshots[connection.id]?.warning == "fixture credential missing")
    #expect(restoredLegacy.snapshots[connection.id]?.account == "legacy-fixture")
    #expect(restoredSecond.snapshots[connection.id]?.account == "second-fixture")

    #expect(restoredSecond.retireProfile())
    #expect(restoredSecond.connections.isEmpty)
    #expect(throws: ServiceFailure.self) {
      try keychain.store(for: ServiceLogin(profile: second)).read(connection)
    }
    #expect(try keychain.store(for: ServiceLogin(profile: legacy)).read(connection) == "legacy-fixture")
  }
}

private final class ProfileCredentialFixture: @unchecked Sendable {
  private let lock = NSLock()
  private var passwords = [String: [String: String]]()

  func store(for login: ServiceLogin) -> ServiceCredentialStore {
    let service = login.serviceName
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
