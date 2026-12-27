import Foundation

enum WorkOutcome: String, Codable {
  case completed = "完了"
  case failed = "失敗"
  case interrupted = "中断"
  case rejected = "見送り"
  case notStarted = "未実行"

  static func combined(_ outcomes: [Self]) -> Self {
    [.failed, .interrupted, .notStarted, .rejected].first(where: outcomes.contains) ?? .completed
  }
}

// Only store pointers for chat artifacts. The actual content stays in the author's history.
struct WorkReceipt: Codable, Identifiable {
  var id: String
  var botID: String
  var botName: String
  var choice: Choice
  var createdAt: Date
  var origin: String
  var title: String
  var response: String?
  var outcome: WorkOutcome?
  var references: Set<String>?
  var delegations: [Delegation]?
  var reportID: String?
  var unstartedCount: Int?
}

extension Job {
  var requestKey: String {
    workID ?? originMessageID.map { WorkItem.key(botID, $0) } ?? "job/" + id
  }
}

extension Turn {
  var requestKey: String? {
    if let roundID { return roundID }
    if let assignment { return assignment.workID }
    if let scheduled { return "run/" + scheduled }
    return requestID.map { WorkItem.key(botID, $0) }
  }
}

// Owner-only projection. Never supply this index to an agent or use it to grant access.
struct WorkItem: Identifiable {
  let id: String
  var run: AutomationRun?
  var receipt: WorkReceipt?
  var jobs: [Job] = []
  var approvals: [Approval] = []
  var goal: BotGoal?
  var executions: [WorkItem] = []
  var stopping = false
  var needsAttention: Bool {
    !approvals.isEmpty || ["失敗", "一部未実行", "未実行", "一時停止", "中断", "一部失敗"].contains(status)
  }

  static func key(_ conversation: String, _ origin: String) -> String {
    "message/" + conversation + "/" + origin
  }

  func relates(to item: InboxItem) -> Bool {
    guard !item.references.isEmpty else { return false }
    if executions.contains(where: { $0.relates(to: item) }) { return true }
    if let links = receipt?.references, !item.references.isDisjoint(with: links) { return true }
    let fields = [run?.prompt, run?.result].compactMap { $0 } + jobs.map(\.prompt)
    return fields.contains { field in !InboxItem.pullLinks(in: field).isDisjoint(with: item.references) }
  }

  var startedAt: Date? {
    goal?.created ?? run?.startedAt ?? receipt?.createdAt ?? jobs.compactMap(\.startedAt).min()
  }
  var title: String {
    goal?.task ?? run?.name ?? receipt?.title ?? jobs.last?.prompt ?? approvals.first?.proposal?.prompt
      ?? approvals.first?.detail ?? "依頼"
  }
  var delegations: [Delegation] { executions.isEmpty ? receipt?.delegations ?? [] : executions.flatMap(\.delegations) }
  func delegationID(for approval: Approval) -> String? {
    if let id = approval.delegation?.id ?? approval.proposal?.delegationID { return id }
    if let job = approval.jobID { return jobs.first(where: { $0.id == job })?.delegationID }
    return delegations.first(where: { $0.key == approval.turnKey })?.id
  }

  func assigned(to botID: String) -> Self? {
    if ownerID == botID { return self }
    let entries = delegations.filter { $0.botID == botID }
    guard !entries.isEmpty else { return nil }
    let ids = Set(entries.map(\.id))
    var item = self
    item.executions = []
    item.goal = nil
    item.receipt?.delegations = entries
    item.receipt?.unstartedCount = nil
    item.receipt?.outcome = .combined(entries.compactMap(\.outcome))
    item.jobs = jobs.filter { $0.delegationID.map(ids.contains) == true }
    item.approvals = approvals.filter { delegationID(for: $0).map(ids.contains) == true }
    return item
  }

  var status: String {
    if stopping { return "中止中" }
    if !approvals.isEmpty || jobs.contains(where: { $0.status == "承認待ち" }) { return "承認待ち" }
    if let goal {
      if goal.state == .done { return "完了" }
      if goal.state == .running && goal.inFlight != true && goal.waiting == nil { return "順番待ち" }
      return goal.state.rawValue
    }
    if active { return "実行中" }
    if let run { return run.outcome?.rawValue ?? "終了" }
    if receipt?.outcome == .notStarted,
      delegations.contains(where: { $0.outcome == .completed }) || jobs.contains(where: { $0.status == "完了" }) {
      return "一部未実行"
    }
    if !delegations.isEmpty, let outcome = receipt?.outcome { return outcome.rawValue }
    let previous = Set(jobs.compactMap(\.previousJobID))
    var results = jobs.filter { !previous.contains($0.id) }.compactMap { WorkOutcome(rawValue: $0.status) }
    if let outcome = receipt?.outcome, jobs.isEmpty || outcome == .rejected || outcome == .notStarted {
      results.append(outcome)
    }
    return results.isEmpty ? "終了" : WorkOutcome.combined(results).rawValue
  }
  var active: Bool {
    stopping || goal?.state == .running || delegations.contains { $0.outcome == nil } ||
      !approvals.isEmpty || jobs.contains(where: \.active) || run.map { $0.finishedAt == nil } == true
  }
  var source: (conversation: String, message: String)? {
    if let goal, let origin = goal.returnMessage, let owner = goal.returnBot { return (owner, origin) }
    if let goal, let origin = goal.origin, let owner = goal.owner { return (owner, origin) }
    if let run, let message = run.originMessageID { return (run.botID, message) }
    if let receipt { return (receipt.botID, receipt.origin) }
    if let job = jobs.last, let chat = job.chatOrigin, let owner = job.chatBotID { return (owner, chat) }
    if let job = jobs.last, let origin = job.originMessageID { return (job.botID, origin) }
    return nil
  }
  var ownerID: String? {
    if let owner = goal?.owner { return owner }
    if !delegations.isEmpty { return receipt?.botID }
    return run?.botID ?? jobs.last?.botID ?? approvals.first?.proposal?.botID ?? receipt?.botID
      ?? approvals.first?.botID
  }
  var accountIDs: [String] {
    var seen = Set<String>()
    let accounts = [run?.choice, receipt?.choice].compactMap { $0 } + jobs.map(\.choice)
      + approvals.compactMap { $0.proposal?.choice }
    return (accounts + delegations.map(\.choice)).map(\.accountID).filter { !$0.isEmpty && seen.insert($0).inserted }
  }
  func assignee(in library: Library) -> String {
    if let author = goal?.author { return author }
    if let receipt, !delegations.isEmpty {
      var seen = Set<String>()
      let names = delegations.filter { seen.insert($0.botID).inserted }.map(\.name)
      return receipt.botName + " → " + names.joined(separator: "・")
    }
    if let name = run?.botName ?? jobs.last?.botName { return name }
    if let receipt, receipt.botID == ownerID { return receipt.botName }
    guard let id = ownerID else { return "担当なし" }
    return library.conversation(id)?.name ?? "以前の担当"
  }

  static func collect(
    jobs: [Job], runs: [AutomationRun], receipts: [WorkReceipt], approvals: [Approval]
  ) -> [Self] {
    var index = [String: Self]()
    for run in runs { index[run.workID] = Self(id: run.workID, run: run) }
    for receipt in receipts {
      index[receipt.id, default: Self(id: receipt.id)].receipt = receipt
    }
    for job in jobs {
      let key = job.requestKey
      index[key, default: Self(id: key)].jobs.append(job)
    }
    let keys = Dictionary(jobs.map { ($0.id, $0.requestKey) }, uniquingKeysWith: { first, _ in first })
    for approval in approvals {
      let key = approval.workID ?? approval.jobID.flatMap { keys[$0] }
        ?? approval.proposal?.requestKey ?? "approval/" + approval.id.uuidString
      index[key, default: Self(id: key)].approvals.append(approval)
    }
    return index.values.sorted {
      let a = $0.startedAt ?? ($0.active ? .distantFuture : .distantPast)
      let b = $1.startedAt ?? ($1.active ? .distantFuture : .distantPast)
      return (a, $0.id) > (b, $1.id)
    }
  }
}

// A profile owns one projection. Streaming text changes do not change task membership.
@MainActor
final class WorkIndex {
  let scheduleRevision: UInt64
  let turnKeys: Set<String>
  let executions: [WorkItem]
  lazy var tasks = grouped()
  lazy var visible = tasks.filter { item in
    item.goal != nil || item.run != nil || !item.jobs.isEmpty || item.approvals.isEmpty ||
      item.approvals.contains { $0.turnKey != nil } ||
      item.delegations.contains { $0.state != .proposed }
  }
  lazy var active = visible.filter(\.active)
  lazy var recent = Array(visible.lazy.filter { !$0.active }.prefix(5))
  lazy var sidebarCount = visible.count { $0.active || $0.goal?.state == .paused }
  private let goals: [String: BotGoal]
  private var saved = [ScheduleSource: String]()
  let scheduled: Set<ScheduleSource>
  private var timeline: (bot: String, revision: UInt64, links: [String?: [WorkItem]])?

  init(_ store: Store) {
    scheduleRevision = store.scheduler.revision
    turnKeys = Set(store.turns.keys)
    goals = store.library.goals ?? [:]
    scheduled = Set(store.scheduler.automations.compactMap(\.source))
    for receipt in store.library.receipts ?? []
    where receipt.id == WorkItem.key(receipt.botID, receipt.origin) {
      saved[ScheduleSource(conversation: receipt.botID, message: receipt.origin)] = receipt.id
    }
    for run in store.scheduler.runs {
      if let message = run.originMessageID {
        saved[ScheduleSource(conversation: run.botID, message: message)] = run.workID
      }
    }
    for (key, goal) in goals {
      if let message = goal.origin {
        saved[ScheduleSource(conversation: goal.owner ?? key, message: message)] = key
      }
    }
    executions = WorkItem.collect(jobs: store.library.jobs, runs: store.scheduler.runs,
                                  receipts: store.library.receipts ?? [], approvals: store.pending)
  }

  func savedTask(bot: String, request: String) -> String? {
    saved[ScheduleSource(conversation: bot, message: request)]
  }

  func links(for bot: String, messages: [Message], revision: UInt64) -> [String?: [WorkItem]] {
    if let timeline, timeline.bot == bot, timeline.revision == revision { return timeline.links }
    let ids = Set(messages.map(\.id))
    var grouped = [String?: [WorkItem]]()
    for task in tasks {
      let origin: String?
      if let source = task.source, source.conversation == bot {
        origin = source.message
      } else if let goal = task.goal, goal.owner == bot {
        origin = goal.origin
      } else if let job = task.jobs.first(where: { $0.botID == bot }) {
        origin = job.originMessageID
      } else { continue }
      if let origin, ids.contains(origin) { grouped[origin, default: []].append(task) }
      else if task.active { grouped[nil, default: []].append(task) }
    }
    timeline = (bot, revision, grouped)
    return grouped
  }

  private func grouped() -> [WorkItem] {
    let raw = executions
    var index = Dictionary(uniqueKeysWithValues: raw.map { ($0.id, $0) })
    var tasks = [WorkItem]()
    for (key, var goal) in goals {
      let owner = goal.owner ?? key
      goal.owner = owner
      let parts = goal.results.compactMap { id -> WorkItem? in
        guard let item = index[id], item.receipt?.botID == owner || item.ownerID == owner else { return nil }
        return index.removeValue(forKey: id)
      }
      if goal.origin == nil { goal.origin = parts.first?.receipt?.origin }
      if goal.created == nil { goal.created = parts.first?.startedAt }
      var task = WorkItem(id: key, receipt: parts.first?.receipt, jobs: parts.flatMap(\.jobs),
                          approvals: parts.flatMap(\.approvals), goal: goal, executions: parts)
      task.stopping = goal.state == .cancelled && (turnKeys.contains(goal.executionKey(key)) || parts.contains(where: \.active))
      tasks.append(task)
    }
    let visible = raw.filter { index[$0.id] != nil }
    return (tasks + visible).sorted {
      ($0.startedAt ?? .distantPast, $0.id) > ($1.startedAt ?? .distantPast, $1.id)
    }
  }

}

extension Store {
  var work: WorkIndex {
    if let workIndex, workIndex.scheduleRevision == scheduler.revision,
       workIndex.turnKeys.count == turns.count, turns.keys.allSatisfy(workIndex.turnKeys.contains) {
      return workIndex
    }
    let index = WorkIndex(self)
    workIndex = index
    return index
  }

  var executionItems: [WorkItem] { work.executions }
  func executionItem(_ key: String) -> WorkItem? { executionItems.first { $0.id == key } }
  var workItems: [WorkItem] { work.tasks }
  var visibleTasks: [WorkItem] { work.visible }

  func workItem(_ key: String) -> WorkItem? {
    workItems.first { $0.id == key || $0.goal?.results.contains(key) == true } ?? executionItem(key)
  }

  @discardableResult
  func keepResult(
    _ message: Message, in id: String, title: String? = nil,
    keyOverride: String? = nil, outcome: WorkOutcome? = .completed, unstartedCount: Int = 0, delegations: [Delegation] = []
  ) throws -> String {
    if runtime != nil {
      try invoke(.keepResult(message, id))
      return WorkItem.key(id, message.requestID ?? "")
    }
    guard let bot = library.conversation(id), message.role == "assistant",
          let original = message.requestID,
          let prompt = try history(id).message(original),
          prompt.role == "user", let saved = try history(id).message(message.id),
          saved.requestID == original, saved.role == "assistant", saved.text == message.text
    else { throw MantaError("元の依頼と回答を確認できませんでした。") }
    let key = keyOverride ?? WorkItem.key(id, original)
    let author = try history(id).author(of: saved.id)
    let label = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let receipt = WorkReceipt(
      id: key, botID: id, botName: author?.name ?? bot.name,
      choice: author?.choice ?? Choice(), createdAt: prompt.date,
      origin: original, title: String((label.isEmpty ? prompt.text : label).prefix(140)),
      response: message.id, outcome: unstartedCount > 0 ? .notStarted : outcome,
      references: InboxItem.pullLinks(in: prompt.text).union(InboxItem.pullLinks(in: message.text)),
      delegations: delegations.isEmpty ? nil : delegations,
      unstartedCount: unstartedCount > 0 ? unstartedCount : nil)
    guard library.receipts?.contains(where: { $0.id == key }) != true else { return key }
    var updated = library
    updated.receipts = (updated.receipts ?? []) + [receipt]
    try updated.save(home)
    library = updated
    return key
  }

  func pauseInvalidSchedules(previous: Bot? = nil) {
    scheduler.pauseInvalidAssignments { entry in
      guard let bot = self.bots.first(where: { $0.id == entry.botID }) else {
        return "担当が見つかりません。"
      }
      if let project = entry.project, !self.projects(for: bot.id).contains(project) {
        return self.unassignedProjectMessage(project)
      }
      let selected = entry.choice(for: bot)
      if let previous, previous.id == bot.id, entry.choice(for: previous) != selected {
        return Automation.permissionChange
      }
      guard bot.allowed.contains(selected.accountID) else {
        return "担当の利用できるアカウントがありません。"
      }
      return nil
    }
  }

  func scheduleProblem(_ entry: Automation) -> String? {
    guard let bot = bots.first(where: { $0.id == entry.botID }) else { return "担当を選んでください。" }
    if let project = entry.project, !projects(for: bot.id).contains(project) {
      return unassignedProjectMessage(project)
    }
    let choice = entry.choice(for: bot)
    guard bot.allowed.contains(choice.accountID),
          accounts.contains(where: { $0.id == choice.accountID }) else {
      return "担当の Bot 設定で利用するアカウントを選んでください。"
    }
    return nil
  }

  @discardableResult
  func saveSchedule(_ entry: Automation) -> Bool {
    if runtime != nil { return forward(.saveSchedule(entry)) }
    var value = entry
    if let bot = bots.first(where: { $0.id == entry.botID }) {
      if let problem = scheduleProblem(entry) { error = problem; return false }
      value.confirmedChoice = entry.choice(for: bot)
    } else if entry.assigned {
      error = "担当の Bot が見つかりません。"
      return false
    } else {
      value.unassign()
    }
    return scheduler.save(value)
  }

  func toggleSchedule(_ entry: Automation) {
    if runtime != nil { forward(.toggleSchedule(entry)); return }
    guard let current = scheduler.automations.first(where: { $0.id == entry.id }) else { return }
    if !current.enabled, let problem = scheduleProblem(current) {
      error = problem
      return
    }
    let choice = bots.first { $0.id == current.botID }.map { current.choice(for: $0) }
    if !current.enabled {
      guard let choice, (try? library.account(choice, for: current.botID, home: home)) != nil else {
        error = "担当のアカウントを確認してください。"
        return
      }
    }
    scheduler.setEnabled(!current.enabled, for: current.id, confirming: choice)
  }
}
