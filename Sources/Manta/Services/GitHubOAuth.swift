import Foundation

struct GitHubAppRegistration: Sendable {
  let clientID: String
  private let install: URL?

  static let bundled = Self(
    clientID: Bundle.main.object(forInfoDictionaryKey: "MantaGitHubClientID") as? String,
    slug: Bundle.main.object(forInfoDictionaryKey: "MantaGitHubAppSlug") as? String)

  init?(clientID: String?, slug: String?) {
    guard let clientID, GitHubOAuth.validClientID(clientID) else { return nil }
    self.clientID = clientID
    if let slug, slug.range(of: #"^[a-z0-9][a-z0-9-]{0,99}\z"#, options: .regularExpression) != nil {
      install = URL(string: "https://github.com/apps/\(slug)/installations/new")
    } else {
      install = nil
    }
  }

  func installationURL(for id: String?) -> URL? { id == clientID ? install : nil }
}

struct GitHubAccount: Codable, Equatable {
  let login: String
  let id: Int64
  let clientID: String

  static let mismatch = ServiceFailure(
    message: "保存した GitHub アカウントと認証結果が一致しません。接続を編集してログインし直してください。")

  var valid: Bool {
    id > 0 && GitHubOAuth.validClientID(clientID)
      && login.range(of: #"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}\z"#, options: .regularExpression) != nil
  }

  func matches(_ name: String) -> Bool { login.caseInsensitiveCompare(name) == .orderedSame }
}

// This payload belongs only in memory or the opt-in Keychain, never in ServicePreferences.
struct GitHubGrant: Codable, Equatable {
  let account: GitHubAccount
  let access: String
  let expires: Date?
  let refresh: String?
  let refreshExpires: Date?

  static let expired = ServiceFailure(message: "GitHub の認証期限が切れました。接続を編集してログインし直してください。")

  func stored() throws -> String {
    String(decoding: try JSONEncoder().encode(self), as: UTF8.self)
  }

  static func load(_ value: String, for account: GitHubAccount) throws -> Self {
    guard let grant = try? JSONDecoder().decode(Self.self, from: Data(value.utf8)),
          grant.account == account, account.valid, GitHubOAuth.validToken(grant.access),
          grant.refresh.map(GitHubOAuth.validToken) != false else { throw GitHubAccount.mismatch }
    return grant
  }

  func needsRefresh(at now: Date) throws -> Bool {
    guard let expires else { return false }
    guard refresh != nil, refreshExpires.map({ $0 > now }) != false else {
      if expires <= now { throw Self.expired }
      return false
    }
    return expires.timeIntervalSince(now) <= 300
  }
}

struct GitHubOAuth: Sendable {
  static let verificationURL = URL(string: "https://github.com/login/device")!
  static let settingsURL = URL(string: "https://github.com/settings/apps")!
  static let deviceURL = URL(string: "https://github.com/login/device/code")!
  static let tokenURL = URL(string: "https://github.com/login/oauth/access_token")!
  static let invalidID = ServiceFailure(
    message: "GitHub App の Client ID を確認してください。App ID や Client secret は使いません。")
  private static let invalidReply = ServiceFailure(message: "GitHub の認証応答を確認できません。もう一度お試しください。")
  private static let expiredCode = ServiceFailure(message: "コードの有効期限が切れました。もう一度ログインしてください。")

  let transport: ServiceTransport
  var now: @Sendable () -> Date = { Date() }
  var wait: @Sendable (Int) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }

  static func validClientID(_ value: String) -> Bool {
    // Reject numeric App IDs, personal tokens and 40-character client secrets before sending anything.
    value.range(of: #"^Iv[A-Za-z0-9.]{14,30}\z"#, options: .regularExpression) != nil
  }

  static func validToken(_ value: String) -> Bool {
    (1...4096).contains(value.utf8.count) && value.utf8.allSatisfy({ (33...126).contains($0) })
  }

  static func registrationURL(name: String) -> URL {
    var url = URLComponents(string: "https://github.com/settings/apps/new")!
    url.queryItems = [
      URLQueryItem(name: "name", value: name),
      URLQueryItem(name: "url", value: "https://github.com/EkeMinusYou/manta"),
      URLQueryItem(name: "description", value: "Manta で自分宛てのレビュー依頼を確認します。"),
      URLQueryItem(name: "webhook_active", value: "false"),
      URLQueryItem(name: "request_oauth_on_install", value: "false"),
      URLQueryItem(name: "pull_requests", value: "read"),
      URLQueryItem(name: "public", value: "false"),
    ]
    return url.url!
  }

  struct Code: Equatable, Sendable {
    let value: String
    let expires: Date
  }

  private struct Device: Decodable {
    let device_code: String
    let user_code: String
    let verification_uri: String
    let expires_in: Int
    let interval: Int
  }

  private struct Reply: Decodable {
    let error: String?
    let interval: Int?
    let access_token: String?
    let token_type: String?
    let expires_in: Int?
    let refresh_token: String?
    let refresh_token_expires_in: Int?
    let scope: String?

    func access() throws -> String {
      guard token_type?.lowercased() == "bearer", let access_token, validToken(access_token),
            scope == nil || scope == "" || scope == "offline_access",
            refresh_token.map(validToken) != false else { throw invalidReply }
      return access_token
    }

    func grant(account: GitHubAccount, issued: Date) throws -> GitHubGrant {
      func expiry(_ seconds: Int?) throws -> Date? {
        guard let seconds else { return nil }
        guard seconds > 0 else { throw invalidReply }
        return issued.addingTimeInterval(Double(seconds))
      }
      return try GitHubGrant(account: account, access: access(), expires: expiry(expires_in),
                             refresh: refresh_token, refreshExpires: expiry(refresh_token_expires_in))
    }
  }

  private struct Viewer: Decodable {
    let login: String
    let id: Int64
  }

  func signIn(clientID: String, display: @MainActor @Sendable (Code) -> Void) async throws -> GitHubGrant {
    guard Self.validClientID(clientID) else { throw Self.invalidID }
    let start = now()
    let device: Device = try await post(Self.deviceURL, ["client_id": clientID])
    guard device.verification_uri == Self.verificationURL.absoluteString,
          Self.validToken(device.device_code),
          device.user_code.range(of: #"^[A-Z0-9]{4}-[A-Z0-9]{4}\z"#, options: .regularExpression) != nil,
          (1...3600).contains(device.expires_in), (1...device.expires_in).contains(device.interval)
    else { throw Self.invalidReply }
    let expiry = start.addingTimeInterval(Double(device.expires_in))
    guard expiry > now() else { throw Self.expiredCode }
    try Task.checkCancellation()
    await display(Code(value: device.user_code, expires: expiry))
    var interval = device.interval
    while true {
      try Task.checkCancellation()
      let remaining = Int(expiry.timeIntervalSince(now()).rounded(.up))
      guard remaining > 0 else { throw Self.expiredCode }
      try await wait(min(interval, remaining))
      try Task.checkCancellation()
      let issued = now()
      guard issued < expiry else { throw Self.expiredCode }
      let reply: Reply = try await post(Self.tokenURL, [
        "client_id": clientID, "device_code": device.device_code,
        "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
      ])
      switch reply.error {
      case "authorization_pending": continue
      case "slow_down":
        interval = min(device.expires_in, max(interval + 5, reply.interval ?? 0))
        continue
      case let error?: throw Self.failure(error)
      case nil:
        let client = try ServiceClient(connection: .draft(for: .github), token: reply.access(), transport: transport)
        let (viewer, _): (Viewer, _) = try await client.get("user")
        let account = GitHubAccount(login: viewer.login, id: viewer.id, clientID: clientID)
        guard account.valid else { throw GitHubAccount.mismatch }
        return try reply.grant(account: account, issued: issued)
      }
    }
  }

  func renew(_ previous: GitHubGrant) async throws -> GitHubGrant {
    let issued = now()
    guard let refresh = previous.refresh, previous.account.valid, Self.validToken(refresh),
      previous.refreshExpires.map({ $0 > issued }) != false else { throw GitHubGrant.expired }
    let response: Reply = try await post(Self.tokenURL, [
      "client_id": previous.account.clientID, "grant_type": "refresh_token", "refresh_token": refresh,
    ])
    if let error = response.error { throw Self.failure(error) }
    return try response.grant(account: previous.account, issued: issued)
  }

  private func post<T: Decodable>(_ url: URL, _ parameters: [String: String]) async throws -> T {
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    var form = URLComponents()
    form.queryItems = parameters.keys.sorted().map { URLQueryItem(name: $0, value: parameters[$0]) }
    request.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
    try Task.checkCancellation()
    let (body, response) = try await transport(request)
    try Task.checkCancellation()
    guard response.url == url, body.count <= 64 * 1024 else { throw Self.invalidReply }
    if url == Self.deviceURL, response.statusCode == 404 { throw Self.invalidID }
    if response.statusCode == 429 {
      throw ServiceFailure(message: "GitHub の認証回数が上限に達しました。時間をおいてやり直してください。")
    }
    if let error = (try? JSONDecoder().decode(Reply.self, from: body))?.error,
       error != "slow_down" && error != "authorization_pending" {
      throw Self.failure(error)
    }
    guard response.statusCode == 200, let reply = try? JSONDecoder().decode(T.self, from: body)
    else { throw Self.invalidReply }
    return reply
  }

  private static func failure(_ code: String) -> ServiceFailure {
    switch code {
    case "access_denied": ServiceFailure(message: "GitHub で認証がキャンセルされました。")
    case "expired_token", "incorrect_device_code", "bad_verification_code": expiredCode
    case "device_flow_disabled":
      ServiceFailure(message: "GitHub App の設定で「Enable Device Flow」をオンにし、変更を保存してください。")
    case "incorrect_client_credentials", "invalid_client": invalidID
    case "bad_refresh_token", "invalid_grant", "expired_refresh_token": GitHubGrant.expired
    default: invalidReply
    }
  }
}
