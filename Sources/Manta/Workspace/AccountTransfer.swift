import Foundation

struct AccountTransfer: Codable {
  let source: Account
  let target: Account
  let users: [Bot]
}

extension Library {
  mutating func retireUnusedAccounts(reserved: Set<String>) -> Bool {
    var keep = reserved
    for bot in bots {
      keep.formUnion(bot.allowed)
      keep.insert(bot.main.accountID)
      keep.insert(bot.worker.accountID)
    }
    let count = accounts.count
    accounts.removeAll { $0.link == nil && !keep.contains($0.id) }
    return accounts.count != count
  }
}

extension Store {
  var linkedAccounts: [Account] { accounts.filter { $0.link != nil } }

  @discardableResult
  func transferAccount(_ change: AccountTransfer) -> Bool {
    if runtime != nil { return forward(.transferAccount(change)) }
    let old = change.source
    let new = change.target
    let users = botsUsing(old)
    guard old.link == nil, let link = new.link, old.provider == new.provider,
      link.provider == old.provider, accounts.contains(old), accounts.contains(new),
      old.id != new.id, !users.isEmpty, users == change.users,
      users.allSatisfy({ $0.allowed.contains(old.id) })
    else {
      error = "Bot またはアカウントの設定が変わりました。切り替え先を選び直してください。"
      return false
    }
    let ids = Set(users.map(\.id))
    guard !turns.values.contains(where: { ids.contains($0.botID) }),
      !pending.contains(where: { ids.contains($0.botID) || ids.contains($0.proposal?.botID ?? "") }),
      !library.jobs.contains(where: { $0.active && ids.contains($0.botID) }),
      !ids.contains(where: { outbox[$0]?.isEmpty == false }),
      !ids.contains(worktreeCleanupLock?.job.botID ?? ""),
      !(library.goals ?? [:]).contains(where: { ids.contains($0.value.owner ?? $0.key) && $0.value.state == .running })
    else {
      error = "対象の Bot の実行中の作業、承認待ち、送信待ちを確認してから切り替えてください。"
      return false
    }
    guard let binary = executable(new.provider),
      let current = try? CLILink.discover(new.provider, directory: link.directory, executable: binary),
      current.subject == link.subject
    else {
      error = "切り替え先のログインを確認できません。CLI のログインを確認して再読み込みしてください。"
      return false
    }
    var updated = library
    for i in updated.bots.indices where ids.contains(updated.bots[i].id) {
      var bot = updated.bots[i]
      bot.allowed.removeAll { $0 == old.id }
      if !bot.allowed.contains(new.id) { bot.allowed.append(new.id) }
      if bot.main.accountID == old.id { bot.main.accountID = new.id }
      if bot.worker.accountID == old.id { bot.worker.accountID = new.id }
      updated.bots[i] = bot
      updated.sessions[bot.id] = nil
      updated.summaries?[bot.id] = nil
    }
    for (key, goal) in updated.goals ?? [:] where ids.contains(goal.owner ?? key) {
      updated.goals?[key]?.session = nil
    }
    updated.accounts.removeAll { $0.id == old.id }
    guard saveSettings(updated) else { return false }
    for bot in users {
      chatMetrics[bot.id] = nil
      commandInfo[bot.id] = nil
      pauseInvalidSchedules(previous: bot)
    }
    return true
  }
}
