import Foundation

extension Date {
  var workDay: String {
    formatted(.dateTime.year().month().day().locale(Locale(identifier: "ja_JP")))
  }

  var workTime: String {
    formatted(.dateTime.hour().minute().locale(Locale(identifier: "ja_JP")))
  }

  var workTimestamp: String { workDay + " " + workTime }
}

enum DeskPage: Codable, Hashable {
  case dashboard, chat, requests, request(String), schedules, schedule(String)
  case profile, conversation, approvals
  case reviews, replies, waiting, services, external(String)

  var personal: Bool { self == .dashboard || self == .chat }
  var hasTimeline: Bool { self == .chat || self == .conversation }
}

struct DeskLocation {
  let page: DeskPage
  let selected: String
  let source: String?
  let index: TimelineIndex?
  let job: String?
  let requestAnchor: String?
  let requestFilter: String
  let scheduledOnly: Bool
  let taskFilter: TaskFilter
  let agendaDay: Int
}

extension Account {
  var chatModes: [String] {
    switch provider {
    case .codex: ["read-only"]
    case .claude: ["plan", "manual"]
    case .agy: ["ask", "plan"]
    case .go: ["ask"]
    }
  }

  var chatDefault: Choice {
    Choice(accountID: id, mode: chatModes[0])
  }
}

extension Store {
  func openBotChat(_ id: String, push: Bool = true) {
    navigate(id == mainBotID ? .chat : .conversation, botID: id, push: push)
  }

  func navigate(_ target: DeskPage, botID: String? = nil, push: Bool = true) {
    let destination: String
    switch target {
    case .dashboard, .chat: destination = mainBotID
    case .profile, .conversation:
      guard let id = botID ?? bot?.id, bots.contains(where: { $0.id == id }) else {
        error = "担当の Bot が見つかりません。"
        return
      }
      destination = id
    default: destination = ""
    }
    if !push { backStack.removeAll() }
    if push && (page != target || selected != destination),
       page != .conversation || !selected.isEmpty {
      var anchor: String?
      if page == .requests, case .request(let id) = target { anchor = id }
      backStack.append(DeskLocation(
        page: page, selected: selected,
        source: sourceMessageID, index: historyIndex, job: jobFocus,
        requestAnchor: anchor, requestFilter: requestFilter, scheduledOnly: scheduledOnly, taskFilter: taskFilter,
        agendaDay: agendaDay))
      if backStack.count > 32 { backStack.removeFirst() }
    }
    if target == .dashboard && !push { agendaDay = 0 }
    if target == .requests && page != .requests {
      requestFilter = ""
      scheduledOnly = false
      taskFilter = .all
      requestAnchor = nil
    }
    if destination != selected || target != .conversation { jobFocus = nil }
    if !target.hasTimeline || destination != selected { focusedApprovalID = nil }
    page = target
    if selected != destination { selected = destination }
    markConversationRead()
  }

  func goBack(_ fallback: DeskPage = .chat) {
    guard let previous = backStack.popLast() else {
      navigate(fallback, push: false)
      return
    }
    let stack = backStack
    navigate(previous.page, botID: previous.selected, push: false)
    backStack = stack
    agendaDay = previous.agendaDay
    if previous.page == .requests {
      requestAnchor = previous.requestAnchor
      requestFilter = previous.requestFilter
      scheduledOnly = previous.scheduledOnly
      taskFilter = previous.taskFilter
    }
    if previous.page.hasTimeline, page == previous.page {
      if selected == previous.selected {
        jobFocus = previous.job
        if let id = previous.source {
          reveal(id, from: previous.index)
          return
        }
      }
      if sourceMessageID != nil { restoreRecent() }
    }
  }

  func showMessage(in conversation: String, id: String) {
    guard library.conversation(conversation) != nil else {
      error = "元の会話が見つかりません。"
      return
    }
    navigate(conversation == mainBotID ? .chat : .conversation, botID: conversation)
    reveal(id)
  }

  func showJob(_ job: Job) {
    guard bots.contains(where: { $0.id == job.botID }) else {
      error = "担当の Bot が見つかりません。"
      return
    }
    navigate(.conversation, botID: job.botID)
    jobFocus = job.id
  }

  func showApproval(_ item: Approval) {
    guard pending.contains(where: { $0.id == item.id }) else { return }
    navigate(item.botID == mainBotID ? .chat : .conversation, botID: item.botID)
    focusedApprovalID = item.id
    if let id = item.jobID { jobFocus = id }
  }

  func editSchedule(_ entry: Automation) {
    editingSchedule = entry
    sheet = .schedule
  }

  // Both the message action and a suggested reservation refer to the same user request.
  func openSchedule(from message: Message, in conversation: String) {
    guard message.role == "user", library.conversation(conversation) != nil else { return }
    let source = ScheduleSource(conversation: conversation, message: message.id)
    if let saved = scheduler.automations.first(where: { $0.source == source }) {
      navigate(.schedule(saved.id))
      return
    }
    if selected == conversation,
      let proposal = messages.last(where: { $0.requestID == message.id && $0.suggestion != nil })?.suggestion
    {
      editSchedule(proposal.draft(from: conversation, messageID: message.id, in: bots, mainBotID: mainBotID))
    } else {
      editSchedule(Automation(botID: conversation, prompt: message.text, source: source))
    }
  }
}

extension Bot {
  var responsibility: String {
    let label = role?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !label.isEmpty { return label }
    if !projectIDs.isEmpty { return projectIDs.map { Project(path: $0).name }.joined(separator: "・") }
    return main.accountID.isEmpty ? "アカウントを設定" : "役割を設定"
  }
}

extension DeskPage {
  static let primary: [Self] = [.dashboard, .chat, .requests, .schedules]
  var title: String {
    switch self {
    case .dashboard: "ダッシュボード"
    case .chat: "メインチャット"
    case .requests: "タスク"
    case .request: "タスクの詳細"
    case .schedules: "スケジュール"
    case .schedule: "予約の詳細"
    case .profile: "Bot の概要"
    case .conversation: "会話"
    case .approvals: "承認待ち"
    case .reviews: "レビュー依頼"
    case .replies: "返信の候補"
    case .waiting: "相手待ち"
    case .services: "サービス連携"
    case .external: "詳細"
    }
  }
  var symbol: String {
    switch self {
    case .dashboard: "square.grid.2x2"
    case .chat, .conversation: "bubble.left.and.bubble.right"
    case .requests, .request: "checklist"
    case .schedules, .schedule: "calendar.badge.clock"
    case .profile: "person.crop.square"
    case .approvals: "checkmark.shield"
    case .reviews: "arrow.triangle.branch"
    case .replies: "bubble.left"
    case .waiting: "clock"
    case .services: "link"
    case .external: "doc.text"
    }
  }
  var section: Self {
    switch self {
    case .request: .requests
    case .schedule: .schedules
    default: self
    }
  }

  var hasInspector: Bool {
    switch self {
    case .dashboard, .schedules, .schedule, .profile, .request, .external: true
    default: false
    }
  }
}
