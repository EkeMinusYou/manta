import Foundation
import Testing

@testable import Manta

@MainActor
struct AgentSelectionTests {
  let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let first = Account(provider: .codex, name: "first")
  let second = Account(provider: .claude, name: "second")
  let other = Account(provider: .codex, name: "third")

  private func setup(cli: URL? = nil) throws -> Store {
    let store = Store(home: home, executable: { _ in cli ?? URL(fileURLWithPath: "/usr/bin/false") })
    for account in [first, second, other] { store.addAccount(account) }
    var bot = try #require(store.mainBot)
    bot.allowed = [first.id, second.id]
    bot.main = Choice(accountID: first.id, model: "before", mode: "read-only")
    #expect(store.saveBot(bot))
    store.selected = bot.id
    return store
  }

  @Test func conversationAndWorkerChangesAreIndependent() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = try setup()
    let bot = try #require(store.bot)
    store.library.sessions[bot.id] = "old-session"
    store.draft = "draft"
    let worker = AgentRole.worker.replacing(bot.main, with: second, model: "new", effort: "max")
    let change = store.agentChange(bot, role: .worker, choice: worker)
    #expect(store.changeAgent(change))
    #expect(store.library.sessions[bot.id] == "old-session")
    let current = try #require(store.bot)
    let model = AgentRole.conversation.replacing(current.main, with: first, model: "after", effort: "high")
    #expect(model.mode == "read-only")
    #expect(model.effort == "high")
    #expect(AgentRole.conversation.replacing(model, with: second, model: "other").effort == nil)
    let command = RuntimeCommand.changeAgent(store.agentChange(current, role: .conversation, choice: model))
    let decoded = try JSONDecoder().decode(RuntimeCommand.self, from: JSONEncoder().encode(command))
    #expect(try store.perform(decoded))
    #expect(store.bot?.main == model)
    #expect(store.bot?.workerChoice == worker)
    #expect(store.library.sessions[bot.id] == nil)
    #expect(store.draft == "draft")
    #expect(!store.changeAgent(change))
    let latest = try #require(store.bot)
    #expect(store.changeAgent(store.agentChange(latest, role: .worker, choice: Choice())))
    #expect(store.bot?.workerChoice == model)
    let reopened = Store(home: home, executable: { _ in nil })
    #expect(reopened.mainBot?.workerChoice == model)
  }

  @Test func switchingChecksPermissionsQueuesAndScheduleConfirmation() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = try setup()
    let bot = try #require(store.bot)
    for invalid in [other.chatDefault, Choice(accountID: first.id, mode: "danger-full-access")] {
      #expect(!store.changeAgent(store.agentChange(bot, role: .conversation, choice: invalid)))
      #expect(!store.requestWork("task", projectIDs: [Project.taskFolder.id], worker: invalid))
    }
    let change = store.agentChange(bot, role: .conversation, choice: second.chatDefault)
    store.turns[bot.id] = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    #expect(!store.changeAgent(change))
    #expect(store.turns[bot.id] != nil)
    store.turns[bot.id] = nil
    store.outbox[bot.id] = [OutgoingChat(text: "waiting", images: [], reply: nil, choice: bot.main)]
    #expect(!store.changeAgent(change))
    store.outbox[bot.id] = nil
    let schedule = Automation(botID: bot.id, name: "A", prompt: "test", startsAt: Date().addingTimeInterval(600))
    #expect(store.scheduler.save(schedule))
    #expect(!store.changeAgent(change))
    #expect(store.scheduler.automations.first?.enabled == true)
    let confirmed = store.agentChange(bot, role: .conversation, choice: second.chatDefault)
    #expect(confirmed.schedules == [schedule.id])
    #expect(store.changeAgent(confirmed))
    #expect(store.scheduler.automations.first?.enabled == false)
    #expect(store.bot?.workerChoice == second.chatDefault)
  }

  @Test func proposalOverrideChecksThePendingJobAndSchedule() async throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = try setup()
    let bot = try #require(store.bot)
    let job = Job(botID: bot.id, project: .taskFolder, choice: bot.workerChoice, prompt: "test",
                  workerDecision: WorkerDecision(reason: "First choice", rule: "Review similar tasks"))
    let row = Approval(botID: bot.id, detail: "Task", options: ["Yes", "No"], action: .worker(job))
    let choice = AgentRole.task.replacing(job.choice, with: second, model: "selected-model")
    store.pending = [row]
    #expect(throws: MantaError.self) {
      try store.confirmProposals([row], edits: [:], continuous: false, workers: [row.id: other.chatDefault])
    }
    store.pending[0].scheduled = "reserved"
    #expect(throws: MantaError.self) {
      try store.confirmProposals([row], edits: [:], continuous: false, workers: [row.id: choice])
    }
    #expect(store.library.jobs.isEmpty)
    store.pending = [row]
    #expect(try store.perform(.confirmWorkers([row.id], [row.id: "updated"], false, [row.id: choice])))
    #expect(store.library.jobs.first?.choice == choice)
    #expect(store.library.jobs.first?.prompt == "updated")
    #expect(store.jobsForRouting(bot).isEmpty)
    #expect(store.bot == bot)
    for _ in 0..<150 where store.library.jobs.first?.active == true {
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(store.library.jobs.first?.active == false)
  }

  @Test func taskOverrideLeavesDefaultsAlone() async throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = try setup()
    let bot = try #require(store.bot)
    let worker = AgentRole.task.replacing(bot.workerChoice, with: second, model: "one-off")
    #expect(try store.perform(.requestWithWorker("task", [Project.taskFolder.id], bot, worker)))
    #expect(store.library.jobs.first?.choice == worker)
    #expect(store.bot == bot)
    for _ in 0..<150 where store.library.jobs.first?.active == true {
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(store.library.jobs.first?.active == false)
  }
}

extension AgentSelectionTests {
  @Test func approvalRetainsTheCriterionOnlyForUnchangedTasks() async throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = try setup()
    let bot = try #require(store.bot)
    let directive = Directive(worker: true, workerReason: "Review fit", workerRule: "Review drafts", account: second.id)
    for modified in [true, false] {
      let row = try store.prepareProposal(bot.id, Project.taskFolder.id, "original", directive, scheduled: nil)
      store.pending = [row]
      try store.confirmProposals([row], edits: modified ? [row.id: "edited"] : [:], continuous: false)
      for _ in 0..<150 where store.library.jobs.first?.active == true {
        try await Task.sleep(for: .milliseconds(20))
      }
      #expect(store.library.jobs.first?.active == false)
      #expect(store.jobsForRouting(bot).count == (modified ? 0 : 1))
    }
    let reopened = Store(home: home, executable: { _ in nil })
    #expect(reopened.jobsForRouting(bot).first?.workerDecision?.rule == directive.workerRule)
  }

  @Test func automaticRoutingLearnsOnlyFromApprovedWorkOfThisBot() throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let store = try setup()
    let bot = try #require(store.bot)
    let directive = Directive(worker: true, workerReason: "文章のレビューが得意", workerRule: "短い原稿のレビューを任せる",
                              task: "review", account: second.id)
    let proposal = try store.prepareProposal(bot.id, Project.taskFolder.id, "review", directive, scheduled: nil)
    let job = try #require(proposal.proposal)
    #expect(job.choice.accountID == second.id)
    #expect(job.workerDecision?.reason == directive.workerReason)
    #expect(!bot.workerGuidance(jobs: store.library.jobs, scheduled: false).contains("短い原稿"))
    var privateJob = job
    privateJob.botID = "other-bot"
    privateJob.workerDecision = WorkerDecision(reason: "private", rule: "do not leak")
    var saved = job
    saved.status = "完了"
    store.library.jobs = [saved, privateJob]
    try store.library.save(home)
    let reopened = Store(home: home, executable: { _ in nil })
    let prompt = try Turn(botID: bot.id, jobID: nil, scheduled: nil).prompt(
      bot: bot, history: reopened.history(bot.id), projects: [], context: "", workerHistory: reopened.library.jobs)
    #expect(prompt.contains("短い原稿"))
    #expect(!prompt.contains("do not leak"))
    #expect(!bot.workerGuidance(jobs: [saved], scheduled: true).contains("短い原稿"))
    var changed = bot
    changed.allowed = [first.id]
    #expect(!changed.workerGuidance(jobs: [saved], scheduled: false).contains("短い原稿"))
    #expect(throws: MantaError.self) { try store.resolveWorker(changed, directive: directive, scheduled: false) }
    changed = bot
    changed.worker = bot.main
    #expect(throws: MantaError.self) { try store.resolveWorker(changed, directive: directive, scheduled: false) }
    #expect(try store.resolveWorker(changed, directive: Directive(), scheduled: false).0 == bot.main)
    #expect(throws: MantaError.self) { try store.resolveWorker(bot, directive: directive, scheduled: true) }
    #expect(throws: MantaError.self) { try store.resolveWorker(bot, directive: Directive(), scheduled: false) }
    #expect(WorkerDecision(reason: "token: do-not-store", rule: "test") == nil)
  }

  @Test func automaticTaskUsesAnIsolatedSelectorAndKeepsOriginalScope() async throws {
    defer { try? FileManager.default.removeItem(at: home) }
    let cli = home.appendingPathComponent("agent-fixture")
    let store = try setup(cli: cli)
    let bot = try #require(store.bot)
    try #"""
    #!/bin/sh
    set -eu
    read -r init
    echo '{"id":1,"result":{}}'
    read -r ready
    read -r session
    case "$session" in *read-only*) ;; *) exit 2 ;; esac
    echo '{"id":2,"result":{"thread":{"id":"planner"}}}'
    read -r prompt
    echo '{"id":3,"result":{"turn":{"id":"choice"}}}'
    prefix=$(printf '%s' "$prompt" | grep -o 'MANTA\[[A-Z0-9-]*\]' | head -1)
    printf '{"method":"item/agentMessage/delta","params":{"threadId":"planner","itemId":"a","delta":"%s{\\"workerIndex\\":0,\\"account\\":\\"claude-code/second\\",\\"workerReason\\":\\"review\\",\\"workerRule\\":\\"documentation\\",\\"task\\":\\"unexpected\\",\\"project\\":\\"/elsewhere\\"}"}}\n' "$prefix"
    echo '{"method":"turn/completed","params":{"threadId":"planner","turn":{"status":"completed"}}}'
    """#.write(to: cli, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    store.library.sessions[bot.id] = "existing"
    #expect(store.requestWork("original", projectIDs: [Project.taskFolder.id]))
    #expect(store.turns[bot.id]?.workerPlan != nil)
    for _ in 0..<250 where store.turns[bot.id] != nil {
      try await Task.sleep(for: .milliseconds(20))
    }
    let row = try #require(store.pending.first)
    #expect(row.proposal?.choice.accountID == second.id)
    #expect(row.proposal?.workerDecision?.rule == "documentation")
    #expect(row.proposal?.project == .taskFolder)
    #expect(row.proposal?.prompt == "original")
    #expect(store.library.sessions[bot.id] == "existing")
    #expect(store.jobs.isEmpty)
    store.answer(row, 1)
    #expect(store.jobsForRouting(bot).isEmpty)
  }
}
