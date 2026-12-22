import Foundation
import CryptoKit

struct CLILink: Codable, Hashable, Sendable {
  let provider: Provider
  let directory: URL
  let subject: String
  let label: String

  static let changed = MantaError("CLI の認証が変更されたか、期限が切れました。元のアカウントでログインし直してください。")

  var sharesOpenCode: Bool { provider == .go && subject.hasPrefix("console:") }

  func verifyOpenCode() throws {
    if sharesOpenCode { try GoIdentity.verifyConsole(directory: directory, subject: subject) }
  }

  func account() -> Account {
    Account(provider: provider, name: "cli-" + UUID().uuidString.lowercased(), link: self)
  }

  static func discover(_ provider: Provider, directory: URL, executable: URL) throws -> Self {
    let identity: (subject: String, label: String)
    switch provider {
    case .codex:
      let auth = try CodexIdentity(directory)
      identity = (auth.subject, auth.label)
    case .claude:
      identity = try ClaudeIdentity.discover(directory: directory, executable: executable)
    case .go:
      identity = try GoIdentity.discover(directory: directory, executable: executable)
    case .agy:
      let email = try agyAccount(home: directory, executable: executable)
      identity = (email, email)
    }
    guard !identity.subject.isEmpty, !identity.label.isEmpty else { throw changed }
    return Self(provider: provider, directory: directory, subject: identity.subject, label: identity.label)
  }

  func codexTokens() throws -> WireObject {
    guard provider == .codex else { throw Self.changed }
    let auth = try CodexIdentity(directory)
    guard auth.subject == subject else { throw Self.changed }
    return ["accessToken": auth.access, "chatgptAccountId": auth.workspace]
  }

  func configure(_ target: Provider, executable: URL, environment: inout [String: String]) throws {
    guard target == provider, directory.isFileURL else { throw Self.changed }
    switch target {
    case .claude:
      try ClaudeIdentity.configure(directory: directory, executable: executable, subject: subject,
                                   environment: &environment)
    case .go:
      try GoIdentity.configure(directory: directory, executable: executable, subject: subject,
                               environment: &environment)
    case .agy:
      guard try Self.agyAccount(home: directory, executable: executable) == subject
      else { throw Self.changed }
      environment["HOME"] = directory.path
    case .codex:
      throw Self.changed
    }
  }

  private static func agyAccount(home: URL, executable: URL) throws -> String {
    let command = Process()
    command.executableURL = executable
    command.arguments = ["login", "--status"]
    command.environment = ["HOME": home.path, "PATH": Workspace.searchPath,
                           "AGY_CLI_DISABLE_AUTO_UPDATE": "true", "NO_COLOR": "1"]
    command.currentDirectoryURL = home
    let (data, exitCode) = try IdentityProbe.read(command, mergeErrors: true)
    guard exitCode == 0 else { throw changed }
    let status = String(decoding: data, as: UTF8.self)
    let matches = status.matches(of: #/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-zA-Z]{2,}/#)
    guard matches.count == 1 else { throw changed }
    return String(matches[0].output).lowercased()
  }
}

private struct CodexIdentity {
  let access: String
  let workspace: String
  let subject: String
  let label: String

  init(_ directory: URL) throws {
    let file = directory.appendingPathComponent("auth.json")
    guard directory.isFileURL, file.resolvingSymlinksInPath().path ==
      directory.resolvingSymlinksInPath().appendingPathComponent("auth.json").path,
      let info = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
      info.isRegularFile == true, let size = info.fileSize, size < 1_048_576,
      let bytes = try? Data(contentsOf: file),
      let root = try? JSONSerialization.jsonObject(with: bytes) as? WireObject,
      root["auth_mode"] == nil || root["auth_mode"] as? String == "chatgpt",
      let tokens = root["tokens"] as? WireObject,
      let access = tokens["access_token"] as? String,
      let account = tokens["account_id"] as? String, !account.isEmpty,
      let claims = Self.claims(access), let expiry = claims["exp"] as? Double,
      expiry > Date().timeIntervalSince1970,
      let auth = claims["https://api.openai.com/auth"] as? WireObject,
      auth["chatgpt_account_id"] as? String == account,
      let user = (auth["chatgpt_user_id"] ?? auth["user_id"] ?? claims["sub"]) as? String,
      !user.isEmpty else { throw CLILink.changed }
    self.access = access
    workspace = account
    subject = SHA256.hash(data: Data((account + "\n" + user).utf8)).map { String(format: "%02x", $0) }.joined()
    let profile = claims["https://api.openai.com/profile"] as? WireObject
    let id = Self.claims(tokens["id_token"] as? String ?? "")
    let email = profile?["email"] as? String ?? id?["email"] as? String
    label = email ?? directory.lastPathComponent
  }

  private static func claims(_ token: String) -> WireObject? {
    let parts = token.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 3 else { return nil }
    var payload = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
    guard let data = Data(base64Encoded: payload) else { return nil }
    return try? JSONSerialization.jsonObject(with: data) as? WireObject
  }
}
