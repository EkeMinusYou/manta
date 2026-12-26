import Foundation

struct ProfileRecord: Codable, Hashable, Identifiable {
  let id: String
  var name: String
  var symbol: String
  var legacy: Bool
}

struct ProfileCatalog {
  private struct Snapshot: Codable, Equatable {
    var version = 1
    var profiles: [ProfileRecord]
    var activeID: String
  }

  let root: URL
  private(set) var profiles: [ProfileRecord]
  private(set) var activeID: String
  private static let lock = NSLock()

  init(root: URL, validateAllHomes: Bool = true) throws {
    guard root.isFileURL else { throw MantaError("プロフィールの保存先を確認できません。") }
    let root = root.standardizedFileURL
    self.root = root
    let snapshot = try Self.lock.withLock {
      if let snapshot = try Self.load(at: root) { return snapshot }
      return try Self.initialize(at: root)
    }
    profiles = snapshot.profiles
    activeID = snapshot.activeID
    if validateAllHomes {
      for profile in profiles { _ = try home(for: profile) }
    }
  }

  func home(for profile: ProfileRecord) throws -> URL {
    guard let registered = profiles.first(where: { $0.id == profile.id }) else {
      throw MantaError("指定のプロフィールが見つかりません。")
    }
    return try Self.checkedHome(for: registered, at: root)
  }

  mutating func create(name: String, symbol: String) throws -> ProfileRecord {
    let profile = try Self.makeProfile(name: name, symbol: symbol, legacy: false)
    try requireUniqueName(profile.name)
    let updated = Snapshot(profiles: profiles + [profile], activeID: profile.id)
    try Self.lock.withLock {
      try requireCurrentSnapshot()
      if let current = profiles.first(where: { $0.id == activeID }) { _ = try self.home(for: current) }
      let home = Self.profileDirectory(at: root).appendingPathComponent(profile.id, isDirectory: true)
      try Self.makeDirectory(at: home)
      do {
        try Self.save(updated, at: root)
      } catch {
        Self.removeEmptyDirectory(at: home)
        throw error
      }
    }
    profiles = updated.profiles
    activeID = profile.id
    return profile
  }

  mutating func select(_ id: String) throws {
    guard let profile = profiles.first(where: { $0.id == id }) else {
      throw MantaError("指定のプロフィールが見つかりません。")
    }
    let updated = Snapshot(profiles: profiles, activeID: profile.id)
    try Self.lock.withLock {
      try requireCurrentSnapshot()
      _ = try home(for: profile)
      try Self.save(updated, at: root)
    }
    activeID = profile.id
  }

  mutating func update(id: String, name: String, symbol: String) throws {
    guard let index = profiles.firstIndex(where: { $0.id == id }) else {
      throw MantaError("指定のプロフィールが見つかりません。")
    }
    let name = try Self.checkedName(name)
    try requireUniqueName(name, excluding: id)
    try Self.checkSymbol(symbol)
    var updated = Snapshot(profiles: profiles, activeID: activeID)
    updated.profiles[index].name = name
    updated.profiles[index].symbol = symbol
    try Self.lock.withLock {
      try requireCurrentSnapshot()
      _ = try home(for: profiles[index])
      try Self.save(updated, at: root)
    }
    profiles = updated.profiles
  }

  // Commit the index first. A crash must never leave a registered, half-empty home.
  mutating func deleteActive(id: String, switchingTo next: String?,
                             trash: (URL) throws -> Void) throws -> String? {
    guard id == activeID, let target = profiles.first(where: { $0.id == id }) else {
      throw MantaError("削除対象のプロフィールが変更されています。")
    }
    var remaining = profiles.filter { $0.id != id }
    let replacement: ProfileRecord
    if let next, let existing = remaining.first(where: { $0.id == next }) {
      replacement = existing
    } else if remaining.isEmpty && next == nil {
      replacement = try Self.makeProfile(name: "プライベート", symbol: "person.crop.circle", legacy: false)
      remaining.append(replacement)
    } else {
      throw MantaError("切り替え先のプロフィールを確認してください。")
    }
    let updated = Snapshot(profiles: remaining, activeID: replacement.id)
    return try Self.lock.withLock {
      try requireCurrentSnapshot()
      let source = try home(for: target)
      let worktrees = source.appendingPathComponent("worktrees")
      let separate = try target.legacy || Self.fileType(at: worktrees) != nil
      let folder = separate ? root.appendingPathComponent("Manta-" + id, isDirectory: true) : source
      if next == nil {
        let fresh = Self.profileDirectory(at: root).appendingPathComponent(replacement.id, isDirectory: true)
        try Self.makeDirectory(at: fresh)
        do { try Self.save(updated, at: root) }
        catch {
          Self.removeEmptyDirectory(at: fresh)
          throw error
        }
      } else {
        _ = try home(for: replacement)
        try Self.save(updated, at: root)
      }
      profiles = updated.profiles
      activeID = updated.activeID
      do {
        if separate {
          // Keep Git checkout paths stable and never move the shared legacy root.
          try Self.makeDirectory(at: folder)
          for name in Self.dataFiles + Self.dataDirectories where name != "worktrees" {
            let item = source.appendingPathComponent(name)
            if try Self.fileType(at: item) != nil {
              try FileManager.default.moveItem(at: item, to: folder.appendingPathComponent(name))
            }
          }
        }
        try trash(folder)
        return nil
      } catch {
        return "プロフィールを削除しましたが、ゴミ箱に移せなかったデータがあります。\n"
          + Set([source.path, folder.path]).sorted().joined(separator: "\n") + "\n" + error.localizedDescription
      }
    }
  }

  private func requireUniqueName(_ name: String, excluding id: String? = nil) throws {
    guard !profiles.contains(where: {
      $0.id != id && $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame
    }) else { throw MantaError("同じ名前のプロフィールがあります。別の名前を入力してください。") }
  }

  private func requireCurrentSnapshot() throws {
    guard try Self.load(at: root) == Snapshot(profiles: profiles, activeID: activeID) else {
      throw MantaError("プロフィール一覧が変更されています。アプリを再起動してください。")
    }
  }

  private static func load(at root: URL) throws -> Snapshot? {
    try check(root, type: .typeDirectory)
    let catalog = catalogFile(at: root)
    guard try check(catalog, type: .typeRegular) else { return nil }
    let snapshot: Snapshot
    do {
      snapshot = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: catalog))
    } catch {
      throw MantaError("プロフィール一覧を読み込めません。\n" + error.localizedDescription)
    }
    guard snapshot.version == 1 else {
      throw MantaError("このバージョンのプロフィール一覧には対応していません。")
    }
    let profiles = snapshot.profiles
    guard Set(profiles.map(\.id)).count == profiles.count,
      profiles.contains(where: { $0.id == snapshot.activeID }),
      profiles.dropFirst().allSatisfy({ !$0.legacy }),
      profiles.allSatisfy({ UUID(uuidString: $0.id)?.uuidString.lowercased() == $0.id })
    else {
      throw MantaError("プロフィール一覧の識別子または保存先が不正です。")
    }
    try check(profileDirectory(at: root), type: .typeDirectory, required: true)
    for profile in profiles {
      _ = try checkedName(profile.name)
      try checkSymbol(profile.symbol)
    }
    return snapshot
  }

  private static func initialize(at root: URL) throws -> Snapshot {
    let profilesDirectory = profileDirectory(at: root)
    if try check(profilesDirectory, type: .typeDirectory) {
      throw MantaError("プロフィール一覧が見つかりません。保存先を確認してください。")
    }
    let fm = FileManager.default
    let hasLegacyData: Bool
    if try check(root, type: .typeDirectory) {
      let entries = try fm.contentsOfDirectory(atPath: root.path)
      hasLegacyData = entries.contains { legacyEntries.contains($0.lowercased()) }
    } else {
      hasLegacyData = false
      try fm.createDirectory(at: root, withIntermediateDirectories: true, attributes: permissions)
    }
    let profile = try makeProfile(
      name: hasLegacyData ? "既存" : "プライベート",
      symbol: hasLegacyData ? "archivebox" : "person.crop.circle", legacy: hasLegacyData)
    let snapshot = Snapshot(profiles: [profile], activeID: profile.id)
    if hasLegacyData { try checkData(in: root) }
    try makeDirectory(at: profilesDirectory)
    var createdHome: URL?
    do {
      if !hasLegacyData {
        let home = profilesDirectory.appendingPathComponent(profile.id, isDirectory: true)
        try makeDirectory(at: home)
        createdHome = home
      }
      try save(snapshot, at: root)
    } catch {
      if let createdHome { removeEmptyDirectory(at: createdHome) }
      removeEmptyDirectory(at: profilesDirectory)
      throw error
    }
    return snapshot
  }

  private static func save(_ snapshot: Snapshot, at root: URL) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    try encoder.encode(snapshot).write(to: catalogFile(at: root), options: .atomic)
  }

  private static func makeProfile(name: String, symbol: String, legacy: Bool) throws -> ProfileRecord {
    let name = try checkedName(name)
    try checkSymbol(symbol)
    return ProfileRecord(id: UUID().uuidString.lowercased(), name: name, symbol: symbol, legacy: legacy)
  }

  private static func checkedName(_ name: String) throws -> String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { throw MantaError("プロフィール名を入力してください。") }
    return trimmed
  }

  private static func checkSymbol(_ symbol: String) throws {
    guard symbol.range(of: #"\A[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*\z"#, options: .regularExpression) != nil
    else { throw MantaError("プロフィールのアイコンを確認してください。") }
  }

  private static func catalogFile(at root: URL) -> URL {
    root.appendingPathComponent("profiles.json")
  }

  private static func profileDirectory(at root: URL) -> URL {
    root.appendingPathComponent("profiles", isDirectory: true)
  }

  private static func checkedHome(for profile: ProfileRecord, at root: URL) throws -> URL {
    try check(root, type: .typeDirectory, required: true)
    let home: URL
    if profile.legacy {
      home = root
    } else {
      let directory = profileDirectory(at: root)
      try check(directory, type: .typeDirectory, required: true)
      home = directory.appendingPathComponent(profile.id, isDirectory: true)
      try check(home, type: .typeDirectory, required: true)
    }
    try checkData(in: home)
    return home
  }

  private static let permissions: [FileAttributeKey: Any] = [.posixPermissions: 0o700]
  private static let dataFiles = [
    "native.json", "appearance.json", "services.json", "SOUL.md", "MEMORY.md",
    "settings.json", "schedules.json", "usage-claude.json", "mcp-servers.json",
    "worker-commits.json", "window-state.json", "bot-proposals.json"
  ]
  private static let dataDirectories = ["accounts", "automations", "bots", "chat", "projects", "worktrees", "tasks"]
  private static let legacyEntries = Set((dataFiles + dataDirectories + [
    "groups", "groups-archive", "look-around", "memory-history",
    "memory-upkeep", "manta.sock", "pr", "trash"
  ]).map { $0.lowercased() })

  private static func checkData(in home: URL) throws {
    try checkEntries(dataFiles, in: home, type: .typeRegular)
    try checkEntries(dataDirectories, in: home, type: .typeDirectory)
    try check(home.appendingPathComponent("automations/schedule.json"), type: .typeRegular)
    try checkConversation(in: home.appendingPathComponent("chat", isDirectory: true))
    for bot in try directories(in: home.appendingPathComponent("bots", isDirectory: true)) {
      try checkConversation(in: bot)
    }
    for project in try directories(in: home.appendingPathComponent("projects", isDirectory: true)) {
      try check(project.appendingPathComponent("project.json"), type: .typeRegular)
    }
    for provider in try directories(in: home.appendingPathComponent("accounts", isDirectory: true)) {
      for account in try directories(in: provider) {
        try checkAccount(in: account)
      }
    }
  }

  private static func checkConversation(in folder: URL) throws {
    let names = [
      "bot.json", "SOUL.md", "MEMORY.md", "conversation.jsonl",
      "manta-history.sqlite3", "manta-history.sqlite3-wal", "manta-history.sqlite3-shm"
    ]
    try checkEntries(names, in: folder, type: .typeRegular)
    try check(folder.appendingPathComponent("threads"), type: .typeDirectory)
  }

  private static func checkAccount(in folder: URL) throws {
    let files = [
      "account.json", "auth.json", "config.toml", ".claude.json", ".config.json", ".credentials.json",
      "settings.json", "settings.local.json", "keychain-password", "opencode.json", "opencode.jsonc"
    ]
    let directories = [".gemini", "Library", "data", "config", "state", "cache", "sessions", "history"]
    try checkEntries(files, in: folder, type: .typeRegular)
    try checkEntries(directories, in: folder, type: .typeDirectory)
    try checkEntries([".gemini/antigravity-cli", "Library/Keychains", "data/opencode", "config/opencode"],
      in: folder, type: .typeDirectory)
    try checkEntries([
      ".gemini/antigravity-cli/antigravity-oauth-token", "data/opencode/auth.json",
      "config/opencode/opencode.json", "config/opencode/opencode.jsonc",
      "Library/Keychains/Manta.keychain-db", "Library/Keychains/login.keychain-db"
    ], in: folder, type: .typeRegular)
  }

  private static func directories(in parent: URL) throws -> [URL] {
    guard try check(parent, type: .typeDirectory) else { return [] }
    let fm = FileManager.default
    return try fm.contentsOfDirectory(at: parent, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
      .filter { url in
        let type = try fileType(at: url)
        if type == .typeSymbolicLink { throw unsafePath(url) }
        return type == .typeDirectory
      }
  }

  private static func checkEntries(_ names: [String], in folder: URL, type: FileAttributeType) throws {
    for name in names { try check(folder.appendingPathComponent(name), type: type) }
  }

  @discardableResult
  private static func check(_ url: URL, type: FileAttributeType, required: Bool = false) throws -> Bool {
    if let found = try fileType(at: url) {
      guard found == type else { throw unsafePath(url) }
      return true
    }
    if required { throw MantaError("プロフィールの保存先が見つかりません。\n" + url.path) }
    return false
  }

  private static func fileType(at url: URL) throws -> FileAttributeType? {
    do {
      let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
      guard let type = attributes[.type] as? FileAttributeType else { throw unsafePath(url) }
      return type
    } catch let error as NSError
      where error.domain == NSCocoaErrorDomain && error.code == NSFileReadNoSuchFileError {
      return nil
    }
  }

  private static func unsafePath(_ url: URL) -> MantaError {
    MantaError("プロフィールの保存先にリンクまたは想定外の項目があります。\n" + url.path)
  }

  private static func makeDirectory(at url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false, attributes: permissions)
  }

  private static func removeEmptyDirectory(at url: URL) {
    let fm = FileManager.default
    if let entries = try? fm.contentsOfDirectory(atPath: url.path), entries.isEmpty {
      try? fm.removeItem(at: url)
    }
  }
}
