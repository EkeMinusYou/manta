import Foundation

enum DeskPage: Equatable {
  case today, chat, requests, request(String), schedules, schedule(String)
  case profile, conversation, approvals
  case reviews, replies, waiting, services, external(String)

  var personal: Bool { self == .today || self == .chat }
  var hasTimeline: Bool { personal || self == .conversation }
}

struct DeskLocation {
  let page: DeskPage
  let selected: String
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
      backStack.append(DeskLocation(page: page, selected: selected))
      if backStack.count > 32 { backStack.removeFirst() }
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
  func setChatChoice(_ choice: Choice) -> Bool {
    guard turns[Library.chatID] == nil else {
      error = "チャットの応答が終わってから変更してください。"
      return false
    }
    if !choice.accountID.isEmpty {
      guard let account = accounts.first(where: { $0.id == choice.accountID }),
            choice.mode.isEmpty || AgentRun.modes(account.provider).contains(choice.mode)
      else {
        error = "チャットで利用するアカウントと権限を確認してください。"
        return false
      }
    }
    guard library.chatChoice != choice else { return true }
    var updated = library
    updated.chatChoice = choice.accountID.isEmpty ? nil : choice
    updated.sessions[Library.chatID] = nil
    return saveSettings(updated)
  }
}
