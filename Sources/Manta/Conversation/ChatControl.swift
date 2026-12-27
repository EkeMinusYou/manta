import AppKit

struct ChatNote: Codable {
  let choice: Choice
  let request: String
  let text: String
  let message: String
}

enum ChatControl: Equatable {
  case goal, plan, compact
  var isolated: Bool { self != .goal }
}

struct BotGoal: Codable {
  enum State: String, Codable {
    case running = "実行中", paused = "一時停止", done = "達成", cancelled = "中止"
  }
  var owner: String?
  var returnBot: String?
  var returnMessage: String?
  var author: String?
  var origin: String?
  var projects: [Project]?
  var created: Date?
  var session: String?
  var inFlight: Bool?
  var revision: Int?
  func executionKey(_ key: String) -> String { "goal/" + key }

  var choice: Choice
  var task: String
  var state = State.running
  var progress = ""
  var instructions: [String] = []
  var rounds = 0
  var checkpoint = 12
  var deadline: Date?
  var tokenLimit: Int?
  var tokens = 0
  var waiting: String?
  var results: [String] = []

  init(_ input: String, choice: Choice) throws {
    self.choice = choice
    task = input
    while task.hasPrefix("--") {
      let parts = task.split(maxSplits: 1, whereSeparator: \.isWhitespace)
      let flag = parts[0].split(separator: "=")
      guard flag.count == 2, let n = Int(flag[1]), (1...100_000_000).contains(n),
            parts.count == 2 else { throw MantaError("例　/goal --minutes=30 --tokens=50000 目標と完了条件") }
      switch flag[0] {
      case "--minutes": deadline = Date().addingTimeInterval(Double(n) * 60)
      case "--tokens": tokenLimit = n
      default: throw MantaError("予算には --minutes または --tokens を指定してください。")
      }
      task = parts[1].trimmingCharacters(in: .whitespacesAndNewlines)
    }
    guard !task.isEmpty else { throw MantaError("目標と完了条件を入力してください。") }
  }

  var limit: String? {
    if let deadline, deadline <= Date() { return "時間の上限です。" }
    if let tokenLimit, tokens >= tokenLimit { return "トークンの上限です。" }
    return rounds >= checkpoint ? "12回実行しました。続けるには再開してください。" : nil
  }
}

extension Store {
  func contextInfo(_ id: String) -> String {
    let metrics = chatMetrics[id]
    let used = metrics?.contextUsed.map { $0.formatted() } ?? "未取得"
    let limit = metrics?.contextLimit.map { $0.formatted() } ?? "不明"
    let summary = library.summaries?[id]?.choice == library.conversation(id)?.main ? " · 要約あり" : ""
    let session = (turns[id]?.session ?? library.sessions[id]) == nil ? "新規" : "継続"
    return "会話 \(session)\(summary)　直近 \(used) / \(limit) トークン"
  }

  func command(_ name: String, argument: String, bot: Bot) throws {
    if runtime != nil, name != "/context", !(name == "/goal" && argument.isEmpty) {
      try invoke(.command(name, argument, bot))
      return
    }
    let id = bot.id
    if name == "/context" {
      guard argument.isEmpty else { throw MantaError("/context に引数は不要です。") }
      commandInfo[id] = contextInfo(id)
      return
    }
    if name == "/goal", ["pause", "cancel", "resume", ""].contains(argument) {
      let matches = (library.goals ?? [:]).filter {
        ($0.value.owner ?? $0.key) == id && [.running, .paused].contains($0.value.state)
      }
      guard matches.count == 1, let key = matches.keys.first else {
        if matches.isEmpty { throw MantaError("例　/goal 検索機能を修正し、テストを通す") }
        throw MantaError("複数のタスクがあります。「タスク」で対象を選んでください。")
      }
      if argument.isEmpty { navigate(.request(key)) }
      else { try controlTask(key, argument) }
      return
    }
    if name == "/goal" {
      try startGoal(argument, bot: bot)
      return
    }
    if name == "/plan", argument == "cancel" {
      library.plans?[id] = nil
      save()
      return
    }
    guard turns[id] == nil else { throw MantaError("現在の応答が終わってから実行してください。") }
    if name == "/plan", argument == "approve" {
      guard let note = library.plans?[id], note.choice == bot.main else { throw MantaError("計画と担当設定を確認してください。") }
      guard submit(id, "承認した計画に沿って実行してください。\n\(note.request)\n\(note.text)")
      else { throw MantaError(error ?? "開始できませんでした。") }
      library.plans?[id] = nil
      save()
      return
    }
    if name == "/plan" {
      guard !argument.isEmpty, library.plans?[id] == nil else {
        throw MantaError("計画する内容を入力してください。既存の計画は承認または破棄してください。")
      }
    } else {
      guard argument.isEmpty, try !history(id).recent(limit: 1).isEmpty else {
        throw MantaError("会話があるときに /compact のみを入力してください。")
      }
    }
    guard submit(id, name == "/plan" ? argument : "/compact", control: name == "/plan" ? .plan : .compact)
    else { throw MantaError(error ?? "開始できませんでした。") }
  }

  func startGoal(_ input: String, bot: Bot, projects: [Project] = [], origin: String? = nil,
                 waiting: String? = nil) throws {
    if runtime != nil { try invoke(.startGoal(input, bot, projects)); return }
    var goal = try BotGoal(input, choice: bot.main)
    let account = try library.account(bot.main, for: bot.id, home: home)
    guard executable(account.provider) != nil, library.conversation(bot.id) == bot,
          projects.allSatisfy({ canAssign($0, to: bot.id) }) else {
      throw MantaError("担当の設定と CLI を確認してください。")
    }
    goal.owner = bot.id
    goal.author = bot.name
    goal.created = Date()
    goal.projects = projects.isEmpty ? nil : projects
    if origin == nil && page == .chat && bot.id != mainBotID {
      goal.returnBot = mainBotID
      goal.returnMessage = try record(mainBotID, "user", goal.task)
    }
    goal.origin = try origin ?? record(bot.id, "user", goal.task)
    goal.waiting = waiting
    goal.results = waiting.map { [$0] } ?? []
    var updated = library
    if updated.goals == nil { updated.goals = [:] }
    updated.goals?["task/" + UUID().uuidString] = goal
    guard saveSettings(updated) else { throw MantaError(error ?? "タスクを保存できませんでした。") }
    advanceGoals()
  }

  func controlTask(_ key: String, _ action: String, instruction: String = "") throws {
    if runtime != nil { try invoke(.controlTask(key, action, instruction)); return }
    guard var goal = library.goals?[key], goal.state == .running || goal.state == .paused else { return }
    let owner = goal.owner ?? key
    switch action {
    case "pause": goal.state = .paused
    case "cancel": goal.state = .cancelled
    case "resume":
      guard goal.state == .paused, goal.choice == library.conversation(owner)?.main,
            turns[goal.executionKey(key)] == nil else { throw MantaError("担当設定と停止状態を確認してください。") }
      goal.checkpoint = goal.rounds + 12
      if let limit = goal.limit { throw MantaError(limit + "新規タスクで続けてください。") }
      goal.state = .running
    case "append":
      let text = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !text.isEmpty else { return }
      goal.instructions.append(text)
      goal.revision = goal.instructions.count
    default: return
    }
    library.goals?[key] = goal
    if action == "cancel" {
      cancel(goal.executionKey(key))
      for round in goal.results { stopWork(round) }
    }
    save()
    advanceGoals()
  }

  func stopWork(_ key: String) {
    if runtime != nil { forward(.stopWork(key)); return }
    for item in pending where item.workID == key { answer(item, nil) }
    for turn in Array(turns.values) where turn.requestKey == key ||
      library.jobs.contains(where: { $0.id == turn.jobID && $0.requestKey == key }) {
      cancel(turn.executionKey)
    }
  }

  func advanceGoals() {
    guard readable else { return }
    for (key, var goal) in library.goals ?? [:] where goal.state == .running {
      let id = goal.owner ?? key
      let execution = goal.executionKey(key)
      if let deadline = goal.deadline, deadline <= Date(), turns[execution] != nil {
        library.goals?[key]?.state = .paused
        library.goals?[key]?.progress = "時間の上限です。"
        cancel(execution)
        save()
        continue
      }
      guard turns[execution] == nil else { continue }
      if let waiting = goal.waiting {
        let work = executionItem(waiting)
        if work?.active == true { continue }
        if work?.status != "完了" {
          goal.state = .paused
          goal.progress = "実行結果を確認してください。"
        } else if let work {
          var reports = [String]()
          if let receipt = work.receipt, let report = receipt.reportID,
             let text = try? history(id).message(report)?.text { reports.append(String(text.prefix(6000))) }
          for job in work.jobs where job.delegationID == nil && (job.botID == id || job.chatBotID == id) {
            if let result = job.taskResult { reports.append(String(result.prefix(4000))) }
            else if let reply = job.resultMessageID, let text = try? history(job.botID).message(reply)?.text {
              reports.append(String(text.prefix(4000)))
            }
          }
          goal.progress = String(reports.joined(separator: "\n").prefix(10000))
        }
        goal.waiting = nil
      }
      if goal.choice != library.conversation(id)?.main || goal.limit != nil ||
         goal.projects?.contains(where: { !canAssign($0, to: id) }) == true {
        goal.state = .paused
        goal.progress = goal.limit ?? "担当の設定が変わりました。"
      }
      if goal.state == .running {
        do {
          _ = try library.account(goal.choice, for: id, home: home)
          if goal.origin == nil {
            goal.origin = goal.results.compactMap { executionItem($0)?.receipt?.origin }.first
            if goal.origin == nil { goal.origin = try record(id, "user", goal.task) }
          }
          goal.rounds += 1
          goal.inFlight = true
          let round = execution + "/" + UUID().uuidString
          goal.results.append(round)
          library.goals?[key] = goal
          try library.save(home)
          var turn = Turn(botID: id, jobID: nil, scheduled: nil)
          turn.control = .goal
          turn.goalID = key
          turn.roundID = round
          turn.goalRevision = goal.revision
          turn.request = goal.task
          turn.requestID = goal.origin
          turn.session = goal.session
          try converse(turn, context: "")
          continue
        } catch {
          goal.state = .paused
          goal.inFlight = false
          goal.progress = error.localizedDescription
          self.error = goal.progress
        }
      }
      library.goals?[key] = goal
      save()
    }
  }

  func finishGoal(_ turn: Turn, result: String, outcome: WorkOutcome) {
    guard let key = turn.goalID, var goal = library.goals?[key] else { return }
    goal.inFlight = false
    goal.session = outcome == .completed ? turn.session : nil
    defer { library.goals?[key] = goal }
    guard goal.state != .cancelled else { return }
    let (answer, directives) = turn.parse()
    let state = directives.compactMap(\.goal).last
    let last = String(result.prefix(1800))
    if let round = turn.requestKey, pending.contains(where: { $0.workID == round }) {
      goal.waiting = round
    }
    if outcome != .completed {
      goal.state = .paused
    } else if goal.waiting == nil && goal.revision == turn.goalRevision {
      if state == "complete", !answer.isEmpty {
        goal.state = .done
        if let bot = goal.returnBot, let origin = goal.returnMessage {
          attempt { try record(bot, "system", answer, requestID: origin) }
        }
        NSApp?.requestUserAttention(.informationalRequest)
      } else if state != "continue" || goal.progress == last || answer.isEmpty {
        goal.state = .paused
      }
    }
    goal.progress = last
    if goal.tokenLimit != nil, turn.meteredTokens == nil, goal.state == .running {
      goal.state = .paused
      goal.progress = "トークン使用量を取得できません。"
    }
  }

  func finishNote(_ turn: Turn, failure: String?) {
    let id = turn.botID
    attempt {
      let text = turn.parse().0
      guard !turn.cancelled, failure == nil, !text.isEmpty, let choice = turn.choice,
            choice == library.conversation(id)?.main else {
        try record(id, "system", failure ?? "処理を中断しました。元の会話を維持します。")
        return
      }
      let plan = turn.control == .plan
      let message = try record(id, "assistant", (plan ? "## 実行計画\n" : "## 会話の要約\n") + text,
                               requestID: turn.requestID, choice: choice)
      let note = ChatNote(choice: choice, request: turn.request, text: text, message: message)
      var updated = library
      if plan {
        if updated.plans == nil { updated.plans = [:] }
        updated.plans?[id] = note
      } else {
        if updated.summaries == nil { updated.summaries = [:] }
        updated.summaries?[id] = note
        updated.sessions[id] = nil
      }
      if saveSettings(updated), !plan { chatMetrics[id] = nil }
    }
  }
}
