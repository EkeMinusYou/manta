import Foundation

typealias ServiceTransport = @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)

// Never forward an Authorization header or an OAuth body to a redirected host.
private final class RejectRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

struct ServiceClient {
  static let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.urlCredentialStorage = nil
    configuration.timeoutIntervalForRequest = 20
    configuration.timeoutIntervalForResource = 40
    return URLSession(configuration: configuration, delegate: RejectRedirects(), delegateQueue: nil)
  }()

  static let live: ServiceTransport = { request in
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else {
      throw ServiceFailure(message: "応答を確認できませんでした。")
    }
    return (data, http)
  }

  let connection: ServiceConnection
  let token: String
  let transport: ServiceTransport
  var now = Date()

  init(connection: ServiceConnection, token: String, transport: @escaping ServiceTransport = Self.live,
       now: Date = Date()) throws {
    self.connection = try connection.validated()
    self.token = token.trimmingCharacters(in: .whitespacesAndNewlines)
    self.transport = transport
    self.now = now
    guard !self.token.isEmpty else {
      throw ServiceFailure(message: "認証情報を入力してください。")
    }
  }

  func fetch(watching: Set<ThreadWatch> = []) async throws -> ServiceSnapshot {
    switch connection.kind {
    case .github, .gitea: return try await reviews()
    case .calendar: return try await calendarEvents()
    case .slack: return try await slack(watching: watching)
    }
  }

  func get<T: Decodable>(
    _ path: String, query: [String: String] = [:], bearer: String? = nil
  ) async throws -> (T, HTTPURLResponse) {
    guard let root = connection.serviceRoot,
      var components = URLComponents(url: root, resolvingAgainstBaseURL: false) else {
      throw ServiceFailure(message: "接続先を確認してください。")
    }
    components.path = components.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).isEmpty
      ? "/" + path : components.path + "/" + path
    if !query.isEmpty {
      components.queryItems = query.keys.sorted().map { URLQueryItem(name: $0, value: query[$0]) }
    }
    let value = bearer ?? token
    guard let url = components.url, url.host == root.host, ServiceConnection.secure(url),
      !value.isEmpty, value.utf8.allSatisfy({ (33...126).contains($0) }) else {
      throw ServiceFailure(message: "接続先と認証情報の形式を確認してください。")
    }
    var request = URLRequest(url: url)
    if connection.kind == .slack && path == "auth.test" { request.httpMethod = "POST" }
    let prefix = connection.kind == .gitea && connection.oauthClientID == nil ? "token " : "Bearer "
    request.setValue(prefix + value, forHTTPHeaderField: "Authorization")
    let accept = connection.kind == .github ? "application/vnd.github+json" : "application/json"
    request.setValue(accept, forHTTPHeaderField: "Accept")
    return try await send(request)
  }

  func send<T: Decodable>(_ request: URLRequest) async throws -> (T, HTTPURLResponse) {
    try Task.checkCancellation()
    let (data, response) = try await transport(request)
    try Task.checkCancellation()
    let github = connection.kind == .github
    let retry = response.value(forHTTPHeaderField: "Retry-After")
    let exhausted = github && response.value(forHTTPHeaderField: "X-RateLimit-Remaining") == "0"
    switch response.statusCode {
    case 200..<300: break
    case 401 where connection.oauthClientID != nil:
      throw ServiceFailure(message: "接続を編集してログインし直してください。")
    case 401 where connection.gitHubAccount != nil:
      throw ServiceFailure(message: "GitHub の認証が切れました。接続を編集してログインし直してください。")
    case 403 where github && response.value(forHTTPHeaderField: "X-GitHub-SSO") != nil:
      throw ServiceFailure(message: "GitHub で組織の SSO 承認を確認してください。")
    case 429,
         403 where github && (exhausted || retry != nil):
      let reset = exhausted ? response.value(forHTTPHeaderField: "X-RateLimit-Reset").flatMap(Double.init) : nil
      let seconds = [retry.flatMap(Double.init), reset.map { $0 - now.timeIntervalSince1970 }]
        .compactMap { $0 }.filter { $0.isFinite && $0 > 0 }.max() ?? 60
      throw ServiceFailure(message: "取得回数の上限に達しました。しばらくしてから再確認してください。",
                           retryAfter: now.addingTimeInterval(seconds))
    case 401, 403: throw ServiceFailure(message: "認証または読み取り権限を確認してください。")
    case 404: throw ServiceFailure(message: "対象が見つかりません。指定と権限を確認してください。")
    default: throw ServiceFailure(message: "取得できませんでした（HTTP \(response.statusCode)）。")
    }
    guard data.count <= 12 * 1024 * 1024, let value = try? JSONDecoder().decode(T.self, from: data)
    else { throw ServiceFailure(message: "応答の形式を確認できませんでした。") }
    return (value, response)
  }

  static func failure(_ error: Error) -> ServiceFailure {
    if let problem = error as? ServiceFailure { return problem }
    if let invalid = error as? MantaError { return ServiceFailure(message: invalid.localizedDescription) }
    return ServiceFailure(message: "通信できませんでした。接続を確認して再試行してください。")
  }
}
