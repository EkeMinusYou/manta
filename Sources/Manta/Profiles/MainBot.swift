import Foundation

extension Library {
  mutating func prepareMainBot() throws -> Bool {
    if let mainBotID {
      guard (Self.valid(mainBotID) || mainBotID == Self.initialBotID),
        bots.filter({ $0.id == mainBotID }).count == 1
      else { throw MantaError("メイン担当の Bot を確認できません。") }
      // Older releases always created @chat with upkeep disabled, even for a fresh profile.
      guard dailyUpkeepDefault == nil else { return false }
      dailyUpkeepDefault = true
      if let index = bots.firstIndex(where: { $0.id == Self.initialBotID }),
         bots[index].upkeepDays == 0, upkeep[Self.initialBotID] == nil {
        bots[index].upkeepDays = 1
      }
      return true
    }
    guard !bots.contains(where: { $0.id == Self.initialBotID }) else {
      throw MantaError("メイン担当の設定を確認できません。")
    }

    var bot = Bot(id: Self.initialBotID, name: "Manta")
    if let choice = chatChoice {
      let matches = accounts.filter { $0.id == choice.accountID }
      if matches.count == 1, matches[0].chatModes.contains(choice.mode) {
        bot.allowed = [choice.accountID]
        bot.main = choice
      }
    }
    bots.append(bot)
    dailyUpkeepDefault = true
    mainBotID = bot.id
    chatChoice = nil
    sessions[bot.id] = nil
    return true
  }
}

extension Store {
  var mainBotID: String { library.mainBotID ?? Library.initialBotID }
  var mainBot: Bot? { library.conversation(mainBotID) }

  // Keep the registration index for avatar colors, even when the main Bot changes.
  var sidebarBots: [(offset: Int, element: Bot)] {
    var rows = Array(bots.enumerated())
    if let index = rows.firstIndex(where: { $0.element.id == mainBotID }), index > 0 {
      let main = rows.remove(at: index)
      rows.insert(main, at: 0)
    }
    return rows
  }

  var needsMainAccount: Bool {
    guard let bot = mainBot else { return false }
    return !bot.allowed.contains(bot.main.accountID) || !accounts.contains { $0.id == bot.main.accountID }
  }

  var showsMainSetup: Bool {
    page == .chat && needsMainAccount && focusedApproval == nil && !busy && messages.isEmpty
  }

  @discardableResult
  func setMainBot(_ id: String) -> Bool {
    guard (Library.valid(id) || id == Library.initialBotID),
      bots.filter({ $0.id == id }).count == 1
    else {
      error = "メイン担当の Bot が見つかりません。"
      return false
    }
    if library.mainBotID == id { return true }
    guard turns[mainBotID] == nil, turns[id] == nil else {
      error = "会話の応答が終わってからメイン担当を変更してください。"
      return false
    }
    var updated = library
    updated.mainBotID = id
    guard runtime != nil ? forward(.setMainBot(id)) : saveSettings(updated) else { return false }
    if page.personal {
      jobFocus = nil
      focusedApprovalID = nil
      selected = id
      markConversationRead()
    }
    return true
  }

  @discardableResult
  func setChatChoice(_ requested: Choice) -> Bool {
    guard let current = mainBot else {
      error = "メイン担当の Bot が見つかりません。"
      return false
    }
    guard turns[current.id] == nil else {
      error = "チャットの応答が終わってから変更してください。"
      return false
    }
    var bot = current
    if requested.accountID.isEmpty {
      bot.main = Choice()
    } else {
      guard let account = accounts.first(where: { $0.id == requested.accountID }) else {
        error = "チャットで利用するアカウントを確認してください。"
        return false
      }
      var choice = requested
      if choice.mode.isEmpty {
        if current.main.accountID.isEmpty {
          choice.mode = account.chatDefault.mode
        } else if !current.main.mode.isEmpty
          || current.main.accountID.hasPrefix(account.provider.rawValue + "/")
        {
          choice.mode = current.main.mode
        } else {
          error = "別の種類のエージェントを使う場合は権限を指定してください。"
          return false
        }
      }
      guard choice.mode.isEmpty || account.chatModes.contains(choice.mode)
        || (choice.mode == current.main.mode && AgentRun.modes(account.provider).contains(choice.mode))
      else {
        error = "チャットで利用する権限を確認してください。"
        return false
      }
      bot.main = choice
      if !bot.allowed.contains(account.id) { bot.allowed.append(account.id) }
    }
    guard bot != current else { return true }
    return saveBot(bot)
  }
}
