import Foundation

enum AgentRole: String, Codable {
  case conversation = "会話"
  case worker = "ワーカー"
  case task = "このタスク"

  func current(_ bot: Bot) -> Choice {
    self == .conversation ? bot.main : bot.workerChoice
  }

  func replacing(_ original: Choice, with account: Account, model: String, effort: String? = nil) -> Choice {
    var choice = original
    if original.accountID != account.id {
      choice = self == .conversation ? account.chatDefault : Choice(accountID: account.id)
    }
    choice.model = model
    choice.effort = effort
    return choice
  }
}

struct AgentChange: Codable {
  let bot: Bot
  let role: AgentRole
  let choice: Choice
  let schedules: Set<String>

  var updated: Bot {
    var next = bot
    if role == .conversation { next.main = choice } else { next.worker = choice }
    return next
  }
}

extension Store {
  func agentChange(_ bot: Bot, role: AgentRole, choice: Choice) -> AgentChange {
    let next = AgentChange(bot: bot, role: role, choice: choice, schedules: []).updated
    let affected = scheduler.automations.filter {
      $0.botID == bot.id && $0.enabled && $0.choice(for: bot) != $0.choice(for: next)
    }
    return AgentChange(bot: bot, role: role, choice: choice, schedules: Set(affected.map(\.id)))
  }

  func agentChangeBlocker(_ bot: Bot, role: AgentRole) -> String? {
    let id = bot.id
    if pending.contains(where: { $0.proposal?.botID == id || $0.delegation?.botID == id }) {
      return "依頼の確認が終わってから変更できます。"
    }
    if turns[id] != nil || outbox[id]?.isEmpty == false {
      return "応答と送信待ちの処理が終わってから変更できます。"
    }
    if role == .conversation {
      if library.plans?[id] != nil { return "計画を承認または破棄してから変更できます。" }
      if turns.values.contains(where: { $0.botID == id && ($0.assignment != nil || $0.goalID != nil) })
        || library.goals?.contains(where: { ($0.value.owner ?? $0.key) == id && $0.value.state == .running }) == true {
        return "進行中の依頼や継続タスクが終わってから変更できます。"
      }
    }
    return nil
  }

  func checkSelection(_ choice: Choice, role: AgentRole, bot: Bot, original: Choice? = nil) throws {
    let account = try library.account(choice, for: bot.id, home: home)
    let expected = role.replacing(original ?? role.current(bot), with: account, model: choice.model, effort: choice.effort)
    guard expected == choice else { throw MantaError("権限の変更は Bot の設定から行ってください。") }
    if account.provider == .go { _ = try GoModel.resolve(choice.model) }
  }

  @discardableResult
  func changeAgent(_ change: AgentChange) -> Bool {
    if runtime != nil { return forward(.changeAgent(change)) }
    let bot = change.bot
    guard change.role != .task, selected == bot.id, library.conversation(bot.id) == bot,
          agentChange(bot, role: change.role, choice: change.choice).schedules == change.schedules else {
      error = "Bot または予約の設定が変わりました。選び直してください。"
      return false
    }
    if change.updated == bot { return true }
    if let message = agentChangeBlocker(bot, role: change.role) {
      error = message
      return false
    }
    guard attempt({
      if change.role == .worker && change.choice == Choice() {
        _ = try library.account(bot.main, for: bot.id, home: home)
      } else {
        try checkSelection(change.choice, role: change.role, bot: bot)
      }
    }) else { return false }
    return saveBot(change.updated)
  }
}
