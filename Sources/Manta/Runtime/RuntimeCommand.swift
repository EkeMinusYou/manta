import Foundation

enum RuntimeCommand: Codable {
  case send(OutgoingChat, Bool, Bool)
  case sendNext(String, UUID)
  case discardQueued(UUID)
  case requestWork(String, Set<String>, String?)
  case requestWithWorker(String, Set<String>, Bot, Choice)
  case changeAgent(AgentChange)
  case followUp(String, String)
  case answer(UUID, Int?)
  case cancel(String)
  case command(String, String, Bot)
  case startGoal(String, Bot, [Project])
  case controlTask(String, String, String)
  case stopWork(String)
  case confirmProposals([UUID], [UUID: String], Bool)
  case confirmWorkers([UUID], [UUID: String], Bool, [UUID: Choice])
  case requestDelegation([Bot], String)
  case confirmDelegation(UUID, String)
  case stopDelegation(Delegation, String)
  case confirmHandoff(UUID, Assignment, String)
  case returnHandoff(UUID)
  case keepResult(Message, String)
  case saveSchedule(Automation)
  case toggleSchedule(Automation)
  case removeSchedule(String)
  case saveBot(Bot, [Project])
  case saveBotWithInference(Bot, [Project], Bool)
  case addAccount(Account)
  case removeAccount(Account)
  case transferAccount(AccountTransfer)
  case addProject(URL)
  case removeProject(Project)
  case saveNote(String, Bool, String)
  case adjustMemory(MemoryAdjustment, Int)
  case tidy(String)
  case saveSharedNote(String, SharedNote, String)
  case replaceLegacyGo(Account, String, CLILink)
  case setWorktreeCleanupPolicy(WorktreeCleanupPolicy)
  case previewWorktreeCleanup
  case cleanWorktrees(Set<String>)
  case resources(ResourcePreferences)
  case setMainBot(String)
  case addBot(String, String)
}

extension Store {
  func discardQueued(_ id: UUID) {
    if runtime != nil {
      forward(.discardQueued(id))
      return
    }
    guard outbox[selected]?.first?.id == id else { return }
    outbox[selected]?.removeFirst()
  }

  func perform(_ command: RuntimeCommand) throws -> Bool {
    switch command {
    case .send(let message, let interrupt, let queue):
      guard bot?.main == message.choice else { throw MantaError("Bot の設定を確認してください。") }
      draft = message.text
      draftImages = message.images
      reply = message.reply
      defer {
        draft = ""
        draftImages = []
        reply = nil
      }
      send(interrupt: interrupt, queue: queue)
      return draft.isEmpty && draftImages.isEmpty
    case .sendNext(let id, let ticket):
      guard outbox[id]?.first?.id == ticket else { return false }
      sendNext(id)
    case .discardQueued(let id): discardQueued(id)
    case .changeAgent(let change): return changeAgent(change)
    case .requestWithWorker(let request, let projects, let expected, let choice):
      guard library.conversation(expected.id) == expected else { throw MantaError("担当の設定が変わりました。選び直してください。") }
      return requestWork(request, projectIDs: projects, for: expected.id, worker: choice)
    case .requestWork(let request, let projectIDs, let owner):
      return requestWork(request, projectIDs: projectIDs, for: owner)
    case .followUp(let id, let text): followUp(id, text)
    case .answer(let id, let index):
      guard let item = pending.first(where: { $0.id == id }) else { return false }
      answer(item, index)
    case .cancel(let key): cancel(key)
    case .command(let name, let argument, let bot):
      try self.command(name, argument: argument, bot: bot)
    case .startGoal(let input, let bot, let projects):
      try startGoal(input, bot: bot, projects: projects)
    case .controlTask(let key, let action, let instruction):
      try controlTask(key, action, instruction: instruction)
    case .stopWork(let key): stopWork(key)
    case .confirmWorkers(let ids, let edits, let continuous, let workers):
      let rows = ids.compactMap { id in pending.first { $0.id == id } }
      guard rows.count == ids.count else { return false }
      try confirmProposals(rows, edits: edits, continuous: continuous, workers: workers)
    case .confirmProposals(let ids, let edits, let continuous):
      let rows = ids.compactMap { id in pending.first { $0.id == id } }
      guard rows.count == ids.count else { return false }
      try confirmProposals(rows, edits: edits, continuous: continuous)
    case .requestDelegation(let targets, let task):
      return requestDelegation(to: targets, task: task)
    case .confirmDelegation(let id, let task): return confirmDelegation(id, task: task)
    case .stopDelegation(let delegation, let key): stopDelegation(delegation, in: key)
    case .confirmHandoff(let approvalID, let assignment, let task):
      return confirmHandoff(approvalID, assignment: assignment, task: task)
    case .returnHandoff(let id):
      guard pending.contains(where: { $0.id == id }) else { return false }
      returnHandoff(id)
      draft = ""
    case .keepResult(let message, let id): _ = try keepResult(message, in: id)
    case .saveSchedule(let entry): return saveSchedule(entry)
    case .toggleSchedule(let entry): toggleSchedule(entry)
    case .removeSchedule(let id): scheduler.remove(id)
    case .saveBot(let updated, let projects): return saveBot(updated, adding: projects)
    case .saveBotWithInference(let updated, let projects, let enabled):
      return saveBot(updated, adding: projects, inference: enabled)
    case .addAccount(let account): addAccount(account)
    case .removeAccount(let account): return removeAccount(account)
    case .transferAccount(let change): return transferAccount(change)
    case .addProject(let url): return addProject(url)
    case .removeProject(let project): return removeProject(project)
    case .saveNote(let value, let isSoul, let baseline):
      saveNote(value, isSoul: isSoul, baseline: baseline)
    case .adjustMemory(let action, let generation): adjustMemory(action, generation: generation)
    case .tidy(let id): tidy(id)
    case .saveSharedNote(let text, let note, let baseline):
      try saveSharedNote(text, note: note, expecting: baseline)
    case .replaceLegacyGo(let old, let botID, let link):
      try replaceLegacyGo(old, for: botID, with: link)
    case .setWorktreeCleanupPolicy(let value): return setWorktreeCleanupPolicy(value)
    case .previewWorktreeCleanup: Task { await self.previewWorktreeCleanup() }
    case .cleanWorktrees(let confirmedIDs):
      Task { await self.cleanWorktrees(confirmedIDs: confirmedIDs) }
    case .resources(let value): return saveResources(value)
    case .setMainBot(let id): return setMainBot(id)
    case .addBot(let name, let accountID):
      return addBot(name, accountID: accountID, open: false) != nil
    }
    return error == nil
  }
}
