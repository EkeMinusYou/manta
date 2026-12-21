import Foundation
import Testing
@testable import Manta

struct ServiceTests {
  static func response(
    _ request: URLRequest, _ json: String, status: Int = 200, headers: [String: String] = [:]
  ) throws -> (Data, HTTPURLResponse) {
    let url = try #require(request.url)
    let http = try #require(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1",
                                           headerFields: headers))
    return (Data(json.utf8), http)
  }

  @Test func rejectsUntrustedURLsAndScopes() throws {
    var connection = ServiceConnection(kind: .gitea, name: "server", scopes: ["org/project"])
    for invalid in ["http://server", "https://user@server", "https://server?x=1", "https://server#name"] {
      connection.server = invalid
      #expect(throws: MantaError.self) { try connection.validated() }
    }
    connection.server = "https://server/gitea/"
    for invalid in ["..", "../org", "foo/bar/spam", "foo/#test"] {
      connection.scopes = [invalid]
      #expect(throws: MantaError.self) { try connection.validated() }
    }
    connection.scopes = ["org/app", "org/app"]
    #expect(try connection.validated().scopes == ["org/app"])
  }

  @Test(arguments: [ServiceKind.github, .gitea])
  func reviewRequestsAreScopedAndPaginated(_ kind: ServiceKind) async throws {
    let connection = ServiceConnection(kind: kind, name: "team", server: "https://example.org/code",
                                       scopes: ["team/web"])
    let client = try ServiceClient(connection: connection, token: "opaque", transport: { request in
      #expect(request.httpMethod == "GET")
      #expect(request.value(forHTTPHeaderField: "Authorization") ==
        (kind == .github ? "Bearer opaque" : "token opaque"))
      #expect(request.url?.host == (kind == .github ? "api.github.com" : "example.org"))
      if request.url?.lastPathComponent == "user" {
        return try Self.response(request, #"{"login":"manta"}"#)
      }
      #expect(request.url?.path ==
        (kind == .github ? "/repos/team/web/pulls" : "/code/api/v1/repos/team/web/pulls"))
      if request.url?.query?.contains("page=1&") == true {
        return try Self.response(request, #"""
          [{"number":1,"title":"team-only","requested_reviewers":[],"requested_teams":[{"name":"manta"}]},
           {"number":2,"title":"other","requested_reviewers":[{"login":"someone"}]}]
          """#, headers: ["Link": #"<https://elsewhere.invalid/steal>; rel="next""#])
      }
      return try Self.response(request, #"""
        [{"number":3,"title":"review","requested_reviewers":[{"login":"Manta"}],"html_url":"file:///secret"},
         {"number":4,"title":"closed","requested_reviewers":[{"login":"manta"}],"state":"closed"}]
        """#)
    })
    let result = try await client.fetch()
    #expect(result.account == "manta")
    #expect(result.items.map(\.title) == ["review"])
    #expect(result.items.first?.url?.absoluteString ==
      (kind == .github ? "https://github.com/team/web/pull/3" : "https://example.org/code/team/web/pulls/3"))
  }

  @Test func calendarExcludesDeclinedAndCancelledAndLimitsSharedFields() async throws {
    let connection = ServiceConnection(kind: .calendar, name: "work", scopes: ["foo#team@gmail.com"])
    let client = try ServiceClient(connection: connection, token: "opaque", transport: { request in
      #expect(request.url?.absoluteString.contains("foo%23team@gmail.com/events") == true)
      #expect(request.url?.query?.contains("singleEvents=true") == true)
      #expect(request.httpMethod == "GET")
      return try Self.response(request, #"""
        {"summary":"team","items":[
          {"id":"a","summary":"day","start":{"date":"2026-12-21"},"end":{"date":"2026-12-22"}},
          {"id":"b","summary":"meeting","start":{"dateTime":"2026-12-21T11:00:00+09:00"},
           "end":{"dateTime":"2026-12-21T11:30:00.000+09:00"},
           "description":"private text https://github.com/o/repo/pull/23#comment",
           "attendees":[{"self":true,"responseStatus":"needsAction"}]},
          {"id":"c","status":"cancelled"},
          {"id":"d","attendees":[{"self":true,"responseStatus":"declined"}]}
        ]}
        """#)
    })
    let result = try await client.fetch()
    #expect(result.warning == nil)
    #expect(result.items.count == 2)
    #expect(result.items.first?.allDay == true)
    let meeting = try #require(result.items.last)
    #expect(meeting.tentative)
    #expect(meeting.end?.timeIntervalSince(meeting.date) == 1800)
    #expect(meeting.references == ["https://github.com/o/repo/pull/23"])
    #expect(!meeting.draftReference.contains("private") && !meeting.detail.contains("private"))
  }

  @Test func calendarRefreshNeverUsesAUserSuppliedEndpoint() async throws {
    let connection = ServiceConnection(kind: .calendar, name: "work", scopes: ["primary"])
    let key = #"{"client_id":"test","refresh_token":"a+b","token_uri":"https://elsewhere.invalid"}"#
    let client = try ServiceClient(connection: connection, token: key, transport: { request in
      if request.httpMethod == "POST" {
        #expect(request.url?.absoluteString == "https://oauth2.googleapis.com/token")
        #expect(String(decoding: request.httpBody ?? Data(), as: UTF8.self).contains("a%2Bb"))
        return try Self.response(request, #"{"access_token":"short"}"#)
      }
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer short")
      return try Self.response(request, #"{"items":[]}"#)
    })
    let result = try await client.fetch()
    #expect(result.complete && result.items.isEmpty)
  }

  @MainActor
  @Test func slackOnlyShowsUnansweredMentionsAndRetainsLocalDecisions() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let connection = ServiceConnection(kind: .slack, name: "work", scopes: ["C012345"])
    let transport: ServiceTransport = { request in
      switch request.url?.lastPathComponent {
      case "auth.test":
        return try Self.response(request, #"{"ok":true,"user_id":"me","team":"work","url":"https://work.slack.com/"}"#)
      case "conversations.history":
        return try Self.response(request, #"""
          {"ok":true,"messages":[{"ts":"100.1","user":"other","text":"<@me> question","reply_count":3}]}
          """#)
      case "conversations.replies":
        return try Self.response(request, #"""
          {"ok":true,"messages":[{"ts":"100.1","user":"other","text":"<@me> question"},
          {"ts":"100.2","user":"me","text":"done"},
          {"ts":"100.3","user":"other","text":"thanks"},
          {"ts":"100.4","user":"other","text":"<@me> next question"}]}
          """#)
      default: throw MantaError("unexpected request")
      }
    }
    let hub = ServiceHub(home: root, transport: transport)
    try hub.configure(connection, token: "transient")
    hub.refresh(now: Date(timeIntervalSince1970: 101))
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.mentions.map(\.title) == ["あなた next question"])
    let mention = try #require(hub.mentions.first)
    let sent = try #require(hub.sent.first)
    hub.dismiss(mention, true)
    #expect(hub.mentions.isEmpty && hub.dismissed.count == 1)
    hub.dismiss(mention, false)
    let watch = try #require(sent.thread)
    hub.track(watch, true)
    #expect(hub.watched.first?.response == "<@me> next question")
    let saved = try String(contentsOf: root.appendingPathComponent("services.json"), encoding: .utf8)
    #expect(!saved.contains("question") && !saved.contains("transient"))
    let restored = ServiceHub(home: root, transport: transport)
    #expect(restored.preferences.watching == [watch])
    restored.refresh()
    try await FlowTests().wait { restored.loading.isEmpty }
    #expect(restored.count(0, for: [.slack]) == "…")
    try hub.disconnect(connection)
    #expect(hub.items.isEmpty && hub.preferences.watching.isEmpty)
  }

  @MainActor
  @Test func offlineAndRateLimitedResultsNeverAppearAsFreshZeroes() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let connection = ServiceConnection(kind: .github, name: "work", scopes: ["team/app"])
    let hub = ServiceHub(home: root, transport: { request in
      try Self.response(request, "not JSON", status: 429, headers: ["Retry-After": "180"])
    })
    try hub.configure(connection, token: "session")
    let now = Date()
    hub.refresh(now: now)
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.count(0, for: [.github]) == "…")
    #expect(hub.snapshots[connection.id]?.retryAfter == now.addingTimeInterval(180))
    hub.refresh(now: now.addingTimeInterval(60))
    #expect(hub.loading.isEmpty)
    var modified = connection
    modified.kind = .gitea
    modified.server = "https://example.org"
    #expect(throws: MantaError.self) { try hub.configure(modified, token: "") }
    #expect(hub.connections == [connection])
  }

  @Test func incompleteThreadsAndBotTokensCannotBeCountedAsPersonalMentions() async throws {
    let connection = ServiceConnection(kind: .slack, name: "work", scopes: ["C012345"])
    let client = try ServiceClient(connection: connection, token: "opaque", transport: { request in
      switch request.url?.lastPathComponent {
      case "auth.test":
        #expect(request.httpMethod == "POST")
        return try Self.response(request, #"{"ok":true,"user_id":"me","url":"https://work.slack.com/"}"#)
      case "conversations.history":
        return try Self.response(request, #"""
          {"ok":true,"messages":[{"ts":"100.1","user":"other","text":"<@me> maybe","reply_count":4},
          {"ts":"110.2","user":"other","text":"<@me> unresolved"}]}
          """#)
      case "conversations.replies":
        return try Self.response(request, #"""
          {"ok":true,"has_more":true,"messages":[{"ts":"100.1","user":"other","text":"<@me> maybe"}]}
          """#)
      default: throw MantaError("unexpected request")
      }
    }, now: Date(timeIntervalSince1970: 120))
    let result = try await client.fetch()
    #expect(!result.complete)
    #expect(result.items.map(\.title) == ["あなた unresolved"])
    let bot = try ServiceClient(connection: connection, token: "bot", transport: { request in
      #expect(request.url?.lastPathComponent == "auth.test")
      return try Self.response(request, #"{"ok":true,"user_id":"me","bot_id":"b","url":"https://work.slack.com/"}"#)
    })
    await #expect(throws: ServiceFailure.self) { try await bot.fetch() }
  }

  @Test func missingReviewersIsNotAConfirmedEmptyInbox() async throws {
    let connection = ServiceConnection(kind: .gitea, name: "work", server: "https://code.example.org",
                                       scopes: ["team/app"])
    let client = try ServiceClient(connection: connection, token: "opaque", transport: { request in
      if request.url?.lastPathComponent == "user" { return try Self.response(request, #"{"login":"me"}"#) }
      return try Self.response(request, #"[{"number":83,"title":"upgrade"}]"#)
    })
    let result = try await client.fetch()
    #expect(result.warning != nil && !result.complete)
    #expect(result.items.isEmpty)
  }

  @MainActor
  @Test func expiredTokensKeepTheLastSuccessfulReviewAndEditsInvalidateIt() async throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let connection = ServiceConnection(kind: .github, name: "work", scopes: ["team/app"])
    let api = ReviewStub()
    let hub = ServiceHub(home: home, transport: { request in try await api.call(request) })
    try hub.configure(connection, token: "fixture")
    let date = Date()
    hub.refresh(now: date)
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.count(hub.reviews.count, for: [.github]) == "1")
    hub.refresh(force: false, now: date.addingTimeInterval(25))
    #expect(hub.loading.isEmpty)
    hub.refresh(now: date.addingTimeInterval(70))
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.snapshots[connection.id]?.complete == false)
    #expect(hub.snapshots[connection.id]?.checkedAt == date)
    #expect(hub.reviews.first?.title == "keep")
    #expect(hub.count(hub.reviews.count, for: [.github]) != "1")
    var updated = connection
    updated.scopes = ["other/project"]
    try hub.configure(updated, token: "")
    #expect(hub.items.isEmpty && hub.snapshots.isEmpty)
    hub.refresh()
    try hub.disconnect(updated)
    await Task.yield()
    #expect(hub.loading.isEmpty && hub.items.isEmpty && hub.snapshots.isEmpty)
  }

  private actor ReviewStub {
    var requests = 0
    func call(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
      requests += 1
      if requests == 1 { return try ServiceTests.response(request, #"{"login":"me"}"#) }
      if requests == 2 {
        return try ServiceTests.response(request,
          #"[{"number":1,"title":"keep","requested_reviewers":[{"login":"me"}]}]"#)
      }
      return try ServiceTests.response(request, "expired", status: 401)
    }
  }
}
