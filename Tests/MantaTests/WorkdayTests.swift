import Foundation
import Testing
@testable import Manta

@MainActor
struct WorkdayTests {
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let chat = Account(provider: .codex, name: "personal")
  let work = Account(provider: .claude, name: "work")

  private func cleanup() { try? FileManager.default.removeItem(at: root) }

  @Test func mainBotSharesItsDraftAndKeepsItsOwnHistoryMemoryAndAccounts() throws {
    defer { cleanup() }
    let store = Store(home: root, opensToday: true)
    let main = try #require(store.mainBot)
    #expect(main.id == Library.initialBotID)
    #expect(store.selected == main.id && store.bots == [main])
    store.addAccount(chat)
    store.addAccount(work)
    let id = try #require(store.addBot("Bot A", accountID: work.id)).id
    store.draft = "担当者用"
    try store.record(id, "user", "社内用")
    try store.history(id).remember("担当者の取り決め", source: nil)
    store.library.sessions[id] = "assigned"
    store.navigate(.today)
    #expect(store.bot?.main.accountID == "")
    #expect(store.draft.isEmpty && store.memory.isEmpty)
    #expect(try store.search("社内用").isEmpty)
    #expect(!store.setChatChoice(Choice(accountID: chat.id, mode: "danger-full-access")))
    #expect(throws: MantaError.self) {
      try store.library.account(chat.chatDefault, for: main.id, home: root)
    }
    #expect(store.setChatChoice(Choice(accountID: chat.id)))
    #expect(store.mainBot?.main == chat.chatDefault)
    #expect(store.mainBot?.allowed == [chat.id])
    #expect(try store.library.account(chat.chatDefault, for: main.id, home: root) == chat)
    #expect(store.usageAccounts == [chat])
    #expect(throws: MantaError.self) {
      try store.library.account(Choice(accountID: work.id), for: main.id, home: root)
    }
    #expect(throws: MantaError.self) {
      try store.library.account(Choice(accountID: chat.id), for: id, home: root)
    }
    let user = try store.record(main.id, "user", "会議メモを作って")
    store.draft = "入力中"
    store.navigate(.chat)
    #expect(store.draft == "入力中")
    var turn = Turn(botID: main.id, jobID: nil, scheduled: nil)
    turn.requestID = user
    turn.choice = store.bot?.main
    let prompt = try turn.prompt(bot: #require(store.bot), history: store.history(main.id),
                                 projects: store.projects, context: "")
    #expect(!prompt.contains("社内用") && !prompt.contains("担当者の取り決め"))
    turn.output = "会議メモです。\n" + turn.prefix + #"{"resultTitle":"会議メモ","remember":"会議メモは箇条書き"}"#
    store.turns[main.id] = turn
    store.finish(main.id, failure: nil)
    let receipt = try #require(store.workItems.first)
    #expect(receipt.status == "完了" && receipt.source?.message == user)
    #expect(receipt.accountIDs == [chat.id])
    #expect(store.memory.contains("会議メモは箇条書き"))
    #expect(store.memorySections.first?.source?.id == user)
    store.navigate(.requests)
    store.navigate(.conversation, botID: id)
    #expect(store.draft == "担当者用")
    #expect(try store.search("会議メモ").isEmpty)
    #expect(store.memory.contains("担当者の取り決め"))
    #expect(!store.memory.contains("会議メモは箇条書き"))
    store.goBack()
    store.goBack()
    #expect(store.page == .chat && store.draft == "入力中")
    store.library.sessions[main.id] = "personal"
    #expect(!store.setChatChoice(Choice(accountID: work.id)))
    #expect(store.mainBot?.main == chat.chatDefault)
    #expect(store.library.sessions[main.id] == "personal")
    #expect(store.setChatChoice(work.chatDefault))
    #expect(store.library.sessions[id] == "assigned")
    #expect(store.library.sessions[main.id] == nil)
    let restored = Store(home: root, opensToday: true)
    #expect(restored.selected == main.id && restored.messages.count == 2)
    #expect(restored.bots.map(\.id) == [main.id, id])
    #expect(restored.bot?.main == work.chatDefault)
    #expect(restored.memory.contains("会議メモは箇条書き"))
    #expect(restored.workItems.first?.accountIDs == [chat.id])
    #expect(restored.workItems.first?.id == receipt.id)
    #expect(try restored.history(main.id).message(user)?.text == "会議メモを作って")
  }

  @Test func resultSearchOnlyFollowsReferencesAndBackRestoresTheReadingContext() async throws {
    defer { cleanup() }
    let store = Store(home: root, opensToday: true)
    store.addBot("担当")
    let bot = try #require(store.bot)
    let same = "duplicate"
    let privateQuestion = Message(id: same, role: "user", text: "無関係な発言")
    try store.history(bot.id).append(privateQuestion)
    let message = Message(id: same, role: "user", text: "確認して")
    try store.history(Library.initialBotID).append(message)
    let result = try store.record(Library.initialBotID, "assistant", "明日のリリースは延期します。", requestID: same)
    let saved = try store.history(Library.initialBotID).message(result)
    let answer = try #require(saved)
    let key = try store.keepResult(answer, in: Library.initialBotID)
    let query = ResultSearch("延期", items: store.workItems)
    #expect(try await query.matches(in: store) == [key])
    #expect(try await ResultSearch("無関係", items: store.workItems).matches(in: store).isEmpty)
    #expect(try store.history(Library.initialBotID).excerpt(result) == answer.text)
    store.navigate(.today)
    store.todayChatVisible = true
    store.agendaDay = 2
    let index = try TimelineIndex(scope: .search("延期"), history: store.history(Library.initialBotID))
    #expect(store.reveal(result, from: index))
    store.navigate(.requests)
    store.requestFilter = "延期"
    store.navigate(.request(key))
    store.navigate(.schedules)
    store.navigate(.requests)
    store.scheduledOnly = true
    store.goBack()
    store.goBack()
    store.goBack()
    #expect(store.page == .requests && store.requestAnchor == key)
    #expect(store.requestFilter == "延期" && !store.scheduledOnly)
    store.goBack()
    #expect(store.page == .today && store.todayChatVisible && store.agendaDay == 2)
    #expect(store.sourceMessageID == answer.id && store.historyIndex?.scope == .search("延期"))
  }

  @Test func chatDoesNotTurnEveryQuestionIntoARequest() throws {
    defer { cleanup() }
    let store = Store(home: root, opensToday: true)
    let id = try store.record(Library.initialBotID, "user", "こんにちは")
    var turn = Turn(botID: Library.initialBotID, jobID: nil, scheduled: nil)
    turn.requestID = id
    turn.output = "こんにちは！"
    store.turns[Library.initialBotID] = turn
    store.finish(Library.initialBotID, failure: nil)
    #expect(store.workItems.isEmpty)
    let answer = try #require(store.messages.last)
    let key = try store.keepResult(answer, in: Library.initialBotID)
    #expect(try store.keepResult(answer, in: Library.initialBotID) == key)
    #expect(store.workItems.count == 1)
    #expect(store.workItems.first?.title == "こんにちは")
  }

  @Test func savingAnOldAnswerAfterReassignmentKeepsItsOriginalAuthor() throws {
    defer { cleanup() }
    let store = Store(home: root)
    store.addAccount(chat)
    store.addAccount(work)
    store.addBot("元の担当", accountID: work.id)
    var bot = try #require(store.bot)
    let request = try store.record(bot.id, "user", "次の会議は？")
    var turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    turn.requestID = request
    turn.choice = bot.main
    turn.output = "金曜日です。"
    store.turns[bot.id] = turn
    store.finish(bot.id, failure: nil)
    let response = try #require(store.messages.last)
    #expect(store.workItems.isEmpty)
    bot.name = "新しい担当"
    bot.allowed = [chat.id]
    bot.main = chat.chatDefault
    bot.worker = Choice()
    #expect(store.saveBot(bot))
    let restored = Store(home: root, opensToday: true)
    let history = try restored.history(bot.id)
    try history.append(response, author: AnswerAuthor(name: bot.name, choice: bot.main))
    let key = try restored.keepResult(response, in: bot.id)
    let item = try #require(restored.workItem(key))
    #expect(item.assignee(in: restored.library) == "元の担当")
    #expect(item.accountIDs == [work.id])
    #expect(item.receipt?.choice == turn.choice)
    #expect(restored.library.conversation(bot.id)?.main == bot.main)
  }

  @Test func oneRequestGroupsJobsAndSurvivesApprovalAndRestart() throws {
    defer { cleanup() }
    let store = Store(home: root)
    store.addAccount(chat)
    store.addBot("ヤッチョ", accountID: chat.id)
    var bot = try #require(store.bot)
    for path in ["one", "two"] { store.addProject(root.appendingPathComponent(path)) }
    bot.projectIDs = store.projects.map(\.id)
    #expect(store.saveBot(bot))
    let id = try store.record(bot.id, "user", "両方を調べて")
    var turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    turn.requestID = id
    turn.output = bot.projectIDs.map {
      turn.prefix + #"{"project":"\#($0)","task":"テスト"}"#
    }.joined(separator: "\n")
    store.turns[bot.id] = turn
    store.finish(bot.id, failure: nil)
    let item = try #require(store.workItems.first)
    #expect(store.workItems.count == 1 && item.approvals.count == 2)
    #expect(item.status == "承認待ち" && item.source?.message == id)
    let job = try #require(item.approvals.first?.proposal)
    #expect(job.workID == item.id)
    store.answer(item.approvals[0], 1)
    #expect(store.workItems.first?.status == "承認待ち")
    store.answer(item.approvals[1], 1)
    #expect(Store(home: root).workItems.first?.status == "見送り")
    var pastJobs = store.projects.map {
      Job(botID: bot.id, project: $0, choice: bot.main, prompt: "履歴",
          status: "完了", originMessageID: "shared-id")
    }
    pastJobs[1].status = "失敗"
    let other = Job(botID: "other", project: pastJobs[0].project, choice: bot.main,
                    prompt: "別の依頼", status: "完了", originMessageID: "shared-id")
    let results = WorkItem.collect(jobs: pastJobs + [other], runs: [], receipts: [], approvals: [])
    #expect(results.count == 2)
    #expect(results.first { $0.ownerID == bot.id }?.status == "失敗")
  }

  @Test func changingNextOwnerDoesNotRewriteAClaimedOccurrence() throws {
    defer { cleanup() }
    let first = Bot(id: "a", name: "ソラ", allowed: [chat.id], main: Choice(accountID: chat.id),
                    worker: Choice(accountID: work.id), upkeepDays: 0)
    let second = Bot(id: "b", name: "ミナ", allowed: [work.id], main: Choice(accountID: work.id), upkeepDays: 0)
    let start = Date(timeIntervalSince1970: 1_800_000_000)
    var reservation = Automation(botID: first.id, name: "週報", prompt: "リリース件数",
                                 recurrence: .weekly, startsAt: start, timeZone: "Asia/Tokyo")
    let scheduler = Scheduler(home: root)
    #expect(scheduler.save(reservation))
    func tick(_ time: Date) {
      scheduler.tick(bots: [first, second], now: time, run: { _, _, _ in }, upkeep: { _ in })
    }
    tick(start)
    let run = try #require(scheduler.runs.first)
    scheduler.attachOrigin("source", to: run.id)
    reservation.botID = second.id
    reservation.prompt = "翌週の確認事項"
    #expect(scheduler.save(reservation))
    scheduler.finish(run.id, result: "前回の結果")
    tick(start)
    #expect(scheduler.runs.count == 1)
    let next = try #require(scheduler.automations.first?.nextRunAt)
    tick(next)
    #expect(scheduler.runs.count == 2)
    #expect(scheduler.runs.last?.botID == second.id)
    #expect(scheduler.runs.last?.choice?.accountID == work.id)
    reservation.botID = ""
    #expect(scheduler.save(reservation))
    scheduler.setEnabled(true, for: reservation.id)
    #expect(scheduler.automations.first?.enabled == false)
    #expect(scheduler.automations.first?.pauseReason != nil)
    tick(next.addingTimeInterval(8 * 86400))
    #expect(scheduler.runs.count == 2)
    scheduler.remove(reservation.id)
    let restored = Scheduler(home: root)
    #expect(restored.automations.isEmpty && restored.runs.count == 2)
    let original = try #require(restored.runs.first)
    #expect(original.botName == first.name && original.choice == first.main)
    #expect(original.prompt == "リリース件数" && original.originMessageID == "source")
    #expect(original.result == "前回の結果" && original.outcome == .completed)
    #expect(restored.runs.last?.outcome == .interrupted)
  }

  @Test func revokingWorkerAccountDoesNotRedirectScheduledWorkToTheMainAccount() throws {
    defer { cleanup() }
    let store = Store(home: root)
    store.addAccount(chat)
    store.addAccount(work)
    store.addBot("資料作成", accountID: chat.id)
    let folder = root.appendingPathComponent("project")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    store.addProject(folder)
    var bot = try #require(store.bot)
    let project = try #require(store.projects.first)
    bot.projectIDs = [project.id]
    bot.allowed.append(work.id)
    bot.worker = Choice(accountID: work.id, mode: "manual")
    #expect(store.saveBot(bot))
    let task = Automation(botID: bot.id, name: "週報", prompt: "集計", project: project)
    let conversation = Automation(botID: bot.id, name: "連絡", prompt: "準備")
    #expect(store.saveSchedule(task))
    #expect(store.saveSchedule(conversation))
    bot.allowed = [chat.id]
    bot.worker = Choice()
    #expect(store.saveBot(bot))
    let paused = try #require(store.scheduler.automations.first)
    #expect(!paused.enabled)
    #expect(paused.confirmedChoice?.accountID == work.id)
    #expect(store.scheduler.automations.last?.enabled == true)
    let restored = Store(home: root)
    #expect(restored.scheduler.automations.first?.pauseReason != nil)
    restored.toggleSchedule(paused)
    #expect(restored.scheduler.automations.first?.enabled == true)
    #expect(restored.scheduler.automations.first?.confirmedChoice == bot.main)
    bot.main.mode = "read-only"
    var saved = try Library.load(root)
    saved.bots = [bot]
    try saved.save(root)
    let reopened = Store(home: root)
    reopened.scheduler.tick(bots: [bot], now: Date().addingTimeInterval(9000),
      run: { _, _, _ in Issue.record("Unexpected dispatch") }, upkeep: { _ in })
    #expect(reopened.scheduler.automations.allSatisfy { !$0.enabled && $0.pauseReason != nil })
    #expect(reopened.scheduler.runs.isEmpty)
  }

  @Test func botRoleOnlyAppliesToItsOwnSession() throws {
    defer { cleanup() }
    let store = Store(home: root)
    store.addAccount(chat)
    store.addBot("担当", accountID: chat.id)
    var bot = try #require(store.bot)
    store.library.sessions[bot.id] = "old"
    bot.role = "集計・週報"
    #expect(store.saveBot(bot))
    #expect(store.library.sessions[bot.id] == nil)
    let turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    let text = try turn.prompt(bot: bot, history: store.history(bot.id), projects: [], context: "")
    #expect(text.contains("集計・週報"))
    store.navigate(.today)
    let prompt = try turn.prompt(bot: #require(store.bot), history: store.history(Library.initialBotID), projects: [], context: "")
    #expect(!prompt.contains("集計・週報"))
  }

  @Test func missingAssigneePausesEvenIfTheyReturnLater() throws {
    defer { cleanup() }
    let scheduler = Scheduler(home: root)
    let entry = Automation(botID: "missing", name: "週報", prompt: "集計", startsAt: .distantPast)
    #expect(scheduler.save(entry))
    for bots in [[], [Bot(id: "missing", name: "帰ってきた担当")]] {
      scheduler.tick(bots: bots, run: { _, _, _ in Issue.record("Unexpected dispatch") }, upkeep: { _ in })
    }
    #expect(scheduler.automations.first?.assigned == false)
    #expect(scheduler.automations.first?.enabled == false)
    #expect(scheduler.runs.isEmpty)
  }
  @Test func chatHandoffConfirmsOnlyTheEditedTaskAndUsesAnIndependentSession() async throws {
    defer { cleanup() }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let cli = root.appendingPathComponent("fixture")
    try #"""
    #!/bin/sh
    set -eu
    read -r init
    echo '{"id":1,"result":{}}'
    read -r ready
    read -r session
    echo '{"id":2,"result":{"thread":{"id":"test"}}}'
    read -r prompt
    echo '{"id":3,"result":{"turn":{"id":"turn"}}}'
    printf '%s\n%s\n' "$CODEX_HOME" "$prompt" > "$PWD/observed"
    case "$PWD" in
      */chat)
        prefix=$(printf '%s' "$prompt" | grep -o 'MANTA\[[A-Z0-9-]*\]' | head -1)
        printf '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"依頼先を確認してください。\\n%s{\\"project\\":\\"web\\",\\"task\\":\\"proposal\\"}"}}\n' "$prefix"
        ;;
      */web)
        echo '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"worker result"}}'
        ;;
      *) exit 2 ;;
    esac
    echo '{"method":"turn/completed","params":{"threadId":"test","turn":{"status":"completed"}}}'
    """#.write(to: cli, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    let store = Store(home: root, opensToday: true, executable: { _ in cli })
    let worker = Account(provider: .codex, name: "assigned")
    store.addAccount(chat)
    store.addAccount(worker)
    #expect(store.setChatChoice(Choice(accountID: chat.id, mode: "read-only")))
    store.addBot("開発", accountID: worker.id)
    var bot = try #require(store.bot)
    let project = root.appendingPathComponent("web")
    try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
    store.addProject(project)
    bot.projectIDs = store.projects.map(\.id)
    #expect(store.saveBot(bot))
    try store.saveSharedNote("common-profile-reference", note: .memory, expecting: "")
    try store.history(bot.id).remember("private-bot-fact", source: nil)
    let busy = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    store.turns[bot.id] = busy
    store.navigate(.today)
    store.draft = "request-private-chat"
    store.send()
    store.navigate(.chat)
    try await FlowTests().wait { !store.busy }
    #expect(store.turns[bot.id]?.nonce == busy.nonce)
    #expect(store.library.jobs.isEmpty)
    let approval = try #require(store.focusedApproval)
    let handoff = try #require(approval.handoff)
    let assignment = try #require(handoff.choices.first)
    let workID = try #require(store.workItems.first?.id)
    #expect(handoff.suggestedID == assignment.id)
    #expect(try store.history(bot.id).recent(limit: 5).isEmpty)
    #expect(store.confirmHandoff(approval.id, assignment: assignment, task: "approved-text"))
    #expect(!store.confirmHandoff(approval.id, assignment: assignment, task: "duplicate"))
    try await FlowTests().wait { store.library.jobs.first?.active == false }
    let input = try String(contentsOf: project.appendingPathComponent("observed"), encoding: .utf8)
    #expect(input.contains("codex/assigned") && input.contains("approved-text"))
    #expect(input.contains("common-profile-reference"))
    #expect(!input.contains("request-private-chat") && !input.contains("private-bot-fact"))
    #expect(!input.contains("proposal"))
    #expect(store.workItems.count == 1)
    #expect(store.workItem(workID)?.status == "完了")
    #expect(store.workItem(workID)?.ownerID == bot.id)
    #expect(store.messages.last?.text.contains("worker result") == true)
    #expect(store.messages.last?.requestID == handoff.origin)
    #expect(try store.history(bot.id).search("request-private-chat").isEmpty)
    let chatHistory = store.messages.map(\.id)
    store.navigate(.conversation, botID: bot.id)
    let job = try #require(store.jobs.first)
    store.followUp(job.id, "private-extra-step")
    try await FlowTests().wait { store.jobs.first?.active == false }
    #expect(try store.history(bot.id).search("worker result").count == 2)
    #expect(try store.history(Library.initialBotID).recent(limit: 100).map(\.id) == chatHistory)
    let restored = Store(home: root, opensToday: true)
    #expect(restored.workItem(workID)?.source?.conversation == Library.initialBotID)
    #expect(restored.workItem(workID)?.jobs.count == 1)
  }

  @Test func ambiguousProjectsAreNeverPickedAndRevocationBlocksAStaleApproval() throws {
    defer { cleanup() }
    let store = Store(home: root, opensToday: true, executable: { _ in nil })
    store.addAccount(chat)
    store.addProject(root.appendingPathComponent("web"))
    for name in ["first", "second"] {
      store.addBot(name, accountID: chat.id)
      var bot = try #require(store.bot)
      bot.projectIDs = store.projects.map(\.id)
      #expect(store.saveBot(bot))
    }
    store.navigate(.chat)
    let origin = try store.record(Library.initialBotID, "user", "web")
    let approval = try store.proposeHandoff(project: "web", task: "qa", origin: origin)
    store.pending = [approval]
    let handoff = try #require(approval.handoff)
    #expect(handoff.suggestedID == nil)
    #expect(handoff.choices.count == 2)
    let assignment = try #require(handoff.choices.first)
    var bot = try #require(store.library.conversation(assignment.botID))
    bot.projectIDs = []
    #expect(store.saveBot(bot))
    #expect(!store.confirmHandoff(approval.id, assignment: assignment, task: "qa"))
    #expect(store.error?.contains("担当または権限が変わりました") == true)
    #expect(store.pending.map(\.id) == [approval.id])
    #expect(store.library.jobs.isEmpty)
    store.draft = "別の入力"
    store.returnHandoff(approval.id, text: "修正した内容")
    #expect(store.draft == "別の入力\n\n修正した内容")
    #expect(store.pending.isEmpty)
    #expect(try store.history(bot.id).recent(limit: 5).isEmpty)
  }
}
