import Foundation

struct MantaError: LocalizedError {
  let errorDescription: String?
  init(_ description: String) { errorDescription = description }
}

struct Library: Codable {
  var bots: [Bot] = []
  var accounts: [Account] = []
  var projects: [Project] = []
  var jobs: [Job] = []
  var upkeep: [String: String] = [:]
  var sessions: [String: String] = [:]
  var chatChoice: Choice?
  var receipts: [WorkReceipt]?
  var worktreeCleanupPolicy: WorktreeCleanupPolicy?
  var worktreeCleanupLastRun: WorktreeCleanupReport?

  static func valid(_ id: String) -> Bool {
    !id.isEmpty && id.utf8.count <= 64
      && id.utf8.allSatisfy {
        (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45
          || $0 == 95
      }
  }

  static func children(_ url: URL) throws -> [URL] {
    guard FileManager.default.fileExists(atPath: url.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(
      at: url, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
      options: [.skipsHiddenFiles]
    ).filter {
      let values = try $0.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
      return values.isDirectory == true && values.isSymbolicLink != true
    }.sorted { $0.path < $1.path }
  }

  static func load(_ home: URL) throws -> Library {
    let url = home.appendingPathComponent("native.json")
    var library = Library()
    if FileManager.default.fileExists(atPath: url.path) {
      library = try JSONDecoder().decode(Library.self, from: Data(contentsOf: url))
      guard library.bots.allSatisfy({ valid($0.id) }),
        library.accounts.allSatisfy({ valid($0.name) })
      else {
        throw MantaError("設定に不正な識別子があります。")
      }
      library.restoreProjectAssignments()
      for i in library.receipts?.indices ?? 0..<0 where library.receipts?[i].outcome == nil {
        library.receipts?[i].outcome = .interrupted
      }
      for i in library.jobs.indices where library.jobs[i].active {
        library.jobs[i].status = "中断"
        if !library.jobs[i].queued.isEmpty {
          library.jobs[i].log += "\n保留していた追加指示は未実行です。"
          library.jobs[i].queued = []
        }
        library.jobs[i].log += "\nアプリ終了により中断しました。"
      }
      if let choice = library.chatChoice, let account = library.accounts.first(where: { $0.id == choice.accountID }),
         !account.chatModes.contains(choice.mode) {
        library.chatChoice = nil
        library.sessions[Self.chatID] = nil
      }
      return library
    }

    for provider in Provider.allCases {
      for dir in try children(home.appendingPathComponent("accounts/\(provider.rawValue)"))
      where valid(dir.lastPathComponent) {
        library.accounts.append(Account(provider: provider, name: dir.lastPathComponent))
      }
    }
    for dir in try children(home.appendingPathComponent("bots")) where valid(dir.lastPathComponent)
    {
      let file = dir.appendingPathComponent("bot.json")
      guard FileManager.default.fileExists(atPath: file.path) else { continue }
      let legacy = try JSONDecoder().decode(LegacyBot.self, from: Data(contentsOf: file))
      var bot = Bot(id: dir.lastPathComponent, name: legacy.name, upkeepDays: 0)
      if let provider = legacy.agent, let name = legacy.account,
        let account = library.accounts.first(where: { $0.id == provider + "/" + name })
      {
        bot.allowed = [account.id]
        bot.main = Choice(accountID: account.id, model: legacy.model ?? "")
      }
      library.bots.append(bot)
    }
    for directory in try children(home.appendingPathComponent("projects")) {
      if let data = try? Data(contentsOf: directory.appendingPathComponent("project.json")),
        let project = try? JSONDecoder().decode(Project.self, from: data),
        project.path.hasPrefix("/"), !library.projects.contains(project)
      {
        library.projects.append(project)
      }
    }
    for index in library.bots.indices {
      library.bots[index].projectIDs = library.projects.map(\.id)
    }
    return library
  }

  func save(_ home: URL) throws {
    try FileManager.default.createDirectory(
      at: home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try JSONEncoder().encode(self).write(
      to: home.appendingPathComponent("native.json"), options: .atomic)
  }

  // This adapter lets the chat use the existing timeline and CLI without granting a bot's rights.
  static let chatID = "@chat"

  func conversation(_ id: String) -> Bot? {
    guard id == Self.chatID else { return bots.first { $0.id == id } }
    let choice = chatChoice ?? Choice()
    return Bot(id: id, name: "Manta", allowed: choice.accountID.isEmpty ? [] : [choice.accountID],
               main: choice, upkeepDays: 0)
  }

  func account(_ choice: Choice, for botID: String, home: URL) throws -> Account {
    guard let bot = conversation(botID),
      bot.allowed.contains(choice.accountID),
      let account = accounts.first(where: { $0.id == choice.accountID })
    else {
      if botID == Self.chatID { throw MantaError("チャット用のアカウントを選んでください。") }
      throw MantaError("Bot 設定で利用を許可したアカウントを選んでください。")
    }
    if botID == Self.chatID, choice != chatChoice || !account.chatModes.contains(choice.mode) {
      throw MantaError("チャット用のアカウントと権限を確認してください。")
    }
    let url = home.appendingPathComponent("accounts/\(account.id)")
    guard try url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true,
      url.resolvingSymlinksInPath().path
        == home.resolvingSymlinksInPath().appendingPathComponent("accounts/\(account.id)").path
    else {
      throw MantaError("アカウントの保存先を確認できません。")
    }
    return account
  }

  private mutating func restoreProjectAssignments() {
    let registeredIDs = projects.map(\.id)
    for index in bots.indices {
      bots[index].restoreProjectAssignments(registeredIDs: registeredIDs)
    }
  }

  private struct LegacyBot: Decodable {
    var name: String
    var agent: String?
    var account: String?
    var model: String?
  }
}
