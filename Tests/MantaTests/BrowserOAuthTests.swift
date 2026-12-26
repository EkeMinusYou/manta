import Foundation
import Testing
@testable import Manta

@MainActor
struct BrowserOAuthTests {
  private let google = DesktopClient(client_id: "fixture.apps.googleusercontent.com", client_secret: "private-fixture")

  @Test func callbackRequiresExactHostStateAndPath() throws {
    typealias Attempt = BrowserOAuth.Attempt
    #expect(Attempt.challenge("secretpassword") == "ldMBaaWcQYtSATMV_IG8mf3wp7A6EW80arYoSW80ntU")
    let attempt = Attempt(redirect: BrowserOAuth.redirect(.slack))
    let request = "GET /oauth/callback?state=\(attempt.state)&code=a%2Bb HTTP/1.1\r\nHost: localhost:53687\r\n\r\n"
    #expect(attempt.callback(request) == "a+b")
    for (from, to) in [("localhost", "evil.example"), ("GET", "POST"), ("callback", "other"),
                       ("state=", "state=x&state="), (attempt.state, "other")] {
      #expect(attempt.callback(request.replacingOccurrences(of: from, with: to)) == nil)
    }
    #expect(attempt.callback(request.replacingOccurrences(of: "code=", with: "error=")) == "")
    #expect(throws: Error.self) { try DesktopClient.google(Data(#"{"web":{}}"#.utf8)) }
  }

  @Test func loopbackExchangesOnlyTheMatchingCode() async throws {
    let login = BrowserSignIn()
    defer { login.cancel() }
    let oauth = try BrowserOAuth(ServiceConnection(kind: .calendar, name: "test", scopes: ["primary"]), app: google)
    var url: URL?
    try login.start(oauth, transport: { request in
      #expect(request.url?.absoluteString == "https://oauth2.googleapis.com/token")
      let body = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
      #expect(body.contains("code_verifier=") && body.contains("code=fixture%2Bcode"))
      #expect(body.contains("client_secret=private-fixture"))
      return try ServiceTests.response(request, #"{"access_token":"fixture","refresh_token":"next","expires_in":3600}"#)
    }, open: { url = $0; return true }, activate: {})
    for _ in 0..<200 where url == nil && login.running { try await Task.sleep(for: .milliseconds(10)) }
    let target = try #require(url)
    #expect(!target.absoluteString.contains("private-fixture"))
    let params = try #require(URLComponents(url: target, resolvingAgainstBaseURL: false)?.queryItems)
    let redirect = try #require(params.first { $0.name == "redirect_uri" }?.value)
    let state = try #require(params.first { $0.name == "state" }?.value)
    #expect(redirect.hasPrefix("http://127.0.0.1:"))
    let callback = try #require(URL(string: redirect + "?state=" + state + "&code=fixture%2Bcode"))
    let (data, _) = try await URLSession.shared.data(from: callback)
    #expect(!String(decoding: data, as: UTF8.self).contains(state))
    for _ in 0..<100 where login.running { try await Task.sleep(for: .milliseconds(10)) }
    #expect(login.grant?.refresh == "next")
  }

  @Test func cancellingUpgradeKeepsTheOriginalConnection() async throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let hub = ServiceHub(home: dir, transport: { request in
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer original")
      return try ServiceTests.response(request, #"{"items":[]}"#)
    })
    let value = ServiceConnection(kind: .calendar, name: "Calendar", scopes: ["primary"])
    _ = try hub.configure(value, token: "original")
    let login = BrowserSignIn()
    let oauth = try BrowserOAuth(value, app: google)
    try login.start(oauth, transport: { _ in throw URLError(.cancelled) },
                    open: { _ in Issue.record("Cancelled login opened a browser"); return false }, activate: {})
    login.cancel()
    #expect(!login.running && login.grant == nil)
    #expect(throws: Error.self) { try hub.configure(oauth.connection, token: "") }
    #expect(hub.connections == [value])
    hub.refresh(value.id)
    for _ in 0..<100 where hub.loading.contains(value.id) { try await Task.sleep(for: .milliseconds(10)) }
    #expect(hub.snapshots[value.id]?.checkedAt != nil)
  }

  @Test func publicClientsUseUserTokensAndRotate() async throws {
    let client = DesktopClient(client_id: "fixture", client_secret: nil)
    let slack = try BrowserOAuth(ServiceConnection(kind: .slack, name: "Slack", scopes: ["C123456"]), app: client)
    let attempt = BrowserOAuth.Attempt(redirect: BrowserOAuth.redirect(.slack))
    #expect(slack.url(attempt).absoluteString.contains("user_scope="))
    let grant = try await slack.exchange(.login(attempt, "code")) { request in
      #expect(!String(decoding: request.httpBody ?? Data(), as: UTF8.self).contains("client_secret"))
      return try ServiceTests.response(request,
        #"{"ok":true,"access_token":"bot","authed_user":{"access_token":"user","refresh_token":"old","expires_in":3600}}"#)
    }
    #expect(grant.access == "user")
    let rotated = try await slack.exchange(.renew(grant.refresh)) { request in
      try ServiceTests.response(request, #"{"ok":true,"access_token":"user2","refresh_token":"new","expires_in":3600}"#)
    }
    #expect(rotated.refresh == "new")
    let gitea = try BrowserOAuth(ServiceConnection(kind: .gitea, name: "Gitea", server: "https://example.org/git",
                                                  scopes: ["team/repo"]), app: client)
    #expect(gitea.endpoint.absoluteString == "https://example.org/git/login/oauth/access_token")
    #expect(throws: Error.self) { try BrowserGrant.load(grant.stored(), for: gitea.connection) }
  }

  @Test func refreshKeepsSecretsOutOfMetadata() async throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let hub = ServiceHub(home: dir, transport: { request in
      if request.url?.host == "oauth2.googleapis.com" {
        #expect(String(decoding: request.httpBody ?? Data(), as: UTF8.self).contains("refresh_token=old-refresh"))
        return try ServiceTests.response(request, #"{"access_token":"renewed","expires_in":3600}"#)
      }
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer renewed")
      return try ServiceTests.response(request, #"{"items":[]}"#)
    })
    let value = ServiceConnection(kind: .calendar, name: "Calendar", scopes: ["primary"], oauthClientID: google.client_id)
    let grant = BrowserGrant(identity: value.identity, app: google, access: "old-access",
                             refresh: "old-refresh", expires: .distantPast)
    _ = try hub.configure(value, token: "", browserGrant: grant)
    #expect(throws: Error.self) { try hub.configure(value, token: "manual") }
    let metadata = try String(contentsOf: dir.appendingPathComponent("services.json"), encoding: .utf8)
    for item in ["private-fixture", "old-access", "old-refresh", try grant.stored()] {
      #expect(!metadata.contains(item))
    }
    for offset in [0.0, 4000.0] {
      hub.refresh(value.id, now: Date().addingTimeInterval(offset))
      for _ in 0..<100 where hub.loading.contains(value.id) { try await Task.sleep(for: .milliseconds(10)) }
      #expect(hub.snapshots[value.id]?.checkedAt != nil)
      #expect(hub.snapshots[value.id]?.warning == nil)
    }
  }
}
