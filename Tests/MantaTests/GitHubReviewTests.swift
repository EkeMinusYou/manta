import Foundation
import Testing
@testable import Manta

struct GitHubReviewTests {
  private static func hit(_ repo: String, number: Int = 42, title: String = "確認", extra: String = "") -> String {
    #"""
    {"number":\#(number),"title":"\#(title)","repository_url":"https://api.github.com/repos/\#(repo)",
    "pull_request":{},"state":"open","updated_at":"2026-12-21T01:00:00Z","user":{"login":"dev"}\#(extra)}
    """#
  }

  private static func page(_ items: [String], total: Int, incomplete: Bool = false) -> String {
    #"{"total_count":\#(total),"incomplete_results":\#(incomplete),"items":[\#(items.joined(separator: ","))]}"#
  }

  private func client(
    _ connection: ServiceConnection = .draft(for: .github),
    results: @escaping @Sendable (Int) throws -> (String, [String: String])
  ) throws -> ServiceClient {
    try ServiceClient(connection: connection, token: "fixture", transport: { request in
      let url = try #require(request.url)
      #expect(url.scheme == "https" && url.host == "api.github.com")
      #expect(request.httpMethod == "GET")
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer fixture")
      if url.path == "/user" {
        return try ServiceTests.response(request, #"{"login":"manta"}"#)
      }
      #expect(url.path == "/search/issues")
      let parts = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
      let parameters = Dictionary(uniqueKeysWithValues: parts.map { ($0.name, $0.value ?? "") })
      #expect(parameters["q"] == "is:pr is:open user-review-requested:@me")
      #expect(parameters["per_page"] == "100")
      #expect(parameters["sort"] == "updated" && parameters["order"] == "desc")
      let page = try #require(parameters["page"].flatMap(Int.init))
      let (json, headers) = try results(page)
      return try ServiceTests.response(request, json, headers: headers)
    })
  }

  @Test func accountSearchSpansOwnersAndMaintainsStableReviewLinks() async throws {
    var all = ServiceConnection.draft(for: .github)
    all.scopes = ["previous/only"]
    let service = try client(all) { page in
      if page == 1 {
        let item = Self.hit("first/web", extra: #","html_url":"https://elsewhere.invalid/a","draft":true"#)
        return (Self.page([item], total: 2), ["Link": #"<https://elsewhere.invalid/next>; rel="next""#])
      }
      #expect(page == 2)
      return (Self.page([Self.hit("second/web")], total: 2), [:])
    }
    let data = try await service.fetch()
    #expect(data.account == "manta" && data.complete)
    #expect(data.items.map(\.scope) == ["first/web #42", "second/web #42"])
    #expect(data.items.map(\.detail) == ["下書き · dev", "dev"])
    let link = "https://github.com/first/web/pull/42"
    let item = try #require(data.items.first)
    #expect(item.url?.absoluteString == link)
    #expect(item.id == all.id.uuidString + "/" + link)
    #expect(item.references == [link])
    #expect(item.date == ISO8601DateFormatter().date(from: "2026-12-21T01:00:00Z"))
    #expect(data.items.last?.url?.absoluteString == "https://github.com/second/web/pull/42")
  }

  @Test func emptyInboxAndIncompleteSearchAreDistinct() async throws {
    for incomplete in [true, false] {
      let service = try client { page in
        #expect(page == 1)
        return (Self.page([], total: 0, incomplete: incomplete), [:])
      }
      let result = try await service.fetch()
      #expect(result.items.isEmpty)
      #expect(result.complete == !incomplete)
      #expect((result.warning != nil) == incomplete)
    }
  }

  @Test func partialSSOResponseKeepsVisibleRequestsAndWarnsWithoutExposingIDs() async throws {
    let service = try client { _ in
      (Self.page([Self.hit("public/web")], total: 1),
       ["X-GitHub-SSO": "partial-results; organizations=123456789"])
    }
    let result = try await service.fetch()
    #expect(result.items.map(\.scope) == ["public/web #42"])
    #expect(!result.complete)
    let warning = try #require(result.warning)
    #expect(warning.contains("SSO") && !warning.contains("123456789"))
  }

  @Test(arguments: [403, 429])
  func honorsGitHubSearchRateLimits(_ status: Int) async throws {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let service = try ServiceClient(connection: .draft(for: .github), token: "test", transport: { request in
      if request.url?.path == "/user" { return try ServiceTests.response(request, #"{"login":"me"}"#) }
      return try ServiceTests.response(request, "limit", status: status,
        headers: ["X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1800000180", "Retry-After": "10"])
    }, now: now)
    do {
      _ = try await service.fetch()
      Issue.record("The rate-limited search unexpectedly succeeded")
    } catch let error as ServiceFailure {
      #expect(error.retryAfter == now.addingTimeInterval(180))
    }
  }

  @MainActor
  @Test func overlappingTokensCoalesceOnlyForTheSameReviewerAndPullRequest() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let hub = ServiceHub(home: root, transport: { request in
      if request.url?.path == "/user" {
        let login = request.value(forHTTPHeaderField: "Authorization") == "Bearer other" ? "other" : "manta"
        return try ServiceTests.response(request, #"{"login":"\#(login)"}"#)
      }
      if request.url?.path == "/search/issues" {
        return try ServiceTests.response(request, Self.page([Self.hit("org/web")], total: 1))
      }
      return try ServiceTests.response(request,
        #"[{"number":42,"title":"確認","requested_reviewers":[{"login":"manta"}]}]"#)
    })
    let account = try hub.configure(.draft(for: .github), token: "one")
    let scoped = ServiceConnection(kind: .github, name: "web", scopes: ["org/web"])
    try hub.configure(scoped, token: "another")
    hub.refresh()
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.reviews.count == 1)
    #expect(hub.sourceTitle(account) == "GitHub · @manta")
    let item = try #require(hub.reviews.first)
    #expect(hub.matching(item).isEmpty)
    let other = try hub.configure(.draft(for: .github), token: "other")
    hub.refresh(other.id)
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.reviews.count == 2)
    #expect(hub.sourceTitle(other) == "GitHub · @other")
    #expect(hub.matching(item).map(\.connectionID) == [other.id])
  }

  @Test func capsSearchAtTenPagesAndMarksItPartial() async throws {
    let service = try client { page in
      #expect((1...10).contains(page))
      return (Self.page([Self.hit("org/project", number: page)], total: 1001), [:])
    }
    let result = try await service.fetch()
    #expect(result.items.count == 10 && !result.complete)
  }

  @Test func rejectsUnexpectedSearchResultsAndDeduplicatesPages() async throws {
    let service = try client { page in
      if page == 1 {
        return (Self.page([Self.hit("org/project")], total: 6), [:])
      }
      #expect(page == 2)
      let items = [
        Self.hit("Org/project"),
        Self.hit("org/../escape"),
        Self.hit("org/private").replacingOccurrences(of: "api.github.com", with: "elsewhere.invalid"),
        Self.hit("org/sub").replacingOccurrences(of: "open", with: "closed"),
        #"{"number":3,"state":"open","title":"Issue","repository_url":"https://api.github.com/repos/org/sub"}"#
      ]
      return (Self.page(items, total: 6), [:])
    }
    let result = try await service.fetch()
    #expect(result.items.map(\.scope) == ["org/project #42"])
    #expect(result.warning != nil)
  }

  @MainActor
  @Test func existingConnectionsRemainRestrictedUntilEditedAndCanSwitchBack() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let id = UUID()
    let old = #"""
      {"connections":[{"id":"\#(id.uuidString)","kind":"GitHub","name":"work","server":"",
      "scopes":["org/project"],"keepLogin":false}],"dismissed":[],"watching":[]}
      """#
    let file = root.appendingPathComponent("services.json")
    try Data(old.utf8).write(to: file)
    let hub = ServiceHub(home: root, transport: { request in
      if request.url?.path == "/user" { return try ServiceTests.response(request, #"{"login":"me"}"#) }
      #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer test-value")
      if request.url?.path == "/search/issues" {
        return try ServiceTests.response(request, Self.page([Self.hit("org/other")], total: 1))
      }
      #expect(request.url?.path == "/repos/org/project/pulls")
      return try ServiceTests.response(request, "[]")
    })
    var previous = try #require(hub.connections.first)
    #expect(!previous.searchesGitHubAccount && previous.scopeSummary == "org/project")
    try hub.configure(previous, token: "test-value")
    hub.refresh()
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.reviews.isEmpty)
    previous.allGitHubRepositories = true
    try hub.configure(previous, token: "")
    hub.refresh()
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.reviews.map(\.scope) == ["org/other #42"])
    let restored = ServiceHub(home: root)
    var value = try #require(restored.connections.first)
    #expect(value.searchesGitHubAccount && value.scopeSummary == "アカウント全体")
    #expect(value.id == id && value.identity == previous.identity)
    #expect(try !String(contentsOf: file, encoding: .utf8).contains("test-value"))
    value.allGitHubRepositories = false
    let scoped = try hub.configure(value, token: "")
    #expect(scoped.scopes == ["org/project"] && !scoped.searchesGitHubAccount)
    #expect(hub.items.isEmpty && hub.snapshots.isEmpty)
    hub.refresh()
    try await FlowTests().wait { hub.loading.isEmpty }
    #expect(hub.reviews.isEmpty)
  }

  @Test func onlyAnExplicitGitHubAccountSearchAcceptsAnEmptyScope() throws {
    let draft = ServiceConnection.draft(for: .github)
    #expect(try draft.validated().searchesGitHubAccount)
    var restricted = draft
    restricted.allGitHubRepositories = false
    #expect(throws: MantaError.self) { try restricted.validated() }
    restricted.allGitHubRepositories = nil
    #expect(throws: MantaError.self) { try restricted.validated() }
    for kind in [ServiceKind.gitea, .calendar, .slack] {
      let value = ServiceConnection(kind: kind, name: "test", server: "https://example.org",
                                    allGitHubRepositories: true)
      #expect(!value.searchesGitHubAccount)
      #expect(throws: MantaError.self) { try value.validated() }
    }
  }
}
