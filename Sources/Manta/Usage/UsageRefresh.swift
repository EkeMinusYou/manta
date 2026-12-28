import Foundation

typealias UsageReader = @Sendable (Account, URL, URL) throws -> UsageReading

extension Store {
  func canReplaceLegacyGo(_ account: Account) -> Bool {
    guard account.provider == .go, account.link == nil, accounts.contains(account),
      let bot, bot.allowed.contains(account.id),
      bot.main.accountID != account.id, bot.worker.accountID != account.id,
      !turns.values.contains(where: { $0.botID == bot.id }),
      !pending.contains(where: { $0.botID == bot.id }),
      !jobs.contains(where: { $0.choice.accountID == account.id }),
      !scheduler.automations.contains(where: { $0.botID == bot.id && $0.confirmedChoice?.accountID == account.id })
    else { return false }
    return true
  }

  func replaceLegacyGo(_ old: Account, for botID: String, with link: CLILink) throws {
    if runtime != nil { try invoke(.replaceLegacyGo(old, botID, link)); return }
    guard selected == botID, canReplaceLegacyGo(old), link.sharesOpenCode,
      let index = bots.firstIndex(where: { $0.id == botID })
    else { throw MantaError("Bot の利用許可を確認してください。") }
    try link.verifyOpenCode()
    let account = accounts.first { $0.link?.sharesOpenCode == true && $0.link?.subject == link.subject }
      ?? link.account()
    try account.link?.verifyOpenCode()
    if !accounts.contains(account) { addAccount(account) }
    guard accounts.contains(account) else { throw MantaError("アカウントを登録できませんでした。") }
    var updated = library
    updated.bots[index].allowed.removeAll { $0 == old.id }
    if !updated.bots[index].allowed.contains(account.id) {
      updated.bots[index].allowed.append(account.id)
    }
    guard saveSettings(updated) else { throw MantaError("Bot の利用許可を保存できませんでした。") }
  }

  var usageAccounts: [Account] {
    guard let bot else { return [] }
    var included = Set<String>()
    let order = [bot.main.accountID, bot.worker.accountID] + bot.allowed
    return order.compactMap { id in
      guard bot.allowed.contains(id), included.insert(id).inserted else { return nil }
      return accounts.first { $0.id == id }
    }
  }

  func refreshUsage(accountID: String? = nil, force: Bool = false) async {
    guard let readUsage, let bot else { return }
    let botID = bot.id
    let requests = usageAccounts.filter {
      accountID == nil || accountID == $0.id
    }
    await withTaskGroup(of: Void.self) { group in
      for (index, account) in requests.enumerated() {
        if index >= 3 { await group.next() }
        if Task.isCancelled || selected != botID { break }
        group.addTask {
          await self.refresh(account, botID: botID, read: readUsage, force: force)
        }
      }
    }
  }

  private func refresh(_ account: Account, botID: String, read: @escaping UsageReader, force: Bool)
    async
  {
    let id = account.id
    guard selected == botID, bot?.allowed.contains(id) == true, !Task.isCancelled,
      let ticket = usage.begin(id, force: force)
    else {
      return
    }
    let choice = Choice(accountID: id)
    guard (try? library.account(choice, for: botID, home: home)) == account else {
      usage.finish(id, ticket: ticket, result: .failure(MantaError("アカウントの保存先と利用許可を確認してください。")))
      return
    }
    guard let binary = executable(account.provider) else {
      usage.finish(
        id, ticket: ticket, result: .failure(MantaError("\(account.provider.command) が見つかりません。")))
      return
    }
    let result = await Task.detached(priority: .utility) {
      [home] () -> Result<UsageReading, MantaError> in
      do {
        if account.provider == .agy && account.link == nil {
          try AgyKeychain.prepareForUsage(home: AgentRun.accountDirectory(account, home: home))
        }
        let reading = try read(account, home, binary)
        guard !reading.windows.isEmpty || reading.credits != nil else {
          let help =
            account.provider == .go
            ? "OpenCode Console のログインと Go プランを確認してください。"
            : "使用枠が通知されませんでした。アカウントを確認してください。"
          return .failure(MantaError(help))
        }
        return .success(reading)
      } catch let error as MantaError {
        return .failure(error)
      } catch is WorkspaceError {
        let help = account.provider == .agy
          ? "Antigravity のログインと専用キーチェーンを確認してください。"
          : account.provider.title + " のログインと使用するアカウントを確認してください。"
        return .failure(MantaError(help))
      } catch {
        return .failure(MantaError("使用量を取得できませんでした。時間をおいて再試行してください。"))
      }
    }.value
    guard usage.accounts[id]?.state == .loading(ticket) else { return }
    guard (try? library.account(choice, for: botID, home: home)) == account else {
      usage.clear(id)
      return
    }
    usage.finish(id, ticket: ticket, result: result)
  }
}
