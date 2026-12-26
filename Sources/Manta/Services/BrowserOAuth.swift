import CryptoKit
import Foundation

struct DesktopClient: Codable {
  let client_id: String
  let client_secret: String?

  static func google(_ data: Data) throws -> Self {
    struct File: Decodable { let installed: DesktopClient }
    guard let app = try? JSONDecoder().decode(File.self, from: data).installed,
          app.client_id.hasSuffix(".apps.googleusercontent.com"), app.client_secret?.isEmpty == false
    else { throw MantaError("Google のデスクトップ アプリ用 JSON を選んでください。") }
    return app
  }
}

struct BrowserGrant: Codable {
  let identity: String
  let app: DesktopClient
  let access: String
  let refresh: String
  let expires: Date

  func stored() throws -> String {
    try JSONEncoder().encode(self).base64EncodedString()
  }

  static func load(_ string: String, for connection: ServiceConnection) throws -> Self {
    guard let data = Data(base64Encoded: string),
          let grant = try? JSONDecoder().decode(Self.self, from: data),
          grant.identity == connection.identity, grant.app.client_id == connection.oauthClientID
    else { throw ServiceFailure(message: "接続を編集してログインし直してください。") }
    return grant
  }
}

struct BrowserOAuth {
  let connection: ServiceConnection
  let app: DesktopClient
  let authorize: URL
  let endpoint: URL
  let scope: String

  init(_ input: ServiceConnection, app: DesktopClient) throws {
    var value = input
    value.oauthClientID = app.client_id
    connection = try value.validated()
    self.app = app
    switch connection.kind {
    case .calendar:
      authorize = URL(string: "https://accounts.google.com/o/oauth2/v2/auth")!
      endpoint = URL(string: "https://oauth2.googleapis.com/token")!
      scope = "https://www.googleapis.com/auth/calendar.events.readonly"
    case .slack:
      authorize = URL(string: "https://slack.com/oauth/v2/authorize")!
      endpoint = URL(string: "https://slack.com/api/oauth.v2.access")!
      scope = "channels:history,groups:history,im:history,mpim:history"
    case .gitea:
      guard let root = URL(string: connection.server) else { throw URLError(.badURL) }
      authorize = root.appending(path: "login/oauth/authorize")
      endpoint = root.appending(path: "login/oauth/access_token")
      scope = "read:user read:repository"
    case .github: throw MantaError("GitHub App を使用してください。")
    }
  }

  static let port: UInt16 = 53687
  static func redirect(_ kind: ServiceKind, port: UInt16 = port) -> String {
    let host = kind == .slack ? "localhost" : "127.0.0.1"
    return "http://\(host):\(port)/oauth/callback"
  }

  struct Attempt {
    let redirect: String
    let state = UUID().uuidString
    let verifier = UUID().uuidString + UUID().uuidString

    static func challenge(_ verifier: String) -> String {
      Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
        .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
    }

    func callback(_ request: String) -> String? {
      let lines = request.components(separatedBy: "\r\n")
      let parts = lines[0].split(separator: " ")
      guard parts.count == 3, parts[0] == "GET", parts[1].hasPrefix("/oauth/callback?"),
            lines.filter({ $0.lowercased().hasPrefix("host:") }).map({ $0.lowercased() }) ==
              ["host: " + redirect.dropFirst(7).prefix(while: { $0 != "/" })],
            let items = URLComponents(string: String(parts[1]))?.queryItems,
            items.filter({ $0.name == "state" }).map(\.value) == [state] else { return nil }
      let codes = items.filter { $0.name == "code" }
      guard codes.count == 1, !items.contains(where: { $0.name == "error" }) else { return "" }
      return codes.first?.value ?? ""
    }
  }

  func url(_ attempt: Attempt) -> URL {
    var params = ["response_type": "code", "client_id": app.client_id, "redirect_uri": attempt.redirect,
                  "state": attempt.state, "code_challenge_method": "S256",
                  "code_challenge": Attempt.challenge(attempt.verifier), "scope": scope]
    if connection.kind == .calendar {
      params["access_type"] = "offline"
      params["prompt"] = "consent select_account"
    } else if connection.kind == .slack {
      params["scope"] = ""
      params["user_scope"] = scope
    }
    return authorize.appending(queryItems: params.map { URLQueryItem(name: $0.key, value: $0.value) })
  }

  enum Exchange {
    case login(Attempt, String)
    case renew(String)
  }

  func exchange(_ flow: Exchange, transport: ServiceTransport = ServiceClient.live) async throws -> BrowserGrant {
    var params = ["client_id": app.client_id]
    if connection.kind == .calendar { params["client_secret"] = app.client_secret }
    var previous: String?
    switch flow {
    case .login(let attempt, let code):
      params["grant_type"] = "authorization_code"
      params["code_verifier"] = attempt.verifier
      params["redirect_uri"] = attempt.redirect
      params["code"] = code
    case .renew(let token):
      previous = token
      params["grant_type"] = "refresh_token"
      params["refresh_token"] = token
    }
    var body = URLComponents()
    body.queryItems = params.map { URLQueryItem(name: $0.key, value: $0.value) }
    var request = URLRequest(url: endpoint)
    request.httpMethod = "POST"
    request.httpBody = body.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    struct Tokens: Decodable {
      let access_token: String?
      let refresh_token: String?
      let expires_in: Double?
      let token_type: String?
    }
    struct Slack: Decodable {
      let ok: Bool
      let authed_user: Tokens?
    }
    let failure = ServiceFailure(message: "認証できませんでした。アプリの設定を確認し、再度ログインしてください。")
    let (data, response) = try await transport(request)
    guard (200..<300).contains(response.statusCode) else { throw failure }
    let decoder = JSONDecoder()
    let tokens: Tokens?
    if connection.kind == .slack {
      guard let result = try? decoder.decode(Slack.self, from: data), result.ok else { throw failure }
      tokens = result.authed_user ?? (previous == nil ? nil : try? decoder.decode(Tokens.self, from: data))
      guard tokens?.token_type != "bot" else { throw failure }
    } else {
      tokens = try? decoder.decode(Tokens.self, from: data)
    }
    guard let access = tokens?.access_token, !access.isEmpty,
          let refresh = tokens?.refresh_token ?? previous, !refresh.isEmpty,
          let seconds = tokens?.expires_in, seconds > 0 else { throw failure }
    return BrowserGrant(identity: connection.identity, app: app, access: access, refresh: refresh,
                        expires: Date().addingTimeInterval(seconds))
  }
}
