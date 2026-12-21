import Foundation

typealias UsageReader = @Sendable (Account, URL, URL) throws -> UsageReading

extension Store {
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
      $0.provider != .claude && (accountID == nil || accountID == $0.id)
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
    let choice = botID == Library.chatID ? library.chatChoice ?? Choice() : Choice(accountID: id)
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
        if account.provider == .agy {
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
        return .failure(MantaError("Antigravity のログインと専用キーチェーンを確認してください。"))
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
