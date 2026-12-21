import Foundation

enum Provider: String, Codable, CaseIterable, Identifiable {
  case codex
  case claude = "claude-code"
  case agy = "antigravity"
  case go = "opencode-go"
  var id: String { rawValue }
  var title: String {
    switch self {
    case .codex: "Codex"
    case .claude: "Claude Code"
    case .agy: "Antigravity"
    case .go: "OpenCode Go"
    }
  }
  var command: String {
    switch self {
    case .codex: "codex"
    case .claude: "claude"
    case .agy: "agy"
    case .go: "opencode"
    }
  }
}
struct Account: Codable, Identifiable, Hashable {
  var provider: Provider
  var name: String
  var id: String { provider.rawValue + "/" + name }
  var label: String { provider.title + " · " + name }
}
struct Choice: Codable, Hashable {
  var accountID = ""
  var model = ""
  var mode = ""
}
struct Bot: Identifiable, Codable, Equatable {
  var id: String
  var name: String
  var allowed: [String]
  var main: Choice
  var worker: Choice
  var upkeepDays: Int
  var role: String?
  var workerChoice: Choice { worker.accountID.isEmpty ? main : worker }
  private var assignedProjects: [String]?

  var projectIDs: [String] {
    get { assignedProjects ?? [] }
    set { assignedProjects = newValue }
  }

  init(
    id: String, name: String, allowed: [String] = [], main: Choice = Choice(),
    worker: Choice = Choice(), upkeepDays: Int = 1, projectIDs: [String] = []
  ) {
    self.id = id
    self.name = name
    self.allowed = allowed
    self.main = main
    self.worker = worker
    self.upkeepDays = upkeepDays
    assignedProjects = projectIDs
  }

  mutating func restoreProjectAssignments(registeredIDs: [String]) {
    projectIDs = (assignedProjects ?? registeredIDs).filter(Set(registeredIDs).contains)
  }

  private enum CodingKeys: String, CodingKey {
    case id, name, allowed, main, worker, upkeepDays, role
    case assignedProjects = "projectIDs"
  }
}
struct Project: Codable, Identifiable, Hashable {
  static let taskFolder = Project(path: "@task")

  var path: String
  var id: String { path }
  var isTaskFolder: Bool { path == Self.taskFolder.path }
  var name: String { isTaskFolder ? "専用フォルダ" : URL(fileURLWithPath: path).lastPathComponent }

  init(path: String) { self.path = path }

  init(folder: URL) {
    self.init(path: folder.resolvingSymlinksInPath().standardizedFileURL.path)
  }
}
struct Message: Codable, Identifiable, Hashable {
  var id = UUID().uuidString
  var date = Date()
  var role: String
  var text: String
  var sourceID: String? = nil
  var quote: String? = nil
  var requestID: String? = nil
  var suggestion: ScheduleSuggestion? = nil
}

struct MessageReply: Equatable {
  let id: String
  let role: String
  let excerpt: String

  init(_ original: Message, selection: String? = nil) {
    id = original.id
    role = original.role
    excerpt = selection ?? original.text
  }

  func author(bot: Bot) -> String {
    switch role {
    case "user": "あなた"
    case "assistant": bot.name
    default: "作業・通知"
    }
  }
}
struct Job: Identifiable, Codable {
  var id = UUID().uuidString
  var botID: String
  var project: Project
  var choice: Choice
  var prompt: String
  var status = "準備中"
  var startedAt: Date?
  var finishedAt: Date?
  var log = ""
  var queued: [String] = []
  var path: String?
  var session: String?
  var originMessageID: String?
  var cleanupStartedAt: Date?
  var previousJobID: String?
  var cleanedAt: Date?
  var workID: String?
  var botName: String?
  var resultMessageID: String?
  var chatOrigin: String?
  var chatBotID: String?
  var delegationID: String?
  var active: Bool { ["準備中", "実行中", "承認待ち"].contains(status) }
}
struct Approval: Identifiable {
  var id = UUID()
  var botID: String
  var jobID: String?
  var detail: String
  var options: [String]
  var proposal: Job?
  var scheduled: String?
  var workID: String?
  var handoff: Handoff?
  var delegation: Delegation?
  var runKey: String?
  var reply: ((Int?) -> Void)?

  var turnKey: String? {
    guard proposal == nil, handoff == nil, delegation == nil else { return nil }
    return runKey ?? jobID ?? botID
  }
}
