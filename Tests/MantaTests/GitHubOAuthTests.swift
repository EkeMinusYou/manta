import Foundation
import Testing

@testable import Manta

private let clientID = "Iv1.1234567890abcdef"
private let device = #"""
  {"device_code":"private+code&more","user_code":"ABCD-EFGH","verification_uri":"https://github.com/login/device",
   "expires_in":60,"interval":3}
  """#
private let authorized = #"""
  {"access_token":"access-fixture","expires_in":28800,"token_type":"bearer","scope":"",
   "refresh_token":"refresh+fixture&more","refresh_token_expires_in":15897600}
  """#
private let viewer = #"{"login":"akari","id":4242}"#
private let installs = #"{"total_count":1,"installations":[{"permissions":{"pull_requests":"read"}}]}"#
private let review = #"""
  {"total_count":1,"incomplete_results":false,"items":[{"number":33,"title":"Review","state":"open",
   "repository_url":"https://api.github.com/repos/team/web","pull_request":{}}]}
  """#

private actor GitHubAPI {
  private var replies: [(String, String)]
  private(set) var requests = [URLRequest]()
  init(_ replies: [(String, String)]) { self.replies = replies }

  func call(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
    requests.append(request)
    guard !replies.isEmpty else {
      Issue.record("Unexpected GitHub request")
      throw URLError(.badURL)
    }
    let (path, json) = replies.removeFirst()
    #expect(request.url?.scheme == "https")
    #expect(request.url?.path == path)
    if path.hasPrefix("/login/") {
      #expect(request.url?.host == "github.com" && request.httpMethod == "POST")
      #expect(request.url?.query == nil)
      #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
      #expect(request.value(forHTTPHeaderField: "Accept") == "application/json")
      #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/x-www-form-urlencoded")
      let form = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
      #expect(form.contains("client_id=" + clientID))
      #expect(!form.contains("client_secret") && !form.contains("scope="))
    } else {
      #expect(request.url?.host == "api.github.com" && request.httpMethod == "GET")
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer access-fixture")
    }
    return try ServiceTests.response(request, json)
  }
}

private final class OAuthClock: @unchecked Sendable {
  private let lock = NSLock()
  private var delays = [Int]()
  var waits: [Int] { lock.withLock { delays } }
  var now: Date { Date(timeIntervalSince1970: 1_800_000_000 + Double(waits.reduce(0, +))) }
  func advance(_ seconds: Int) { lock.withLock { delays.append(seconds) } }

  func oauth(_ api: GitHubAPI) -> GitHubOAuth {
    GitHubOAuth(transport: { try await api.call($0) }, now: { self.now }, wait: { self.advance($0) })
  }
}

private final class TestServiceKeychain: @unchecked Sendable {
  private let lock = NSLock()
  private var items: [String: String] = [:]
  private var locked = false
  func block(_ flag: Bool) { lock.withLock { locked = flag } }
  var count: Int { lock.withLock { items.count } }

  var storage: ServiceCredentialStore {
    ServiceCredentialStore(read: { connection in
      try self.lock.withLock {
        guard !self.locked, let value = self.items[connection.identity] else {
          throw ServiceFailure(message: "login unavailable")
        }
        return value
      }
    }, store: { value, connection in
      try self.lock.withLock {
        guard !self.locked else { throw ServiceFailure(message: "locked") }
        self.items[connection.identity] = value
      }
    }, remove: { connection in
      try self.lock.withLock {
        guard !self.locked else { throw ServiceFailure(message: "locked") }
        self.items[connection.identity] = nil
      }
    })
  }
}

@MainActor
struct GitHubOAuthTests {
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private let keychain = TestServiceKeychain()
  private let clock = OAuthClock()
  private let owner = GitHubAccount(login: "akari", id: 4242, clientID: clientID)

  private func hub(_ api: GitHubAPI) -> ServiceHub {
    ServiceHub(home: root, credentials: { _ in keychain.storage }, transport: { try await api.call($0) })
  }

  private func credential(expiring: Bool = false) -> GitHubGrant {
    GitHubGrant(account: owner, access: expiring ? "old-fixture" : "access-fixture",
                expires: clock.now.addingTimeInterval(expiring ? 30 : 1800),
                refresh: "refresh+fixture&more", refreshExpires: clock.now.addingTimeInterval(100000))
  }

  private func connection(keep: Bool = false) -> ServiceConnection {
    var connection = ServiceConnection.draft(for: .github)
    connection.gitHubAccount = owner
    connection.keepLogin = keep
    return connection
  }

  private func cleanup() { try? FileManager.default.removeItem(at: root) }

  @Test func sharedRegistrationSuggestsTheAppButNeverAnAccount() throws {
    defer { cleanup() }
    let app = try #require(GitHubAppRegistration(clientID: clientID, slug: "manta-demo"))
    let services = ServiceHub(home: root, credentials: { _ in keychain.storage }, gitHubApp: app)
    #expect(services.gitHubClientID == clientID)
    #expect(services.connections.isEmpty)
    #expect(!services.hasLogin(.draft(for: .github)))
    #expect(app.installationURL(for: services.gitHubClientID)?.absoluteString ==
            "https://github.com/apps/manta-demo/installations/new")
    #expect(app.installationURL(for: "Iv1.0000000000000000") == nil)
    #expect(app.installationURL(for: nil) == nil)
    #expect(GitHubAppRegistration(clientID: "12345", slug: "manta-demo") == nil)
    for slug in [nil, "", "../admin", "a?x", "a#b", "https://other.invalid", "a\n"] {
      let registration = try #require(GitHubAppRegistration(clientID: clientID, slug: slug))
      #expect(registration.installationURL(for: clientID) == nil)
    }
  }

  @Test func registrationRequestsOnlyReadAccessAndRejectsNonClientIDs() throws {
    let url = GitHubOAuth.registrationURL(name: "Manta Reviews 1234")
    #expect(url.host == "github.com" && url.path == "/settings/apps/new")
    let parameters = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
    let values = Dictionary(uniqueKeysWithValues: parameters.map { ($0.name, $0.value ?? "") })
    #expect(values["name"] == "Manta Reviews 1234")
    #expect(values["pull_requests"] == "read" && !values.values.contains("write"))
    #expect(values["webhook_active"] == "false" && values["public"] == "false")
    #expect(GitHubOAuth.validClientID("Iv23li1234abcdfgh567"))
    for invalid in ["", "453745", "ghp_not-a-client-id", String(repeating: "a", count: 40),
                    "https://elsewhere.invalid", "Iv1.1234567890abcdef&scope=repo"] {
      #expect(!GitHubOAuth.validClientID(invalid))
    }
  }

  @Test func submitsOnlyToGitHubAndHonorsServerPollingDelays() async throws {
    let api = GitHubAPI([
      ("/login/device/code", device), ("/login/oauth/access_token", #"{"error":"authorization_pending"}"#),
      ("/login/oauth/access_token", #"{"error":"slow_down","interval":10}"#),
      ("/login/oauth/access_token", #"{"error":"slow_down"}"#),
      ("/login/oauth/access_token", authorized), ("/user", viewer)
    ])
    let start = clock.now
    var codes = [GitHubOAuth.Code]()
    let grant = try await clock.oauth(api).signIn(clientID: clientID) { codes.append($0) }
    #expect(codes == [.init(value: "ABCD-EFGH", expires: start.addingTimeInterval(60))])
    #expect(clock.waits == [3, 3, 10, 15])
    #expect(grant.account == owner && grant.access == "access-fixture")
    #expect(grant.expires == clock.now.addingTimeInterval(28800))
    let requests = await api.requests
    #expect(requests.count == 6)
    let poll = String(decoding: try #require(requests[1].httpBody), as: UTF8.self)
    #expect(poll.contains("device_code=private%2Bcode%26more") && !poll.contains("ABCD-EFGH"))
    #expect(poll.removingPercentEncoding?.contains("grant_type=urn:ietf:params:oauth:grant-type:device_code") == true)
  }

  @Test(arguments: ["access_denied", "expired_token", "device_flow_disabled", "incorrect_client_credentials"])
  func failuresNeverDisplayServerTextOrSaveAnAccount(_ reason: String) async throws {
    let error = #"{"error":"\#(reason)","error_description":"sensitive details"}"#
    let path = "/login/device/code"
    let api = GitHubAPI(reason == "access_denied" || reason == "expired_token"
      ? [(path, device), ("/login/oauth/access_token", error)] : [(path, error)])
    let form = GitHubSignIn()
    form.setup(nil)
    form.start(clock.oauth(api), clientID: clientID)
    try await FlowTests().wait { form.stage == .setup }
    let warning = try #require(form.warning)
    #expect(!warning.contains("sensitive") && form.grant == nil)
    if reason == "device_flow_disabled" { #expect(warning.contains("Enable Device Flow")) }
    if reason == "access_denied" { #expect(warning.contains("キャンセル")) }
  }

  @Test func rejectsForeignVerificationURLsAndExpiredChallengesBeforePolling() async {
    for response in [
      device.replacingOccurrences(of: "github.com", with: "elsewhere.invalid"),
      device.replacingOccurrences(of: "ABCD-EFGH", with: "raw private information"),
      device.replacingOccurrences(of: #""interval":3"#, with: #""interval":60"#)
    ] {
      let api = GitHubAPI([("/login/device/code", response)])
      await #expect(throws: ServiceFailure.self) {
        _ = try await clock.oauth(api).signIn(clientID: clientID) { _ in }
      }
      #expect(await api.requests.count == 1)
    }
  }

  @Test func unknownAppReturnsToSetupAndInvalidInputNeverReachesGitHub() async throws {
    let api = GitHubAPI([])
    let form = GitHubSignIn()
    form.start(clock.oauth(api), clientID: String(repeating: "a", count: 40))
    #expect(form.stage == .setup && form.clientID.isEmpty)
    #expect(await api.requests.isEmpty)
    let oauth = GitHubOAuth(transport: { request in
      #expect(request.url == GitHubOAuth.deviceURL)
      return try ServiceTests.response(request, "Not Found", status: 404)
    })
    form.start(oauth, clientID: clientID)
    try await FlowTests().wait { form.stage == .setup }
    #expect(form.warning == GitHubOAuth.invalidID.message)
    #expect(form.grant == nil)
  }

  @Test func tokenResponseWithUnrequestedScopesIsDiscarded() async {
    let api = GitHubAPI([
      ("/login/device/code", device),
      ("/login/oauth/access_token", authorized.replacingOccurrences(of: #""scope":"""#, with: #""scope":"repo""#))
    ])
    await #expect(throws: ServiceFailure.self) {
      _ = try await clock.oauth(api).signIn(clientID: clientID) { _ in }
    }
    #expect(await api.requests.count == 2)
  }

  @Test func cancelStopsPollingAndALateResultCannotReplaceTheNewAccount() async throws {
    let api = GitHubAPI([("/login/device/code", device), ("/login/device/code", device),
                         ("/login/oauth/access_token", authorized), ("/user", viewer)])
    let form = GitHubSignIn()
    form.start(GitHubOAuth(transport: { try await api.call($0) }), clientID: clientID)
    try await FlowTests().wait { if case .code = form.stage { return true }; return false }
    form.cancel()
    form.start(clock.oauth(api), clientID: clientID)
    try await FlowTests().wait { form.stage == .idle }
    #expect(form.grant?.account == owner && form.warning == nil)
    #expect(await api.requests.count == 4)
    form.close()
    #expect(form.grant == nil && form.clientID.isEmpty)
  }

  @Test func sessionOnlyLoginDoesNotWriteAnySecretOrRestoreAnotherAccount() async throws {
    defer { cleanup() }
    let api = GitHubAPI([("/user", viewer), ("/user/installations", installs), ("/search/issues", review)])
    let first = hub(api)
    let value = connection()
    try first.configure(value, token: "", grant: credential())
    first.refresh(now: clock.now)
    try await FlowTests().wait { first.loading.isEmpty }
    #expect(first.reviews.map(\.scope) == ["team/web #33"])
    let request = try #require(await api.requests.last)
    let query = URLComponents(url: try #require(request.url), resolvingAgainstBaseURL: false)?.queryItems
    #expect(query?.first(where: { $0.name == "q" })?.value == "is:pull-request is:open user-review-requested:@me")
    let file = try String(contentsOf: root.appendingPathComponent("services.json"), encoding: .utf8)
    #expect(file.contains("akari") && file.contains(clientID) && file.contains("4242"))
    #expect(!file.contains("fixture") && !file.contains("ABCD-EFGH") && !file.contains("private+code"))
    #expect(keychain.count == 0)
    let restored = hub(api)
    #expect(restored.gitHubClientID == clientID && restored.connections == [value])
    #expect(!restored.hasLogin(value))
    restored.refresh(now: clock.now)
    try await FlowTests().wait { restored.loading.isEmpty }
    #expect(restored.snapshots[value.id]?.warning?.contains("ログイン") == true)
    #expect(await api.requests.count == 3)
  }

  @Test func keychainGrantRenewsOnceAndTheNewPairSurvivesRestart() async throws {
    defer { cleanup() }
    let requests = [("/user", viewer), ("/user/installations", installs), ("/search/issues", review)]
    let api = GitHubAPI([("/login/oauth/access_token",
                          authorized.replacingOccurrences(of: "refresh+fixture&more", with: "rotated"))] + requests + requests)
    let value = connection(keep: true)
    try hub(api).configure(value, token: "", grant: credential(expiring: true))
    let first = hub(api)
    first.refresh(now: clock.now)
    first.refresh(now: clock.now)
    try await FlowTests().wait { first.loading.isEmpty }
    #expect(first.reviews.count == 1)
    let request = try #require(await api.requests.first)
    let form = String(decoding: try #require(request.httpBody), as: UTF8.self)
    #expect(form.contains("grant_type=refresh_token") && form.contains("refresh_token=refresh%2Bfixture%26more"))
    let saved = try GitHubGrant.load(keychain.storage.read(value), for: owner)
    #expect(saved.refresh == "rotated" && saved.access == "access-fixture")
    let second = hub(api)
    second.refresh(now: Date())
    try await FlowTests().wait { second.loading.isEmpty }
    #expect(second.reviews.count == 1)
    #expect(await api.requests.count == 7)
    try second.disconnect(value)
    #expect(keychain.count == 0 && second.reviews.isEmpty && second.connections.isEmpty)
  }

  @Test func retriesKeychainWriteWithoutReusingRotatedRefreshToken() async throws {
    defer { cleanup() }
    let api = GitHubAPI([("/login/oauth/access_token", authorized), ("/user", viewer),
                         ("/user/installations", installs), ("/search/issues", review)])
    let service = hub(api)
    let value = connection(keep: true)
    try service.configure(value, token: "", grant: credential(expiring: true))
    keychain.block(true)
    service.refresh(now: clock.now)
    try await FlowTests().wait { service.loading.isEmpty }
    #expect(service.snapshots[value.id]?.warning == "locked")
    #expect(await api.requests.count == 1)
    keychain.block(false)
    service.refresh(now: Date())
    try await FlowTests().wait { service.loading.isEmpty }
    #expect(service.reviews.count == 1)
    #expect(try GitHubGrant.load(keychain.storage.read(value), for: owner).access == "access-fixture")
  }

  @Test func refreshCannotUseACredentialAfterItsRefreshWindow() async throws {
    defer { cleanup() }
    let service = hub(GitHubAPI([]))
    let value = connection()
    try service.configure(value, token: "", grant: credential(expiring: true))
    service.refresh(now: clock.now.addingTimeInterval(150000))
    try await FlowTests().wait { service.loading.isEmpty }
    #expect(service.snapshots[value.id]?.warning == GitHubGrant.expired.message)
  }

  @Test func revokedRefreshDoesNotRetryWithAStaleManualLogin() async throws {
    defer { cleanup() }
    let api = GitHubAPI([("/login/oauth/access_token", #"{"error":"bad_refresh_token"}"#)])
    let service = hub(api)
    let value = connection()
    var manual = value
    manual.gitHubAccount = nil
    try service.configure(manual, token: "previous")
    try service.configure(value, token: "", grant: credential(expiring: true))
    service.refresh(now: clock.now)
    try await FlowTests().wait { service.loading.isEmpty }
    #expect(service.snapshots[value.id]?.warning == GitHubGrant.expired.message)
    #expect(await api.requests.count == 1)
  }

  @Test func explicitlyScopedOAuthRequestsUseTheAuthorizedRepository() async throws {
    defer { cleanup() }
    let api = GitHubAPI([("/user", viewer), ("/user/installations", installs),
                         ("/repos/team/web/pulls", #"[{"number":4,"title":"PR","requested_reviewers":[{"login":"akari"}]}]"#)])
    let service = hub(api)
    var value = connection()
    value.allGitHubRepositories = false
    value.scopes = ["team/web"]
    try service.configure(value, token: "", grant: credential())
    service.refresh(now: clock.now)
    try await FlowTests().wait { service.loading.isEmpty }
    #expect(service.reviews.map(\.scope) == ["team/web #4"])
    #expect(service.snapshots[value.id]?.complete == true)
    #expect(await api.requests.count == 3)
  }

  @Test(arguments: [true, false])
  func validatesUserIDBeforeFetchingInstallationsOrPulls(_ entireAccount: Bool) async throws {
    defer { cleanup() }
    let api = GitHubAPI([("/user", #"{"id":999,"login":"akari"}"#)])
    let service = hub(api)
    var value = connection()
    value.allGitHubRepositories = entireAccount
    value.scopes = ["team/project"]
    try service.configure(value, token: "", grant: credential())
    service.refresh(now: clock.now)
    try await FlowTests().wait { service.loading.isEmpty }
    #expect(service.snapshots[value.id]?.warning == GitHubAccount.mismatch.message)
    #expect(await api.requests.count == 1)
  }

  @Test(arguments: [
    #"{"total_count":0,"installations":[]}"#,
    #"{"total_count":1,"installations":[{"permissions":{"metadata":"read"}}]}"#,
    #"{"total_count":1,"installations":[{"permissions":{"pull_requests":"read"},"suspended_at":"2026-01-01"}]}"#
  ])
  func missingInstallationOrPermissionDoesNotCountAsAnEmptyInbox(_ reply: String) async throws {
    defer { cleanup() }
    let api = GitHubAPI([("/user", viewer), ("/user/installations", reply)])
    let service = hub(api)
    let value = connection()
    try service.configure(value, token: "", grant: credential())
    service.refresh(now: clock.now)
    try await FlowTests().wait { service.loading.isEmpty }
    #expect(service.snapshots[value.id]?.warning != nil)
    #expect(service.count(0, for: [.github]) == "…")
    #expect(await api.requests.count == 2)
  }

  @Test func switchingModesRequiresExplicitCredentialsAndFailedStorageKeepsThePriorConnection() throws {
    defer { cleanup() }
    let api = GitHubAPI([])
    let service = hub(api)
    var manual = ServiceConnection(kind: .github, name: "work", scopes: ["team/web"], keepLogin: true)
    try service.configure(manual, token: "pat-fixture")
    var oauth = manual
    oauth.gitHubAccount = owner
    #expect(throws: MantaError.self) { try service.configure(oauth, token: "") }
    #expect(throws: MantaError.self) { try service.configure(oauth, token: "other") }
    keychain.block(true)
    #expect(throws: ServiceFailure.self) { try service.configure(oauth, token: "", grant: credential()) }
    #expect(service.connections == [manual] && hub(api).connections == [manual])
    keychain.block(false)
    #expect(try keychain.storage.read(manual) == "pat-fixture")
    try service.configure(oauth, token: "", grant: credential())
    #expect(service.connections == [oauth])
    manual.keepLogin = false
    #expect(throws: MantaError.self) { try service.configure(manual, token: "") }
    try service.configure(manual, token: "new-manual")
    #expect(keychain.count == 0 && service.connections == [manual])
    var wrong = oauth
    wrong.gitHubAccount = GitHubAccount(login: "akari2", id: 42, clientID: clientID)
    #expect(throws: ServiceFailure.self) { try service.configure(wrong, token: "", grant: credential()) }
    for kind in [ServiceKind.gitea, .calendar, .slack] {
      wrong.kind = kind
      #expect(throws: MantaError.self) { try wrong.validated() }
    }
  }
}
