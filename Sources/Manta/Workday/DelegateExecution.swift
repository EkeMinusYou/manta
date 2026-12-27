import Foundation

extension Store {
  var specialists: [Bot] {
    bots.filter { $0.id != mainBotID && $0.allowed.contains($0.main.accountID) }
  }

  func proposeDelegation(to target: String, task: String) throws -> Approval {
    let task = task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !task.isEmpty else { throw MantaError("依頼内容を入力してください。") }
    guard let bot = specialists.first(where: { $0.id == target }) else {
      throw MantaError("担当 Bot と利用できるアカウントを確認してください。")
    }
    _ = try library.account(bot.main, for: bot.id, home: home)
    return Approval(botID: mainBotID, detail: task, options: ["Bot に依頼", "見送る"],
                    action: .delegate(Delegation(botID: bot.id, name: bot.name, choice: bot.main)))
  }

  @discardableResult
  func requestDelegation(to targets: [Bot], task: String) -> Bool {
    if runtime != nil {
      guard forward(.requestDelegation(targets, task)) else { return false }
      if selected == mainBotID && sourceMessageID != nil { restoreRecent() }
      if page == .dashboard { navigate(.chat) }
      return true
    }
    let task = task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !targets.isEmpty, Set(targets.map(\.id)).count == targets.count else { return false }
    return attempt {
      var proposals = try targets.map { bot in
        guard bots.contains(bot) else { throw MantaError("担当の設定が変わりました。選び直してください。") }
        let proposal = try proposeDelegation(to: bot.id, task: task)
        let account = try library.account(bot.main, for: bot.id, home: home)
        guard executable(account.provider) != nil else {
          throw MantaError("CLI が見つかりません。" + account.provider.command)
        }
        return proposal
      }
      let source = mainBotID
      let origin = try record(source, "user", task)
      let names = targets.map(\.name).joined(separator: "・")
      let response = try record(source, "assistant", "\(names) に依頼します。結果はここにまとめます。",
                                requestID: origin)
      guard let message = try history(source).message(response) else {
        throw MantaError("依頼を保存できませんでした。")
      }
      let key = try keepResult(message, in: source, outcome: nil,
                               delegations: proposals.compactMap(\.delegation))
      for i in proposals.indices { proposals[i].workID = key }
      pending.append(contentsOf: proposals)
      for proposal in proposals { confirmDelegation(proposal.id, task: task) }
      if selected == source && sourceMessageID != nil { restoreRecent() }
      if page == .dashboard { navigate(.chat) }
    }
  }

  @discardableResult
  func confirmDelegation(_ id: UUID, task: String) -> Bool {
    if runtime != nil { return forward(.confirmDelegation(id, task)) }
    let task = task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !task.isEmpty, let index = pending.firstIndex(where: { $0.id == id }),
      var proposal = pending[index].delegation, let key = pending[index].workID,
      let receipt = library.receipts?.first(where: { $0.id == key }),
      receipt.botID == pending[index].botID, receipt.botID != proposal.botID,
      receipt.delegations?.contains(proposal) == true, proposal.state == .proposed
    else { return false }
    guard let bot = library.conversation(proposal.botID), bot.main == proposal.choice,
          bot.name == proposal.name,
          (try? library.account(proposal.choice, for: bot.id, home: home)) != nil
    else {
      declineDelegation(id, outcome: .notStarted)
      error = "担当またはアカウントが変更されたため、依頼を開始できませんでした。"
      return false
    }
    pending.remove(at: index)
    delegationText[id] = nil
    do {
      let request = try record(bot.id, "system", "\(receipt.botName) からの依頼\n" + task)
      proposal.requestID = request
      proposal.state = .running
      setDelegation(proposal, in: key)
      try library.save(home)
      var turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
      turn.assignment = SpecialistRun(workID: key, delegationID: proposal.id)
      turn.requestID = request
      turn.request = task
      try converse(turn, context: "")
      return true
    } catch {
      proposal.state = .finished(.notStarted)
      attempt {
        proposal.problemID = try record(bot.id, "system", "未実行 · " + error.localizedDescription,
                                        requestID: proposal.requestID)
      }
      setDelegation(proposal, in: key)
      collectResults(key)
      self.error = error.localizedDescription
      return false
    }
  }

  func declineDelegation(_ id: UUID, outcome: WorkOutcome) {
    guard let i = pending.firstIndex(where: { $0.id == id }),
          var delegation = pending[i].delegation, let key = pending[i].workID else { return }
    pending.remove(at: i)
    delegationText[id] = nil
    delegation.state = .finished(outcome)
    setDelegation(delegation, in: key)
    collectResults(key)
  }

  func finishDelegation(_ turn: Turn, assignment: SpecialistRun, failure: String?) {
    let key = assignment.workID
    guard var delegation = library.receipts?.first(where: { $0.id == key })?.delegations?
      .first(where: { $0.id == assignment.delegationID && $0.state == .running }),
      delegation.botID == turn.botID else { return }
    delegation.children = turn.childReport
    var outcome: WorkOutcome = turn.cancelled ? .interrupted : .completed
    var proposals = [Approval]()
    do {
      if turn.cancelled || failure != nil {
        if !turn.cancelled { outcome = .failed }
        let problem = turn.cancelled ? "依頼を中断しました。" : failure ?? "実行できませんでした。"
        delegation.problemID = try record(turn.botID, "system", problem, requestID: delegation.requestID)
      } else {
        let (result, directives) = turn.parse()
        for directive in directives {
          do {
            if directive.delegate != nil || directive.schedule != nil {
              delegation.blockedRequest = true
              throw MantaError("担当 Bot からの再委任や予約は実行できません。")
            }
            guard case .worker(let path, let prompt) = try directive.taskRequest() else { continue }
            proposals.append(try prepareProposal(turn.botID, path, prompt, directive, scheduled: nil))
          } catch {
            outcome = .notStarted
            delegation.problemID = try record(turn.botID, "system", "未実行 · " + error.localizedDescription,
                                              requestID: delegation.requestID)
          }
        }
        if !result.isEmpty {
          delegation.resultID = try record(turn.botID, "assistant", result,
            requestID: delegation.requestID, choice: delegation.choice, children: turn.childReport)
        } else if proposals.isEmpty && outcome == .completed {
          outcome = .failed
          delegation.problemID = try record(turn.botID, "system", "担当 Bot から結果が返りませんでした。",
                                            requestID: delegation.requestID)
        }
      }
    } catch {
      outcome = .failed
      proposals = []
      self.error = error.localizedDescription
    }
    delegation.state = proposals.isEmpty ? .finished(outcome) : .workers(outcome)
    setDelegation(delegation, in: key)
    for var proposal in proposals {
      proposal.attach(to: key, origin: delegation.resultID ?? delegation.requestID, delegationID: delegation.id)
      pending.append(proposal)
    }
    collectResults(key)
  }

  func setDelegation(_ value: Delegation, in key: String) {
    guard let i = library.receipts?.firstIndex(where: { $0.id == key }),
          let j = library.receipts?[i].delegations?.firstIndex(where: { $0.id == value.id }) else { return }
    library.receipts?[i].delegations?[j] = value
  }

  func stopDelegation(_ delegation: Delegation, in key: String) {
    if runtime != nil { forward(.stopDelegation(delegation, key)); return }
    guard let receipt = library.receipts?.first(where: { $0.id == key }),
      receipt.delegations?.contains(delegation) == true, delegation.outcome == nil
    else { return }
    if let item = pending.first(where: { $0.delegation?.id == delegation.id }) {
      declineDelegation(item.id, outcome: .interrupted)
      return
    }
    cancel(delegation.key)
    for item in pending where item.proposal?.delegationID == delegation.id { answer(item, nil) }
    for job in library.jobs where job.delegationID == delegation.id && job.active { stopJob(job.id) }
  }
}
