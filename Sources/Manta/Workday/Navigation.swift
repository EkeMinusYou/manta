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

enum DeskPage: Hashable {
  case today, chat, requests, request(String), schedules, schedule(String)
  case profile, conversation, approvals
  case reviews, replies, waiting, services, external(String)

  var personal: Bool { self == .today || self == .chat }
  var hasTimeline: Bool { personal || self == .conversation }
}

struct DeskLocation {
  let page: DeskPage
  let selected: String
  let todayChatVisible: Bool
  let source: String?
  let index: TimelineIndex?
  let job: String?
  let requestAnchor: String?
  let requestFilter: String
  let scheduledOnly: Bool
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
  func navigate(_ target: DeskPage, botID: String? = nil, push: Bool = true) {
    let destination: String
    switch target {
    case .today, .chat: destination = Library.chatID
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
        page: page, selected: selected, todayChatVisible: todayChatVisible,
        source: sourceMessageID, index: historyIndex, job: jobFocus,
        requestAnchor: anchor, requestFilter: requestFilter, scheduledOnly: scheduledOnly,
        agendaDay: agendaDay))
      if backStack.count > 32 { backStack.removeFirst() }
    }
    if target == .today {
      todayChatVisible = push && page == .chat
      if !push { agendaDay = 0 }
    }
    if target == .requests && page != .requests {
      requestFilter = ""
      scheduledOnly = false
      requestAnchor = nil
    }
    if destination != selected || target != .conversation { jobFocus = nil }
    if !target.hasTimeline || destination != selected { focusedApprovalID = nil }
    page = target
    if selected != destination { selected = destination }
    if target.hasTimeline { unread.remove(destination) }
  }

  func goBack(_ fallback: DeskPage = .today) {
    guard let previous = backStack.popLast() else {
      navigate(fallback, push: false)
      return
    }
    let stack = backStack
    navigate(previous.page, botID: previous.selected, push: false)
    backStack = stack
    todayChatVisible = previous.todayChatVisible
    agendaDay = previous.agendaDay
    if previous.page == .requests {
      requestAnchor = previous.requestAnchor
      requestFilter = previous.requestFilter
      scheduledOnly = previous.scheduledOnly
    }
    if previous.page.hasTimeline {
      jobFocus = previous.job
      if let id = previous.source {
        reveal(id, from: previous.index)
      } else if sourceMessageID != nil { restoreRecent() }
    }
  }

  func showMessage(in conversation: String, id: String) {
    guard library.conversation(conversation) != nil else {
      error = "元の会話が見つかりません。"
      return
    }
    navigate(conversation == Library.chatID ? .chat : .conversation, botID: conversation)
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
    navigate(item.botID == Library.chatID ? .chat : .conversation, botID: item.botID)
    focusedApprovalID = item.id
    if let id = item.jobID { jobFocus = id }
  }

  @discardableResult
  func setChatChoice(_ requested: Choice) -> Bool {
    var choice = requested
    guard turns[Library.chatID] == nil else {
      error = "チャットの応答が終わってから変更してください。"
      return false
    }
    if !choice.accountID.isEmpty {
      guard let account = accounts.first(where: { $0.id == choice.accountID }),
            choice.mode.isEmpty || account.chatModes.contains(choice.mode)
      else {
        error = "チャットで利用するアカウントと権限を確認してください。"
        return false
      }
      if choice.mode.isEmpty { choice.mode = account.chatDefault.mode }
    }
    guard library.chatChoice != choice else { return true }
    var updated = library
    updated.chatChoice = choice.accountID.isEmpty ? nil : choice
    updated.sessions[Library.chatID] = nil
    return saveSettings(updated)
  }
  func editSchedule(_ entry: Automation? = nil, botID: String = "", prompt: String = "") {
    editingSchedule = entry ?? Automation(botID: botID, prompt: prompt)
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
    let owner = conversation == Library.chatID ? "" : conversation
    editSchedule(Automation(botID: owner, prompt: message.text, source: source))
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
  static let primary: [Self] = [.today, .chat, .requests, .schedules]
  var title: String {
    switch self {
    case .today: "今日"
    case .chat: "チャット"
    case .requests: "依頼と結果"
    case .request: "依頼の詳細"
    case .schedules: "スケジュール"
    case .schedule: "予約の詳細"
    case .profile: "Bot 一覧"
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
    case .today: "sun.max"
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
    case .today, .schedules, .schedule, .profile, .request, .external: true
    default: false
    }
  }
}
