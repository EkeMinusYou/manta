import Foundation

struct Assignment: Codable, Equatable, Identifiable {
  let botID: String
  let project: Project
  let choice: Choice
  var id: String { botID + "/" + project.id }
}

// The model can suggest a task and a project. Only Manta can resolve a destination.
struct Handoff: Codable {
  let origin: String
  let projectHint: String
  let instructions: String
  let choices: [Assignment]
  let suggestedID: String?
}

extension Store {
  var assignments: [Assignment] {
    bots.flatMap { bot -> [Assignment] in
      let choice = bot.workerChoice
      guard bot.allowed.contains(choice.accountID), accounts.contains(where: { $0.id == choice.accountID })
      else { return [] }
      return projects(for: bot.id).map { Assignment(botID: bot.id, project: $0, choice: choice) }
    }
  }

  func proposeHandoff(
    project: String, task: String, origin: String
  ) throws -> Approval {
    let hint = project.trimmingCharacters(in: .whitespacesAndNewlines)
    let instructions = task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !instructions.isEmpty else { throw MantaError("依頼内容を入力してください。") }
    let available = assignments
    let matched = available.filter {
      $0.project.id == hint || $0.project.name.caseInsensitiveCompare(hint) == .orderedSame
    }
    let choices = matched.isEmpty ? available : matched
    let handoff = Handoff(origin: origin, projectHint: hint, instructions: instructions,
                          choices: choices, suggestedID: matched.count == 1 ? matched.first?.id : nil)
    return Approval(
      botID: mainBotID, detail: instructions, options: ["タスク開始", "下書きに戻す"],
      workID: WorkItem.key(mainBotID, origin), action: .handoff(handoff))
  }

  @discardableResult
  func confirmHandoff(_ approvalID: UUID, assignment: Assignment, task: String) -> Bool {
    if runtime != nil { return forward(.confirmHandoff(approvalID, assignment, task)) }
    guard let index = pending.firstIndex(where: { $0.id == approvalID }),
      let handoff = pending[index].handoff, handoff.choices.contains(assignment),
      assignments.contains(assignment)
    else {
      error = "担当または権限が変わりました。下書きに戻して依頼先を確認してください。"
      return false
    }
    let task = task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !task.isEmpty else { return false }
    return attempt {
      let account = try library.account(assignment.choice, for: assignment.botID, home: home)
      guard executable(account.provider) != nil else {
        throw MantaError("CLI が見つかりません。" + account.provider.command)
      }
      if worktreeCleanupLock?.contains(assignment.project.path) == true {
        throw MantaError("worktree の整理が終わってから依頼を送ってください。")
      }
      let origin = try record(assignment.botID, "user", task)
      let item = pending.remove(at: index)
      handoffText[approvalID] = nil
      handoffTargets[approvalID] = nil
      let job = Job(botID: assignment.botID, project: assignment.project, choice: assignment.choice,
                    prompt: task, originMessageID: origin, workID: item.workID,
                    chatOrigin: handoff.origin, chatBotID: item.botID)
      dispatch(job)
    }
  }

  func returnHandoff(_ id: UUID, text: String? = nil) {
    if runtime != nil {
      if let item = pending.first(where: { $0.id == id }), let handoff = item.handoff,
         forward(.returnHandoff(id)) {
        appendDraft(text ?? handoffText[id] ?? handoff.instructions, to: item.botID)
        handoffText[id] = nil
        handoffTargets[id] = nil
      }
      return
    }
    guard let index = pending.firstIndex(where: { $0.id == id }),
      let handoff = pending[index].handoff else { return }
    let approval = pending.remove(at: index)
    appendDraft(text ?? handoffText[id] ?? handoff.instructions, to: approval.botID)
    handoffText[id] = nil
    handoffTargets[id] = nil
    concludeReceipt(approval.workID, .rejected)
  }
}
