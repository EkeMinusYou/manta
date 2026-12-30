import SwiftUI

enum AppSheet: Identifiable {
  case newBot, search, work, schedule, delegate
  var id: Self { self }
}

@MainActor
final class Store: ObservableObject {
  let runtime: RuntimeSocket?
  var runtimeRevision = UUID()
  var receivedVersions: RuntimeVersions?
  var runtimeGeneration = UUID()
  var messageIDs = [String: String]()
  var lastRuntimeError: String?
  let home: URL
  let profileID: String?
  weak var profiles: ProfileController?
  let scheduler: Scheduler
  let services: ServiceHub
  let usage = UsageStore()
  let readUsage: UsageReader?
  let executable: (Provider) -> URL?
  let renderCache = MessageRenderCache()
  var workIndex: WorkIndex?
  var workRevision: UInt64 = 0
  var messageRevision: UInt64 = 0
  @Published var library = Library() {
    didSet { invalidateWork() }
  }

  private func invalidateWork() {
    workRevision &+= 1
    workIndex = nil
  }
  @Published private(set) var appearance = DisplayPreferences()
  let viewport = ConversationViewport()
  @Published private var previewWidth: DisplayPreferences.Width?
  var readingWidth: DisplayPreferences.Width { previewWidth ?? appearance.width }
  @Published var page = DeskPage.conversation
  @Published var taskFilter = TaskFilter.all
  @Published var scheduledOnly = false
  @Published var requestFilter = ""
  var requestAnchor: String?
  @Published var editingSchedule: Automation?
  @Published var agendaDay = 0
  @Published var delegationText = [UUID: String]()
  @Published var handoffText = [UUID: String]()
  @Published var handoffTargets = [UUID: String]()
  @Published var jobFocus: String?
  var backStack: [DeskLocation] = []
  @Published var selected = "" {
    didSet {
      guard oldValue != selected else { return }
      drafts[oldValue] = (draft, reply, draftImages)
      (draft, reply, draftImages) = drafts.removeValue(forKey: selected) ?? ("", nil, [])
      messages = []
      soul = ""
      memory = ""
      memorySections = []
      memoryReview = MemoryReview()
      restoreRecent()
      refreshVisibleNotes()
    }
  }
  @Published var messages = [Message]() {
    didSet { messageRevision &+= 1 }
  }
  @Published var pending = [Approval]() {
    didSet { invalidateWork() }
  }
  @Published var composerFocusRequest = 0
  @Published var draft = ""
  @Published var chatMetrics: [String: UsageTokens] = [:]
  @Published var commandInfo: [String: String] = [:]
  @Published var outbox: [String: [OutgoingChat]] = [:]
  @Published var draftImages: [ChatImage] = []
  @Published var reply: MessageReply?
  var workDrafts: [String: String] = [:]
  var delegationDrafts: [String: String] = [:]
  @Published var soul = ""
  @Published var memory = ""
  @Published var memoryReview = MemoryReview()
  private(set) var memoryRevision: UInt64 = 0
  @Published var memorySections = [MemorySection]() {
    didSet { memoryRevision &+= 1 }
  }
  @Published var error: String?
  @Published var sheet: AppSheet?
  @Published var showsSettings = false
  @Published var settingsPage = SettingsPage.bot
  @Published var settingsBotID = ""
  @Published var settingsBotTab = BotSettingsTab.basics
  @Published var focusedApprovalID: UUID?
  @Published var hasEarlier = false
  @Published var hasLater = false
  private static let historyPageSize = 80
  @Published var latest = [String: String]()
  @Published var unread = Set<String>()
  struct HistoryJump: Equatable {
    let messageID: String
    let requestID = UUID()
  }
  @Published private(set) var historyJump: HistoryJump?
  var sourceMessageID: String? {
    get { historyJump?.messageID }
    set { historyJump = newValue.map { HistoryJump(messageID: $0) } }
  }
  private(set) var historyIndex: TimelineIndex?
  @Published var turns = [String: Turn]()
  @Published var worktreeCleanupRows = [WorktreeCleanupRow]()
  @Published var worktreeCleanupActivity: WorktreeCleanupActivity?
  var worktreeCleanupLock: WorktreeCleanupLock?
  var nextWorktreeCleanupCheck: Date?
  var scheduledResults = [String: [String]]()
  var scheduledOutcomes = [String: [WorkOutcome]]()
  private var drafts = [String: (String, MessageReply?, [ChatImage])]()
  private var histories = [String: History]()
  private(set) var readable = true
  var bots: [Bot] { library.bots }
  var accounts: [Account] { library.accounts }
  var projects: [Project] { library.projects }
  func projects(for botID: String) -> [Project] {
    let ids = Set(bots.first { $0.id == botID }?.projectIDs ?? [])
    return projects.filter { ids.contains($0.id) && profiles?.manages($0) != true }
  }
  var bot: Bot? { library.conversation(selected) }
  var jobs: [Job] { library.jobs.filter { $0.botID == selected } }
  var approvals: [Approval] { pending.filter { $0.botID == selected } }
  var focusedApproval: Approval? {
    approvals.first { $0.id == focusedApprovalID } ?? approvals.first
  }
  var pendingByBot: [String: Int] {
    Dictionary(grouping: pending, by: { $0.botID }).mapValues { $0.count }
  }
  var busy: Bool { turns[selected] != nil }
  var streaming: String { turns[selected]?.visibleOutput ?? "" }
  var activity: String { turns[selected]?.activity ?? "" }
  var upkeepResult: String { library.upkeep[selected] ?? "" }

  init(
    home: URL, runtime: RuntimeSocket? = nil, profile: ProfileRecord? = nil, opensMainChat: Bool = false, readUsage: UsageReader? = nil,
    executable: @escaping (Provider) -> URL? = Workspace.executable
  ) {
    self.executable = executable
    self.readUsage = readUsage
    self.home = home
    self.runtime = runtime
    profileID = profile?.id
    scheduler = Scheduler(home: home, mirrorOnly: runtime != nil)
    services = ServiceHub(home: home, profile: profile)
    do {
      appearance = try DisplayPreferences.load(home)
    } catch {
      self.error = "外観を読み込めません。既定の表示で起動します。\n" + error.localizedDescription
    }
    if runtime != nil {
      scheduler.mirror = self
      return
    }
    do {
      var loaded = try Library.load(home)
      let prepared = try loaded.prepareMainBot()
      let recovered = loaded.recoverWorktreeCleanup(home: home)
      let retired = scheduler.readable && loaded.retireUnusedAccounts(
        reserved: Set(scheduler.automations.compactMap { $0.confirmedChoice?.accountID }))
      if prepared || recovered || retired { try loaded.save(home) }
      library = loaded
      if opensMainChat { navigate(.chat, push: false) } else { selectFirst() }
      recoverReports()
    } catch {
      readable = false
      self.error = "設定の読み込みに失敗しました。保存を停止しています。\n" + error.localizedDescription
    }
  }

  private func selectFirst() { selected = mainBotID }
  @discardableResult
  func attempt(_ body: () throws -> Void) -> Bool {
    guard readable else {
      error = "設定を読み込めません。再起動してください。"
      return false
    }
    do {
      try body()
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }

  func retireProfile() {
    readable = false
    histories.removeAll()
    historyIndex = nil
  }

  func save() { guard runtime == nil else { return }; attempt { try library.save(home) } }

  func setAppearance(_ value: DisplayPreferences) {
    guard value != appearance else { return }
    do {
      try value.save(home)
      appearance = value
    } catch {
      self.error = "外観を保存できなかったため、変更を戻しました。\n" + error.localizedDescription
    }
  }

  func editReadingWidth(_ editing: Bool) {
    if editing {
      previewWidth = readingWidth
    } else if let width = previewWidth {
      previewWidth = nil
      setReadingWidth(width)
    }
  }

  func setReadingWidth(_ width: DisplayPreferences.Width) {
    guard readingWidth != width else { return }
    if previewWidth != nil {
      previewWidth = width
    } else {
      var next = appearance
      next.width = width
      setAppearance(next)
    }
  }

  func saveSettings(_ updated: Library) -> Bool {
    guard runtime == nil else { return false }
    return attempt {
      try updated.save(home)
      library = updated
    }
  }

  func folder(_ id: String) -> URL {
    home.appendingPathComponent(id == Library.initialBotID ? "chat" : "bots/\(id)", isDirectory: true)
  }
  func history(_ id: String) throws -> History {
    guard library.conversation(id) != nil, (id == Library.initialBotID || Library.valid(id)),
      folder(id).resolvingSymlinksInPath().path
        == home.resolvingSymlinksInPath().appendingPathComponent(id == Library.initialBotID ? "chat" : "bots/\(id)").path
    else { throw MantaError("Bot の保存先が無効です。") }
    if let h = histories[id] { return h }
    let h = try History(folder: folder(id))
    histories[id] = h
    return h
  }

  func conversationSettingsTab(for id: String) -> BotSettingsTab {
    guard let bot = library.conversation(id), accounts.contains(where: { bot.allowed.contains($0.id) })
    else { return .basics }
    return .agents
  }

  func openConversationSettings() {
    openSettings(accounts.isEmpty ? .accounts : .bot, tab: conversationSettingsTab(for: selected))
  }

  func openSettings(_ page: SettingsPage = .bot, tab: BotSettingsTab = .basics) {
    if !showsSettings {
      settingsBotID = bot?.id ?? mainBot?.id ?? ""
    }
    settingsPage = page
    settingsBotTab = tab
    showsSettings = true
  }

  @discardableResult
  func addBot(_ name: String, accountID: String = "", open: Bool = true) -> Bot? {
    if runtime != nil {
      guard forward(.addBot(name, accountID)), let bot = bots.last else { return nil }
      if open { showCreatedBot(bot.id) }
      return bot
    }
    var created: Bot?
    attempt {
      let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty else { throw MantaError("名前を入力してください。") }
      let id = UUID().uuidString.lowercased()
      var bot = Bot(id: id, name: clean)
      if !accountID.isEmpty {
        guard accounts.contains(where: { $0.id == accountID }) else {
          throw MantaError("登録済みのアカウントを選んでください。")
        }
        bot.allowed = [accountID]
        bot.main = Choice(accountID: accountID)
      }
      try FileManager.default.createDirectory(
        at: folder(id), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try "あなたは\(clean)です。ユーザーの依頼に日本語で応えます。".write(
        to: folder(id).appendingPathComponent("SOUL.md"), atomically: true, encoding: .utf8)
      var updated = library
      updated.bots.append(bot)
      try updated.save(home)
      library = updated
      created = bot
      guard open else { return }
      showCreatedBot(id)
    }
    return created
  }

  private func showCreatedBot(_ id: String) {
    if !showsSettings { navigate(.conversation, botID: id, push: false) }
    else if selected.isEmpty && page == .conversation { selected = id }
    if showsSettings {
      settingsBotID = id
      settingsPage = .bot
      settingsBotTab = .basics
    }
    sheet = nil
  }

  @discardableResult
  func saveBot(_ updated: Bot, adding projects: [Project] = [], inference: Bool? = nil) -> Bool {
    if runtime != nil {
      if let inference { return forward(.saveBotWithInference(updated, projects, inference)) }
      return forward(.saveBot(updated, projects))
    }
    if inference != nil && turns[updated.id] != nil {
      error = "この Bot の応答が終わってから保存してください。"
      return false
    }
    guard let index = bots.firstIndex(where: { $0.id == updated.id }) else {
      error = "Bot が見つかりません。"
      return false
    }
    guard updated.allowed.allSatisfy(Set(accounts.map(\.id)).contains),
      [updated.main, updated.worker].allSatisfy({
        $0.accountID.isEmpty || updated.allowed.contains($0.accountID)
      })
    else {
      error = "利用を許可したアカウントを選択してください。"
      return false
    }
    guard !updated.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      error = "Bot の名前を入力してください。"
      return false
    }
    var candidate = library
    let assigned = Set(updated.projectIDs)
    if let lock = worktreeCleanupLock,
      projects.contains(where: { assigned.contains($0.id) && lock.contains($0.path) })
        || (updated.id == lock.job.botID
          && (!assigned.contains(lock.job.project.id)
            || !updated.allowed.contains(lock.job.choice.accountID)))
    {
      error = "worktree の整理が終わってから Bot のプロジェクトを変更してください。"
      return false
    }
    for project in projects where assigned.contains(project.id) && !candidate.projects.contains(project) {
      let folder = URL(fileURLWithPath: project.path, isDirectory: true)
      guard profiles?.manages(project) != true,
        project.path.hasPrefix("/"), Project(folder: folder) == project,
        (try? folder.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
      else {
        error = "プロジェクトのフォルダを開けません。確認して選び直してください。\n" + project.path
        return false
      }
      candidate.projects.append(project)
    }
    guard assigned.isSubset(of: Set(candidate.projects.map(\.id))) else {
      error = "担当するフォルダは登録済みのプロジェクトから選んでください。"
      return false
    }
    let old = bots[index]
    let accountChanged = old.main != updated.main || old.allowed != updated.allowed
    let restart = accountChanged || old.name != updated.name || old.role != updated.role
      || Set(old.projectIDs) != assigned
    candidate.bots[index] = updated
    if restart {
      candidate.sessions.removeValue(forKey: old.id)
      candidate.summaries?[old.id] = nil
      for (key, goal) in candidate.goals ?? [:] where (goal.owner ?? key) == old.id {
        candidate.goals?[key]?.session = nil
        if goal.state == .running {
          candidate.goals?[key]?.state = .paused
          candidate.goals?[key]?.progress = "Bot の設定が変わりました。"
        }
      }
    }
    let previous = library
    guard saveSettings(candidate) else { return false }
    if let inference {
      do {
        let h = try history(old.id)
        let ledger = try h.memorySnapshot().ledger
        if ledger.infer != inference {
          try h.adjustMemory(.infer(inference), expecting: ledger.generation)
          _ = refreshMemoryGeneration(ledger.generation + 1, bot: old.id)
          save()
        }
        if selected == old.id { refreshNotes() }
      } catch {
        if saveSettings(previous) { self.error = error.localizedDescription }
        return false
      }
    }
    if restart { chatMetrics[old.id] = nil; commandInfo[old.id] = nil }
    pauseInvalidSchedules(previous: old)
    for item in pending where item.botID == old.id || item.proposal?.botID == old.id {
      if let proposal = item.proposal,
        accountChanged || old.worker != updated.worker || !canAssign(proposal.project, to: old.id)
      {
        answer(item, nil)
      }
    }
    if restart { invalidateBotRuns(old.id) }
    for job in library.jobs
    where job.botID == old.id && job.active
      && (!updated.allowed.contains(job.choice.accountID) || !canAssign(job.project, to: old.id)) {
      stopJob(job.id)
    }
    return true
  }

  private func invalidateBotRuns(_ id: String) {
    cancel(id)
    for item in pending where item.delegation?.botID == id {
      declineDelegation(item.id, outcome: .notStarted)
    }
    for turn in turns.values where turn.botID == id && (turn.assignment != nil || turn.goalID != nil) {
      cancel(turn.executionKey)
    }
  }

  func botsUsing(_ account: Account) -> [Bot] {
    bots.filter {
      $0.allowed.contains(account.id) || $0.main.accountID == account.id || $0.worker.accountID == account.id
    }
  }

  @discardableResult
  func removeAccount(_ account: Account) -> Bool {
    if runtime != nil { return forward(.removeAccount(account)) }
    guard let index = accounts.firstIndex(of: account) else {
      error = "このアカウントの登録状況が変わりました。一覧を確認してください。"
      return false
    }
    let users = botsUsing(account)
    guard users.isEmpty else {
      error = users.map(\.name).joined(separator: "、") + " の「基本」で利用許可を外して保存してください。"
      return false
    }
    guard !turns.values.contains(where: { $0.choice?.accountID == account.id }),
      !library.jobs.contains(where: { $0.active && $0.choice.accountID == account.id }),
      worktreeCleanupLock?.job.choice.accountID != account.id
    else {
      error = "このアカウントの作業が終わってから登録を解除してください。"
      return false
    }
    guard !scheduler.automations.contains(where: { $0.enabled && $0.confirmedChoice?.accountID == account.id }) else {
      error = "このアカウントを使うスケジュールを停止してから登録を解除してください。"
      return false
    }
    var updated = library
    updated.accounts.remove(at: index)
    return saveSettings(updated)
  }

  func addAccount(_ account: Account) {
    if runtime != nil { forward(.addAccount(account)); return }
    attempt {
      if let link = account.link {
        guard account.provider == link.provider, !accounts.contains(where: {
          $0.provider == account.provider && $0.link?.subject == link.subject
        }) else { throw MantaError("このアカウントはすでに登録されています。") }
      }
      let dir = home.appendingPathComponent("accounts/\(account.id)")
      guard Library.valid(account.name), account.name.first != "-", account.name.first != "_",
        !FileManager.default.fileExists(atPath: dir.path),
        !accounts.contains(where: { $0.id.lowercased() == account.id.lowercased() })
      else {
        throw MantaError("未使用の英数字・ハイフン・アンダースコアでアカウント名を指定してください。")
      }
      let parent = dir.deletingLastPathComponent()
      guard
        parent.resolvingSymlinksInPath().path
          == home.resolvingSymlinksInPath().appendingPathComponent(
            "accounts/\(account.provider.rawValue)"
          ).path
      else { throw MantaError("専用アカウントの保存先を確認してください。") }
      try FileManager.default.createDirectory(
        at: parent, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try FileManager.default.createDirectory(
        at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
      var updated = library
      updated.accounts.append(account)
      do {
        try updated.save(home)
        library = updated
      } catch {
        // Only remove the empty directory created by this attempt.
        _ = rmdir(dir.path)
        throw error
      }
    }
  }

  @discardableResult
  func addProject(_ url: URL) -> Bool {
    if runtime != nil { return forward(.addProject(url)) }
    let project = Project(folder: url)
    guard profiles?.manages(project) != true else {
      error = "Manta のデータフォルダはプロジェクトに指定できません。"
      return false
    }
    if worktreeCleanupLock?.contains(project.path) == true {
      error = "worktree の整理が終わってからフォルダを登録してください。"
      return false
    }
    guard !projects.contains(project) else { return true }
    var candidate = library
    candidate.projects.append(project)
    return saveSettings(candidate)
  }

  @discardableResult
  func removeProject(_ project: Project) -> Bool {
    if runtime != nil { return forward(.removeProject(project)) }
    if worktreeCleanupLock?.job.project == project {
      error = "worktree の整理が終わってから登録を解除してください。"
      return false
    }
    guard !library.jobs.contains(where: { $0.active && $0.project == project }) else {
      error = "このプロジェクトでワーカーが実行中です。"
      return false
    }
    var candidate = library
    candidate.projects.removeAll { $0 == project }
    let affectedBots = candidate.bots.indices.filter {
      candidate.bots[$0].projectIDs.contains(project.id)
    }
    for index in affectedBots {
      candidate.bots[index].projectIDs.removeAll { $0 == project.id }
      candidate.sessions.removeValue(forKey: candidate.bots[index].id)
    }
    guard saveSettings(candidate) else { return false }
    pauseInvalidSchedules()
    for index in affectedBots { invalidateBotRuns(candidate.bots[index].id) }
    for item in pending where item.proposal?.project == project { answer(item, nil) }
    return true
  }

  func appendDraft(_ text: String, to conversation: String) {
    guard library.conversation(conversation) != nil, !text.isEmpty else { return }
    if selected == conversation {
      draft += (draft.isEmpty ? "" : "\n\n") + text
    } else {
      let (old, reply, images) = drafts[conversation] ?? ("", nil, [])
      drafts[conversation] = (old + (old.isEmpty ? "" : "\n\n") + text, reply, images)
    }
  }

  private struct PageRequest: Hashable {
    let bot: String
    let jump: UUID?
    let anchor: String
    let earlier: Bool
  }
  private var reads = Set<PageRequest>()

  func loadMore() async { await loadPage(earlier: true) }
  func loadLater() async { await loadPage(earlier: false) }

  private func loadPage(earlier: Bool) async {
    guard readable, earlier ? hasEarlier : hasLater,
      let anchor = earlier ? messages.first?.id : messages.last?.id else { return }
    let request = PageRequest(bot: selected, jump: historyJump?.requestID, anchor: anchor, earlier: earlier)
    guard reads.insert(request).inserted else { return }
    defer { reads.remove(request) }

    let limit = runtime == nil ? Self.historyPageSize : 20
    let latestID = messageIDs[selected]
    do {
      let history = try history(selected)
      let page = try await Task.detached(priority: .userInitiated) {
        try earlier ? history.messages(before: anchor, limit: limit + 1)
                    : history.messages(after: anchor, limit: limit + 1)
      }.value
      // A jump or bot switch can replace the window while SQLite is reading.
      guard readable, selected == request.bot, historyJump?.requestID == request.jump,
        !Task.isCancelled else { return }
      if earlier, hasEarlier, messages.first?.id == anchor {
        hasEarlier = page.count > limit
        messages.insert(contentsOf: page.suffix(limit), at: 0)
      } else if !earlier, hasLater, messages.last?.id == anchor {
        hasLater = page.count > limit || (latestID != messageIDs[selected] && page.last?.id != messageIDs[selected])
        messages.append(contentsOf: page.prefix(limit))
      }
    } catch {
      if readable, selected == request.bot, historyJump?.requestID == request.jump {
        self.error = error.localizedDescription
      }
    }
  }

  func restoreRecent() {
    sourceMessageID = nil
    historyIndex = nil
    hasEarlier = false
    hasLater = false
    guard bot != nil else { return }
    attempt {
      let limit = runtime == nil ? Self.historyPageSize : 16
      let entries = try history(selected).recent(limit: limit + 1)
      hasEarlier = entries.count > limit
      messages = Array(entries.suffix(limit))
      latest[selected] = entries.last.map { String($0.text.prefix(120)) }
      markConversationRead()
    }
  }
  func search(_ query: String) throws -> [Message] {
    try history(selected).search(query)
  }
  func replyTo(_ message: Message, selection: String? = nil) {
    guard messages.contains(message) else { return }
    reply = MessageReply(message, selection: selection)
  }
  @discardableResult
  func reveal(_ messageID: String, from listing: TimelineIndex? = nil) -> Bool {
    attempt {
      let radius = 24
      let around = try history(selected).surrounding(messageID, radius: radius + 1)
      guard let index = around.firstIndex(where: { $0.id == messageID }) else {
        throw MantaError("元の発言が見つかりません。")
      }
      hasEarlier = index > radius
      hasLater = around.count - index - 1 > radius
      messages = Array(around[max(0, index - radius)...min(around.count - 1, index + radius)])
      if let listing {
        historyIndex = listing
        historyIndex?.selectedID = messageID
      }
      sourceMessageID = messageID
    }
  }
  private var showingConversation: Bool {
    if let profiles, profiles.active !== self { return false }
    return !showsSettings && page.hasTimeline && sourceMessageID == nil
  }

  func markConversationRead() {
    if showingConversation, unread.contains(selected) { unread.remove(selected) }
  }

  @discardableResult
  func record(
    _ id: String, _ role: String, _ text: String, source: String? = nil, quote: String? = nil,
    requestID: String? = nil, suggestion: ScheduleSuggestion? = nil, choice: Choice? = nil,
    children: [NativeChild]? = nil, messageID: String = UUID().uuidString
  ) throws -> String
  {
    let message = Message(id: messageID, role: role, text: text, sourceID: source, quote: quote, requestID: requestID,
                          suggestion: suggestion, children: children)
    let author = choice.flatMap { choice in
      library.conversation(id).map { AnswerAuthor(name: $0.name, choice: choice) }
    }
    try history(id).append(message, author: author)
    messageIDs[id] = message.id
    latest[id] = String(text.prefix(120))
    if selected == id {
      if sourceMessageID == nil {
        messages.append(message)
      } else {
        hasLater = true
      }
    }
    if role != "user", selected != id || !showingConversation {
      unread.insert(id)
    }
    return message.id
  }
  private var noteRead: Task<Void, Never>?

  func refreshVisibleNotes() {
    guard runtime != nil, page.hasTimeline else { refreshNotes(); return }
    noteRead?.cancel()
    guard bot != nil else { return }
    attempt {
      let h = try history(selected)
      let id = selected
      noteRead = Task { [weak self] in
        guard !Task.isCancelled else { return }
        do {
          let notes = try await Task.detached(priority: .utility) {
            try h.reviewNotes(mirror: true)
          }.value
          guard !Task.isCancelled, let self, self.readable, self.selected == id else { return }
          (self.soul, self.memory, self.memorySections, self.memoryReview) = notes
        } catch {
          guard !Task.isCancelled, let self, self.readable, self.selected == id else { return }
          self.error = error.localizedDescription
        }
      }
    }
  }

  func refreshNotes() {
    noteRead?.cancel()
    guard bot != nil else { return }
    attempt {
      let h = try history(selected)
      (soul, memory, memorySections, memoryReview) = try h.reviewNotes(mirror: runtime != nil)
    }
  }
  func saveNote(_ value: String, isSoul: Bool, baseline: String) {
    if runtime != nil { forward(.saveNote(value, isSoul, baseline)); return }
    attempt {
      guard !busy else { throw MantaError("応答が終わってから保存してください。") }
      let h = try history(selected)
      if isSoul {
        try h.saveSoul(value, expecting: baseline)
      } else {
        try h.saveMemory(value, expecting: baseline)
      }
      library.sessions.removeValue(forKey: selected)
      library.summaries?[selected] = nil
      _ = refreshMemoryGeneration(try h.memorySnapshot().ledger.generation, bot: selected)
      save()
      refreshNotes()
    }
  }
  func adjustMemory(_ action: MemoryAdjustment, generation: Int) {
    if runtime != nil { forward(.adjustMemory(action, generation)); return }
    attempt {
      guard !busy else { throw MantaError("応答が終わってから保存してください。") }
      let h = try history(selected)
      try h.adjustMemory(action, expecting: generation)
      _ = refreshMemoryGeneration(try h.memorySnapshot().ledger.generation, bot: selected)
      save()
      refreshNotes()
    }
  }

  func tidy() { tidy(selected) }
  func tidy(_ id: String) {
    if runtime != nil { forward(.tidy(id)); return }
    attempt {
      let result = try history(id).tidy()
      library.upkeep[id] = Date().formatted() + "  " + result
      if selected == id { refreshNotes() }
      save()
    }
  }
  private var nextMemoryCheck = Date.distantPast

  func tick() {
    guard runtime == nil, readable else { return }
    if nextMemoryCheck <= Date() {
      nextMemoryCheck = Calendar.current.dateInterval(of: .day, for: Date())?.end ?? Date().addingTimeInterval(3600)
      for bot in bots {
        let db = folder(bot.id).appendingPathComponent("manta-history.sqlite3")
        guard FileManager.default.fileExists(atPath: db.path) else { continue }
        attempt {
          let snapshot = try history(bot.id).memorySnapshot()
          if refreshMemoryGeneration(snapshot.ledger.generation, bot: bot.id) {
            if bot.id == selected { refreshNotes() }
            save()
          }
        }
      }
    }
    advanceGoals()
    tickWorktreeCleanup()
    scheduler.tick(
      bots: bots, canRun: { self.turns[$0] == nil },
      run: { id, runID, prompt in
        guard let run = self.scheduler.runs.last(where: { $0.id == runID }) else { return }
        guard let choice = run.choice, let bot = self.bots.first(where: { $0.id == id }),
          choice == (run.project == nil ? bot.main : bot.workerChoice),
          (try? self.library.account(choice, for: id, home: self.home)) != nil
        else {
          self.notStarted(id, scheduled: runID, reason: "担当のアカウントと権限を確認してください。")
          return
        }
        if let project = run.project {
          guard self.projects(for: id).contains(project) else {
            self.notStarted(id, scheduled: runID, reason: self.unassignedProjectMessage(project))
            return
          }
          do {
            let origin = try self.record(id, "system", "予約実行 · " + project.name + "\n" + prompt)
            self.scheduler.attachOrigin(origin, to: runID)
            self.dispatch(
              Job(
                botID: id, project: project, choice: choice, prompt: prompt, originMessageID: origin
              ),
              scheduled: runID)
          } catch { self.scheduler.finish(runID, result: error.localizedDescription, outcome: .failed) }
        } else {
          self.submit(id, prompt, scheduled: runID)
        }
      }, upkeep: { self.tidy($0) })
  }
}
