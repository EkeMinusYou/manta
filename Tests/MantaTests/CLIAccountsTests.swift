import Foundation
import Testing
@testable import Manta

struct CLIAccountsTests {
  private func writeLogin(_ folder: URL, user: String, workspace: String = "workspace",
                          expiry: Double = 4_000_000_000) throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let claims: WireObject = [
      "exp": expiry,
      "https://api.openai.com/auth": ["chatgpt_account_id": workspace, "chatgpt_user_id": user],
      "https://api.openai.com/profile": ["email": "\(user)@example.org"],
    ]
    let encoded = try JSONSerialization.data(withJSONObject: claims).base64EncodedString()
    let auth: WireObject = [
      "auth_mode": "chatgpt",
      "tokens": ["account_id": workspace, "access_token": "header.\(encoded).sample",
                 "refresh_token": "unused-refresh-value"],
    ]
    try JSONSerialization.data(withJSONObject: auth).write(to: folder.appendingPathComponent("auth.json"))
  }

  @MainActor @Test func registersOnlySelectedIdentityAndNeverCopiesCredentials() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    defer { try? fm.removeItem(at: root) }
    let source = root.appendingPathComponent(".config/codex-work")
    try writeLogin(source, user: "owner")
    try writeLogin(root.appendingPathComponent(".codex"), user: "personal")
    try writeLogin(root.appendingPathComponent(".config/codex-duplicate"), user: "personal")
    let original = try Data(contentsOf: source.appendingPathComponent("auth.json"))
    let scan = CLIAccounts.scan(home: root, environment: [:], executable: {
      $0 == .codex ? URL(fileURLWithPath: "/usr/bin/false") : nil
    })
    #expect(scan.links.count == 2)
    let work = try #require(scan.links.first { $0.label == "owner@example.org" })
    let account = work.account()
    let home = root.appendingPathComponent("profile")
    let store = Store(home: home)
    store.addAccount(account)
    store.addAccount(work.account())
    #expect(store.accounts == [account])
    #expect(throws: MantaError.self) {
      try store.library.account(Choice(accountID: account.id), for: store.mainBotID, home: home)
    }
    let other = Store(home: root.appendingPathComponent("other"))
    #expect(other.accounts.isEmpty)
    let restored = try Library.load(home)
    #expect(restored.accounts == [account])
    let config = try String(contentsOf: home.appendingPathComponent("native.json"), encoding: .utf8)
    #expect(!config.contains("header."))
    #expect(!config.contains("unused-refresh-value"))
    let settings = AgentRun.accountDirectory(account, home: home)
    #expect(try fm.contentsOfDirectory(atPath: settings.path).isEmpty)
    #expect(AgentRun.environment(account, home: home)["CODEX_HOME"] == settings.path)
    #expect(try Data(contentsOf: source.appendingPathComponent("auth.json")) == original)
    let before = try work.codexTokens()
    try writeLogin(source, user: "owner", expiry: 4_001_000_000)
    #expect(try work.codexTokens()["accessToken"] as? String != before["accessToken"] as? String)
    try writeLogin(source, user: "other")
    #expect(throws: MantaError.self) { try work.codexTokens() }
    try writeLogin(source, user: "owner", workspace: "different")
    #expect(throws: MantaError.self) { try work.codexTokens() }
    try writeLogin(source, user: "owner", expiry: 1)
    #expect(throws: MantaError.self) { try work.codexTokens() }
    try fm.removeItem(at: source)
    #expect(throws: MantaError.self) { try work.codexTokens() }
  }

  @Test func agyRequiresIdentifiableLoginAndRejectsChangedUser() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let executable = root.appendingPathComponent("fixture")
    func status(_ response: String) throws {
      try "#!/bin/sh\n[ \"$*\" = 'login --status' ] || exit 1\necho '\(response)'\n"
        .write(to: executable, atomically: true, encoding: .utf8)
      try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: executable.path)
    }
    try status("Signed in")
    #expect(throws: MantaError.self) { try CLILink.discover(.agy, directory: root, executable: executable) }
    try status("Signed in as one@example.org")
    let link = try CLILink.discover(.agy, directory: root, executable: executable)
    try status("Signed in as two@example.org")
    var environment = ["HOME": "/isolated"]
    #expect(throws: MantaError.self) {
      try link.configure(.agy, executable: executable, environment: &environment)
    }
    #expect(environment["HOME"] == "/isolated")
  }
}
