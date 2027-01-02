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
  var link: CLILink? = nil
  var id: String { provider.rawValue + "/" + name }
  var label: String { provider.title + " · " + (link?.label ?? name) }
}
struct Choice: Codable, Hashable {
  var accountID = ""
  var model = ""
  var mode = ""
  var effort: String?

  var modelDescription: String {
    guard let effort else { return model }
    return (model.isEmpty ? "既定" : model) + " · " + Effort.label(effort)
  }
}
struct Bot: Identifiable, Codable, Equatable {
  var id: String
  var name: String
  var allowed: [String]
  var main: Choice
  var worker: Choice
  private var savedUpkeepDays: Int?
  var upkeepDays: Int {
    get { savedUpkeepDays ?? 1 }
    set { savedUpkeepDays = newValue }
  }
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
    savedUpkeepDays = upkeepDays
    assignedProjects = projectIDs
  }

  mutating func restoreProjectAssignments(registeredIDs: [String]) {
    projectIDs = (assignedProjects ?? registeredIDs).filter(Set(registeredIDs).contains)
  }

  private enum CodingKeys: String, CodingKey {
    case id, name, allowed, main, worker, role
    case savedUpkeepDays = "upkeepDays"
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
  var children: [NativeChild]? = nil
}

struct MessageReply: Codable, Equatable {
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
  var children: [NativeChild]?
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
  var taskResult: String?
  var workerDecision: WorkerDecision?
  var chatOrigin: String?
  var chatBotID: String?
  var delegationID: String?
  var active: Bool { ["準備中", "実行中", "承認待ち"].contains(status) }
}

struct Approval: Identifiable {
  enum Action {
    case worker(Job)
    case handoff(Handoff)
    case delegate(Delegation)
    case permission(key: String, nonce: String, reply: (Int?) -> Void)
  }

  var id = UUID()
  var botID: String
  var jobID: String?
  var detail: String
  var options: [String]
  var scheduled: String?
  var workID: String?
  var action: Action

  var proposal: Job? {
    if case .worker(let job) = action { return job }
    return nil
  }
  var handoff: Handoff? {
    if case .handoff(let value) = action { return value }
    return nil
  }
  var delegation: Delegation? {
    if case .delegate(let value) = action { return value }
    return nil
  }
  var turnKey: String? {
    if case .permission(let key, _, _) = action { return key }
    return nil
  }

  mutating func attach(to key: String?, origin: String?, delegationID: String? = nil) {
    workID = key
    guard case .worker(var job) = action else { return }
    job.originMessageID = origin
    job.workID = key
    job.delegationID = delegationID
    action = .worker(job)
  }
}
