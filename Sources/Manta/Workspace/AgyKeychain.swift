import Foundation
import LocalAuthentication
import Security

enum AgyKeychain {
  private static let lock = NSLock()

  static func prepareForUsage(home: URL) throws {
    try prepare(home: home, create: false)
    let token = home.appendingPathComponent(".gemini/antigravity-cli/antigravity-oauth-token")
    let missing = WorkspaceError("Antigravity のログインを確認してください。")
    if let values = try? token.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]) {
      guard values.isRegularFile == true, (values.fileSize ?? 0) > 0,
        token.resolvingSymlinksInPath().path == token.standardizedFileURL.path
      else { throw missing }
      return
    }
    let path = home.appendingPathComponent("Library/Keychains/Manta.keychain-db")
    var reference: SecKeychain?
    guard SecKeychainOpen(path.path, &reference) == errSecSuccess, let reference else {
      throw missing
    }
    let context = LAContext()
    context.interactionNotAllowed = true
    let query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword, kSecAttrService: "gemini",
      kSecAttrAccount: "antigravity", kSecMatchSearchList: [reference],
      kSecUseAuthenticationContext: context,
    ]
    guard SecItemCopyMatching(query as CFDictionary, nil) == errSecSuccess else {
      throw missing
    }
  }

  static func prepare(home: URL, create: Bool) throws {
    try lock.withLock {
      let fm = FileManager.default
      let directory = home.appendingPathComponent("Library/Keychains")
      let keychain = directory.appendingPathComponent("Manta.keychain-db")
      let old = directory.appendingPathComponent("login.keychain-db")
      let accountHome = home.standardizedFileURL
      guard home.deletingLastPathComponent().lastPathComponent == Provider.agy.rawValue,
        home.deletingLastPathComponent().deletingLastPathComponent().lastPathComponent
          == "accounts",
        accountHome.path != fm.homeDirectoryForCurrentUser.path,
        accountHome.resolvingSymlinksInPath().path == accountHome.path,
        [directory, old, keychain, home.appendingPathComponent("Library/Preferences")].allSatisfy({
          $0.resolvingSymlinksInPath().path == $0.path
            && (try? fm.destinationOfSymbolicLink(atPath: $0.path)) == nil
        })
      else { throw WorkspaceError("専用の保存先を確認できません。") }
      if !fm.fileExists(atPath: keychain.path) {
        if fm.fileExists(atPath: old.path) {
          _ = try managedPassword(home: home)
          try fm.copyItem(at: old, to: keychain)
        } else if create {
          try fm.createDirectory(
            at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]
          )
          try createKeychain(home: home)
        } else {
          throw WorkspaceError("Antigravity にログインしてください。")
        }
      }
      try fm.createDirectory(
        at: home.appendingPathComponent("Library/Preferences"), withIntermediateDirectories: true,
        attributes: [.posixPermissions: 0o700])
      try unlock(home: home)
      guard let path = realpath(directory.path, nil) else { throw WorkspaceError("専用フォルダを確認できません。") }
      defer { free(path) }
      let actual = String(cString: path)
      let expected = "\"" + actual + "/Manta.keychain-db" + "\""
      let current = try security(home, ["default-keychain", "-d", "user"])
      let list = try security(home, ["list-keychains", "-d", "user"])
      let prefix = "\"" + actual + "/"
      guard
        [current, list].allSatisfy({
          $0.split(separator: "\n").allSatisfy {
            $0.trimmingCharacters(in: .whitespaces).hasPrefix(prefix)
          }
        })
      else {
        throw WorkspaceError("アカウント外のキーチェーンを検出したため、変更せずに停止しました。")
      }
      if list != expected {
        _ = try security(home, ["list-keychains", "-d", "user", "-s", keychain.path])
      }
      if current != expected {
        _ = try security(home, ["default-keychain", "-d", "user", "-s", keychain.path])
      }
      guard try security(home, ["default-keychain", "-d", "user"]) == expected,
        try security(home, ["list-keychains", "-d", "user"]) == expected
      else {
        throw WorkspaceError("専用キーチェーンに切り替えられませんでした。")
      }
    }
  }

  private static func security(_ home: URL, _ arguments: [String], input: Data? = nil) throws
    -> String
  {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/security")
    process.arguments = arguments
    process.currentDirectoryURL = home.appendingPathComponent("Library/Keychains")
    process.environment = ["HOME": home.path, "PATH": "/usr/bin:/bin"]
    let output = Pipe()
    let pipe = Pipe()
    process.standardOutput = output
    process.standardError = output
    process.standardInput = pipe
    try process.run()
    if let input { try pipe.fileHandleForWriting.write(contentsOf: input) }
    try pipe.fileHandleForWriting.close()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    if arguments == ["default-keychain", "-d", "user"], process.terminationStatus == 1,
      String(decoding: data, as: UTF8.self).contains("A default keychain could not be found")
    {
      return ""
    }
    guard process.terminationStatus == 0 else {
      throw WorkspaceError("専用キーチェーンの設定を確認できません（\(arguments[0])）。")
    }
    return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func createKeychain(home: URL) throws {
    let file = home.appendingPathComponent("keychain-password")
    if !FileManager.default.fileExists(atPath: file.path) {
      let fd = open(file.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
      guard fd >= 0 else { throw WorkspaceError("専用解除情報を保存できません。") }
      let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
      let secret = UUID().uuidString.replacingOccurrences(of: "-", with: "")
      try handle.write(contentsOf: Data(secret.utf8))
      try handle.close()
    }
    var command = Data("create-keychain -p ".utf8)
    command.append(try managedPassword(home: home))
    command.append(Data(" Manta.keychain-db\n".utf8))
    defer { command.resetBytes(in: 0..<command.count) }
    _ = try security(home, ["-i"], input: command)
  }

  private static func unlock(home: URL) throws {
    let path = home.appendingPathComponent("Library/Keychains/Manta.keychain-db")
    guard home.deletingLastPathComponent().lastPathComponent == Provider.agy.rawValue,
      path.resolvingSymlinksInPath().path == path.standardizedFileURL.path,
      FileManager.default.fileExists(atPath: path.path)
    else {
      throw WorkspaceError("Antigravity 専用キーチェーンがありません。")
    }
    var reference: SecKeychain?
    var status: SecKeychainStatus = 0
    guard SecKeychainOpen(path.path, &reference) == errSecSuccess, let reference,
      SecKeychainGetStatus(reference, &status) == errSecSuccess
    else {
      throw WorkspaceError("専用キーチェーンの状態を確認できません。")
    }
    if status & UInt32(kSecUnlockStateStatus) != 0 { return }
    var password = try managedPassword(home: home)
    password.append(0)
    defer { password.resetBytes(in: 0..<password.count) }
    // Always supply a nonempty password and a specific keychain. A nil argument can open a system dialog.
    let result = password.withUnsafeBytes { bytes in
      SecKeychainUnlock(reference, UInt32(bytes.count - 1), bytes.baseAddress!, true)
    }
    guard result == errSecSuccess, SecKeychainGetStatus(reference, &status) == errSecSuccess,
      status & UInt32(kSecUnlockStateStatus) != 0
    else {
      throw WorkspaceError("Antigravity 専用キーチェーンを自動で開けませんでした（\(result)）。既存の認証情報は変更していません。")
    }
  }

  static func managedPassword(home: URL) throws -> Data {
    let file = home.appendingPathComponent("keychain-password")
    let fd = open(file.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    let invalid = WorkspaceError("専用キーチェーンの自動解除情報を確認できません。")
    guard fd >= 0 else { throw invalid }
    defer { close(fd) }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
      info.st_uid == getuid(), info.st_mode & 0o077 == 0,
      info.st_nlink == 1, info.st_size == 32 || info.st_size == 33
    else { throw invalid }
    var data = Data(count: Int(info.st_size))
    let count = data.withUnsafeMutableBytes { read(fd, $0.baseAddress, $0.count) }
    guard count == data.count else { throw invalid }
    if data.last == 10 { data.removeLast() }
    guard data.count == 32,
      data.allSatisfy({
        (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45
          || $0 == 95
      })
    else { throw invalid }
    return data
  }
}
