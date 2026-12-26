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
    let id = bot.id
    if name == "/context" {
      guard argument.isEmpty else { throw MantaError("/context に引数は不要です。") }
      commandInfo[id] = contextInfo(id)
      return
    }
    if name == "/goal", ["pause", "cancel", "resume", ""].contains(argument) {
      guard var goal = library.goals?[id] else { throw MantaError("例　/goal 検索機能を修正し、テストを通す") }
      if goal.state == .done || goal.state == .cancelled {
        commandInfo[id] = goal.progress
        return
      }
      switch argument {
      case "pause", "cancel":
        goal.state = argument == "pause" ? .paused : .cancelled
        if turns[id]?.control == .goal { cancel(id) }
        if argument == "cancel", let key = goal.waiting {
          for approval in pending where approval.workID == key { answer(approval, nil) }
          for (keyID, turn) in turns where turn.requestKey == key || library.jobs.contains(where: { $0.id == keyID && $0.requestKey == key }) {
            cancel(keyID)
          }
        }
      case "resume":
        guard goal.state == .paused, goal.choice == bot.main else { throw MantaError("停止中の目標と担当設定を確認してください。") }
        goal.checkpoint = goal.rounds + 12
        if let limit = goal.limit { throw MantaError(limit + "中止して新しい目標を設定してください。") }
        goal.state = .running
      default: commandInfo[id] = goal.progress.isEmpty ? goal.task : goal.progress
      }
      library.goals?[id] = goal
      save()
      advanceGoals()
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
    if name == "/goal" {
      guard library.goals?[id]?.state != .running, library.goals?[id]?.state != .paused else {
        throw MantaError("この Bot には目標があります。変更するには先に中止してください。")
      }
      let goal = try BotGoal(argument, choice: bot.main)
      let account = try library.account(bot.main, for: id, home: home)
      guard executable(account.provider) != nil else { throw MantaError("CLI が見つかりません。") }
      var updated = library
      if updated.goals == nil { updated.goals = [:] }
      updated.goals?[id] = goal
      guard saveSettings(updated) else { throw MantaError(error ?? "目標を保存できませんでした。") }
      advanceGoals()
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

  func advanceGoals() {
    guard readable else { return }
    for (id, var goal) in library.goals ?? [:] where goal.state == .running {
      if let deadline = goal.deadline, deadline <= Date(), turns[id]?.control == .goal {
        library.goals?[id]?.state = .paused
        library.goals?[id]?.progress = "時間の上限です。"
        cancel(id)
        save()
        continue
      }
      guard turns[id] == nil, outbox[id]?.isEmpty != false else { continue }
      if let key = goal.waiting {
        let work = workItem(key)
        if work?.active == true { continue }
        if work?.status != "完了" {
          goal.state = .paused
          goal.progress = "依頼結果を確認してください。"
        }
        goal.waiting = nil
      }
      if goal.choice != library.conversation(id)?.main || goal.limit != nil {
        goal.state = .paused
        goal.progress = goal.limit ?? "Bot の設定が変わりました。"
      }
      if goal.state == .running {
        goal.rounds += 1
        library.goals?[id] = goal
        let prompt = "/goal \(goal.task)" + (goal.rounds == 1 ? "" : "\n（自動継続 \(goal.rounds) 回目）")
        if submit(id, prompt, control: .goal) { save(); continue }
        goal.state = .paused
        goal.progress = error ?? "開始できませんでした。"
      }
      library.goals?[id] = goal
      save()
    }
  }

  func finishGoal(_ turn: Turn, result: String, outcome: WorkOutcome) {
    let id = turn.botID
    guard var goal = library.goals?[id], goal.state == .running else { return }
    let (answer, directives) = turn.parse()
    let state = directives.compactMap(\.goal).last
    let last = String(result.prefix(1800))
    if let key = turn.requestKey, workItem(key) != nil {
      goal.results.append(key)
      if pending.contains(where: { $0.workID == key }) { goal.waiting = key }
    }
    if outcome != .completed {
      goal.state = .paused
    } else if goal.waiting == nil {
      if state == "complete", !answer.isEmpty {
        goal.state = .done
        attempt { try record(id, "system", "目標を達成しました · " + goal.task) }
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
    library.goals?[id] = goal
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
