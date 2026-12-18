import SwiftUI

@MainActor
final class Store: ObservableObject {
  let home: URL
  let scheduler: Scheduler
  let executable: (Provider) -> URL?
  @Published var library = Library()
  @Published var selected = "" {
    didSet {
      guard oldValue != selected else { return }
      drafts[oldValue] = draft
      draft = drafts[selected] ?? ""
      selectedProjects = []
      messages = []
      soul = ""
      memory = ""
      restoreRecent()
      refreshNotes()
    }
  }
  @Published var messages = [Message]()
  @Published var pending = [Approval]()
  @Published var draft = ""
  @Published var selectedProjects = Set<String>()
  @Published var soul = ""
  @Published var memory = ""
  @Published var error: String?
  @Published var settingsOpen = false
  @Published var newBotOpen = false
  @Published var sourceMessageID: String?
  @Published var turns = [String: Turn]()
  var scheduledResults = [String: [String]]()
  private var drafts = [String: String]()
  private var histories = [String: History]()
  private var readable = true
  var bots: [Bot] { library.bots }
  var accounts: [Account] { library.accounts }
  var projects: [Project] { library.projects }
  var bot: Bot? { bots.first { $0.id == selected } }
  var jobs: [Job] { library.jobs.filter { $0.botID == selected } }
  var approvals: [Approval] { pending.filter { $0.botID == selected } }
  var pendingByBot: [String: Int] {
    Dictionary(grouping: pending, by: { $0.botID }).mapValues { $0.count }
  }
  var busy: Bool { turns[selected] != nil }
  var streaming: String {
    guard let turn = turns[selected] else { return "" }
    return turn.output.components(separatedBy: "\n").filter { !$0.hasPrefix(turn.prefix) }.joined(
      separator: "\n")
  }
  var activity: String { turns[selected]?.activity ?? "" }
  var upkeepResult: String { library.upkeep[selected] ?? "" }

  init(home: URL, executable: @escaping (Provider) -> URL? = Workspace.executable) {
    self.executable = executable
    self.home = home
    scheduler = Scheduler(home: home)
    do {
      library = try Library.load(home)
      selectFirst()
    } catch {
      readable = false
      self.error = "設定の読み込みに失敗しました。保存を停止しています。\n" + error.localizedDescription
    }
  }

  private func selectFirst() { selected = bots.first?.id ?? "" }
  func attempt(_ body: () throws -> Void) {
    guard readable else {
      error = "設定を読み込めません。再起動してください。"
      return
    }
    do { try body() } catch { self.error = error.localizedDescription }
  }

  func save() { attempt { try library.save(home) } }
  func folder(_ id: String) -> URL { home.appendingPathComponent("bots/\(id)", isDirectory: true) }
  func history(_ id: String) throws -> History {
    if let h = histories[id] { return h }
    guard bots.contains(where: { $0.id == id }), Library.valid(id),
      folder(id).resolvingSymlinksInPath().path
        == home.resolvingSymlinksInPath().appendingPathComponent("bots/\(id)").path
    else { throw MantaError("Bot の保存先が無効です。") }
    let h = try History(folder: folder(id))
    histories[id] = h
    return h
  }

  func addBot(_ name: String) {
    attempt {
      let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty else { throw MantaError("名前を入力してください。") }
      let id = UUID().uuidString.lowercased()
      let bot = Bot(id: id, name: clean)
      try FileManager.default.createDirectory(
        at: folder(id), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try "あなたは\(clean)です。ユーザーの依頼に日本語で応えます。".write(
        to: folder(id).appendingPathComponent("SOUL.md"), atomically: true, encoding: .utf8)
      library.bots.append(bot)
      save()
      selected = id
      newBotOpen = false
      settingsOpen = true
    }
  }

  func saveBot(_ updated: Bot) {
    guard let index = bots.firstIndex(where: { $0.id == updated.id }) else { return }
    guard updated.allowed.allSatisfy(Set(accounts.map(\.id)).contains),
      [updated.main, updated.worker].allSatisfy({
        $0.accountID.isEmpty || updated.allowed.contains($0.accountID)
      })
    else {
      error = "利用を許可したアカウントを選択してください。"
      return
    }
    let old = bots[index]
    if old.worker != updated.worker || old.main != updated.main || old.allowed != updated.allowed {
      for item in pending where item.botID == old.id && item.proposal != nil { answer(item, nil) }
    }
    if old.main != updated.main || old.allowed != updated.allowed {
      cancel(old.id)
      library.sessions.removeValue(forKey: old.id)
    }
    for job in library.jobs
    where job.botID == old.id && job.active && !updated.allowed.contains(job.choice.accountID) {
      stopJob(job.id)
    }
    library.bots[index] = updated
    save()
  }

  func addAccount(_ account: Account) {
    attempt {
      let dir = home.appendingPathComponent("accounts/\(account.id)")
      guard Library.valid(account.name), !FileManager.default.fileExists(atPath: dir.path),
        !accounts.contains(where: { $0.id.lowercased() == account.id.lowercased() })
      else {
        throw MantaError("未使用の英数字・ハイフン・アンダースコアでアカウント名を指定してください。")
      }
      try FileManager.default.createDirectory(
        at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      library.accounts.append(account)
      save()
    }
  }

  func login(_ account: Account) {
    guard accounts.contains(account) else { return }
    attempt { try Workspace.login(account: account, home: home) }
  }

  func addProject(_ url: URL) {
    let project = Project(path: url.resolvingSymlinksInPath().standardizedFileURL.path)
    if !projects.contains(project) {
      library.projects.append(project)
      save()
    }
  }

  func removeProject(_ project: Project) {
    guard !library.jobs.contains(where: { $0.active && $0.project == project }) else {
      error = "このプロジェクトでワーカーが実行中です。"
      return
    }
    selectedProjects.remove(project.id)
    for item in pending where item.proposal?.project == project { answer(item, nil) }
    library.projects.removeAll { $0 == project }
    save()
  }

  func loadMore() {
    attempt { messages = try history(selected).recent(limit: messages.count + 80) }
  }
  func restoreRecent() {
    sourceMessageID = nil
    if bot != nil { attempt { messages = try history(selected).recent(limit: 80) } }
  }
  func search(_ query: String) -> [Message] {
    do { return try history(selected).search(query) } catch { return [] }
  }
  func reveal(_ messageID: String) {
    attempt {
      messages = try history(selected).through(messageID)
      sourceMessageID = messageID
    }
  }
  func record(_ id: String, _ role: String, _ text: String, source: String? = nil) throws {
    let message = Message(role: role, text: text, sourceID: source)
    try history(id).append(message)
    if selected == id {
      if sourceMessageID == nil { messages.append(message) }
    }
  }
  func refreshNotes() {
    guard bot != nil else { return }
    attempt {
      let h = try history(selected)
      soul = try h.soul()
      memory = try h.memory()
    }
  }
  func saveNotes(soul: String, memory: String, baseline: String? = nil) {
    attempt {
      let h = try history(selected)
      if self.memory != memory { try h.saveMemory(memory, expecting: baseline ?? self.memory) }
      if self.soul != soul { try h.saveSoul(soul) }
      cancel(selected)
      library.sessions.removeValue(forKey: selected)
      save()
      refreshNotes()
    }
  }
  func tidy() { tidy(selected) }
  func tidy(_ id: String) {
    attempt {
      let result = try history(id).tidy()
      library.upkeep[id] = Date().formatted() + "  " + result
      if selected == id { refreshNotes() }
      save()
    }
  }
  func tick() {
    guard readable else { return }
    scheduler.tick(
      bots: bots, canRun: { self.turns[$0] == nil },
      run: { id, runID, prompt in
        let automationID = self.scheduler.runs.last(where: { $0.id == runID })?.automationID
        if let project = self.scheduler.automations.first(where: { $0.id == automationID })?
          .project,
          let bot = self.bots.first(where: { $0.id == id })
        {
          let choice = bot.worker.accountID.isEmpty ? bot.main : bot.worker
          do {
            try self.record(id, "system", "予約実行 · " + project.name + "\n" + prompt)
            self.dispatch(
              Job(botID: id, project: project, choice: choice, prompt: prompt), scheduled: runID)
          } catch { self.scheduler.finish(runID, result: error.localizedDescription) }
        } else {
          self.submit(id, prompt, scheduled: runID)
        }
      }, upkeep: { self.tidy($0) })
  }
}
