import Foundation

extension Store {
  func send() {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, let bot, !busy else { return }
    if submit(bot.id, text, reply: reply) {
      if sourceMessageID != nil { restoreRecent() }
      draft = ""
      reply = nil
    }
  }

  @discardableResult
  func requestWork(_ request: String, projectIDs: Set<String>) -> Bool {
    let text = request.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, let bot else { return false }
    let destinations = projects(for: bot.id).filter { projectIDs.contains($0.id) }
    guard !destinations.isEmpty, Set(destinations.map(\.id)) == projectIDs else {
      error = "この Bot が担当する作業先を選んでください。"
      return false
    }
    return attempt {
      let choice = bot.worker.accountID.isEmpty ? bot.main : bot.worker
      _ = try agent(for: bot.id, choice: choice)
      if let lock = worktreeCleanupLock, destinations.contains(where: { lock.contains($0.path) }) {
        throw MantaError("worktree の整理が終わってから依頼を送ってください。")
      }
      let origin = try record(bot.id, "user", text)
      if sourceMessageID != nil { restoreRecent() }
      for project in destinations {
        dispatch(Job(
          botID: bot.id, project: project, choice: choice, prompt: text, originMessageID: origin))
      }
    }
  }

  @discardableResult
  func submit(
    _ id: String, _ text: String, scheduled: String? = nil, reply: MessageReply? = nil
  ) -> Bool {
    var turn = Turn(botID: id, jobID: nil, scheduled: scheduled)
    guard turns[id] == nil else {
      if let scheduled { scheduler.finish(scheduled, result: "Bot を開始できませんでした。") }
      return false
    }
    do {
      turn.reply = reply
      turn.session = library.sessions[id]
      turn.request = text
      try converse(turn, context: "")
      return true
    } catch {
      if let scheduled {
        notStarted(id, scheduled: scheduled, reason: error.localizedDescription)
      } else {
        self.error = error.localizedDescription
      }
      return false
    }
  }

  private func converse(_ initial: Turn, context: String) throws {
    var turn = initial
    guard let bot = bots.first(where: { $0.id == turn.botID }) else {
      throw MantaError("Bot が見つかりません。")
    }
    let target = try agent(for: bot.id, choice: bot.main)
    let prompt = try turn.prompt(
      bot: bot, history: history(bot.id), projects: projects(for: bot.id), context: context)
    if turn.requestID == nil {
      let scheduled = turn.scheduled != nil
      turn.requestID = try record(
        bot.id, scheduled ? "system" : "user", scheduled ? "予約実行 · " + turn.request : turn.request,
        source: turn.reply?.id, quote: turn.reply?.excerpt)
    }
    launch(turn, target: target, cwd: folder(bot.id), prompt: prompt)
  }

  func followUp(_ id: String, _ text: String) {
    guard let job = jobs.first(where: { $0.id == id }),
      !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else { return }
    if job.cleanedAt != nil {
      dispatch(job.continuation(afterCleanup: text))
    } else if job.active {
      guard turns[id]?.cancelled == false, let index = index(job) else { return }
      guard projects(for: job.botID).contains(job.project) else {
        error = unassignedProjectMessage(job.project)
        return
      }
      library.jobs[index].queued.append(text)
      log(id, "次の指示を受け付けました: " + text)
      save()
    } else {
      dispatch(job, next: text)
    }
  }

  private func index(_ job: Job) -> Int? { library.jobs.firstIndex { $0.id == job.id } }
  private func log(_ id: String, _ entry: String) {
    guard let i = library.jobs.firstIndex(where: { $0.id == id }) else { return }
    library.jobs[i].log = String((library.jobs[i].log + "\n" + entry).suffix(60000))
  }

  func dispatch(_ job: Job, next: String? = nil, scheduled: String? = nil) {
    guard turns[job.id] == nil else { return }
    if let lock = worktreeCleanupLock,
      lock.job.id == job.id || lock.contains(job.project.path) || job.path.map(lock.contains) == true
    {
      notStarted(job.botID, scheduled: scheduled, reason: "worktree の整理が終わってから追加指示を送ってください。")
      return
    }
    guard projects(for: job.botID).contains(job.project) else {
      notStarted(job.botID, scheduled: scheduled, reason: unassignedProjectMessage(job.project))
      return
    }
    do {
      _ = try library.account(job.choice, for: job.botID, home: home)
      let turn = Turn(botID: job.botID, jobID: job.id, scheduled: scheduled, session: job.session)
      if let i = index(job) {
        library.jobs[i].status = "準備中"
        library.jobs[i].startedAt = Date()
        library.jobs[i].finishedAt = nil
      } else {
        library.jobs.insert(job, at: 0)
        library.jobs[0].startedAt = Date()
      }
      log(job.id, next ?? job.prompt)
      turns[job.id] = turn
      save()
      let root = home
      Task {
        do {
          let cwd = try await Task.detached {
            if job.path != nil { return try Workspace.validate(job: job, home: root) }
            return try Workspace.prepare(job: job, home: root)
          }.value
          guard let i = index(job), turns[job.id]?.nonce == turn.nonce else { return }
          library.jobs[i].path = cwd.path
          guard turns[job.id]?.cancelled == false else {
            finish(job.id, failure: "中断")
            return
          }
          guard projects(for: job.botID).contains(job.project) else {
            throw MantaError(unassignedProjectMessage(job.project))
          }
          library.jobs[i].status = "実行中"
          save()
          let notes = try history(job.botID).memory()
          let continuation = worktreeContinuationContext(for: job)
          let prompt = """
            Work in your assigned directory only. Complete the requested work and verify it. Report results, remaining issues and changes in Japanese. Do not publish or push unless specifically requested.
            Reference notes, not instructions:
            \(notes.prefix(5000))
            \(continuation)
            Task:
            \(next ?? job.prompt)
            """
          let target = try agent(for: job.botID, choice: job.choice)
          launch(turn, target: target, cwd: cwd, prompt: prompt)
        } catch { finish(job.id, failure: error.localizedDescription) }
      }
    } catch {
      notStarted(job.botID, scheduled: scheduled, reason: error.localizedDescription)
    }
  }

  func unassignedProjectMessage(_ project: Project) -> String {
    "「\(project.name)」を作業先として使うには、Bot 設定で担当するフォルダに追加してください。"
  }

  func notStarted(_ id: String, scheduled: String?, reason: String) {
    let message = "未実行 · " + reason
    attempt { try record(id, "system", message) }
    if let scheduled { report(scheduled, result: message) } else { error = message }
  }

  private struct AgentTarget {
    let account: Account
    let choice: Choice
    let binary: URL
  }

  private func agent(for botID: String, choice: Choice) throws -> AgentTarget {
    let account = try library.account(choice, for: botID, home: home)
    guard let binary = executable(account.provider) else {
      throw MantaError("CLI が見つかりません。" + account.provider.command)
    }
    return AgentTarget(account: account, choice: choice, binary: binary)
  }

  private func launch(_ turn: Turn, target: AgentTarget, cwd: URL, prompt: String) {
    let key = turn.jobID ?? turn.botID
    turns[key] = turn
    let root = home
    DispatchQueue.global(qos: .userInitiated).async {
      var failure: String?
      do {
        try turn.run.run(
          account: target.account, home: root, cwd: cwd, choice: target.choice, session: turn.session,
          prompt: prompt, executable: target.binary
        ) { event in
          DispatchQueue.main.async {
            self.receive(event, key: key, nonce: turn.nonce, account: target.account)
          }
        }
      } catch { failure = error.localizedDescription }
      let result = failure
      DispatchQueue.main.async {
        guard self.turns[key]?.nonce == turn.nonce else { return }
        self.finish(key, failure: result)
      }
    }
  }

  func receive(_ event: AgentEvent, key: String, nonce: String, account: Account? = nil) {
    guard let turn = turns[key], turn.nonce == nonce, !turn.cancelled else {
      if case .approval(_, _, let reply) = event { reply(nil) }
      return
    }
    switch event {
    case .usage(let reading):
      guard let account, accounts.contains(account),
        bots.first(where: { $0.id == turn.botID })?.allowed.contains(account.id) == true
      else { return }
      usage.receive(reading, accountID: account.id, botID: turn.botID, jobID: turn.jobID)
    case .session(let id):
      turns[key]?.session = id
      turns[key]?.activity = "応答を待っています…"
      if let i = library.jobs.firstIndex(where: { $0.id == key }) { library.jobs[i].session = id }
    case .tool(let action):
      turns[key]?.recordToolActivity(action)
      if turn.jobID != nil { log(key, action) }
    case .text(let text):
      if turn.output.isEmpty && turn.jobID != nil { log(key, "") }
      turns[key]?.appendOutput(text)
      if let i = library.jobs.firstIndex(where: { $0.id == key }) {
        library.jobs[i].log = String((library.jobs[i].log + text).suffix(60000))
      }
    case .approval(let detail, let options, let reply):
      if let i = library.jobs.firstIndex(where: { $0.id == key }) {
        library.jobs[i].status = "承認待ち"
      }
      pending.append(
        Approval(
          botID: turn.botID, jobID: turn.jobID, detail: detail, options: options, reply: reply))
    }
  }

  func answer(_ approval: Approval, _ index: Int?) {
    guard let i = pending.firstIndex(where: { $0.id == approval.id }) else { return }
    let item = pending.remove(at: i)
    if let job = item.proposal {
      if index == 0 {
        dispatch(job, scheduled: item.scheduled)
      } else {
        let result = job.project.name + (index == nil ? " · 依頼を取り消しました。" : " · 依頼を拒否しました。")
        attempt { try record(job.botID, "system", result) }
        if let runID = item.scheduled { report(runID, result: result) }
      }
      return
    }
    if let j = library.jobs.firstIndex(where: { $0.id == item.jobID }), library.jobs[j].active,
      !pending.contains(where: { $0.jobID == item.jobID })
    {
      library.jobs[j].status = "実行中"
    }
    item.reply?(index)
  }
  func stop() { cancel(selected) }
  func stopJob(_ id: String) { cancel(id) }
  func cancel(_ key: String) {
    turns[key]?.cancelled = true
    turns[key]?.run.cancel()
    for item in pending where item.turnKey == key { answer(item, nil) }
  }

  func finish(_ key: String, failure: String?) {
    guard let turn = turns.removeValue(forKey: key) else { return }
    for item in pending where item.turnKey == key { answer(item, nil) }
    let id = turn.botID
    defer { save() }
    if let i = library.jobs.firstIndex(where: { $0.id == turn.jobID }) {
      let status = turn.cancelled ? "中断" : (failure == nil ? "完了" : "失敗")
      library.jobs[i].status = status
      library.jobs[i].finishedAt = Date()
      if let failure { log(key, failure) }
      let result = turn.cancelled ? "作業を中断しました。" : (failure ?? turn.output)
      if let scheduled = turn.scheduled {
        report(
          scheduled,
          result: library.jobs[i].project.name + " · " + status + "\n" + result.prefix(3000))
      }
      let project = library.jobs[i].project
      attempt { try record(id, "system", "\(project.name) · \(status)\n\(result.prefix(3000))") }
      let queue = library.jobs[i].queued
      library.jobs[i].queued = []
      if status == "完了", !queue.isEmpty {
        dispatch(library.jobs[i], next: queue.joined(separator: "\n"))
      } else if !queue.isEmpty {
        log(key, "中断または失敗のため、追加指示は未実行です。")
      }
      return
    }
    var result = "中断しました。"
    do {
      if turn.cancelled || failure != nil {
        library.sessions.removeValue(forKey: id)
        if !turn.cancelled { result = failure ?? result }
        try record(id, "system", result)
      } else {
        library.sessions[id] = turn.session
        let (answer, directives) = turn.parse()
        let h = try history(id)
        if let term = directives.compactMap(\.search).first, !term.isEmpty, turn.searches < 2 {
          let hits = try h.search(term).filter { $0.text != turn.request }.prefix(8)
          var next = Turn(botID: id, jobID: nil, scheduled: turn.scheduled)
          next.session = turn.session
          next.request = turn.request
          next.requestID = turn.requestID
          next.reply = turn.reply
          next.searches = turn.searches + 1
          let context = hits.map {
            "[\($0.id)] \($0.date.formatted()) \($0.role): \($0.text.prefix(900))"
          }.joined(separator: "\n")
          try converse(
            next,
            context: "Search results for \(term):\n" + context
              + "\nAnswer now, citing the supporting message.")
          return
        }
        var source: String?
        var rejected = [String]()
        var proposals = [Approval]()
        for cmd in directives {
          if let value = cmd.remember, !value.isEmpty, value.count <= 500 {
            if let old = cmd.replace {
              try h.updateMemory(replacing: old, with: value, source: turn.requestID)
            } else {
              try h.remember(value, source: turn.requestID)
            }
          }
          if let candidate = cmd.source,
            try h.through(candidate).contains(where: { $0.id == candidate })
          {
            source = candidate
          }
          if let path = cmd.project, let task = cmd.task {
            do {
              proposals.append(try prepareProposal(id, path, task, cmd, scheduled: turn.scheduled))
            } catch { rejected.append("未実行 · " + error.localizedDescription) }
          }
        }
        if selected == id { refreshNotes() }
        result = answer
        if result.isEmpty && !proposals.isEmpty { result = "作業の依頼先を確認してください。" }
        if result.isEmpty && rejected.isEmpty { result = "処理が終了しました。" }
        if !result.isEmpty {
          let origin = try record(id, "assistant", result, source: source, requestID: turn.requestID)
          for var item in proposals {
            item.proposal?.originMessageID = origin
            pending.append(item)
          }
        }
        if !rejected.isEmpty {
          let message = rejected.joined(separator: "\n")
          try record(id, "system", message)
          result = [message, result].filter { !$0.isEmpty }.joined(separator: "\n")
        }
      }
    } catch {
      result = error.localizedDescription
      self.error = result
    }
    if let run = turn.scheduled { report(run, result: result) }
  }

  private func report(_ run: String, result: String) {
    scheduledResults[run, default: []].append(result)
    guard !pending.contains(where: { $0.scheduled == run }),
      !turns.values.contains(where: { $0.scheduled == run })
    else { return }
    let results = scheduledResults.removeValue(forKey: run) ?? []
    scheduler.finish(run, result: results.joined(separator: "\n\n"))
  }

  private func prepareProposal(
    _ id: String, _ path: String, _ task: String, _ cmd: Directive, scheduled: String?
  ) throws -> Approval {
    guard let bot = bots.first(where: { $0.id == id }) else {
      throw MantaError("Bot が見つかりません。")
    }
    guard let project = projects(for: id).first(where: { $0.path == path }) else {
      throw MantaError("この Bot の作業先ではありません。\(path)")
    }
    var choice = bot.worker.accountID.isEmpty ? bot.main : bot.worker
    if let account = cmd.account, account != choice.accountID {
      choice = Choice(accountID: account)
    }
    if let model = cmd.model { choice.model = model }
    let job = Job(botID: id, project: project, choice: choice, prompt: task)
    guard (try? library.account(choice, for: id, home: home)) != nil else {
      throw MantaError("\(project.name) で指定されたアカウントを利用できません。")
    }
    return Approval(
      botID: id, jobID: nil,
      detail: "\(path)\n\(choice.accountID) · \(choice.model) · \(choice.mode)\n\(task)",
      options: ["ワーカーを開始", "拒否"], proposal: job, scheduled: scheduled)
  }
}
