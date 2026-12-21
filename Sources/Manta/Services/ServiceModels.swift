import Foundation

enum ServiceKind: String, Codable, CaseIterable, Identifiable {
  case github = "GitHub"
  case gitea = "Gitea"
  case calendar = "Google Calendar"
  case slack = "Slack"

  var id: Self { self }
  var icon: String {
    switch self {
    case .github, .gitea: "arrow.triangle.branch"
    case .calendar: "calendar"
    case .slack: "bubble.left.and.bubble.right"
    }
  }
  var scopeLabel: String {
    switch self {
    case .github, .gitea: "リポジトリ"
    case .slack: "チャンネル ID"
    case .calendar: "カレンダー ID"
    }
  }
  var example: String {
    switch self {
    case .github, .gitea: "team/web, team/api"
    case .slack: "C0123456789"
    case .calendar: "primary"
    }
  }
}

struct ServiceConnection: Identifiable, Codable, Equatable {
  var id = UUID()
  var kind: ServiceKind
  var name = ""
  var server = ""
  var scopes = [String]()
  var keepLogin = false

  var serviceRoot: URL? {
    switch kind {
    case .github: return URL(string: "https://api.github.com")
    case .calendar: return URL(string: "https://www.googleapis.com/calendar/v3")
    case .slack: return URL(string: "https://slack.com/api")
    case .gitea:
      guard let url = URL(string: server), Self.secure(url), url.query == nil,
        url.fragment == nil, !url.pathComponents.contains("..")
      else { return nil }
      return url.appending(path: "api/v1")
    }
  }

  static func secure(_ url: URL) -> Bool {
    url.scheme?.lowercased() == "https" && url.host?.isEmpty == false
      && url.user == nil && url.password == nil
  }

  func validated() throws -> Self {
    var value = self
    value.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    value.server = kind == .gitea ? server.trimmingCharacters(in: .whitespacesAndNewlines) : ""
    guard !value.name.isEmpty else { throw MantaError("接続の表示名を入力してください。") }
    guard value.serviceRoot != nil else { throw MantaError("Gitea の HTTPS アドレスを確認してください。") }
    var seen = Set<String>()
    value.scopes = scopes.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty && seen.insert($0).inserted }
    guard !value.scopes.isEmpty else { throw MantaError(kind.scopeLabel + "を入力してください。") }
    for scope in value.scopes {
      let valid: Bool
      switch kind {
      case .github, .gitea:
        let parts = scope.components(separatedBy: "/")
        valid = parts.count == 2 && parts.allSatisfy {
          $0 != "." && $0 != ".." && $0.range(of: #"^[a-zA-Z0-9_.-]+$"#, options: .regularExpression) != nil
        }
      case .calendar:
        valid = scope != "." && scope != ".."
          && scope.range(of: #"^[A-Za-z0-9_.+%#@-]+$"#, options: .regularExpression) != nil
      case .slack:
        valid = scope.range(of: #"^[CDG][A-Z0-9]{6,}$"#, options: .regularExpression) != nil
      }
      if !valid { throw MantaError(kind.scopeLabel + "の形式を確認してください。例　" + kind.example) }
    }
    return value
  }

  var identity: String {
    id.uuidString + "/" + kind.rawValue + "/" + (serviceRoot?.absoluteString ?? "")
  }
}

struct ThreadWatch: Codable, Hashable, Identifiable {
  let connectionID: UUID
  let channel: String
  let parent: String
  let message: String
  var id: String { connectionID.uuidString + "/" + channel + "/" + message }
}

struct ServicePreferences: Codable, Equatable {
  var connections = [ServiceConnection]()
  var dismissed = Set<String>()
  var watching = Set<ThreadWatch>()
}

struct InboxItem: Identifiable, Equatable {
  enum Kind { case review, event, mention, sent }
  let id: String
  let connectionID: UUID
  let kind: Kind
  let scope: String
  let title: String
  var detail = ""
  var date: Date
  var url: URL?
  var end: Date?
  var allDay = false
  var tentative = false
  var thread: ThreadWatch?
  var response: String?
  var references: Set<String> = []

  var draftReference: String {
    switch kind {
    case .review: return scope + "　" + title
    case .event: return (allDay ? date.workDay + " 終日" : date.workTimestamp) + "　" + title
    case .mention, .sent: return scope + "　" + title
    }
  }

  private static let linkMatcher: NSRegularExpression? = {
    let pattern = #"https://[A-Za-z0-9.-]+(?::[0-9]+)?/(?:[A-Za-z0-9_.-]+/){2,}pulls?/[0-9]+(?=$|[/?#\s<>"|)\]、。])"#
    return try? NSRegularExpression(pattern: pattern)
  }()

  static func pullLinks(in text: String) -> Set<String> {
    guard let matcher = linkMatcher else { return [] }
    return Set(matcher.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap {
      guard let range = Range($0.range, in: text) else { return nil }
      return String(text[range])
    })
  }
}

struct ServiceSnapshot {
  var items = [InboxItem]()
  var checkedAt: Date?
  var account = ""
  var warning: String?
  var retryAfter: Date?

  var complete: Bool { checkedAt != nil && warning == nil }
}

struct ServiceFailure: LocalizedError {
  let message: String
  var retryAfter: Date?
  var errorDescription: String? { message }
}
